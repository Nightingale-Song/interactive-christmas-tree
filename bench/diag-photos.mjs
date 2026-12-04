/**
 * 定位线上照片加载失败的具体原因。
 * 打印每个请求的 URL、状态码、失败原因、响应头。
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const URL_ARG = process.argv[2] || 'https://nightingale-song.github.io/interactive-christmas-tree/';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 10120;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-photodiag-'));

const chrome = spawn(CHROME, [
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${dir}`,
  '--headless=new', '--no-first-run', '--no-default-browser-check',
  '--window-size=1600,900',
], { stdio: 'ignore' });

for (let i = 0; i < 120; i++) {
  try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) break; } catch {}
  await sleep(150);
}
const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const page = targets.find(t => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pending = new Map();
const reqs = new Map();
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { const { resolve } = pending.get(m.id); pending.delete(m.id); resolve(m.result); return; }
  if (m.method === 'Network.requestWillBeSent') {
    reqs.set(m.params.requestId, { url: m.params.request.url });
  }
  if (m.method === 'Network.responseReceived') {
    const r = reqs.get(m.params.requestId);
    if (r) {
      r.status = m.params.response.status;
      r.mime = m.params.response.mimeType;
      r.headers = m.params.response.headers;
    }
  }
  if (m.method === 'Network.loadingFailed') {
    const r = reqs.get(m.params.requestId);
    if (r) {
      r.failed = m.params.errorText;
      r.blocked = m.params.blockedReason;
      r.cors = m.params.corsErrorStatus;
    }
  }
});
await new Promise(res => ws.addEventListener('open', res));
const send = (method, params = {}) => {
  const i = ++id;
  return new Promise(res => { pending.set(i, { resolve: res }); ws.send(JSON.stringify({ id: i, method, params })); });
};
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) return { __err: String(r.exceptionDetails.text).slice(0, 400) };
  return r.result.value;
};

try {
  await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable');
  await send('Browser.grantPermissions', { origin: new URL(URL_ARG).origin, permissions: ['videoCapture'] }).catch(()=>{});
  await send('Page.navigate', { url: URL_ARG });
  await sleep(7000);
  await ev(`(() => { localStorage.setItem('lumiere_tree_autostart_camera_v1','0'); localStorage.setItem('lumiere_tree_onboarded_v1','1'); localStorage.removeItem('lumiere_tree_polaroids_v1'); return true; })()`);
  await send('Page.reload');
  await sleep(8000);

  // 打开相册触发缩略图加载
  await ev(`(async () => {
    const btn = [...document.querySelectorAll('.pill-btn')].find(b => /相册管理/.test(b.innerText));
    btn?.click();
    await new Promise(r => setTimeout(r, 3000));
    return true;
  })()`);

  console.log('=== 照片相关请求 ===');
  const photoReqs = [...reqs.values()].filter(r => r.url.includes('/photos/'));
  for (const r of photoReqs.slice(0, 12)) {
    console.log(JSON.stringify({
      url: r.url.replace('https://nightingale-song.github.io', ''),
      status: r.status,
      mime: r.mime,
      failed: r.failed,
      blocked: r.blocked,
      cors: r.cors ? JSON.stringify(r.cors).slice(0, 150) : undefined,
      contentType: r.headers ? (r.headers['content-type'] || r.headers['Content-Type']) : undefined,
    }));
  }

  // 直接在页面里 fetch 试试
  const direct = await ev(`(async () => {
    const u = '/interactive-christmas-tree/photos/photo-1.jpg';
    const out = {};
    try {
      const r = await fetch(u);
      out.fetchStatus = r.status;
      out.fetchOk = r.ok;
      out.ct = r.headers.get('content-type');
    } catch (e) { out.fetchErr = String(e).slice(0, 200); }
    // 再用 Image 加载
    out.img = await new Promise((res) => {
      const im = new Image();
      im.onload = () => res({ ok: true, w: im.naturalWidth, h: im.naturalHeight });
      im.onerror = (e) => res({ ok: false });
      im.src = u;
    });
    return out;
  })()`);
  console.log('\n=== 页面内直接加载测试 ===');
  console.log(JSON.stringify(direct, null, 2));

  // 检查实际的 img src 与解码状态
  const imgState = await ev(`(() => {
    const imgs = [...document.querySelectorAll('.gallery-thumb img')];
    return imgs.map(im => ({
      src: (im.getAttribute('src') || '').replace('https://nightingale-song.github.io', ''),
      complete: im.complete,
      naturalWidth: im.naturalWidth,
    }));
  })()`);
  console.log('\n=== 缩略图状态 ===');
  console.log(JSON.stringify(imgState, null, 2));

} catch (e) {
  console.log('ERROR:', String(e && e.message || e));
} finally {
  chrome.kill('SIGKILL'); await sleep(300);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}

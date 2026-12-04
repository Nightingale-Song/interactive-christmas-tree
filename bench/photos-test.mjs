/**
 * 验证内置照片是否正确加载并渲染到拍立得卡片上。
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const URL_ARG = process.argv[2] || 'http://127.0.0.1:5173/';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 10090 + Math.floor(Math.random() * 15);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-photo-'));

const chrome = spawn(CHROME, [
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${dir}`,
  '--headless=new', '--no-first-run', '--no-default-browser-check',
  '--use-fake-device-for-media-stream', '--window-size=1600,900',
], { stdio: 'ignore' });

for (let i = 0; i < 120; i++) {
  try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) break; } catch {}
  await sleep(150);
}
const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const page = targets.find(t => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pending = new Map(); const failed = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { const { resolve } = pending.get(m.id); pending.delete(m.id); resolve(m.result); }
  else if (m.method === 'Network.loadingFailed') failed.push(m.params);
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

const checks = [];
const check = (n, p, d) => checks.push({ name: n, pass: !!p, detail: d });

try {
  await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable');
  await send('Browser.grantPermissions', { origin: new URL(URL_ARG).origin, permissions: ['videoCapture'] }).catch(()=>{});
  await send('Page.navigate', { url: URL_ARG });
  await sleep(7000);
  await ev(`(() => { localStorage.setItem('lumiere_tree_autostart_camera_v1','0'); localStorage.setItem('lumiere_tree_onboarded_v1','1'); localStorage.removeItem('lumiere_tree_polaroids_v1'); return true; })()`);
  await send('Page.reload');
  await sleep(7000);

  // 检查 8 个照片资源是否都加载成功
  const photoReqs = await ev(`(async () => {
    const results = [];
    for (let i = 1; i <= 8; i++) {
      const u = '/photos/photo-' + i + '.jpg';
      try {
        const r = await fetch(u, { method: 'HEAD' });
        results.push({ i, ok: r.ok, status: r.status });
      } catch (e) {
        results.push({ i, ok: false, err: String(e).slice(0, 80) });
      }
    }
    return results;
  })()`);
  const loaded = Array.isArray(photoReqs) ? photoReqs.filter(r => r.ok).length : 0;
  check('8 张照片资源均可访问', loaded === 8, JSON.stringify(photoReqs));

  // 打开相册，检查缩略图
  const gallery = await ev(`(async () => {
    const btn = [...document.querySelectorAll('.pill-btn')].find(b => /相册管理/.test(b.innerText));
    btn?.click();
    await new Promise(r => setTimeout(r, 1200));
    const items = [...document.querySelectorAll('.gallery-item')];
    const imgs = items.map(el => el.querySelector('.gallery-thumb img')).filter(Boolean);
    return {
      totalItems: items.length,
      withImg: imgs.length,
      srcs: imgs.map(im => im.getAttribute('src')),
      // 检查是否真的解码成功
      decoded: imgs.filter(im => im.complete && im.naturalWidth > 0).length,
    };
  })()`);
  check('相册 8 张缩略图全部显示', gallery.withImg === 8, JSON.stringify({ withImg: gallery.withImg, total: gallery.totalItems }));
  check('缩略图全部成功解码', gallery.decoded === 8, `解码 ${gallery.decoded}/8`);
  check('缩略图路径正确', gallery.srcs && gallery.srcs.every(s => /photos\/photo-\d\.jpg/.test(s || '')), JSON.stringify(gallery.srcs?.slice(0, 3)));

  // 关闭相册，检查 3D 卡片是否渲染了照片（不是程序生成的插画）
  await ev(`(async () => {
    const btn = [...document.querySelectorAll('.gallery-modal .icon-btn')].find(b => b.getAttribute('aria-label') === '关闭');
    btn?.click();
    await new Promise(r => setTimeout(r, 600));
    const shapeBtn = [...document.querySelectorAll('.chip-btn')].find(x => /星云/.test(x.innerText));
    shapeBtn?.click();
    await new Promise(r => setTimeout(r, 2500));
    return true;
  })()`);

  // 截图并检查画面是否有丰富色彩（照片比程序插画色彩更复杂）
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  const shotPath = 'C:/Users/18011/ego/ui-polish-20261201/photos-test.png';
  try { fs.writeFileSync(shotPath, Buffer.from(shot.data, 'base64')); } catch {}

  const colorStats = await ev(`(async () => {
    const b64 = ${JSON.stringify(shot.data)};
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = 'data:image/png;base64,' + b64; });
    const cv = document.createElement('canvas');
    cv.width = img.width; cv.height = img.height;
    const ctx = cv.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, img.width, img.height).data;
    // 统计非灰阶彩色像素比例，照片通常比生成的插画色彩更丰富
    let colored = 0, total = 0;
    for (let i = 0; i < d.length; i += 16) {
      const r = d[i], g = d[i+1], b = d[i+2];
      const mx = Math.max(r,g,b), mn = Math.min(r,g,b);
      if (mx - mn > 40 && mx > 50) colored++;
      total++;
    }
    return { coloredRatio: +(colored/total*100).toFixed(1), sampled: total };
  })()`);
  check('3D 场景中有丰富色彩内容', (colorStats.coloredRatio ?? 0) > 5,
    JSON.stringify(colorStats));

  // 检查是否有资源加载失败
  const photoFailed = failed.filter(f => String(f.errorText || '').length > 0).length;
  check('无资源加载失败', photoFailed === 0, `${photoFailed} 个失败`);

} catch (e) {
  check('测试执行', false, String(e && e.message || e));
} finally {
  chrome.kill('SIGKILL'); await sleep(300);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}

const passed = checks.filter(c => c.pass).length;
console.log(JSON.stringify({ passed, total: checks.length, checks }, null, 2));
process.exit(passed === checks.length ? 0 : 1);

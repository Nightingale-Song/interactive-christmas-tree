/**
 * 复现「旧照片覆盖新默认」的问题。
 * 模拟：先存一份旧数据到 localStorage，再加载页面，看用的是哪一份。
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const URL_ARG = process.argv[2] || 'http://127.0.0.1:5173/';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 10150;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-stale-'));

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
let id = 0; const pending = new Map();
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { const { resolve } = pending.get(m.id); pending.delete(m.id); resolve(m.result); }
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

const KEY = 'lumiere_tree_polaroids_v1';

try {
  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.navigate', { url: URL_ARG });
  await sleep(6000);

  // 场景 A：模拟「旧版本遗留的 localStorage」——只有用户上传图，没有 imageUrl 字段
  await ev(`(() => {
    const old = [];
    for (let i = 1; i <= 8; i++) {
      old.push({
        id: 'p-' + i,
        title: '旧标题' + i,
        wish: '旧寄语' + i,
        dateLabel: 'OLD',
        artSeed: i,
        // 关键：模拟老版本存下来的用户上传图
        imageDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
      });
    }
    localStorage.setItem('${KEY}', JSON.stringify(old));
    localStorage.setItem('lumiere_tree_autostart_camera_v1', '0');
    localStorage.setItem('lumiere_tree_onboarded_v1', '1');
    return true;
  })()`);

  await send('Page.reload');
  await sleep(6500);

  // 打开相册看实际显示的是哪一份
  const result = await ev(`(async () => {
    const btn = [...document.querySelectorAll('.pill-btn')].find(b => /相册管理/.test(b.innerText));
    btn?.click();
    await new Promise(r => setTimeout(r, 1500));
    const items = [...document.querySelectorAll('.gallery-item')];
    const inputs = [...document.querySelectorAll('.gallery-input')];
    const imgs = [...document.querySelectorAll('.gallery-thumb img')];
    return {
      titles: inputs.map(i => i.value),
      imgSrcKinds: imgs.map(im => {
        const s = im.getAttribute('src') || '';
        if (s.startsWith('data:')) return 'dataURL(旧上传)';
        if (s.includes('/photos/')) return 'photos(新内置)';
        return '其他';
      }),
      hasNewBuiltin: imgs.some(im => (im.getAttribute('src') || '').includes('/photos/')),
      hasOldUpload: imgs.some(im => (im.getAttribute('src') || '').startsWith('data:')),
    };
  })()`);

  console.log('=== 模拟：localStorage 有旧数据时 ===');
  console.log(JSON.stringify(result, null, 2));

  console.log('\n=== 结论 ===');
  if (result.hasOldUpload && !result.hasNewBuiltin) {
    console.log('确认问题：旧 localStorage 完全覆盖了新的内置照片');
    console.log('新代码里的 8 张照片没有任何机会显示。');
  } else if (result.hasNewBuiltin) {
    console.log('新内置照片生效了');
  }

} catch (e) {
  console.log('ERROR:', String(e && e.message || e));
} finally {
  chrome.kill('SIGKILL'); await sleep(300);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}

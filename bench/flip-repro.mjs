/**
 * 精确复现「捏合只能翻一次」的问题。
 * 直接调用场景 API 模拟连续捏合，观察 flipTarget 与 UI 状态的变化。
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const URL_ARG = process.argv[2] || 'http://127.0.0.1:5173/';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9960;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-flip-'));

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
const send = (method, params = {}) => { const i = ++id; return new Promise(res => { pending.set(i, { resolve: res }); ws.send(JSON.stringify({ id: i, method, params })); }); };
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) return { __err: String(r.exceptionDetails.text).slice(0,300) };
  return r.result.value;
};

await send('Runtime.enable'); await send('Page.enable');
await send('Browser.grantPermissions', { origin: new URL(URL_ARG).origin, permissions: ['videoCapture'] }).catch(()=>{});
await send('Page.navigate', { url: URL_ARG });
await sleep(7000);
await ev(`(() => { localStorage.setItem('lumiere_tree_autostart_camera_v1','0'); localStorage.setItem('lumiere_tree_onboarded_v1','1'); return true; })()`);
await send('Page.reload');
await sleep(6500);

// 进星云态，让照片墙展开
await ev(`(() => { const b=[...document.querySelectorAll('.chip-btn')].find(x=>/星云/.test(x.innerText)); b?.click(); return true; })()`);
await sleep(1600);

// 点一张卡片聚焦
const focused = await ev(`(async () => {
  const cvs = document.querySelector('canvas'); const r = cvs.getBoundingClientRect();
  const pts = [[r.width*0.30,r.height*0.52],[r.width*0.42,r.height*0.55],[r.width*0.58,r.height*0.55],[r.width*0.70,r.height*0.52],[r.width*0.50,r.height*0.48]];
  for (const [x,y] of pts) {
    const el = document.elementFromPoint(x,y); if(!el) continue;
    el.dispatchEvent(new PointerEvent('pointerdown',{clientX:x,clientY:y,bubbles:true,button:0,pointerId:1}));
    el.dispatchEvent(new PointerEvent('pointerup',{clientX:x,clientY:y,bubbles:true,button:0,pointerId:1}));
    await new Promise(res=>setTimeout(res,200));
    if (document.querySelector('.polaroid-focus-hint')) return true;
  }
  return false;
})()`);
console.log('进入聚焦:', focused);

const readState = `(() => {
  const h = document.querySelector('.polaroid-focus-hint');
  return h ? h.innerText.replace(/\\s+/g,' ') : null;
})()`;

console.log('初始状态:', await ev(readState));

// 连续点「翻转 180°」按钮 4 次，观察是否能来回翻
const flipHistory = [];
for (let i = 1; i <= 4; i++) {
  await ev(`(async () => {
    const btn = [...document.querySelectorAll('.polaroid-focus-hint .mini-btn')].find(b=>/翻转/.test(b.innerText));
    btn?.click();
    await new Promise(r=>setTimeout(r,900));
    return true;
  })()`);
  const s = await ev(readState);
  flipHistory.push({ round: i, hint: s });
  console.log(`第 ${i} 次翻转后:`, s);
}

console.log('\n=== 结论 ===');
const hasFront = flipHistory.some(h => h.hint && /拍立得正面/.test(h.hint));
const hasBack = flipHistory.some(h => h.hint && /背面/.test(h.hint));
const toggles = flipHistory.length !== new Set(flipHistory.map(h => h.hint)).size;
console.log(JSON.stringify({ hasFront, hasBack, toggles, flipHistory }, null, 2));

// 额外：检查 focusedPolaroid 是否在翻转后失效（点删除/关闭看行为）
const closeWorks = await ev(`(async () => {
  const btn = [...document.querySelectorAll('.polaroid-focus-hint .mini-btn')].find(b=>/关闭/.test(b.innerText));
  btn?.click();
  await new Promise(r=>setTimeout(r,700));
  return !document.querySelector('.polaroid-focus-hint');
})()`);
console.log('关闭按钮仍可用:', closeWorks);

chrome.kill('SIGKILL');
await sleep(300);
try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}

/**
 * 用截图证明景深虚化真的产生了视觉效果，而不只是"没有报错"。
 * 做法：同一视角下，分别截「未聚焦」和「聚焦」两张图，
 * 用 CDP 读取 PNG 像素（经 canvas 解码）统计平均亮度，比较差异。
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const URL_ARG = process.argv[2] || 'http://127.0.0.1:5173/';
const SHOTDIR = 'C:/Users/18011/ego/ui-polish-20261201';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9710;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-shot-'));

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
  if (r.exceptionDetails) throw new Error(String(r.exceptionDetails.text).slice(0,300));
  return r.result.value;
};

const out = {};
try {
  await send('Runtime.enable'); await send('Page.enable');
  await send('Browser.grantPermissions', { origin: new URL(URL_ARG).origin, permissions: ['videoCapture'] }).catch(()=>{});
  await send('Page.navigate', { url: URL_ARG });
  await sleep(8000);

  // 进星云态（照片墙展开）
  await ev(`(() => { const b=[...document.querySelectorAll('.chip-btn')].find(x=>/星云/.test(x.innerText)); b?.click(); return true; })()`);
  await sleep(1600);

  // 截图 1：未聚焦
  const shot1 = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(SHOTDIR, '03-dof-before.png'), Buffer.from(shot1.data, 'base64'));

  // 计算亮度（在页面内解码 PNG）
  const bright1 = await ev(`(async () => {
    const b64 = ${JSON.stringify(shot1.data)};
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = 'data:image/png;base64,' + b64; });
    const cv = document.createElement('canvas');
    cv.width = img.width; cv.height = img.height;
    const ctx = cv.getContext('2d');
    ctx.drawImage(img, 0, 0);
    // 只采样画面中部（3D 内容区），避开顶部与底部 HUD
    const x0 = Math.floor(img.width * 0.28), y0 = Math.floor(img.height * 0.22);
    const w = Math.floor(img.width * 0.44), h = Math.floor(img.height * 0.42);
    const data = ctx.getImageData(x0, y0, w, h).data;
    let sum = 0, maxL = 0, brightPx = 0;
    for (let i = 0; i < data.length; i += 4) {
      const l = (data[i]*0.2126 + data[i+1]*0.7152 + data[i+2]*0.0722);
      sum += l; if (l > maxL) maxL = l; if (l > 25) brightPx++;
    }
    const n = data.length / 4;
    return { avg: +(sum/n).toFixed(2), max: +maxL.toFixed(1), brightRatio: +(brightPx/n*100).toFixed(2) };
  })()`);
  out.beforeFocus = bright1;

  // 进入聚焦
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
  out.enteredFocus = focused;

  // 等虚化过渡完成（指数趋近，约 1 秒到位）
  await sleep(1800);

  const shot2 = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(SHOTDIR, '04-dof-after.png'), Buffer.from(shot2.data, 'base64'));

  const bright2 = await ev(`(async () => {
    const b64 = ${JSON.stringify(shot2.data)};
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = 'data:image/png;base64,' + b64; });
    const cv = document.createElement('canvas');
    cv.width = img.width; cv.height = img.height;
    const ctx = cv.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const x0 = Math.floor(img.width * 0.28), y0 = Math.floor(img.height * 0.22);
    const w = Math.floor(img.width * 0.44), h = Math.floor(img.height * 0.42);
    const data = ctx.getImageData(x0, y0, w, h).data;
    let sum = 0, maxL = 0, brightPx = 0;
    for (let i = 0; i < data.length; i += 4) {
      const l = (data[i]*0.2126 + data[i+1]*0.7152 + data[i+2]*0.0722);
      sum += l; if (l > maxL) maxL = l; if (l > 25) brightPx++;
    }
    const n = data.length / 4;
    return { avg: +(sum/n).toFixed(2), max: +maxL.toFixed(1), brightRatio: +(brightPx/n*100).toFixed(2) };
  })()`);
  out.afterFocus = bright2;

  // 退出后应恢复
  await ev(`(async () => { window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true})); await new Promise(r=>setTimeout(r,1800)); return true; })()`);
  const shot3 = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(SHOTDIR, '05-dof-restored.png'), Buffer.from(shot3.data, 'base64'));
  const bright3 = await ev(`(async () => {
    const b64 = ${JSON.stringify(shot3.data)};
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = 'data:image/png;base64,' + b64; });
    const cv = document.createElement('canvas');
    cv.width = img.width; cv.height = img.height;
    const ctx = cv.getContext('2d'); ctx.drawImage(img, 0, 0);
    const x0 = Math.floor(img.width*0.28), y0 = Math.floor(img.height*0.22);
    const w = Math.floor(img.width*0.44), h = Math.floor(img.height*0.42);
    const data = ctx.getImageData(x0,y0,w,h).data;
    let sum = 0;
    for (let i=0;i<data.length;i+=4) sum += data[i]*0.2126+data[i+1]*0.7152+data[i+2]*0.0722;
    return { avg: +(sum/(data.length/4)).toFixed(2) };
  })()`);
  out.afterEscape = bright3;

  // 判定
  const checks = [];
  const push = (n,p,d) => checks.push({name:n,pass:!!p,detail:d});
  push('能进入聚焦', out.enteredFocus, String(out.enteredFocus));
  push('聚焦后背景变暗（avg 下降）',
    out.afterFocus.avg < out.beforeFocus.avg * 0.9,
    `before=${out.beforeFocus.avg} after=${out.afterFocus.avg}`);
  push('聚焦后亮像素显著减少（光点变暗变柔）',
    out.afterFocus.brightRatio < out.beforeFocus.brightRatio * 0.85,
    `before=${out.beforeFocus.brightRatio}% after=${out.afterFocus.brightRatio}%`);
  push('退出后亮度回升（恢复原状）',
    out.afterEscape.avg > out.afterFocus.avg * 1.05,
    `afterFocus=${out.afterFocus.avg} restored=${out.afterEscape.avg}`);

  out.checks = checks;
  out.passed = checks.filter(c=>c.pass).length;
  out.total = checks.length;
} catch (e) {
  out.error = String(e && e.message || e);
} finally {
  chrome.kill('SIGKILL'); await sleep(300);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}
console.log(JSON.stringify(out, null, 2));

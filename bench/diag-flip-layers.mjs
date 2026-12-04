/**
 * 两个层次的验证，定位「只能看背面」到底出在哪：
 *   A. 手势状态机（GestureController）：连续两次捏合能否各触发一次 justCommitted
 *   B. 视觉层：flipTarget=0 与 PI 两个状态的画面是否真的不同
 *
 * 之前的测试直接调 handleGestureOutput，绕过了 A；
 * 也没有验证 B。这两层任何一层坏了，表现都是「翻不动」。
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const URL_ARG = process.argv[2] || 'http://127.0.0.1:5173/';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 10010;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-two-'));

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

const out = {};

try {
  await send('Runtime.enable'); await send('Page.enable');
  await send('Browser.grantPermissions', { origin: new URL(URL_ARG).origin, permissions: ['videoCapture'] }).catch(()=>{});
  await send('Page.navigate', { url: URL_ARG });
  await sleep(7000);
  await ev(`(() => { localStorage.setItem('lumiere_tree_autostart_camera_v1','0'); localStorage.setItem('lumiere_tree_onboarded_v1','1'); return true; })()`);
  await send('Page.reload');
  await sleep(6000);

  // ============ A. 手势状态机测试 ============
  const fsm = await ev(`(async () => {
    const mod = await import('/src/core/gestureController.ts');
    const g = new mod.GestureController();
    const commits = [];
    const pinch = { label: 'pinch', confidence: 0.9, palmX: 0.5, palmY: 0.5, pinchDist: 0.2 };
    let t = 1000;

    // 第 1 次捏住 600ms
    for (let i = 0; i < 38; i++) {
      t += 16;
      const r = g.update(pinch, t);
      if (r.justCommitted) commits.push({ at: 'hold1', label: r.committedLabel, t });
    }
    // 松手 500ms（无手）
    for (let i = 0; i < 32; i++) {
      t += 16;
      const r = g.update(null, t);
      if (r.justCommitted) commits.push({ at: 'release', label: r.committedLabel, t });
    }
    // 第 2 次捏住 600ms
    for (let i = 0; i < 38; i++) {
      t += 16;
      const r = g.update(pinch, t);
      if (r.justCommitted) commits.push({ at: 'hold2', label: r.committedLabel, t });
    }
    // 松手再捏第三次
    for (let i = 0; i < 32; i++) { t += 16; const r = g.update(null, t); if (r.justCommitted) commits.push({ at: 'release2', label: r.committedLabel, t }); }
    for (let i = 0; i < 38; i++) {
      t += 16;
      const r = g.update(pinch, t);
      if (r.justCommitted) commits.push({ at: 'hold3', label: r.committedLabel, t });
    }

    return { commits, pinchCommitCount: commits.filter(c => c.label === 'pinch').length };
  })()`);
  out.fsm = fsm;

  // 松手时间更短的情况（用户可能很快重捏）
  const fsmFast = await ev(`(async () => {
    const mod = await import('/src/core/gestureController.ts');
    const g = new mod.GestureController();
    const commits = [];
    const pinch = { label: 'pinch', confidence: 0.9, palmX: 0.5, palmY: 0.5, pinchDist: 0.2 };
    let t = 1000;
    for (let i = 0; i < 38; i++) { t += 16; const r = g.update(pinch, t); if (r.justCommitted) commits.push({ at:'h1', label:r.committedLabel, t }); }
    // 只松 200ms
    for (let i = 0; i < 12; i++) { t += 16; const r = g.update(null, t); if (r.justCommitted) commits.push({ at:'r1', label:r.committedLabel, t }); }
    for (let i = 0; i < 38; i++) { t += 16; const r = g.update(pinch, t); if (r.justCommitted) commits.push({ at:'h2', label:r.committedLabel, t }); }
    return { commits, pinchCommitCount: commits.filter(c => c.label === 'pinch').length };
  })()`);
  out.fsmFast = fsmFast;

  // ============ B. 视觉层测试：翻面后画面是否真的变化 ============
  await ev(`(() => { const b=[...document.querySelectorAll('.chip-btn')].find(x=>/星云/.test(x.innerText)); b?.click(); return true; })()`);
  await sleep(1500);

  // 聚焦
  const focused = await ev(`(async () => {
    const cvs = document.querySelector('canvas'); const r = cvs.getBoundingClientRect();
    const pts = [[r.width*0.30,r.height*0.52],[r.width*0.42,r.height*0.55],[r.width*0.58,r.height*0.55],[r.width*0.70,r.height*0.52],[r.width*0.50,r.height*0.48]];
    for (const [x,y] of pts) {
      const el = document.elementFromPoint(x,y); if(!el) continue;
      el.dispatchEvent(new PointerEvent('pointerdown',{clientX:x,clientY:y,bubbles:true,button:0,pointerId:1}));
      el.dispatchEvent(new PointerEvent('pointerup',{clientX:x,clientY:y,bubbles:true,button:0,pointerId:1}));
      await new Promise(res=>setTimeout(res,220));
      if (document.querySelector('.polaroid-focus-hint')) return true;
    }
    return false;
  })()`);
  out.focused = focused;
  await sleep(1200);

  const shot = async (name) => {
    const s = await send('Page.captureScreenshot', { format: 'png' });
    const p = `C:/Users/18011/ego/ui-polish-20261201/${name}.png`;
    try { fs.writeFileSync(p, Buffer.from(s.data, 'base64')); } catch {}
    return s.data;
  };

  const imgFront = await shot('flip-front');
  const hintFront = await ev(`document.querySelector('.polaroid-focus-hint')?.innerText.replace(/\\s+/g,' ')`);

  // 翻到背面
  await ev(`(async () => {
    const btn = [...document.querySelectorAll('.polaroid-focus-hint .mini-btn')].find(b=>/翻转/.test(b.innerText));
    btn?.click(); await new Promise(r=>setTimeout(r,1400)); return true;
  })()`);
  const imgBack = await shot('flip-back');
  const hintBack = await ev(`document.querySelector('.polaroid-focus-hint')?.innerText.replace(/\\s+/g,' ')`);

  // 比较两张图的差异（页面内解码）
  const diff = await ev(`(async () => {
    const load = (b64) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = 'data:image/png;base64,' + b64; });
    const a = await load(${JSON.stringify(imgFront)});
    const b = await load(${JSON.stringify(imgBack)});
    if (a.width !== b.width || a.height !== b.height) return { err: 'size mismatch' };
    const cv = document.createElement('canvas');
    cv.width = a.width; cv.height = a.height;
    const ctx = cv.getContext('2d');
    ctx.drawImage(a, 0, 0);
    const da = ctx.getImageData(0, 0, a.width, a.height).data;
    ctx.clearRect(0,0,a.width,a.height);
    ctx.drawImage(b, 0, 0);
    const db = ctx.getImageData(0, 0, a.width, a.height).data;
    // 只看中部的卡片区域
    const x0 = Math.floor(a.width*0.30), y0 = Math.floor(a.height*0.25);
    const w = Math.floor(a.width*0.40), h = Math.floor(a.height*0.50);
    let sum = 0, cnt = 0, maxD = 0;
    for (let y = y0; y < y0 + h && y < a.height; y++) {
      for (let x = x0; x < x0 + w && x < a.width; x++) {
        const i = (y * a.width + x) * 4;
        const d = Math.abs(da[i]-db[i]) + Math.abs(da[i+1]-db[i+1]) + Math.abs(da[i+2]-db[i+2]);
        sum += d; cnt++; if (d > maxD) maxD = d;
      }
    }
    return { avgDiff: +(sum/cnt).toFixed(2), maxDiff: maxD, pixels: cnt };
  })()`);

  out.visual = { hintFront, hintBack, diff };

} catch (e) {
  out.error = String(e && e.message || e);
} finally {
  chrome.kill('SIGKILL'); await sleep(300);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}

console.log(JSON.stringify(out, null, 2));

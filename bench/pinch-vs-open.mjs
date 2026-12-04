/**
 * 验证「捏合被误判成 open」场景下的鲁棒性。
 *
 * 用户反馈：捏合很容易被识别成张开炸裂。
 * 这会导致两个后果，逐一验证已修复：
 *   1. 看照片时被误判 → 画面切到星云，照片被顶掉
 *   2. 误判中断了 pinchTrend → 翻面卡住
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const URL_ARG = process.argv[2] || 'http://127.0.0.1:5173/';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 10060 + Math.floor(Math.random() * 15);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-open-'));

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

const checks = [];
const check = (n, p, d) => checks.push({ name: n, pass: !!p, detail: d });

try {
  await send('Runtime.enable'); await send('Page.enable');
  await send('Browser.grantPermissions', { origin: new URL(URL_ARG).origin, permissions: ['videoCapture'] }).catch(()=>{});
  await send('Page.navigate', { url: URL_ARG });
  await sleep(7000);
  await ev(`(() => { localStorage.setItem('lumiere_tree_autostart_camera_v1','0'); localStorage.setItem('lumiere_tree_onboarded_v1','1'); return true; })()`);
  await send('Page.reload');
  await sleep(6500);

  // ===== 单元：误判不影响 pinchTrend =====
  const unit = await ev(`(async () => {
    const mod = await import('/src/core/gestureController.ts');
    const g = new mod.GestureController();
    const trends = [];
    let t = 1000;
    // 交替喂 pinch 和 open 标签，但距离持续变化 —— 模拟真实误判
    const feed = (dist, label, ms) => {
      const steps = Math.round(ms / 16);
      for (let i = 0; i < steps; i++) {
        t += 16;
        const r = g.update({ label, confidence: 0.85, palmX: 0.5, palmY: 0.5, pinchDist: dist }, t);
        if (r.pinchTrend !== 0) trends.push({ trend: r.pinchTrend, at: label, dist: +dist.toFixed(2) });
      }
    };
    feed(0.6, 'pinch', 300);
    feed(0.25, 'open', 300);   // 距离收紧，但被误判成 open
    feed(0.6, 'pinch', 300);
    feed(0.25, 'open', 300);   // 再次，仍被误判
    feed(0.6, 'open', 300);
    return { trends, minus: trends.filter(x=>x.trend===-1).length, plus: trends.filter(x=>x.trend===1).length };
  })()`);
  check('误判为 open 时仍能检测捏合方向',
    unit.minus >= 2 && unit.plus >= 2,
    JSON.stringify(unit));

  // ===== 端到端：看照片时遇到 open 误判，不应切走画面 =====
  const hook = await ev(`typeof window.__injectGesture === 'function'`);
  check('注入钩子可用', hook === true, String(hook));

  // 进星云态
  await ev(`(() => { const b=[...document.querySelectorAll('.chip-btn')].find(x=>/星云/.test(x.innerText)); b?.click(); return true; })()`);
  await sleep(1500);

  const readState = `(() => {
    const h = document.querySelector('.polaroid-focus-hint');
    const active = document.querySelector('.chip-btn.active')?.innerText.replace(/\\s+/g,'');
    return {
      focused: !!h,
      isBack: h ? /背面/.test(h.innerText) : null,
      title: h ? h.innerText.split(' · ')[0] : null,
      activeShape: active,
    };
  })()`;

  // 聚焦
  await ev(`(async () => {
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
  const s0 = await ev(readState);
  check('已聚焦且是星云态', s0.focused && /星云/.test(s0.activeShape || ''), JSON.stringify(s0));

  // 看照片时触发 open（模拟误判）—— 应被锁住，不切画面
  await ev(`(async () => { window.__injectGesture('open', true, 0, 0.9); await new Promise(r=>setTimeout(r,1400)); return true; })()`);
  const s1 = await ev(readState);
  check('看照片时 open 误判不会切走画面', s1.focused === true && /星云/.test(s1.activeShape || ''),
    JSON.stringify(s1));

  // 翻面仍应正常
  await ev(`(async () => { window.__injectGesture('pinch', false, -1, 0.25); await new Promise(r=>setTimeout(r,1200)); return true; })()`);
  const s3 = await ev(readState);
  check('锁定 open 后翻面仍正常', s3.isBack === true, JSON.stringify(s3));

  // 握拳仍应能退出聚焦（误判风险低，保留为退出方式）
  await ev(`(async () => { window.__injectGesture('fist', true, 0, 0.5); await new Promise(r=>setTimeout(r,1500)); return true; })()`);
  const s4 = await ev(readState);
  check('握拳仍能退出聚焦并切到圣树', s4.focused === false && /圣树/.test(s4.activeShape || ''),
    JSON.stringify(s4));

} catch (e) {
  check('测试执行', false, String(e && e.message || e));
} finally {
  chrome.kill('SIGKILL'); await sleep(300);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}

const passed = checks.filter(c => c.pass).length;
console.log(JSON.stringify({ passed, total: checks.length, checks }, null, 2));
process.exit(passed === checks.length ? 0 : 1);

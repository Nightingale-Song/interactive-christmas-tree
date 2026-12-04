/**
 * 验证新的「捏合方向驱动翻面」。
 *
 * 关键场景：手一直保持在画面内、保持捏合姿态，
 * 只通过捏合距离的收紧/张开来回翻面 —— 这正是真实使用时的样子。
 * 之前必须「松手再捏」才能翻，而松手间隔 <150ms 时会被状态机吞掉。
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const URL_ARG = process.argv[2] || 'http://127.0.0.1:5173/';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 10030 + Math.floor(Math.random() * 15);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-trend-'));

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

  // ============ 第一部分：纯单元验证 GestureController 的 pinchTrend ============
  const unit = await ev(`(async () => {
    const mod = await import('/src/core/gestureController.ts');
    const g = new mod.GestureController();
    const trends = [];
    let t = 1000;
    const feed = (dist, ms) => {
      const steps = Math.round(ms / 16);
      for (let i = 0; i < steps; i++) {
        t += 16;
        const r = g.update({ label: 'pinch', confidence: 0.9, palmX: 0.5, palmY: 0.5, pinchDist: dist }, t);
        if (r.pinchTrend !== 0) trends.push({ trend: r.pinchTrend, dist: +dist.toFixed(3), t });
      }
    };
    // 手一直在画面里，保持 pinch 姿态，只改距离
    feed(0.55, 400);   // 开始较松
    feed(0.25, 400);   // 捏紧 -> 应触发 -1
    feed(0.55, 400);   // 张开 -> 应触发 +1
    feed(0.25, 400);   // 再捏紧 -> 应触发 -1
    feed(0.55, 400);   // 再张开 -> 应触发 +1

    return { trends, minus: trends.filter(x=>x.trend===-1).length, plus: trends.filter(x=>x.trend===1).length };
  })()`);
  check('单元：捏合方向能反复触发（不依赖松手）',
    unit.minus >= 2 && unit.plus >= 2,
    JSON.stringify(unit));

  // ============ 第二部分：端到端 —— 用方向驱动翻面 ============
  const hook = await ev(`typeof window.__injectGesture === 'function'`);
  check('手势注入钩子可用', hook === true, String(hook));

  // 进星云态
  await ev(`(() => { const b=[...document.querySelectorAll('.chip-btn')].find(x=>/星云/.test(x.innerText)); b?.click(); return true; })()`);
  await sleep(1500);

  const readHint = `(() => {
    const h = document.querySelector('.polaroid-focus-hint');
    if (!h) return null;
    const t = h.innerText.replace(/\\s+/g,' ');
    return { title: t.split(' · ')[0], isBack: /背面/.test(t), isFront: /正面/.test(t) };
  })()`;

  // 第 1 次捏合（justCommitted）→ 进入聚焦
  await ev(`(async () => { window.__injectGesture('pinch', true, 0, 0.3); await new Promise(r=>setTimeout(r,800)); return true; })()`);
  const s0 = await ev(readHint);
  check('首次捏合进入聚焦（正面）', s0 && s0.isFront, JSON.stringify(s0));

  // 捏紧 → 翻到背面
  await ev(`(async () => { window.__injectGesture('pinch', false, -1, 0.2); await new Promise(r=>setTimeout(r,1100)); return true; })()`);
  const s1 = await ev(readHint);
  check('捏紧 → 翻面', s1 && s1.isBack, JSON.stringify(s1));

  // 张开 → 翻回正面
  await ev(`(async () => { window.__injectGesture('pinch', false, 1, 0.5); await new Promise(r=>setTimeout(r,1100)); return true; })()`);
  const s2 = await ev(readHint);
  check('张开 → 翻回正面', s2 && s2.isFront, JSON.stringify(s2));

  // 再捏紧 → 再翻到背面
  await ev(`(async () => { window.__injectGesture('pinch', false, -1, 0.2); await new Promise(r=>setTimeout(r,1100)); return true; })()`);
  const s3 = await ev(readHint);
  check('再捏紧 → 再翻到背面（可持续）', s3 && s3.isBack, JSON.stringify(s3));

  // 全程不应切换照片
  check('翻面过程中照片不变', s0 && s3 && s0.title === s3.title,
    `首次=${s0?.title} 现在=${s3?.title}`);

  // 手离开画面（trend=0）不应触发翻面
  await ev(`(async () => { window.__injectGesture('pinch', false, 0, 0.35); await new Promise(r=>setTimeout(r,700)); return true; })()`);
  const s4 = await ev(readHint);
  check('无方向信号时不误翻面', s4 && s4.isBack === s3.isBack, JSON.stringify(s4));

} catch (e) {
  check('测试执行', false, String(e && e.message || e));
} finally {
  chrome.kill('SIGKILL'); await sleep(300);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}

const passed = checks.filter(c => c.pass).length;
console.log(JSON.stringify({ passed, total: checks.length, checks }, null, 2));
process.exit(passed === checks.length ? 0 : 1);

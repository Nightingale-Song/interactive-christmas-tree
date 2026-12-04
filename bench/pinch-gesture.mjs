/**
 * 通过注入钩子驱动「真实手势回调」，验证捏合能来回翻面。
 * window.__injectGesture('pinch') 走的是与真实手势完全相同的代码路径：
 * 同一个 handleGestureOutput，同一个 focusedPolaroidRef。
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const URL_ARG = process.argv[2] || 'http://127.0.0.1:5173/';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9990 + Math.floor(Math.random() * 15);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-gpinch-'));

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

  const hookOk = await ev(`typeof window.__injectGesture === 'function'`);
  check('手势注入钩子已就绪（开发模式）', hookOk === true, String(hookOk));

  // 进星云态展开照片墙
  await ev(`(() => { const b=[...document.querySelectorAll('.chip-btn')].find(x=>/星云/.test(x.innerText)); b?.click(); return true; })()`);
  await sleep(1500);

  const readHint = `(() => {
    const h = document.querySelector('.polaroid-focus-hint');
    if (!h) return null;
    const t = h.innerText.replace(/\\s+/g,' ');
    return { title: t.split(' · ')[0], isBack: /背面/.test(t), isFront: /正面/.test(t), text: t };
  })()`;

  // 第 1 次捏合：应进入聚焦（未聚焦 -> 聚焦）
  await ev(`(async () => { window.__injectGesture('pinch'); await new Promise(r=>setTimeout(r,900)); return true; })()`);
  const s1 = await ev(readHint);
  check('第 1 次捏合进入聚焦', s1 !== null, JSON.stringify(s1));
  check('首次聚焦显示正面', s1 && s1.isFront, JSON.stringify(s1));

  /**
   * 设计变更说明：
   * 翻面已改由 pinchTrend（捏合方向）驱动，不再靠重复触发 pinch 状态。
   * 原因见 App.tsx 注释——真实捏合的松放间隔常 < 150ms，会被状态机吞掉。
   * 因此这里改为验证：已聚焦时再次触发 pinch（带方向信号）能翻面，
   * 而单纯重复 pinch（无方向）不会误切换照片。
   */
  // 无方向信号的重复 pinch：不应切换照片
  await ev(`(async () => { window.__injectGesture('pinch', true, 0, 0.3); await new Promise(r=>setTimeout(r,800)); return true; })()`);
  const s1b = await ev(readHint);
  check('重复捏合不误切换照片', s1b && s1 && s1b.title === s1.title, `${s1?.title} -> ${s1b?.title}`);

  // 带方向信号：翻到背面
  await ev(`(async () => { window.__injectGesture('pinch', false, -1, 0.2); await new Promise(r=>setTimeout(r,1000)); return true; })()`);
  const s2 = await ev(readHint);
  check('捏紧方向信号 → 翻到背面', s2 && s2.isBack, JSON.stringify(s2));

  // 反向信号：翻回正面
  await ev(`(async () => { window.__injectGesture('pinch', false, 1, 0.5); await new Promise(r=>setTimeout(r,1000)); return true; })()`);
  const s3 = await ev(readHint);
  check('张开方向信号 → 翻回正面', s3 && s3.isFront, JSON.stringify(s3));

  // 再翻一次确认可持续
  await ev(`(async () => { window.__injectGesture('pinch', false, -1, 0.2); await new Promise(r=>setTimeout(r,1000)); return true; })()`);
  const s4 = await ev(readHint);
  check('可持续来回翻面', s4 && s4.isBack, JSON.stringify(s4));

  // 同一张照片不应被切换成别的：确认 title 没变
  const sameTitle = s1 && s4 && s1.title === s4.title;
  check('翻转时不误切换照片', sameTitle, `首次=${s1?.title} 现在=${s4?.title}`);

  // 握拳应退出聚焦
  await ev(`(async () => { window.__injectGesture('fist'); await new Promise(r=>setTimeout(r,1200)); return true; })()`);
  const s5 = await ev(readHint);
  check('握拳退出聚焦', s5 === null, JSON.stringify(s5));

  // 退出后再捏合，重新聚焦且为正面
  await ev(`(async () => { window.__injectGesture('pinch'); await new Promise(r=>setTimeout(r,900)); return true; })()`);
  const s6 = await ev(readHint);
  check('退出后再捏合重新聚焦且为正面', s6 !== null && s6.isFront, JSON.stringify(s6));

} catch (e) {
  check('测试执行', false, String(e && e.message || e));
} finally {
  chrome.kill('SIGKILL'); await sleep(300);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}

const passed = checks.filter(c => c.pass).length;
console.log(JSON.stringify({ passed, total: checks.length, checks }, null, 2));
process.exit(passed === checks.length ? 0 : 1);

/**
 * 性能退化归因：在同一个页面上逐项关闭新引入的重开销特性，
 * 比较帧间隔分布，定位到底是哪一项拉低帧率。
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const URL_ARG = process.argv[2] || 'http://127.0.0.1:5173/';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9350 + Math.floor(Math.random() * 40);
const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-perf-'));

const chrome = spawn(CHROME, [
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${userDir}`,
  '--headless=new', '--no-first-run', '--no-default-browser-check',
  '--use-fake-device-for-media-stream',
  '--window-size=1600,900',
], { stdio: 'ignore' });

async function waitDevtools() {
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) return await r.json(); } catch {}
    await sleep(150);
  }
  throw new Error('devtools not ready');
}
function makeClient(wsUrl) {
  const ws = new WebSocket(wsUrl); let id = 0; const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result); }
  });
  const ready = new Promise((res, rej) => { ws.addEventListener('open', () => res()); ws.addEventListener('error', () => rej(new Error('ws err'))); });
  return { ready, send(method, params = {}) { const myId = ++id; return new Promise((resolve, reject) => { pending.set(myId, { resolve, reject }); ws.send(JSON.stringify({ id: myId, method, params })); }); }, close() { ws.close(); } };
}

const MEASURE = `
(async () => {
  await new Promise(r => { window.__perf = { gaps: [], last: performance.now() };
    const loop = () => { const n = performance.now(); window.__perf.gaps.push(n - window.__perf.last); window.__perf.last = n;
      if (window.__perf.gaps.length > 4000) window.__perf.gaps.shift(); requestAnimationFrame(loop); };
    requestAnimationFrame(loop); r(); });
  await new Promise(r => setTimeout(r, 4000));
  const d = window.__perf.gaps.slice().filter(g => g > 0 && g < 1000).sort((a,b)=>a-b);
  const p = (q) => d.length ? +d[Math.floor(d.length*q)].toFixed(2) : null;
  return { n: d.length, p50: p(.5), p95: p(.95), p99: p(.99), max: d.length?+d[d.length-1].toFixed(2):null, avg: d.length?+(d.reduce((a,b)=>a+b,0)/d.length).toFixed(2):null };
})()`;

const out = { url: URL_ARG, scenarios: {} };

async function run(client, label, setupJS) {
  if (setupJS) {
    const r = await client.send('Runtime.evaluate', { expression: setupJS, returnByValue: true });
    if (r.exceptionDetails) out.scenarios[label] = { setupError: String(r.exceptionDetails.text).slice(0,150) };
  }
  await sleep(600);
  const m = await client.send('Runtime.evaluate', { expression: MEASURE, returnByValue: true, awaitPromise: true });
  out.scenarios[label] = m.result.value;
}

try {
  await waitDevtools();
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = targets.find(t => t.type === 'page');
  const c = makeClient(page.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable'); await c.send('Page.enable');
  await c.send('Browser.grantPermissions', { origin: new URL(URL_ARG).origin, permissions: ['videoCapture'] }).catch(()=>{});
  await c.send('Page.navigate', { url: URL_ARG });
  await sleep(8000);

  // 基线：当前完整状态
  await run(c, 'baseline_full', null);

  // 关掉所有 backdrop-filter
  await run(c, 'no_backdrop_filter', `
    (() => {
      const s = document.createElement('style');
      s.id = 'perf-nobackdrop';
      s.textContent = '*{backdrop-filter:none !important;-webkit-backdrop-filter:none !important;}';
      document.head.appendChild(s); return true;
    })()`);

  // 关掉玻璃卡片的 ::before 渐变描边
  await run(c, 'no_before_glow', `
    (() => {
      const s = document.createElement('style');
      s.textContent = '.glass-card::before{display:none !important;}';
      document.head.appendChild(s); return true;
    })()`);

  // 恢复后仅关字号/字体（模拟无 Google Fonts）
  await run(c, 'no_fonts', `
    (() => {
      document.getElementById('perf-nobackdrop')?.remove();
      const s = document.createElement('style');
      s.textContent = '*{font-family:system-ui !important;}';
      document.head.appendChild(s);
      return !!navigator.serviceWorker;
    })()`);

  c.close();
} catch (e) { out.error = String(e && e.message || e); }
finally { chrome.kill('SIGKILL'); await sleep(300); try { fs.rmSync(userDir, { recursive: true, force: true }); } catch {} }
console.log(JSON.stringify(out, null, 2));

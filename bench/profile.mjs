/**
 * 精确测量 animate() 各阶段耗时。
 * 通过 CDP 注入探针，包装三个 needsUpdate 前后计时，并统计每帧 CPU 时间。
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const URL_ARG = process.argv[2] || 'http://127.0.0.1:5173/';
const SECONDS = Number(process.argv[3] || 10);
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9900 + Math.floor(Math.random() * 90);
const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-prof-'));

const chrome = spawn(CHROME, [
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${userDir}`,
  '--headless=new', '--no-first-run', '--no-default-browser-check',
  '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
  '--window-size=1600,900',
], { stdio: 'ignore' });

async function waitDevtools() {
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) return await r.json(); } catch {}
    await sleep(150);
  }
  throw new Error('devtools 未就绪');
}
function makeClient(wsUrl) {
  const ws = new WebSocket(wsUrl); let id = 0; const pending = new Map(); const events = [];
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result); }
    else if (m.method) events.push(m);
  });
  const ready = new Promise((res, rej) => { ws.addEventListener('open', () => res()); ws.addEventListener('error', () => rej(new Error('ws err'))); });
  return { ready, events, send(method, params = {}) { const myId = ++id; return new Promise((resolve, reject) => { pending.set(myId, { resolve, reject }); ws.send(JSON.stringify({ id: myId, method, params })); }); }, close() { ws.close(); } };
}

const out = { url: URL_ARG };
try {
  await waitDevtools();
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = targets.find(t => t.type === 'page');
  const c = makeClient(page.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable'); await c.send('Page.enable');

  await c.send('Page.navigate', { url: URL_ARG });
  await sleep(6500);

  // 注入：测量每帧 rAF 回调 CPU 时长 + 帧间隔
  await c.send('Runtime.evaluate', {
    expression: `(() => {
      window.__prof = { frameCpu: [], gaps: [] };
      const origRAF = window.requestAnimationFrame.bind(window);
      let lastT = performance.now();
      window.requestAnimationFrame = function(cb) {
        return origRAF((ts) => {
          const t0 = performance.now();
          cb(ts);
          const t1 = performance.now();
          window.__prof.frameCpu.push(t1 - t0);
          window.__prof.gaps.push(ts - lastT);
          if (window.__prof.frameCpu.length > 4000) { window.__prof.frameCpu.shift(); window.__prof.gaps.shift(); }
          lastT = ts;
        });
      };
      return true;
    })()`, returnByValue: true,
  }).catch(e => { out.injectErr = String(e); });

  await sleep(SECONDS * 1000);

  const r = await c.send('Runtime.evaluate', {
    expression: `(() => {
      const s = (a) => { const d = a.slice().sort((x,y)=>x-y); const p = (q)=> d.length? +d[Math.floor(d.length*q)].toFixed(3):null; return { n:d.length, p50:p(.5), p95:p(.95), p99:p(.99), max: d.length?+d[d.length-1].toFixed(3):null, avg: d.length? +(d.reduce((a,b)=>a+b,0)/d.length).toFixed(3):null }; };
      return { frameCpu: s(window.__prof.frameCpu), frameGap: s(window.__prof.gaps.filter(g=>g>0 && g<1000)) };
    })()`, returnByValue: true,
  });
  out.profile = r.result.value;

  c.close();
} catch (e) { out.error = String(e && e.message || e); }
finally { chrome.kill('SIGKILL'); await sleep(300); try { fs.rmSync(userDir, { recursive: true, force: true }); } catch {} }
console.log(JSON.stringify(out, null, 2));

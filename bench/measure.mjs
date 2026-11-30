/**
 * 用真实 Chrome (CDP) 测帧率与主线程耗时。
 * 用法: node bench/measure.mjs <url> <秒数> <输出json>
 * 不依赖 puppeteer / playwright，直接用 Chrome DevTools Protocol。
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const URL_ARG = process.argv[2] || 'http://127.0.0.1:5173/';
const SECONDS = Number(process.argv[3] || 12);
const OUT = process.argv[4] || '';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9333 + Math.floor(Math.random() * 500);
const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-bench-'));

const chrome = spawn(CHROME, [
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${userDir}`,
  '--headless=new',
  '--disable-gpu-sandbox',
  '--no-first-run',
  '--no-default-browser-check',
  '--use-fake-ui-for-media-stream',
  '--use-fake-device-for-media-stream',
  '--window-size=1600,900',
  '--enable-precise-memory-info',
], { stdio: 'ignore' });

async function waitForDevtools() {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (r.ok) return await r.json();
    } catch { /* not up yet */ }
    await sleep(150);
  }
  throw new Error('Chrome devtools 未就绪');
}

function makeClient(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const events = [];
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
    } else if (msg.method) {
      events.push(msg);
    }
  });
  const ready = new Promise((res, rej) => {
    ws.addEventListener('open', () => res());
    ws.addEventListener('error', (e) => rej(new Error('ws error')));
  });
  return {
    ready,
    events,
    send(method, params = {}) {
      const myId = ++id;
      return new Promise((resolve, reject) => {
        pending.set(myId, { resolve, reject });
        ws.send(JSON.stringify({ id: myId, method, params }));
      });
    },
    close() { ws.close(); },
  };
}

const result = {
  url: URL_ARG,
  seconds: SECONDS,
  ok: false,
  error: null,
  fps: null,
  longTasks: [],
  console: [],
  metrics: null,
};

try {
  const ver = await waitForDevtools();
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = targets.find((t) => t.type === 'page');
  const client = makeClient(page.webSocketDebuggerUrl);
  await client.ready;

  await client.send('Runtime.enable');
  await client.send('Log.enable');
  await client.send('Performance.enable');
  await client.send('Page.enable');

  // 收集控制台错误
  await client.send('Runtime.addBinding', { name: '__benchLog' }).catch(() => {});

  client.events.length = 0;

  await client.send('Page.navigate', { url: URL_ARG });
  await sleep(6000); // 等 WebGL / 资源就绪

  // 注入帧率探针 + longtask 观察
  const probe = `
    (() => {
      window.__bench = { frames: 0, longTasks: [], start: performance.now(), deltas: [] };
      let last = performance.now();
      const loop = () => {
        const now = performance.now();
        window.__bench.frames++;
        window.__bench.deltas.push(now - last);
        if (window.__bench.deltas.length > 2000) window.__bench.deltas.shift();
        last = now;
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
      try {
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) {
            window.__bench.longTasks.push({ dur: Math.round(e.duration), start: Math.round(e.startTime) });
          }
        }).observe({ entryTypes: ['longtask'] });
      } catch (e) {}
      return true;
    })()
  `;
  await client.send('Runtime.evaluate', { expression: probe, returnByValue: true });

  await sleep(SECONDS * 1000);

  const read = await client.send('Runtime.evaluate', {
    expression: `(() => {
      const b = window.__bench;
      const elapsed = (performance.now() - b.start) / 1000;
      const d = b.deltas.slice().sort((a,b)=>a-b);
      const pct = (p) => d.length ? d[Math.floor(d.length * p)] : null;
      return {
        fpsAvg: +(b.frames / elapsed).toFixed(1),
        frames: b.frames,
        elapsed: +elapsed.toFixed(2),
        frameMs: {
          p50: pct(0.50) ? +pct(0.50).toFixed(2) : null,
          p95: pct(0.95) ? +pct(0.95).toFixed(2) : null,
          p99: pct(0.99) ? +pct(0.99).toFixed(2) : null,
          max: d.length ? +d[d.length-1].toFixed(2) : null,
        },
        longTaskCount: b.longTasks.length,
        longTaskTotalMs: b.longTasks.reduce((s,e)=>s+e.dur,0),
        longTaskMaxMs: b.longTasks.reduce((m,e)=>Math.max(m,e.dur),0),
        domNodes: document.querySelectorAll('*').length,
        canvases: document.querySelectorAll('canvas').length,
      };
    })()`,
    returnByValue: true,
  });
  result.fps = read.result.value;

  // 采集控制台错误
  const errs = client.events
    .filter((e) => e.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(e.params.type))
    .map((e) => ({
      type: e.params.type,
      text: (e.params.args || []).map((a) => a.value ?? a.description ?? a.type).join(' ').slice(0, 300),
    }));
  const exLogs = client.events
    .filter((e) => e.method === 'Log.entryAdded')
    .map((e) => ({ level: e.params.entry.level, text: String(e.params.entry.text).slice(0, 300) }));
  result.console = [...errs, ...exLogs].slice(0, 40);

  const perf = await client.send('Performance.getMetrics');
  const pick = {};
  for (const m of perf.metrics) {
    if (['JSHeapUsedSize','Nodes','Documents','LayoutCount','RecalcStyleCount','TaskDuration','ScriptDuration'].includes(m.name)) {
      pick[m.name] = +m.value.toFixed(3);
    }
  }
  result.metrics = pick;
  result.ok = true;

  client.close();
} catch (e) {
  result.error = String(e && e.message || e);
} finally {
  chrome.kill('SIGKILL');
  await sleep(400);
  try { fs.rmSync(userDir, { recursive: true, force: true }); } catch {}
}

const txt = JSON.stringify(result, null, 2);
console.log(txt);
if (OUT) fs.writeFileSync(OUT, txt, 'utf8');

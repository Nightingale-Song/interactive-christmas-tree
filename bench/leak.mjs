/**
 * 显存/内存泄漏检测：反复切换主题，对比前后 WebGL 资源计数与堆内存。
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const URL_ARG = process.argv[2] || 'http://127.0.0.1:5173/';
const ROUNDS = Number(process.argv[3] || 10);
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9500 + Math.floor(Math.random() * 90);
const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-leak-'));

const chrome = spawn(CHROME, [
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${userDir}`,
  '--headless=new', '--no-first-run', '--no-default-browser-check',
  '--js-flags=--expose-gc',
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
  const ws = new WebSocket(wsUrl); let id = 0; const pending = new Map(); const events = [];
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result); }
    else if (m.method) events.push(m);
  });
  const ready = new Promise((res, rej) => { ws.addEventListener('open', () => res()); ws.addEventListener('error', () => rej(new Error('ws err'))); });
  return { ready, events, send(method, params = {}) { const myId = ++id; return new Promise((resolve, reject) => { pending.set(myId, { resolve, reject }); ws.send(JSON.stringify({ id: myId, method, params })); }); }, close() { ws.close(); } };
}

const out = { url: URL_ARG, rounds: ROUNDS };
try {
  await waitDevtools();
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = targets.find(t => t.type === 'page');
  const c = makeClient(page.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable'); await c.send('Page.enable');
  await c.send('HeapProfiler.enable').catch(()=>{});

  await c.send('Page.navigate', { url: URL_ARG });
  await sleep(7000);

  const evalJS = async (expr) => {
    const r = await c.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0,400));
    return r.result.value;
  };

  // 通过 __THREE_DEVTOOLS__ 或场景内省拿不到 renderer，改用 WebGL 资源统计
  // three.js 的 renderer.info 未暴露到 window，改用堆内存 + GPU 纹理数的代理指标：
  // 统计 CanvasTexture 创建数量（hook 之）。
  await evalJS(`(() => {
    window.__texCount = 0;
    window.__texDisposed = 0;
    const P = Object.getPrototypeOf(document.createElement('canvas'));
    // 直接 hook CanvasTexture 的构造不好做，改为记录 canvas 元素创建
    const orig = document.createElement.bind(document);
    document.createElement = function(tag, ...rest) {
      const el = orig(tag, ...rest);
      if (String(tag).toLowerCase() === 'canvas') window.__texCount++;
      return el;
    };
    return true;
  })()`);

  const before = await evalJS(`({ heap: performance.memory ? performance.memory.usedJSHeapSize : null, canvasCreated: window.__texCount })`);

  // 反复切换主题
  const loopResult = await evalJS(`(async () => {
    const rows = () => [...document.querySelectorAll('.theme-row')];
    if (rows().length < 4) return { err: 'theme rows missing' };
    for (let r = 0; r < ${ROUNDS}; r++) {
      rows()[r % 4].click();
      await new Promise(res => setTimeout(res, 450));
    }
    return { ok: true, done: ${ROUNDS} };
  })()`);
  out.loop = loopResult;

  await sleep(1500);
  if (typeof globalThis.gc === 'function') { await evalJS('(typeof gc === "function" ? (gc(), true) : false)').catch(()=>{}); }
  await c.send('HeapProfiler.collectGarbage').catch(()=>{});
  await sleep(700);

  const after = await evalJS(`({ heap: performance.memory ? performance.memory.usedJSHeapSize : null, canvasCreated: window.__texCount })`);

  out.memory = {
    beforeHeapMB: before.heap ? +(before.heap/1048576).toFixed(2) : null,
    afterHeapMB: after.heap ? +(after.heap/1048576).toFixed(2) : null,
    heapGrowthMB: (before.heap && after.heap) ? +((after.heap - before.heap)/1048576).toFixed(2) : null,
    canvasCreatedDuringRun: after.canvasCreated - before.canvasCreated,
    note: 'canvasCreated 每次主题切换应约为 16（8 前 + 8 后），这是重建行为的固有成本；关键是纹理是否被释放',
  };

  // 参数指标：TaskDuration 增量说明主线程是否被拖垮
  await c.send('Performance.enable').catch(()=>{});
  const perf = await c.send('Performance.getMetrics').catch(()=>null);
  if (perf) {
    const m = {};
    for (const x of perf.metrics) if (['JSHeapUsedSize','Nodes','TaskDuration','ScriptDuration'].includes(x.name)) m[x.name] = +x.value.toFixed(2);
    out.perfAfter = m;
  }

  c.close();
} catch (e) { out.error = String(e && e.message || e); }
finally { chrome.kill('SIGKILL'); await sleep(300); try { fs.rmSync(userDir, { recursive: true, force: true }); } catch {} }
console.log(JSON.stringify(out, null, 2));

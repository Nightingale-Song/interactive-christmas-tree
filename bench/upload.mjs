/**
 * 对比测量：在页面内直接拦截 BufferAttribute 的上传次数与字节数。
 * 通过 hook WebGL 的 bufferSubData / bufferData 统计每帧上传量。
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const URL_ARG = process.argv[2] || 'http://127.0.0.1:5173/';
const SECONDS = Number(process.argv[3] || 8);
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9800 + Math.floor(Math.random() * 90);
const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-upload-'));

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

const out = { url: URL_ARG, seconds: SECONDS };
try {
  await waitDevtools();
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = targets.find(t => t.type === 'page');
  const c = makeClient(page.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable'); await c.send('Page.enable'); await c.send('Profiler.enable');

  // 在页面加载前注入 hook（新文档)
  await c.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      (() => {
        window.__gl = { bufferSubData: 0, bufferData: 0, bytesUploaded: 0, frames: 0, calls: 0 };
        const origGetContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function(type, ...rest) {
          const ctx = origGetContext.call(this, type, ...rest);
          if (ctx && /webgl/.test(type) && !ctx.__patched) {
            ctx.__patched = true;
            const wrap = (name, bytesFn) => {
              const orig = ctx[name].bind(ctx);
              ctx[name] = function(...args) {
                window.__gl[name]++;
                window.__gl.calls++;
                const b = bytesFn(args);
                if (b) window.__gl.bytesUploaded += b;
                return orig(...args);
              };
            };
            wrap('bufferSubData', (args) => (args[2] && args[2].byteLength) || 0);
            wrap('bufferData', (args) => {
              const d = args[1];
              if (typeof d === 'number') return d;
              return (d && d.byteLength) || 0;
            });
            const origRAFC = window.requestAnimationFrame.bind(window);
            window.requestAnimationFrame = function(cb) {
              return origRAFC((t) => { window.__gl.frames++; return cb(t); });
            };
          }
          return ctx;
        };
      })();
    `,
  });

  await c.send('Page.navigate', { url: URL_ARG });
  await sleep(6500);

  await c.send('Runtime.evaluate', { expression: `window.__gl.bufferSubData=0; window.__gl.bufferData=0; window.__gl.bytesUploaded=0; window.__gl.calls=0; window.__gl.frames=0;` });
  await sleep(SECONDS * 1000);

  const r = await c.send('Runtime.evaluate', {
    expression: `(() => {
      const g = window.__gl;
      return {
        framesInWindow: g.frames,
        bufferSubDataCalls: g.bufferSubData,
        bufferDataCalls: g.bufferData,
        totalUPloadMB: +(g.bytesUploaded / 1048576).toFixed(2),
        perFrameSubDataCalls: g.frames ? +(g.bufferSubData / g.frames).toFixed(2) : null,
        perFrameKB: g.frames ? +((g.bytesUploaded / 1024) / g.frames).toFixed(1) : null,
        allGLCalls: g.calls,
      };
    })()`, returnByValue: true,
  });
  out.uploadStats = r.result.value;

  c.close();
} catch (e) { out.error = String(e && e.message || e); }
finally { chrome.kill('SIGKILL'); await sleep(300); try { fs.rmSync(userDir, { recursive: true, force: true }); } catch {} }
console.log(JSON.stringify(out, null, 2));

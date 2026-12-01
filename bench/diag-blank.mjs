/**
 * 诊断「点击空白处退出聚焦」为何失效。
 * 打印候选坐标上 elementFromPoint 的结果，确认是否被 HUD 遮挡。
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const URL_ARG = 'http://127.0.0.1:5173/';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9620;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-diag2-'));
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

await send('Runtime.enable'); await send('Page.enable');
await send('Browser.grantPermissions', { origin: 'http://127.0.0.1:5173', permissions: ['videoCapture'] }).catch(()=>{});
await send('Page.navigate', { url: URL_ARG });
await sleep(8000);

const r = await send('Runtime.evaluate', {
  expression: `(() => {
    const cvs = [...document.querySelectorAll('canvas')][0];
    const rect = cvs.getBoundingClientRect();
    const probe = (fx, fy) => {
      const x = rect.width * fx, y = rect.height * fy;
      const el = document.elementFromPoint(x, y);
      return {
        at: [Math.round(x), Math.round(y)],
        tag: el ? el.tagName : null,
        cls: el ? (el.className || '').toString().slice(0, 40) : null,
        isCanvas: el === cvs,
      };
    };
    const points = [
      [0.06, 0.10], [0.50, 0.06], [0.94, 0.10],
      [0.50, 0.94], [0.10, 0.90], [0.90, 0.90],
      [0.50, 0.50], [0.25, 0.35], [0.75, 0.35],
    ];
    const canvasRect = [Math.round(rect.x), Math.round(rect.y), Math.round(rect.width), Math.round(rect.height)];
    const hudLayers = [...document.querySelectorAll('.hud-layer, .glass-card, .bottom-dock, .left-panel, .top-bar')]
      .map(e => ({ cls: (e.className||'').toString().slice(0,30), pe: getComputedStyle(e).pointerEvents }));
    return { canvasRect, probes: points.map(([a,b]) => probe(a,b)), hudLayers };
  })()`, returnByValue: true,
});
console.log(JSON.stringify(r.result.value, null, 2));

chrome.kill('SIGKILL');
await sleep(300);
try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}

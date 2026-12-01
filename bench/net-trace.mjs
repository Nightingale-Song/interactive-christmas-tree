/**
 * 定位首屏 25 秒的真正原因。
 * 打印所有网络请求的耗时与状态，找出卡住的那一个。
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const URL_ARG = process.argv[2] || 'http://127.0.0.1:5173/';
const BLOCK = process.argv[3] === 'block';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9860;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-net-'));

const chrome = spawn(CHROME, [
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${dir}`,
  '--headless=new', '--no-first-run', '--no-default-browser-check',
  '--window-size=1600,900',
], { stdio: 'ignore' });

for (let i = 0; i < 120; i++) {
  try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) break; } catch {}
  await sleep(150);
}
const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const page = targets.find(t => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pending = new Map();
const reqs = new Map(); const finished = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { const { resolve } = pending.get(m.id); pending.delete(m.id); resolve(m.result); return; }
  if (m.method === 'Network.requestWillBeSent') {
    reqs.set(m.params.requestId, { url: m.params.request.url, start: m.params.timestamp, type: m.params.type });
  }
  if (m.method === 'Network.responseReceived') {
    const r = reqs.get(m.params.requestId);
    if (r) { r.status = m.params.response.status; r.endT = m.params.timestamp; }
  }
  if (m.method === 'Network.loadingFinished') {
    const r = reqs.get(m.params.requestId);
    if (r) { r.finishedT = m.params.timestamp; finished.push(r); }
  }
  if (m.method === 'Network.loadingFailed') {
    const r = reqs.get(m.params.requestId);
    if (r) { r.failed = m.params.errorText; finished.push(r); }
  }
});
await new Promise(res => ws.addEventListener('open', res));
const send = (method, params = {}) => { const i = ++id; return new Promise(res => { pending.set(i, { resolve: res }); ws.send(JSON.stringify({ id: i, method, params })); }); };

await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
if (BLOCK) {
  await send('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*', '*googleapis*', '*gstatic*'] });
}

const t0 = Date.now();
await send('Page.navigate', { url: URL_ARG });

let mountedAt = null;
for (let i = 0; i < 200; i++) {
  await sleep(150);
  const r = await send('Runtime.evaluate', {
    expression: `!!document.querySelector('.app-shell') && document.querySelectorAll('canvas').length > 0`,
    returnByValue: true,
  });
  if (r.result?.value === true) { mountedAt = Date.now() - t0; break; }
}

// 打印所有请求
const list = [...reqs.values()].map(r => ({
  url: r.url.replace(/^http:\/\/127\.0\.0\.1:5173/, ''),
  type: r.type,
  status: r.status,
  durMs: r.finishedT && r.start ? Math.round((r.finishedT - r.start) * 1000) : null,
  failed: r.failed,
})).sort((a, b) => (b.durMs || 0) - (a.durMs || 0));

console.log(JSON.stringify({
  blocked: BLOCK,
  mountedAt,
  totalRequests: list.length,
  slowest: list.slice(0, 15),
  failedReqs: list.filter(r => r.failed).slice(0, 10),
}, null, 2));

chrome.kill('SIGKILL');
await sleep(300);
try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}

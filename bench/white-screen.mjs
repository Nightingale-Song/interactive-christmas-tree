/**
 * 线上白屏深度诊断：捕获 JS 加载与执行全过程。
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const URL_ARG = process.argv[2] || 'https://nightingale-song.github.io/interactive-christmas-tree/';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9770;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-white-'));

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
const events = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { const { resolve } = pending.get(m.id); pending.delete(m.id); resolve(m.result); }
  else if (m.method) events.push(m);
});
await new Promise(res => ws.addEventListener('open', res));
const send = (method, params = {}) => { const i = ++id; return new Promise(res => { pending.set(i, { resolve: res }); ws.send(JSON.stringify({ id: i, method, params })); }); };

await send('Runtime.enable');
await send('Log.enable');
await send('Network.enable');
await send('Page.enable');
await send('Page.navigate', { url: URL_ARG });

// 等更久
await sleep(14000);

const state = await send('Runtime.evaluate', {
  expression: `(() => {
    const root = document.getElementById('root');
    return {
      readyState: document.readyState,
      rootChildren: root ? root.children.length : -1,
      rootHTMLLen: root ? root.innerHTML.length : -1,
      canvases: document.querySelectorAll('canvas').length,
      splashExists: !!document.getElementById('boot-splash'),
      splashClass: document.getElementById('boot-splash')?.className,
      scripts: [...document.querySelectorAll('script')].map(s => ({ src: s.src ? s.src.split('/').pop() : '(inline)', type: s.type })),
      links: [...document.querySelectorAll('link[rel=stylesheet]')].map(l => l.href.split('/').pop()),
      appShell: !!document.querySelector('.app-shell'),
    };
  })()`, returnByValue: true,
});

const failedRequests = events
  .filter(e => e.method === 'Network.loadingFailed')
  .map(e => ({ id: e.params.requestId, err: e.params.errorText, blocked: e.params.blockedReason }))
  .slice(0, 20);

const consoleErrors = events
  .filter(e => e.method === 'Runtime.consoleAPICalled' && (e.params.type === 'error' || e.params.type === 'warning'))
  .map(e => (e.params.args || []).map(a => a.value ?? a.description ?? a.type).join(' ').slice(0, 400))
  .slice(0, 20);

const exceptions = events
  .filter(e => e.method === 'Runtime.exceptionThrown')
  .map(e => {
    const d = e.params.exceptionDetails;
    return {
      text: String(d.text).slice(0, 200),
      desc: d.exception ? String(d.exception.description || '').slice(0, 500) : null,
      url: d.url,
      line: d.lineNumber,
    };
  })
  .slice(0, 10);

const logEntries = events
  .filter(e => e.method === 'Log.entryAdded')
  .map(e => ({ level: e.params.entry.level, text: String(e.params.entry.text).slice(0, 400), url: e.params.entry.url }))
  .slice(0, 20);

console.log(JSON.stringify({ state: state.result.value, failedRequests, consoleErrors, exceptions, logEntries }, null, 2));

chrome.kill('SIGKILL');
await sleep(300);
try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}

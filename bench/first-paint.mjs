/**
 * 量化首屏时间：从导航开始到 .app-shell 出现的耗时。
 * 对比本地与线上，确认 Google Fonts 是否拖慢首屏。
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

async function measure(url, port) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-t2s-'));
  const chrome = spawn(CHROME, [
    `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`,
    '--headless=new', '--no-first-run', '--no-default-browser-check',
    '--window-size=1600,900',
  ], { stdio: 'ignore' });

  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json/version`); if (r.ok) break; } catch {}
    await sleep(150);
  }
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const { resolve } = pending.get(m.id); pending.delete(m.id); resolve(m.result); }
  });
  await new Promise(res => ws.addEventListener('open', res));
  const send = (method, params = {}) => { const i = ++id; return new Promise(res => { pending.set(i, { resolve: res }); ws.send(JSON.stringify({ id: i, method, params })); }); };

  await send('Page.enable');
  await send('Runtime.enable');
  const t0 = Date.now();
  await send('Page.navigate', { url });

  let mountedAt = null;
  for (let i = 0; i < 100; i++) {
    await sleep(200);
    const r = await send('Runtime.evaluate', {
      expression: `!!document.querySelector('.app-shell') && document.querySelectorAll('canvas').length > 0`,
      returnByValue: true,
    });
    if (r.result?.value === true) { mountedAt = Date.now() - t0; break; }
  }

  chrome.kill('SIGKILL');
  await sleep(300);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  return { url, mountedAt, note: mountedAt === null ? '10 秒内未挂载' : 'ok' };
}

const local = await measure('http://127.0.0.1:5173/', 9800);
const online = await measure('https://nightingale-song.github.io/interactive-christmas-tree/', 9820);
console.log(JSON.stringify({ local, online }, null, 2));

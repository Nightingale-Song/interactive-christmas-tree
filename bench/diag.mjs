/**
 * 诊断页面是否真的挂载、WebGL 是否可用。
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const URL_ARG = process.argv[2] || 'http://127.0.0.1:5173/';
const HEADLESS = process.argv[3] !== 'headed';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9700 + Math.floor(Math.random() * 200);
const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-diag-'));

const args = [
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${userDir}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--use-fake-ui-for-media-stream',
  '--use-fake-device-for-media-stream',
  '--window-size=1600,900',
];
if (HEADLESS) args.push('--headless=new');
// headless 下开启 SwiftShader 软渲染, 否则 WebGL 不可用
else args.push('--start-maximized');

const chrome = spawn(CHROME, args, { stdio: 'ignore' });

async function waitForDevtools() {
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (r.ok) return await r.json();
    } catch {}
    await sleep(150);
  }
  throw new Error('devtools 未就绪');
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
    } else if (msg.method) events.push(msg);
  });
  const ready = new Promise((res, rej) => {
    ws.addEventListener('open', () => res());
    ws.addEventListener('error', () => rej(new Error('ws error')));
  });
  return {
    ready, events,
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

const out = { headless: HEADLESS, url: URL_ARG };
try {
  await waitForDevtools();
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = targets.find((t) => t.type === 'page');
  const c = makeClient(page.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable');
  await c.send('Log.enable');
  await c.send('Page.enable');
  c.events.length = 0;

  await c.send('Page.navigate', { url: URL_ARG });
  await sleep(7000);

  const r = await c.send('Runtime.evaluate', {
    expression: `(() => {
      const gl = (() => {
        try {
          const cv = document.createElement('canvas');
          const g = cv.getContext('webgl2') || cv.getContext('webgl');
          if (!g) return { ok:false };
          const dbg = g.getExtension('WEBGL_debug_renderer_info');
          return { ok:true, renderer: dbg ? g.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'n/a', ver: g.getParameter(g.VERSION) };
        } catch(e) { return { ok:false, err:String(e) }; }
      })();
      const root = document.getElementById('root');
      return {
        webgl: gl,
        title: document.title,
        rootChildCount: root ? root.children.length : -1,
        rootHTMLLen: root ? root.innerHTML.length : -1,
        canvasCount: document.querySelectorAll('canvas').length,
        canvasSizes: [...document.querySelectorAll('canvas')].map(c=>({w:c.width,h:c.height,cls:c.className})),
        bodyClass: document.body.className,
        appShell: !!document.querySelector('.app-shell'),
        hud: !!document.querySelector('.hud-layer'),
        firstText: (root ? root.innerText : '').slice(0,200),
      };
    })()`,
    returnByValue: true,
  });
  out.page = r.result.value;

  out.console = c.events
    .filter((e) => e.method === 'Runtime.consoleAPICalled')
    .map((e) => ({ t: e.params.type, v: (e.params.args||[]).map(a=>a.value??a.description??a.type).join(' ').slice(0,400) }))
    .slice(0, 30);
  out.exceptions = c.events
    .filter((e) => e.method === 'Runtime.exceptionThrown')
    .map((e) => String(e.params.exceptionDetails.text + ' ' + (e.params.exceptionDetails.exception?.description || '')).slice(0,500))
    .slice(0, 15);
  out.logs = c.events
    .filter((e) => e.method === 'Log.entryAdded')
    .map((e) => ({ lvl: e.params.entry.level, txt: String(e.params.entry.text).slice(0,300) }))
    .slice(0, 20);

  c.close();
} catch (e) {
  out.error = String(e && e.message || e);
} finally {
  chrome.kill('SIGKILL');
  await sleep(300);
  try { fs.rmSync(userDir, { recursive: true, force: true }); } catch {}
}
console.log(JSON.stringify(out, null, 2));

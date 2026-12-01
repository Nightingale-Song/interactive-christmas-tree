/**
 * 一、移动端布局验证：模拟 iPhone 视口，检查关键控件是否可见可用
 * 二、桌面端粒子数自适应验证
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const URL_ARG = process.argv[2] || 'http://127.0.0.1:5173/';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

async function probe({ port, userDir, width, height, mobile }) {
  const args = [
    `--remote-debugging-port=${port}`, `--user-data-dir=${userDir}`,
    '--headless=new', '--no-first-run', '--no-default-browser-check',
    '--use-fake-device-for-media-stream',
    `--window-size=${width},${height}`,
  ];
  if (mobile) args.push('--user-agent=Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1');

  const chrome = spawn(CHROME, args, { stdio: 'ignore' });
  const out = { viewport: `${width}x${height}`, mobile: !!mobile };

  async function waitDevtools() {
    for (let i = 0; i < 120; i++) {
      try { const r = await fetch(`http://127.0.0.1:${port}/json/version`); if (r.ok) return await r.json(); } catch {}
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

  try {
    await waitDevtools();
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = targets.find(t => t.type === 'page');
    const c = makeClient(page.webSocketDebuggerUrl);
    await c.ready;
    await c.send('Runtime.enable'); await c.send('Page.enable');
    await c.send('Browser.grantPermissions', { origin: new URL(URL_ARG).origin, permissions: ['videoCapture'] }).catch(()=>{});

    await c.send('Page.navigate', { url: URL_ARG });
    await sleep(7500);

    const r = await c.send('Runtime.evaluate', {
      expression: `(() => {
        const vis = (sel) => {
          const el = document.querySelector(sel);
          if (!el) return { exists: false };
          const cs = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return {
            exists: true,
            display: cs.display,
            visible: cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0,
            rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
            // 是否溢出屏幕
            offscreen: r.x < -5 || r.y < -5 || r.right > window.innerWidth + 5 || r.bottom > window.innerHeight + 5,
          };
        };
        const shapeBtns = document.querySelectorAll('.shape-grid .chip-btn');
        const themeRows = document.querySelectorAll('.theme-row');
        const dockBtns = document.querySelectorAll('.bottom-dock .pill-btn');

        return {
          innerW: window.innerWidth, innerH: window.innerHeight,
          leftPanel: vis('.left-panel'),
          bottomDock: vis('.bottom-dock'),
          brandCard: vis('.brand-card'),
          shapeBtnCount: shapeBtns.length,
          shapeBtnFirstVisible: shapeBtns[0] ? (shapeBtns[0].getBoundingClientRect().width > 0) : false,
          themeRowCount: themeRows.length,
          themeRowFirstVisible: themeRows[0] ? (themeRows[0].getBoundingClientRect().width > 0) : false,
          dockBtnCount: dockBtns.length,
          canvasCount: document.querySelectorAll('canvas').length,
          hOverflow: document.documentElement.scrollWidth > window.innerWidth + 2,
          particleHint: document.querySelector('.brand-sub') ? document.querySelector('.brand-sub').innerText : null,
        };
      })()`, returnByValue: true,
    });
    out.result = r.result.value;
    out.exceptions = c.events.filter(e => e.method === 'Runtime.exceptionThrown').map(e=>String(e.params.exceptionDetails.text).slice(0,150)).slice(0,5);
    c.close();
  } catch (e) { out.error = String(e && e.message || e); }
  finally { chrome.kill('SIGKILL'); await sleep(300); try { fs.rmSync(userDir, { recursive: true, force: true }); } catch {} }
  return out;
}

function mk(prefix) { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }

const desktop = await probe({ port: 9200, userDir: mk('cdp-desk-'), width: 1600, height: 900, mobile: false });
const iphone = await probe({ port: 9250, userDir: mk('cdp-iph-'), width: 390, height: 844, mobile: true });
const narrow = await probe({ port: 9280, userDir: mk('cdp-nar-'), width: 375, height: 667, mobile: true });

console.log(JSON.stringify({ desktop, iphone, narrow }, null, 2));

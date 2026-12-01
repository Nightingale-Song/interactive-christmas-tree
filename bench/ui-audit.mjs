/**
 * 验证设计令牌是否真正落地到计算样式。
 * 不依赖看图，直接读取 getComputedStyle 断言关键属性。
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const URL_ARG = process.argv[2] || 'http://127.0.0.1:5173/';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9100 + Math.floor(Math.random() * 90);
const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-ui-'));

const chrome = spawn(CHROME, [
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${userDir}`,
  '--headless=new', '--no-first-run', '--no-default-browser-check',
  '--use-fake-device-for-media-stream',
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

const out = { url: URL_ARG };
try {
  await waitDevtools();
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = targets.find(t => t.type === 'page');
  const c = makeClient(page.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable'); await c.send('Page.enable');

  // 预授权摄像头，避免弹窗
  await c.send('Browser.grantPermissions', {
    origin: new URL(URL_ARG).origin,
    permissions: ['videoCapture'],
  }).catch(() => {});

  await c.send('Page.navigate', { url: URL_ARG });
  await sleep(7000);

  const r = await c.send('Runtime.evaluate', {
    expression: `(() => {
      const cs = (sel, prop) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        return getComputedStyle(el)[prop];
      };
      const rootStyle = getComputedStyle(document.documentElement);
      const tok = (n) => rootStyle.getPropertyValue(n).trim();

      // 统计所有不同圆角值，检验是否收敛成体系
      const radii = new Set();
      const borders = new Set();
      const shadows = new Set();
      document.querySelectorAll('.glass-card, .pill-btn, .chip-btn, .theme-row, .modal-box').forEach(el => {
        const s = getComputedStyle(el);
        radii.add(s.borderRadius);
        borders.add(s.borderTopWidth + ' ' + s.borderTopColor);
        if (s.boxShadow !== 'none') shadows.add(s.boxShadow.slice(0, 90));
      });

      return {
        tokens: {
          r_sm: tok('--r-sm'), r_md: tok('--r-md'), r_lg: tok('--r-lg'), r_xl: tok('--r-xl'),
          hairline: tok('--hairline'),
          ease_out: tok('--ease-out'),
          shadow_panel: tok('--shadow-panel').slice(0, 100),
        },
        bodyFont: cs('body', 'fontFamily'),
        brandTitle: {
          font: cs('.brand-title', 'fontFamily'),
          size: cs('.brand-title', 'fontSize'),
          letterSpacing: cs('.brand-title', 'letterSpacing'),
        },
        pillBtn: {
          radius: cs('.pill-btn', 'borderRadius'),
          borderWidth: cs('.pill-btn', 'borderTopWidth'),
          borderColor: cs('.pill-btn', 'borderTopColor'),
          transition: cs('.pill-btn', 'transitionTimingFunction'),
        },
        sectionLabel: {
          letterSpacing: cs('.section-label', 'letterSpacing'),
          fontSize: cs('.section-label', 'fontSize'),
        },
        glassCard: {
          border: cs('.glass-card', 'borderTopWidth') + ' ' + cs('.glass-card', 'borderTopColor'),
          shadow: cs('.glass-card', 'boxShadow').slice(0, 120),
          blur: cs('.glass-card', 'backdropFilter'),
        },
        distinctRadii: [...radii],
        distinctBorders: [...borders],
        musicBarExists: !!document.querySelector('.music-bar'),
        musicTrackBtn: !!document.querySelector('button.music-track'),
        bootSplashPresent: !!document.getElementById('boot-splash'),
        inlineStyledDivs: document.querySelectorAll('div.pill-btn').length,
        fontsReady: [...document.fonts].filter(f=>f.status==='loaded').map(f=>f.family).slice(0,6),
      };
    })()`, returnByValue: true,
  });
  out.audit = r.result.value;

  // 检查控制台错误
  out.errors = c.events
    .filter(e => e.method === 'Runtime.exceptionThrown')
    .map(e => String(e.params.exceptionDetails.text).slice(0, 200)).slice(0, 8);

  c.close();
} catch (e) { out.error = String(e && e.message || e); }
finally { chrome.kill('SIGKILL'); await sleep(300); try { fs.rmSync(userDir, { recursive: true, force: true }); } catch {} }
console.log(JSON.stringify(out, null, 2));

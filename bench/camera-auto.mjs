/**
 * 验证摄像头自动启动的两种场景。
 *   A. 权限已授予 → 进页面后无需任何点击，摄像头自动开启
 *   B. 权限被拒绝 → 显示引导文案 + 「已允许，重试」按钮，且不白屏
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const URL_ARG = process.argv[2] || 'http://127.0.0.1:5173/';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

async function waitDevtools(port) {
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

const PROBE = `(async () => {
  const video = document.querySelector('video.camera-video');
  const card = document.querySelector('.camera-card');
  const badge = document.querySelector('.gesture-badge');
  const legend = document.querySelector('.gesture-legend');
  const retryBtn = legend ? [...legend.querySelectorAll('button')].find(b => /重试/.test(b.innerText)) : null;
  const autoBtn = [...document.querySelectorAll('.pill-btn')].find(b => /自动启动|手动启动/.test(b.innerText));
  let permState = 'unknown';
  try { permState = (await navigator.permissions.query({ name: 'camera' })).state; } catch (e) { permState = 'n/a'; }
  return {
    permState,
    cameraCardVisible: !!card,
    videoExists: !!video,
    videoReadyState: video ? video.readyState : null,
    videoHasStream: video ? !!video.srcObject : false,
    videoSize: video ? [video.videoWidth, video.videoHeight] : null,
    videoPlaying: video ? (!video.paused && video.readyState >= 2) : false,
    badgeText: badge ? badge.innerText.trim() : null,
    legendText: legend ? legend.innerText.trim().slice(0, 160) : null,
    retryButtonPresent: !!retryBtn,
    autoButtonText: autoBtn ? autoBtn.innerText.trim() : null,
    appAlive: !!document.querySelector('.app-shell'),
    canvasCount: document.querySelectorAll('canvas').length,
  };
})()`;

async function runScenario(name, grant) {
  const port = 9300 + Math.floor(Math.random() * 200);
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), `cdp-cam-${grant ? 'grant' : 'deny'}-`));
  const chrome = spawn(CHROME, [
    `--remote-debugging-port=${port}`, `--user-data-dir=${userDir}`,
    '--headless=new', '--no-first-run', '--no-default-browser-check',
    '--use-fake-device-for-media-stream',   // 提供假摄像头设备
    '--window-size=1600,900',
  ], { stdio: 'ignore' });

  const out = { scenario: name, granted: grant };
  try {
    await waitDevtools(port);
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = targets.find(t => t.type === 'page');
    const c = makeClient(page.webSocketDebuggerUrl);
    await c.ready;
    await c.send('Runtime.enable'); await c.send('Page.enable');

    if (grant) {
      await c.send('Browser.grantPermissions', {
        origin: new URL(URL_ARG).origin,
        permissions: ['videoCapture'],
      }).catch(e => { out.grantErr = String(e).slice(0,200); });
    } else {
      await c.send('Browser.setPermission', {
        origin: new URL(URL_ARG).origin,
        permission: { name: 'videoCapture' },
        setting: 'denied',
      }).catch(e => { out.denyErr = String(e).slice(0,200); });
    }

    await c.send('Page.navigate', { url: URL_ARG });
    await sleep(9500);

    const r = await c.send('Runtime.evaluate', { expression: PROBE, returnByValue: true, awaitPromise: true });
    out.initial = r.result.value;

    // 再等，确认状态稳定 / 模型是否加载
    await sleep(5000);
    const r2 = await c.send('Runtime.evaluate', { expression: PROBE, returnByValue: true, awaitPromise: true });
    out.after = r2.result.value;

    out.exceptions = c.events.filter(e => e.method === 'Runtime.exceptionThrown')
      .map(e => String(e.params.exceptionDetails.text).slice(0, 200)).slice(0, 8);
    c.close();
  } catch (e) {
    out.error = String(e && e.message || e);
  } finally {
    chrome.kill('SIGKILL'); await sleep(300);
    try { fs.rmSync(userDir, { recursive: true, force: true }); } catch {}
  }
  return out;
}

const granted = await runScenario('权限已授予', true);
const denied = await runScenario('权限被拒绝', false);
console.log(JSON.stringify({ granted, denied }, null, 2));

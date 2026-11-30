/**
 * 功能回归测试：形态切换、截图导出、烟花、主题切换是否仍然正常。
 * 每步都读真实 DOM / canvas 状态，不靠猜。
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const URL_ARG = process.argv[2] || 'http://127.0.0.1:5173/';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9600 + Math.floor(Math.random() * 90);
const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-func-'));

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

const results = [];
function check(name, pass, detail) {
  results.push({ name, pass: !!pass, detail });
}

try {
  await waitDevtools();
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = targets.find(t => t.type === 'page');
  const c = makeClient(page.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable'); await c.send('Page.enable');
  await c.send('Page.navigate', { url: URL_ARG });
  await sleep(7000);

  const evalJS = async (expr) => {
    const r = await c.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
    return r.result.value;
  };

  // 1. 首屏挂载
  const mount = await evalJS(`(() => {
    const cvs = document.querySelectorAll('canvas');
    return { canvases: cvs.length, hud: !!document.querySelector('.hud-layer'), appShell: !!document.querySelector('.app-shell') };
  })()`);
  check('首屏挂载与 WebGL canvas', mount.canvases >= 1 && mount.hud && mount.appShell, JSON.stringify(mount));

  // 2. 点击形态切换按钮（圣树 -> 星云 -> 爱心）
  const shapeClick = await evalJS(`(async () => {
    const btns = [...document.querySelectorAll('.chip-btn')];
    const find = (label) => btns.find(b => b.innerText.includes(label));
    const neb = find('星云'); const heart = find('爱心'); const tree = find('圣树');
    if (!neb || !heart || !tree) return { err: 'button not found', labels: btns.map(b=>b.innerText) };
    neb.click();
    await new Promise(r=>setTimeout(r,1200));
    const afterNeb = document.querySelector('.chip-btn.active')?.innerText || '';
    heart.click();
    await new Promise(r=>setTimeout(r,1200));
    const afterHeart = document.querySelector('.chip-btn.active')?.innerText || '';
    tree.click();
    await new Promise(r=>setTimeout(r,1200));
    const afterTree = document.querySelector('.chip-btn.active')?.innerText || '';
    return { afterNeb, afterHeart, afterTree };
  })()`);
  check('粒子形态切换存活', shapeClick.afterHeart?.includes('爱心') && shapeClick.afterTree?.includes('圣树'), JSON.stringify(shapeClick));

  // 3. 确认 canvas 真的在画东西（取像素判断非全黑）
  const pixels = await evalJS(`(() => {
    const cvs = [...document.querySelectorAll('canvas')];
    const big = cvs.sort((a,b)=> b.width*b.height - a.width*a.height)[0];
    // WebGL canvas 无法直接 getImageData，改用 toDataURL 长度粗略判断
    let len = 0;
    try { len = big.toDataURL('image/png').length; } catch(e) { return { err: String(e) }; }
    return { w: big.width, h: big.height, dataUrlLen: len };
  })()`);
  // 空白 png 的 dataURL 很短（几千），有内容的会明显更长
  check('Canvas 有实际渲染内容', !pixels.err && pixels.dataUrlLen > 20000, JSON.stringify(pixels));

  // 4. 主题切换
  const themeClick = await evalJS(`(async () => {
    const rows = [...document.querySelectorAll('.theme-row')];
    if (rows.length < 2) return { err: 'no theme rows' };
    rows[2].click();
    await new Promise(r=>setTimeout(r,900));
    const active = document.querySelector('.theme-row.active')?.innerText || '';
    return { active, count: rows.length };
  })()`);
  check('主题切换存活', themeClick.active && themeClick.count === 4, JSON.stringify(themeClick));

  // 5. 导出快照（验证 preserveDrawingBuffer=false 后 toDataURL 仍能取到像素）
  const snapshot = await evalJS(`(async () => {
    const clicks = [];
    const origCreate = document.createElement.bind(document);
    let captured = null;
    document.createElement = function(tag) {
      const el = origCreate(tag);
      if (String(tag).toLowerCase() === 'a') {
        const origClick = el.click.bind(el);
        el.click = function() { captured = { href: el.href ? el.href.slice(0,40) : null, len: el.href ? el.href.length : 0, download: el.download }; };
      }
      return el;
    };
    const btn = [...document.querySelectorAll('.pill-btn')].find(b => b.innerText.includes('导出快照'));
    if (!btn) return { err: 'export button not found' };
    btn.click();
    await new Promise(r=>setTimeout(r,600));
    document.createElement = origCreate;
    return { captured };
  })()`);
  check('导出快照能取到非空像素', snapshot.captured && snapshot.captured.len > 50000,
    JSON.stringify({ captured: snapshot.captured, err: snapshot.err }));

  // 6. 放烟花
  const fw = await evalJS(`(async () => {
    const btn = [...document.querySelectorAll('.pill-btn')].find(b => b.innerText.includes('放烟花'));
    if (!btn) return { err: 'firework button not found' };
    btn.click();
    await new Promise(r=>setTimeout(r,800));
    return { ok: true };
  })()`);
  check('放烟花不抛异常', !fw.err, JSON.stringify(fw));

  // 7. 运行期异常收集
  const runtimeErrs = c.events
    .filter(e => e.method === 'Runtime.exceptionThrown')
    .map(e => String(e.params.exceptionDetails.text + ' ' + (e.params.exceptionDetails.exception?.description||'')).slice(0,300));
  check('全程无未捕获异常', runtimeErrs.length === 0, JSON.stringify(runtimeErrs.slice(0,5)));

  c.close();
} catch (e) {
  check('测试脚本自身执行', false, String(e && e.message || e));
} finally {
  chrome.kill('SIGKILL'); await sleep(300);
  try { fs.rmSync(userDir, { recursive: true, force: true }); } catch {}
}

const passed = results.filter(r => r.pass).length;
console.log(JSON.stringify({ passed, total: results.length, results }, null, 2));
process.exit(passed === results.length ? 0 : 1);

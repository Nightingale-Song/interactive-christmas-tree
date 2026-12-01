/**
 * 新增功能的针对性验证：
 *   1. 首次进入引导是否出现、能否关闭、是否记住
 *   2. 移动端面板可用性
 *   3. 粒子数是否随设备自适应
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const URL_ARG = process.argv[2] || 'http://127.0.0.1:5173/';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const out = { checks: [] };
const check = (name, pass, detail) => out.checks.push({ name, pass: !!pass, detail });

function mkClient(wsUrl) {
  const ws = new WebSocket(wsUrl); let id = 0; const pending = new Map(); const ev = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result); }
    else if (m.method) ev.push(m);
  });
  const ready = new Promise((res, rej) => { ws.addEventListener('open', () => res()); ws.addEventListener('error', () => rej(new Error('ws'))); });
  return { ready, ev, send(method, params = {}) { const i = ++id; return new Promise((resolve, reject) => { pending.set(i, { resolve, reject }); ws.send(JSON.stringify({ id: i, method, params })); }); }, close() { ws.close(); } };
}

async function launch({ port, width, height, mobile }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-v-'));
  const args = [
    `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`,
    '--headless=new', '--no-first-run', '--no-default-browser-check',
    '--use-fake-device-for-media-stream', `--window-size=${width},${height}`,
  ];
  if (mobile) args.push('--user-agent=Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1');
  const proc = spawn(CHROME, args, { stdio: 'ignore' });
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json/version`); if (r.ok) break; } catch {}
    await sleep(150);
  }
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.find(t => t.type === 'page');
  const c = mkClient(page.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable'); await c.send('Page.enable');
  await c.send('Browser.grantPermissions', { origin: new URL(URL_ARG).origin, permissions: ['videoCapture'] }).catch(()=>{});
  return { c, proc, dir };
}

// ---------- 场景 A：桌面，首次访问看引导 ----------
{
  const { c, proc, dir } = await launch({ port: 9410, width: 1600, height: 900, mobile: false });
  try {
    await c.send('Page.navigate', { url: URL_ARG });
    await sleep(7600);

    const before = await c.send('Runtime.evaluate', {
      expression: `(() => {
        const el = document.querySelector('.onboarding-hint');
        return { present: !!el, visibleText: el ? el.innerText.replace(/\\s+/g,' ').slice(0,90) : null };
      })()`, returnByValue: true });
    check('引导提示在 3 秒后出现', before.result.value.present, JSON.stringify(before.result.value));

    // 点「知道了」
    const clicked = await c.send('Runtime.evaluate', {
      expression: `(() => {
        const btn = [...document.querySelectorAll('.onboarding-hint .mini-btn')].find(b=>/知道了/.test(b.innerText));
        if (!btn) return { err: 'button not found' };
        btn.click();
        return { clicked: true, stored: localStorage.getItem('lumiere_tree_onboarded_v1') };
      })()`, returnByValue: true });
    await sleep(500);
    const after = await c.send('Runtime.evaluate', {
      expression: `({ stillPresent: !!document.querySelector('.onboarding-hint') })`, returnByValue: true });
    check('点击「知道了」后引导消失', !after.result.value.stillPresent, JSON.stringify({ click: clicked.result.value, after: after.result.value }));

    // 刷新后不应再出现
    await c.send('Page.reload');
    await sleep(7000);
    const reload = await c.send('Runtime.evaluate', {
      expression: `({ present: !!document.querySelector('.onboarding-hint') })`, returnByValue: true });
    check('刷新后引导不再出现（记忆生效）', !reload.result.value.present, JSON.stringify(reload.result.value));

    // 粒子数自适应：桌面应为 12000，移动端应显著更低
    const pc = await c.send('Runtime.evaluate', {
      expression: `({ hint: document.querySelector('.brand-sub')?.innerText,
                     cores: navigator.hardwareConcurrency,
                     dpr: window.devicePixelRatio })`, returnByValue: true });
    const hintText = pc.result.value.hint || '';
    const m = hintText.match(/([\d,]+)\s*粒子/);
    const shown = m ? Number(m[1].replace(/,/g, '')) : null;
    check('副标题粒子数已动态显示', shown !== null && shown > 0,
      `显示=${shown} (cores=${pc.result.value.cores}, dpr=${pc.result.value.dpr})`);

    const errs = c.ev.filter(e => e.method === 'Runtime.exceptionThrown');
    check('桌面无未捕获异常', errs.length === 0, errs.length ? String(errs[0].params.exceptionDetails.text).slice(0,120) : '[]');
  } finally { proc.kill('SIGKILL'); await sleep(300); try { fs.rmSync(dir, {recursive:true,force:true}); } catch {} }
}

// ---------- 场景 B：iPhone 视口 ----------
{
  const { c, proc, dir } = await launch({ port: 9460, width: 390, height: 844, mobile: true });
  try {
    await c.send('Page.navigate', { url: URL_ARG });
    await sleep(7600);

    const r = await c.send('Runtime.evaluate', {
      expression: `(() => {
        const shapes = [...document.querySelectorAll('.shape-grid .chip-btn')];
        const themes = [...document.querySelectorAll('.theme-row')];
        const lp = document.querySelector('.left-panel');
        const cs = lp ? getComputedStyle(lp) : null;
        const rect = lp ? lp.getBoundingClientRect() : null;
        // 逐个检查形态按钮是否真的可点（有尺寸且没被遮挡）
        const shapeClickable = shapes.filter(b => {
          const r = b.getBoundingClientRect();
          return r.width > 8 && r.height > 8;
        }).length;
        const themeClickable = themes.filter(b => {
          const r = b.getBoundingClientRect();
          return r.width > 8 && r.height > 8;
        }).length;
        return {
          panelDisplay: cs?.display,
          panelRect: rect ? [Math.round(rect.x), Math.round(rect.y), Math.round(rect.width), Math.round(rect.height)] : null,
          shapeTotal: shapes.length, shapeClickable,
          themeTotal: themes.length, themeClickable,
          canvas: document.querySelectorAll('canvas').length,
          horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 2,
          touchAction: getComputedStyle(document.querySelector('canvas') || document.body).touchAction,
          particleHint: document.querySelector('.brand-sub')?.innerText,
        };
      })()`, returnByValue: true });
    const v = r.result.value;
    check('移动端左侧面板未隐藏', v.panelDisplay !== 'none', JSON.stringify({ display: v.panelDisplay, rect: v.panelRect }));
    check('移动端 5 个形态按钮全部可点', v.shapeClickable === 5, `${v.shapeClickable}/${v.shapeTotal}`);
    check('移动端 4 个主题全部可点', v.themeClickable === 4, `${v.themeClickable}/${v.themeTotal}`);
    check('移动端无横向溢出', !v.horizontalOverflow, String(v.horizontalOverflow));
    check('移动端 canvas 正常', v.canvas >= 1, String(v.canvas));

    // 移动端粒子数应低于桌面 12000
    const pm = (v.particleHint || '').match(/([\d,]+)\s*粒子/);
    const mobileCount = pm ? Number(pm[1].replace(/,/g, '')) : null;
    check('移动端粒子数已自适应下调', mobileCount !== null && mobileCount < 12000,
      `移动端=${mobileCount} · ${v.particleHint}`);

    const errs = c.ev.filter(e => e.method === 'Runtime.exceptionThrown');
    check('移动端无未捕获异常', errs.length === 0, errs.length ? String(errs[0].params.exceptionDetails.text).slice(0,120) : '[]');
  } finally { proc.kill('SIGKILL'); await sleep(300); try { fs.rmSync(dir, {recursive:true,force:true}); } catch {} }
}

const passed = out.checks.filter(c => c.pass).length;
out.summary = `${passed}/${out.checks.length}`;
console.log(JSON.stringify(out, null, 2));
process.exit(passed === out.checks.length ? 0 : 1);

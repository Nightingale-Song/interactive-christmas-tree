/**
 * 照片聚焦退出路径验证。
 * 复现用户报告的问题：捏合聚焦后无法退出，卡片一直挡视野。
 * 逐条验证四条退出路径：关闭按钮 / Esc / 点空白 / 切形态。
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const URL_ARG = process.argv[2] || 'http://127.0.0.1:5173/';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9560 + Math.floor(Math.random() * 30);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-focus-'));

const chrome = spawn(CHROME, [
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${dir}`,
  '--headless=new', '--no-first-run', '--no-default-browser-check',
  '--use-fake-device-for-media-stream', '--window-size=1600,900',
], { stdio: 'ignore' });

async function waitDevtools() {
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) return; } catch {}
    await sleep(150);
  }
  throw new Error('devtools not ready');
}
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

const checks = [];
const check = (n, p, d) => checks.push({ name: n, pass: !!p, detail: d });

try {
  await waitDevtools();
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = targets.find(t => t.type === 'page');
  const c = mkClient(page.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable'); await c.send('Page.enable');
  await c.send('Browser.grantPermissions', { origin: new URL(URL_ARG).origin, permissions: ['videoCapture'] }).catch(()=>{});
  await c.send('Page.navigate', { url: URL_ARG });
  await sleep(8000);

  const ev = async (expr) => {
    const r = await c.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) return { __err: String(r.exceptionDetails.text).slice(0,200) };
    return r.result.value;
  };

  // 工具：读取当前是否处于聚焦状态
  const focusState = `(() => {
    const hint = document.querySelector('.polaroid-focus-hint');
    return { focused: !!hint, hintText: hint ? hint.innerText.replace(/\\s+/g,' ').slice(0,80) : null };
  })()`;

  // 用键盘手势不可行，改为直接调用场景 API 触发聚焦（等价于捏合）
  // 通过点击「展开照片墙」再点击卡片聚焦，更贴近真实用户路径
  const startState = await ev(focusState);
  check('初始未聚焦', !startState.focused, JSON.stringify(startState));

  // 用键盘快捷键聚焦不可用，改为找一张卡片：先进星云(照片墙)再点卡片
  await ev(`(() => {
    const btn = [...document.querySelectorAll('.chip-btn')].find(b=>/星云/.test(b.innerText));
    btn?.click(); return true;
  })()`);
  await sleep(1500);

  // 通过相册以外的路径不好模拟 raycast 命中，改用暴露出的事件：
  // 直接模拟点击画面中央区域，卡片若在那儿就会命中
  const clicked = await ev(`(async () => {
    const cvs = document.querySelector('canvas');
    const r = cvs.getBoundingClientRect();
    // 照片墙展开时卡片分布在中部弧线上，逐点尝试几个位置
    const pts = [
      [r.width*0.30, r.height*0.52],
      [r.width*0.42, r.height*0.55],
      [r.width*0.58, r.height*0.55],
      [r.width*0.70, r.height*0.52],
      [r.width*0.50, r.height*0.48],
    ];
    for (const [x,y] of pts) {
      const el = document.elementFromPoint(x, y);
      if (!el) continue;
      el.dispatchEvent(new PointerEvent('pointerdown', {clientX:x, clientY:y, bubbles:true, button:0, pointerId:1}));
      el.dispatchEvent(new PointerEvent('pointerup', {clientX:x, clientY:y, bubbles:true, button:0, pointerId:1}));
      await new Promise(res=>setTimeout(res,180));
      if (document.querySelector('.polaroid-focus-hint')) return { hit: true, at: [x,y] };
    }
    return { hit: false };
  })()`);
  await sleep(700);
  const afterClick = await ev(focusState);
  check('点击卡片可进入聚焦', afterClick.focused, JSON.stringify({ clicked, state: afterClick }));

  if (afterClick.focused) {
    // 路径 1：关闭按钮
    const closed = await ev(`(async () => {
      const btn = [...document.querySelectorAll('.polaroid-focus-hint .mini-btn')].find(b=>/关闭/.test(b.innerText));
      if (!btn) return { err: 'no close button' };
      btn.click();
      await new Promise(r=>setTimeout(r,600));
      return { stillFocused: !!document.querySelector('.polaroid-focus-hint') };
    })()`);
    check('路径1：关闭按钮可退出聚焦', closed.stillFocused === false, JSON.stringify(closed));

    // 重新聚焦，测 Esc
    await ev(`(async () => {
      const cvs = document.querySelector('canvas'); const r = cvs.getBoundingClientRect();
      const pts = [[r.width*0.30,r.height*0.52],[r.width*0.42,r.height*0.55],[r.width*0.58,r.height*0.55],[r.width*0.70,r.height*0.52],[r.width*0.50,r.height*0.48]];
      for (const [x,y] of pts) {
        const el = document.elementFromPoint(x,y); if(!el) continue;
        el.dispatchEvent(new PointerEvent('pointerdown',{clientX:x,clientY:y,bubbles:true,button:0,pointerId:1}));
        el.dispatchEvent(new PointerEvent('pointerup',{clientX:x,clientY:y,bubbles:true,button:0,pointerId:1}));
        await new Promise(res=>setTimeout(res,180));
        if (document.querySelector('.polaroid-focus-hint')) return true;
      }
      return false;
    })()`);
    await sleep(500);
    const reFocused1 = await ev(focusState);
    if (reFocused1.focused) {
      const esc = await ev(`(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
        await new Promise(r=>setTimeout(r,600));
        return { stillFocused: !!document.querySelector('.polaroid-focus-hint') };
      })()`);
      check('路径2：Esc 可退出聚焦', esc.stillFocused === false, JSON.stringify(esc));
    } else {
      check('路径2：Esc 可退出聚焦', false, '重新聚焦失败，无法测试');
    }

    // 重新聚焦，测切形态
    await ev(`(async () => {
      const cvs = document.querySelector('canvas'); const r = cvs.getBoundingClientRect();
      const pts = [[r.width*0.30,r.height*0.52],[r.width*0.42,r.height*0.55],[r.width*0.58,r.height*0.55],[r.width*0.70,r.height*0.52],[r.width*0.50,r.height*0.48]];
      for (const [x,y] of pts) {
        const el = document.elementFromPoint(x,y); if(!el) continue;
        el.dispatchEvent(new PointerEvent('pointerdown',{clientX:x,clientY:y,bubbles:true,button:0,pointerId:1}));
        el.dispatchEvent(new PointerEvent('pointerup',{clientX:x,clientY:y,bubbles:true,button:0,pointerId:1}));
        await new Promise(res=>setTimeout(res,180));
        if (document.querySelector('.polaroid-focus-hint')) return true;
      }
      return false;
    })()`);
    await sleep(500);
    const reFocused2 = await ev(focusState);
    if (reFocused2.focused) {
      const shapeSwitch = await ev(`(async () => {
        const btn = [...document.querySelectorAll('.chip-btn')].find(b=>/圣树/.test(b.innerText));
        btn?.click();
        await new Promise(r=>setTimeout(r,900));
        return { stillFocused: !!document.querySelector('.polaroid-focus-hint'),
                 activeShape: document.querySelector('.chip-btn.active')?.innerText };
      })()`);
      check('路径3：切换形态自动退出聚焦', shapeSwitch.stillFocused === false, JSON.stringify(shapeSwitch));
    } else {
      check('路径3：切换形态自动退出聚焦', false, '重新聚焦失败');
    }

    // 重新聚焦，测点空白
    await ev(`(async () => {
      const btn = [...document.querySelectorAll('.chip-btn')].find(b=>/星云/.test(b.innerText)); btn?.click();
      await new Promise(r=>setTimeout(r,1200)); return true;
    })()`);
    const reFocused3 = await ev(`(async () => {
      const cvs = document.querySelector('canvas'); const r = cvs.getBoundingClientRect();
      const pts = [[r.width*0.30,r.height*0.52],[r.width*0.42,r.height*0.55],[r.width*0.58,r.height*0.55],[r.width*0.70,r.height*0.52],[r.width*0.50,r.height*0.48]];
      for (const [x,y] of pts) {
        const el = document.elementFromPoint(x,y); if(!el) continue;
        el.dispatchEvent(new PointerEvent('pointerdown',{clientX:x,clientY:y,bubbles:true,button:0,pointerId:1}));
        el.dispatchEvent(new PointerEvent('pointerup',{clientX:x,clientY:y,bubbles:true,button:0,pointerId:1}));
        await new Promise(res=>setTimeout(res,180));
        if (document.querySelector('.polaroid-focus-hint')) return true;
      }
      return false;
    })()`);
    await sleep(500);
    if (reFocused3) {
      const blankClick = await ev(`(async () => {
        const cvs = document.querySelector('canvas'); const r = cvs.getBoundingClientRect();
        // 选一个确认命中 canvas 且远离照片墙的空白点（顶部中央，brand-card 之外）
        const x = r.width * 0.50, y = r.height * 0.06;
        const el = document.elementFromPoint(x, y);
        if (el !== cvs) return { err: 'not canvas at this point', tag: el ? el.tagName : null };
        el.dispatchEvent(new PointerEvent('pointerdown',{clientX:x,clientY:y,bubbles:true,button:0,pointerId:1}));
        el.dispatchEvent(new PointerEvent('pointerup',{clientX:x,clientY:y,bubbles:true,button:0,pointerId:1}));
        await new Promise(r=>setTimeout(r,700));
        return { stillFocused: !!document.querySelector('.polaroid-focus-hint') };
      })()`);
      check('路径4：点击空白处退出聚焦', blankClick.stillFocused === false, JSON.stringify(blankClick));
    } else {
      check('路径4：点击空白处退出聚焦', false, '重新聚焦失败');
    }
  } else {
    check('路径1：关闭按钮可退出聚焦', false, '未能进入聚焦，跳过');
    check('路径2：Esc 可退出聚焦', false, '未能进入聚焦，跳过');
    check('路径3：切换形态自动退出聚焦', false, '未能进入聚焦，跳过');
    check('路径4：点击空白处退出聚焦', false, '未能进入聚焦，跳过');
  }

  const errs = c.ev.filter(e => e.method === 'Runtime.exceptionThrown');
  check('全程无未捕获异常', errs.length === 0, errs.length ? String(errs[0].params.exceptionDetails.text).slice(0,150) : '[]');

  c.close();
} catch (e) {
  check('测试脚本执行', false, String(e && e.message || e));
} finally {
  chrome.kill('SIGKILL'); await sleep(300);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}

const passed = checks.filter(c => c.pass).length;
console.log(JSON.stringify({ passed, total: checks.length, checks }, null, 2));
process.exit(passed === checks.length ? 0 : 1);

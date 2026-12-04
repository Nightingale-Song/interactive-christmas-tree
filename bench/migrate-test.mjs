/**
 * 验证版本迁移：旧 localStorage 数据不再覆盖新内置照片，且用户上传可恢复。
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const URL_ARG = process.argv[2] || 'http://127.0.0.1:5173/';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 10180;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-migrate-'));

const chrome = spawn(CHROME, [
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${dir}`,
  '--headless=new', '--no-first-run', '--no-default-browser-check',
  '--use-fake-device-for-media-stream', '--window-size=1600,900',
], { stdio: 'ignore' });

for (let i = 0; i < 120; i++) {
  try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) break; } catch {}
  await sleep(150);
}
const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const page = targets.find(t => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pending = new Map();
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { const { resolve } = pending.get(m.id); pending.delete(m.id); resolve(m.result); }
});
await new Promise(res => ws.addEventListener('open', res));
const send = (method, params = {}) => {
  const i = ++id;
  return new Promise(res => { pending.set(i, { resolve: res }); ws.send(JSON.stringify({ id: i, method, params })); });
};
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) return { __err: String(r.exceptionDetails.text).slice(0, 400) };
  return r.result.value;
};

const checks = [];
const check = (n, p, d) => checks.push({ name: n, pass: !!p, detail: d });

const KEY = 'lumiere_tree_polaroids_v1';
const LEGACY = 'lumiere_tree_polaroids_legacy_v1';
const VER = 'lumiere_tree_polaroids_version_v1';

// 1x1 红点 PNG，用作"用户上传图"的替身
const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const openGallery = `(async () => {
  const btn = [...document.querySelectorAll('.pill-btn')].find(b => /相册管理/.test(b.innerText));
  btn?.click();
  await new Promise(r => setTimeout(r, 1200));
  const imgs = [...document.querySelectorAll('.gallery-thumb img')];
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (imgs.every(im => im.complete)) break;
    await new Promise(r => setTimeout(r, 150));
  }
  const inputs = [...document.querySelectorAll('.gallery-input')];
  const notice = document.querySelector('.gallery-notice');
  return {
    titles: inputs.map(i => i.value),
    srcKinds: imgs.map(im => {
      const s = im.getAttribute('src') || '';
      if (s.startsWith('data:')) return 'data';
      if (s.includes('/photos/')) return 'builtin';
      return 'other';
    }),
    hasRestoreBtn: [...document.querySelectorAll('.btn-ghost')].some(b => /恢复上次上传/.test(b.innerText)),
    notice: notice ? notice.innerText.trim() : null,
    storage: {
      main: !!localStorage.getItem('${KEY}'),
      legacy: !!localStorage.getItem('${LEGACY}'),
      version: localStorage.getItem('${VER}'),
    },
  };
})()`;

try {
  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.navigate', { url: URL_ARG });
  await sleep(6000);

  // ===== 场景 1：模拟旧版本遗留数据（无版本号）=====
  await ev(`(() => {
    const old = [];
    for (let i = 1; i <= 8; i++) {
      old.push({
        id: 'p-' + i,
        title: '我以前传的' + i,
        wish: '旧寄语' + i,
        dateLabel: 'OLD',
        artSeed: i,
        imageDataUrl: '${TINY_PNG}'
      });
    }
    localStorage.setItem('${KEY}', JSON.stringify(old));
    localStorage.removeItem('${VER}');
    localStorage.removeItem('${LEGACY}');
    localStorage.setItem('lumiere_tree_autostart_camera_v1', '0');
    localStorage.setItem('lumiere_tree_onboarded_v1', '1');
    return true;
  })()`);
  await send('Page.reload');
  await sleep(6500);

  const s1 = await ev(openGallery);
  check('旧数据不再覆盖新内置照片',
    s1.srcKinds.every(k => k === 'builtin'),
    `图片类型=${JSON.stringify(s1.srcKinds)}`);
  check('标题显示的是新版默认文案',
    s1.titles.every(t => !t.startsWith('我以前传的')),
    `标题=${JSON.stringify(s1.titles.slice(0, 3))}`);
  check('旧上传图已备份到 legacy key',
    s1.storage.legacy === true,
    JSON.stringify(s1.storage));
  check('检测到可恢复的上次上传，按钮出现',
    s1.hasRestoreBtn === true,
    String(s1.hasRestoreBtn));

  // ===== 场景 2：点「恢复上次上传」应能找回旧图 =====
  const restored = await ev(`(async () => {
    const btn = [...document.querySelectorAll('.btn-ghost')].find(b => /恢复上次上传/.test(b.innerText));
    if (!btn) return { err: 'no restore button' };
    btn.click();
    await new Promise(r => setTimeout(r, 1800));
    const imgs = [...document.querySelectorAll('.gallery-thumb img')];
    const notice = document.querySelector('.gallery-notice');
    const inputs = [...document.querySelectorAll('.gallery-input')];
    return {
      titles: inputs.map(i => i.value),
      srcKinds: imgs.map(im => {
        const s = im.getAttribute('src') || '';
        if (s.startsWith('data:')) return 'data';
        if (s.includes('/photos/')) return 'builtin';
        return 'other';
      }),
      notice: notice ? notice.innerText.trim() : null,
      legacyCleared: !localStorage.getItem('${LEGACY}'),
    };
  })()`);
  check('点击「恢复上次上传」能找回旧照片',
    Array.isArray(restored.srcKinds) && restored.srcKinds.every(k => k === 'data'),
    `图片类型=${JSON.stringify(restored.srcKinds)}`);
  check('恢复后标题也回来了',
    restored.titles && restored.titles[0] === '我以前传的1',
    JSON.stringify(restored.titles?.slice(0, 2)));
  check('恢复后清掉备份，不再重复提示',
    restored.legacyCleared === true,
    String(restored.legacyCleared));

  // ===== 场景 3：恢复后刷新，应保持用户选择（版本号已更新）=====
  await send('Page.reload');
  await sleep(6500);
  const s3 = await ev(openGallery);
  check('刷新后仍保留用户恢复的照片',
    s3.srcKinds.every(k => k === 'data'),
    `图片类型=${JSON.stringify(s3.srcKinds)}`);
  check('版本号已写入', s3.storage.version === '2', `version=${s3.storage.version}`);

  // ===== 场景 4：点「还原默认」回到内置照片 =====
  const backToDefault = await ev(`(async () => {
    const btn = [...document.querySelectorAll('.btn-ghost')].find(b => /还原默认/.test(b.innerText));
    if (!btn) return { err: 'no reset button' };
    btn.click();
    await new Promise(r => setTimeout(r, 1800));
    const imgs = [...document.querySelectorAll('.gallery-thumb img')];
    return {
      srcKinds: imgs.map(im => {
        const s = im.getAttribute('src') || '';
        if (s.startsWith('data:')) return 'data';
        if (s.includes('/photos/')) return 'builtin';
        return 'other';
      }),
    };
  })()`);
  check('「还原默认」能切回内置照片',
    Array.isArray(backToDefault.srcKinds) && backToDefault.srcKinds.every(k => k === 'builtin'),
    JSON.stringify(backToDefault.srcKinds));

} catch (e) {
  check('测试执行', false, String(e && e.message || e));
} finally {
  chrome.kill('SIGKILL'); await sleep(300);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}

const passed = checks.filter(c => c.pass).length;
console.log(JSON.stringify({ passed, total: checks.length, checks }, null, 2));
process.exit(passed === checks.length ? 0 : 1);

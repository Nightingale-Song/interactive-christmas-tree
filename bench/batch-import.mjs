/**
 * 批量导入回归测试。
 * 用 CDP 的 DOM.setFileInputFiles 真实选入多张图，验证：
 *   1. 8 张全进
 *   2. 选超过 8 张时有明确提示
 *   3. 导入后缩略图数量正确
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { deflateSync } from 'node:zlib';

const URL_ARG = process.argv[2] || 'http://127.0.0.1:5173/';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9900 + Math.floor(Math.random() * 40);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-batch-'));

// 生成测试图片（不同颜色，便于确认是不同文件）
const imgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'batch-imgs-'));
function makePng(p, r, g, b) {
  // 8x8 纯色 PNG 手工构造，避免依赖图像库
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crcTable = [];
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; }
    let crc = 0xffffffff;
    for (const byte of td) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    crc = (crc ^ 0xffffffff) >>> 0;
    const cb = Buffer.alloc(4); cb.writeUInt32BE(crc);
    return Buffer.concat([len, td, cb]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(8, 0); ihdr.writeUInt32BE(8, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = [];
  for (let y = 0; y < 8; y++) { raw.push(0); for (let x = 0; x < 8; x++) raw.push(r, g, b); }
  const idat = deflateSync(Buffer.from(raw));
  fs.writeFileSync(p, Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]));
}

const colors = [[255,80,80],[80,255,80],[80,80,255],[255,255,80],[255,80,255],[80,255,255],[200,150,50],[150,50,200],[50,200,150],[220,220,220]];
const files = colors.map((c, i) => { const p = path.join(imgDir, `test-${i}.png`); makePng(p, c[0], c[1], c[2]); return p; });
console.log(`准备 ${files.length} 张测试图`);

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
const send = (method, params = {}) => { const i = ++id; return new Promise(res => { pending.set(i, { resolve: res }); ws.send(JSON.stringify({ id: i, method, params })); }); };
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) return { __err: String(r.exceptionDetails.text).slice(0,300) };
  return r.result.value;
};

const checks = [];
const check = (n, p, d) => checks.push({ name: n, pass: !!p, detail: d });

try {
  await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable');
  await send('Browser.grantPermissions', { origin: new URL(URL_ARG).origin, permissions: ['videoCapture'] }).catch(()=>{});
  // 预置：关掉自动摄像头与引导，避免干扰
  await send('Page.navigate', { url: URL_ARG });
  await sleep(7000);
  await ev(`(() => { localStorage.setItem('lumiere_tree_autostart_camera_v1','0'); localStorage.setItem('lumiere_tree_onboarded_v1','1'); return true; })()`);
  await send('Page.reload');
  await sleep(6000);

  // 先清空相册，确保是干净状态
  await ev(`(() => { localStorage.removeItem('lumiere_tree_polaroids_v1'); return true; })()`);
  await send('Page.reload');
  await sleep(6000);

  // 打开相册管理
  const opened = await ev(`(async () => {
    const btn = [...document.querySelectorAll('.pill-btn')].find(b => /相册管理/.test(b.innerText));
    if (!btn) return { err: 'no gallery button' };
    btn.click();
    await new Promise(r=>setTimeout(r,700));
    return { modalOpen: !!document.querySelector('.gallery-modal'), items: document.querySelectorAll('.gallery-item').length };
  })()`);
  check('相册弹窗可打开', opened.modalOpen === true, JSON.stringify(opened));

  // 找到批量导入的 file input（第一个 multiple 的）
  const doc = await send('DOM.getDocument', { depth: -1 });
  const inputQ = await send('DOM.querySelectorAll', {
    nodeId: doc.root.nodeId,
    selector: 'input[type=file][multiple]',
  });
  const batchNodeId = inputQ.nodeIds[0];
  check('存在批量导入 input（multiple）', !!batchNodeId, String(batchNodeId));

  // 选入 10 张（超过 8 个位置，同时验证前 8 张都进得去）
  await send('DOM.setFileInputFiles', { nodeId: batchNodeId, files });

  // 等导入完成（每张要压缩，给足时间）
  await sleep(6000);

  const result = await ev(`(() => {
    const items = [...document.querySelectorAll('.gallery-item')];
    const withImg = items.filter(el => el.querySelector('.gallery-thumb img')).length;
    const notice = document.querySelector('.gallery-notice');
    return {
      totalItems: items.length,
      itemsWithImage: withImg,
      noticeText: notice ? notice.innerText.trim() : null,
      // 检查图片 src 是否互不相同（确认不是同一张重复）
      distinctSrc: new Set(items.map(el => el.querySelector('img')?.src).filter(Boolean)).size,
    };
  })()`);

  check('10 张里前 8 张全部导入（不是只进 1 张）', result.itemsWithImage === 8,
    `导入成功 ${result.itemsWithImage} 张 / 共 ${result.totalItems} 个位置`);
  check('8 张图片互不相同', result.distinctSrc === 8, `不同图片数 ${result.distinctSrc}`);
  check('超出容量时有提示', !!result.noticeText && /超出|未导入/.test(result.noticeText),
    result.noticeText || '(无提示)');

  // 再测：只选 3 张，应全部导入且提示成功
  await ev(`(() => { localStorage.removeItem('lumiere_tree_polaroids_v1'); return true; })()`);
  await send('Page.reload');
  await sleep(6000);
  await ev(`(async () => {
    const btn = [...document.querySelectorAll('.pill-btn')].find(b => /相册管理/.test(b.innerText));
    btn?.click(); await new Promise(r=>setTimeout(r,700)); return true;
  })()`);
  const doc2 = await send('DOM.getDocument', { depth: -1 });
  const q2 = await send('DOM.querySelectorAll', { nodeId: doc2.root.nodeId, selector: 'input[type=file][multiple]' });
  await send('DOM.setFileInputFiles', { nodeId: q2.nodeIds[0], files: files.slice(0, 3) });
  await sleep(3500);

  const result2 = await ev(`(() => {
    const items = [...document.querySelectorAll('.gallery-item')];
    const imgs = items.map(el => el.querySelector('.gallery-thumb img')).filter(Boolean);
    const notice = document.querySelector('.gallery-notice');
    // 现在默认有 8 张内置照片，导入 3 张后总数仍是 8。
    // 正确的判据是「前 3 张换成了 data: URL（用户上传）」，后 5 张仍是 /photos/ 内置图。
    const dataUrls = imgs.filter(im => (im.getAttribute('src') || '').startsWith('data:'));
    const builtin = imgs.filter(im => (im.getAttribute('src') || '').includes('/photos/'));
    return {
      totalImgs: imgs.length,
      userUploaded: dataUrls.length,
      builtinRemaining: builtin.length,
      noticeText: notice ? notice.innerText.trim() : null,
    };
  })()`);
  check('选 3 张时导入 3 张（前 3 张换成上传图）', result2.userUploaded === 3,
    `上传 ${result2.userUploaded} 张 / 内置 ${result2.builtinRemaining} 张 / 共 ${result2.totalImgs}`);
  check('选 3 张时提示成功', !!result2.noticeText && /成功导入\s*3/.test(result2.noticeText),
    result2.noticeText || '(无提示)');

  // 刷新后照片应还在（验证 localStorage 持久化）
  await send('Page.reload');
  await sleep(6000);
  const persisted = await ev(`(() => {
    const btn = [...document.querySelectorAll('.pill-btn')].find(b => /相册管理/.test(b.innerText));
    btn?.click();
    return new Promise(r => setTimeout(() => {
      const items = [...document.querySelectorAll('.gallery-item')];
      const imgs = items.map(el => el.querySelector('.gallery-thumb img')).filter(Boolean);
      const dataUrls = imgs.filter(im => (im.getAttribute('src') || '').startsWith('data:'));
      r({ withImg: imgs.length, userUploaded: dataUrls.length });
    }, 900));
  })()`);
  check('刷新后上传的 3 张仍在（持久化正常）', persisted.userUploaded === 3,
    `刷新后上传 ${persisted.userUploaded} 张 / 共 ${persisted.withImg} 张`);

} catch (e) {
  check('测试执行', false, String(e && e.message || e));
} finally {
  chrome.kill('SIGKILL'); await sleep(300);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  try { fs.rmSync(imgDir, { recursive: true, force: true }); } catch {}
}

const passed = checks.filter(c => c.pass).length;
console.log(JSON.stringify({ passed, total: checks.length, checks }, null, 2));
process.exit(passed === checks.length ? 0 : 1);

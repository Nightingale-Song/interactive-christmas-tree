/**
 * 通过 GitHub Contents API 推送变更，绕过 git push。
 * 场景：git push 网络不通（代理失效/连接重置），但 gh api 可用。
 *
 * 用法：node bench/push-via-api.mjs
 * 会自动读取：
 *   - 远端 main 当前 HEAD 与 tree
 *   - 要推送的文件清单（写在 FILES 里）
 *   - 提交信息（写在 MESSAGE 里）
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const OWNER = 'Nightingale-Song';
const REPO = 'interactive-christmas-tree';
const BRANCH = 'main';
const REPO_ROOT = 'F:/interactive-christmas-tree';

const MESSAGE = `feat: 接入用户本地的 8 张照片作为默认拍立得

来源：桌面「相册」文件夹 1-8.jpg，用户确认可以公开。

处理：
- 压缩：长边 1280px、JPEG q82，38MB -> 1.02MB（每张 100-180KB）
- 剥离 EXIF（含拍摄时间、GPS 等隐私信息）
- 按 EXIF 方向校正，避免手机竖拍照片横躺
- 输出到 public/photos/，走静态资源不占 localStorage

工程改动：
- PolaroidItem 新增 imageUrl 字段，与 imageDataUrl 并存
  imageDataUrl 优先（用户临时上传），否则用内置静态图
- 内置照片不写 localStorage：8 张 base64 约 1.4MB，
  接近 5MB 配额上限，且每个访客都要重传
- 路径用 import.meta.env.BASE_URL 拼前缀
  写死 /photos/ 在 GitHub Pages 子路径下会 404
- polaroidRenderer / GalleryModal 两处渲染都支持 imageUrl

新增 scripts/compress-photos.py（可复用）、bench/photos-test.mjs。

顺带修正 bench/batch-import.mjs 的过时断言：
现在默认有 8 张内置图，导入 3 张后缩略图总数仍是 8，
改为验证前 3 张确实换成了 data: URL 上传图。

串行全量 52/52 通过。`;

const FILES = [
  // 源码改动
  'src/types.ts',
  'src/config/themes.ts',
  'src/core/polaroidRenderer.ts',
  'src/components/GalleryModal.tsx',
  // 测试与脚本
  'bench/batch-import.mjs',
  'bench/photos-test.mjs',
  'bench/push-via-api.mjs',
  'scripts/compress-photos.py',
  'scripts/fix-photo-paths.py',
  // 照片
  'public/photos/photo-1.jpg',
  'public/photos/photo-2.jpg',
  'public/photos/photo-3.jpg',
  'public/photos/photo-4.jpg',
  'public/photos/photo-5.jpg',
  'public/photos/photo-6.jpg',
  'public/photos/photo-7.jpg',
  'public/photos/photo-8.jpg',
];

function ghJson(args) {
  const out = execSync(`gh ${args}`, { encoding: 'utf8', maxBuffer: 100 * 1024 * 1024 });
  return JSON.parse(out);
}

const baseSha = execSync(
  `gh api repos/${OWNER}/${REPO}/git/ref/heads/${BRANCH} --jq .object.sha`,
  { encoding: 'utf8' }
).trim();
console.log('远端 main:', baseSha);

const baseCommit = ghJson(`api repos/${OWNER}/${REPO}/git/commits/${baseSha}`);
console.log('远端 tree:', baseCommit.tree.sha);

function tmpFile(name, obj) {
  const p = path.join(process.env.TEMP || '/tmp', `${name}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(p, JSON.stringify(obj), 'utf8');
  return p;
}

function uploadBlob(relPath) {
  const abs = path.join(REPO_ROOT, relPath);
  if (!fs.existsSync(abs)) throw new Error(`文件不存在: ${abs}`);
  const buf = fs.readFileSync(abs);
  const f = tmpFile('blob', { content: buf.toString('base64'), encoding: 'base64' });
  try {
    const r = ghJson(`api repos/${OWNER}/${REPO}/git/blobs --input "${f}"`);
    const kb = (buf.length / 1024).toFixed(0);
    console.log(`  ${relPath}  ${kb}KB -> ${r.sha.slice(0, 10)}`);
    return r.sha;
  } finally {
    fs.unlinkSync(f);
  }
}

console.log(`\n上传 ${FILES.length} 个文件...`);
const tree = FILES.map((p) => ({ path: p, mode: '100644', type: 'blob', sha: uploadBlob(p) }));

const tf = tmpFile('tree', { base_tree: baseCommit.tree.sha, tree });
const newTree = ghJson(`api repos/${OWNER}/${REPO}/git/trees --input "${tf}"`);
fs.unlinkSync(tf);
console.log('\n新 tree:', newTree.sha);

const cf = tmpFile('commit', { message: MESSAGE, tree: newTree.sha, parents: [baseSha] });
const newCommit = ghJson(`api repos/${OWNER}/${REPO}/git/commits --input "${cf}"`);
fs.unlinkSync(cf);
console.log('新 commit:', newCommit.sha);

const rf = tmpFile('ref', { sha: newCommit.sha, force: false });
try {
  execSync(`gh api -X PATCH repos/${OWNER}/${REPO}/git/refs/heads/${BRANCH} --input "${rf}"`, { encoding: 'utf8' });
  console.log('ref 已更新');
} finally {
  fs.unlinkSync(rf);
}

console.log(JSON.stringify({ newCommit: newCommit.sha, files: FILES.length }, null, 2));

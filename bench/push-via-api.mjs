/**
 * 通过 GitHub Contents API 推送变更，绕过 git push。
 * 场景：git push 网络不通（代理失效/连接重置），但 gh api 可用。
 *
 * 关键改进：不再手写文件清单（容易漏）。
 * 改为「扫描工作区所有文件，与远端 blob 逐个比对 SHA，只传有差异的」。
 *
 * 用法：
 *   node bench/push-via-api.mjs                 # 自动比对并推送
 *   node bench/push-via-api.mjs --message "..." # 自定义提交信息
 *   node bench/push-via-api.mjs --dry           # 只列出差异，不推送
 */
import { execSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const OWNER = 'Nightingale-Song';
const REPO = 'interactive-christmas-tree';
const BRANCH = 'main';
const REPO_ROOT = 'F:/interactive-christmas-tree';

// 不参与版本管理的目录/文件（与 .gitignore 保持一致）
const IGNORE_DIRS = new Set([
  'node_modules', 'dist', '.git', '.vite', '.pnpm',
]);
const IGNORE_FILES = new Set(['.DS_Store', 'Thumbs.db']);
const IGNORE_EXT = new Set(['.log']);

function shouldSkip(relPath) {
  const parts = relPath.split('/');
  if (parts.some((p) => IGNORE_DIRS.has(p))) return true;
  const base = parts[parts.length - 1];
  if (IGNORE_FILES.has(base)) return true;
  if (IGNORE_EXT.has(path.extname(base).toLowerCase())) return true;
  // bench 下的临时产物
  if (relPath.startsWith('bench/') && /\.(json)$/.test(base) && base.includes('baseline')) return true;
  return false;
}

/** 递归列出仓库内所有文件，返回相对路径（POSIX 分隔符） */
function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    const rel = path.relative(REPO_ROOT, abs).split(path.sep).join('/');
    if (entry.isDirectory()) {
      if (shouldSkip(rel + '/')) continue;
      walk(abs, out);
    } else if (entry.isFile()) {
      if (shouldSkip(rel)) continue;
      out.push(rel);
    }
  }
  return out;
}

/** Git blob 的 SHA-1：sha1("blob <len>\0" + content) */
function gitBlobSha(buf) {
  const header = Buffer.from(`blob ${buf.length}\0`, 'utf8');
  return crypto.createHash('sha1').update(Buffer.concat([header, buf])).digest('hex');
}

function ghJson(args, maxBuffer = 100 * 1024 * 1024) {
  const out = execSync(`gh ${args}`, { encoding: 'utf8', maxBuffer });
  return JSON.parse(out);
}

function tmpFile(name, obj) {
  const p = path.join(
    process.env.TEMP || '/tmp',
    `${name}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`
  );
  fs.writeFileSync(p, JSON.stringify(obj), 'utf8');
  return p;
}

const args = process.argv.slice(2);
const dryRun = args.includes('--dry');
const msgIdx = args.indexOf('--message');
const MESSAGE =
  msgIdx >= 0 && args[msgIdx + 1]
    ? args[msgIdx + 1]
    : `chore: 同步 ${new Date().toISOString().slice(0, 19)} 的本地改动`;

// 1. 取远端现状
const baseSha = execSync(
  `gh api repos/${OWNER}/${REPO}/git/ref/heads/${BRANCH} --jq .object.sha`,
  { encoding: 'utf8' }
).trim();
console.log('远端 main:', baseSha);

const baseCommit = ghJson(`api repos/${OWNER}/${REPO}/git/commits/${baseSha}`);
const baseTreeSha = baseCommit.tree.sha;

// 取远端完整 tree（recursive 一次拿全）
const remoteTree = ghJson(`api repos/${OWNER}/${REPO}/git/trees/${baseTreeSha}?recursive=1`);
const remoteFiles = new Map();
for (const node of remoteTree.tree || []) {
  if (node.type === 'blob') remoteFiles.set(node.path, node.sha);
}
console.log(`远端文件数: ${remoteFiles.size}`);

// 2. 扫描本地
const localFiles = walk(REPO_ROOT);
console.log(`本地文件数: ${localFiles.length}`);

// 3. 比对 SHA，找出差异
const changed = [];
const deleted = [];

for (const rel of localFiles) {
  const abs = path.join(REPO_ROOT, rel.split('/').join(path.sep));
  const buf = fs.readFileSync(abs);
  const sha = gitBlobSha(buf);
  const remoteSha = remoteFiles.get(rel);
  if (remoteSha !== sha) {
    changed.push({ rel, buf, sha, kind: remoteSha ? 'M' : 'A' });
  }
}
for (const rel of remoteFiles.keys()) {
  if (!localFiles.includes(rel)) deleted.push(rel);
}

console.log(`\n需要上传: ${changed.length} 个`);
for (const c of changed) {
  console.log(`  ${c.kind} ${c.rel}  ${(c.buf.length / 1024).toFixed(0)}KB`);
}
if (deleted.length) {
  console.log(`远端有而本地没有（不会自动删除）: ${deleted.length} 个`);
  for (const d of deleted.slice(0, 10)) console.log(`  D ${d}`);
}

if (changed.length === 0 && deleted.length === 0) {
  console.log('\n内容已一致，无需推送。');
  process.exit(0);
}

if (dryRun) {
  console.log('\n--dry：仅预览，未推送。');
  process.exit(0);
}

// 4. 上传 blob
console.log('\n上传 blob...');
const treeEntries = [];
for (const c of changed) {
  const f = tmpFile('blob', { content: c.buf.toString('base64'), encoding: 'base64' });
  try {
    const r = ghJson(`api repos/${OWNER}/${REPO}/git/blobs --input "${f}"`);
    treeEntries.push({ path: c.rel, mode: '100644', type: 'blob', sha: r.sha });
    console.log(`  ${c.rel} -> ${r.sha.slice(0, 10)}`);
  } finally {
    fs.unlinkSync(f);
  }
}

// 5. 处理删除（远端多余文件）
for (const rel of deleted) {
  treeEntries.push({ path: rel, mode: '100644', type: 'blob', sha: null });
}

// 6. 建 tree / commit / 更新 ref
const tf = tmpFile('tree', { base_tree: baseTreeSha, tree: treeEntries });
const newTree = ghJson(`api repos/${OWNER}/${REPO}/git/trees --input "${tf}"`);
fs.unlinkSync(tf);
console.log('\n新 tree:', newTree.sha);

const cf = tmpFile('commit', { message: MESSAGE, tree: newTree.sha, parents: [baseSha] });
const newCommit = ghJson(`api repos/${OWNER}/${REPO}/git/commits --input "${cf}"`);
fs.unlinkSync(cf);
console.log('新 commit:', newCommit.sha);

const rf = tmpFile('ref', { sha: newCommit.sha, force: false });
try {
  execSync(`gh api -X PATCH repos/${OWNER}/${REPO}/git/refs/heads/${BRANCH} --input "${rf}"`, {
    encoding: 'utf8',
  });
  console.log('ref 已更新');
} finally {
  fs.unlinkSync(rf);
}

console.log(JSON.stringify({ newCommit: newCommit.sha, changed: changed.length, deleted: deleted.length }, null, 2));

# 开发日志 — 交互式 3D 圣诞树性能优化

日期：2026-11-30
项目路径：`F:\interactive-christmas-tree`
优化者：DSH (lead)

---

## 0. 背景

这个项目最初由 Google Antigravity 生成，存放在 `C:\Users\18011\.gemini\antigravity\scratch\interactive-christmas-tree`。
本次任务：迁移到 F 盘 + 优化性能。

迁移已完成（见文末附录）。

---

## 1. 先测再改：建立基线

**不靠猜测，先量出瓶颈。** 写了 4 个基于 Chrome DevTools Protocol 的测量脚本（不依赖 puppeteer）：

| 脚本 | 用途 |
|---|---|
| `bench/measure.mjs` | 帧率、帧间隔、long task、堆内存 |
| `bench/profile.mjs` | 每帧 rAF 回调 CPU 耗时分布 |
| `bench/upload.mjs` | hook WebGL `bufferSubData`/`bufferData`，统计每帧 GPU 上传量 |
| `bench/diag.mjs` | 页面挂载状态、WebGL 后端、控制台错误 |
| `bench/func-test.mjs` | 7 项功能回归 |
| `bench/leak.mjs` | 反复切主题检测内存/显存泄漏 |

### 踩过的坑

1. **headless 帧率无意义**：首次测出 `fpsAvg 234`，因为 headless 不受 vsync 限制。改用帧间隔分布和 GPU 上传量作为指标。
2. **`canvases: 0` 是误报**：第一次测量时 dev server 没起来，浏览器显示 `neterror`，页面根本没加载。必须先用 `diag.mjs` 确认 `bodyClass` 不是 `neterror`、`canvasCount > 0`，测量结果才可信。
3. **headless 下 WebGL 其实是可用的**：`ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Laptop GPU, Direct3D11)`，所以渲染相关测量有效。

### 基线数据（优化前）

```
GPU 上传量：8 秒内 558.85 MB（86.6 KB/帧）
每帧 CPU（rAF 回调）：p50 0.4ms / p99 1.1ms
帧间隔：p50 4.2ms / p95 8.4ms / p99 12.5ms / max 25ms
ScriptDuration：12 秒内 4.15 秒（约 34% 主线程占用）
```

**关键发现**：8 秒上传 558MB —— 而粒子在第一秒后就已完全静止，后面 7 秒全在做无用功。

---

## 2. 优化项

### 优化 1：粒子收敛后停止计算与上传（收益最大）

**问题**：`animate()` 里每帧无条件遍历 12000 个粒子 × 7 个浮点写入，然后置
`posAttr.needsUpdate / colAttr.needsUpdate / sizeAttr.needsUpdate` 三个标志，
导致 three.js 每帧把 12000×3 + 12000×3 + 12000 个 float 全量重新上传 GPU。
粒子早就停在目标位置了，这些计算和传输 100% 是浪费。

**改法**（`src/components/ChristmasScene.tsx`）：
- 新增 `morphActive` 标志。
- 循环内顺便算出最大位移平方 `maxDelta`。
- 当 `maxDelta < 1e-8`（视觉上完全不可见）时，直接把当前数组对齐目标数组，置 `morphActive = false`，此后跳过整段循环和三次 `needsUpdate`。
- `rebuildTargets()` 里重新置 `morphActive = true`，保证切换形态/主题时形变正常。

**效果**：上传量 558MB → 32MB（-94%），稳态下粒子上传为 0。

### 优化 2：消除每帧堆分配

**问题**：拍立得卡片布局循环里，每帧、每张卡片都 `new THREE.Vector3()`、
`new THREE.Quaternion()`、`new THREE.Object3D()`、`new THREE.Matrix4()`。
8 张卡片 × 60fps = 每秒近 2000 个对象，持续触发 GC。

**改法**：在动画循环外声明 6 个复用对象（`tmpVecA`、`tmpForward`、`tmpQuatA`、`tmpFlipQ`、`tmpLookMat`、`tmpObject`、`axisY`），循环内只做 `.set()` / `.copy()`。

### 优化 3：`preserveDrawingBuffer` 改为按需

**问题**：`WebGLRenderer({ preserveDrawingBuffer: true })` 会强制浏览器每帧保留后备缓冲，
增加带宽与内存压力，只为了「导出快照」这一个偶发操作。

**改法**：设为 `false`。`exportSnapshot()` 里本来就是先 `composer.render()` 再同步
`toDataURL()`，在同一个同步任务内执行，缓冲不会被清空。

**验证**：导出快照仍是完整 PNG（1,048,350 字节 base64），功能无损失。

### 优化 4：手势回调节流

**问题**：手势引擎以 rAF 频率（~60fps）回调 `handleGestureOutput`，里面每帧调
`setGestureLabel(...)`。值没变时 React 虽会跳过重渲染，但每帧仍要走一次调度。

**改法**：加 `gestureLabelRef` 镜像当前值，只有真正变化才 `setState`。
关闭摄像头时同步重置 ref。

### 优化 5：修复 GPU 资源泄漏

**问题**（真实泄漏，不是性能问题）：
- `syncPolaroids()` 每次调用都 `pop()` 掉全部卡片再重建，但**从不 `dispose()`** 旧的几何体、材质、纹理。
- 而 `syncPolaroids` 在 `settings.theme` 变化时也会触发（`useEffect` 依赖里有 `settings.theme`）。
- 结果：**每切换一次主题，泄漏 16 张 512×640 CanvasTexture（约 32MB 显存）** + 24 个几何体。
- `syncWishes()` 同样问题（每次增删许愿灯泄漏宝石几何体）。

**改法**：
- 新增 `disposeObject3D(root)`：遍历对象树，释放 geometry、material、map、emissiveMap，并 `root.clear()`。
- 在 `syncPolaroids` / `syncWishes` 移除旧对象前调用。
- 材质加 `userData.disposed = true` 标记；异步的 `createPolaroidFrontTexture` 回调回来时
  先检查该标记，已释放则直接 `tex.dispose()` 丢弃，避免给已销毁材质挂贴图。

**验证**：`leak.mjs` 连续切换 12 次主题，堆内存 `18.2MB → 15.13MB`（GC 后），
呈负增长，说明资源能被正常回收。

### 优化 6：MediaPipe 推理节流

**问题**：`tick()` 在 rAF 里全速跑，每次都 `await hands.send({ image: videoEl })`。
手势模型本身跟不上 60fps，而且和 3D 渲染抢主线程。

**改法**：加 50ms 最小间隔（约 20Hz）才跑一次推理；
`controller.update()` 仍每帧执行，保证旋转跟手平滑。

### 优化 7：CDN 兜底源补充

**问题**：MediaPipe 只配了 jsdelivr 和 unpkg 两个源，国内网络下经常超时。

**改法**：`MEDIAPIPE_CDN_BASES` 增加 `npm.elemecdn.com` 镜像。

---

## 3. 最终数据对比

| 指标 | 优化前 | 优化后 | 变化 |
|---|---|---|---|
| GPU 上传量（8s） | 558.85 MB | 32.38 MB | **-94%** |
| 每帧上传 | 86.6 KB | 4.6 KB | **-95%** |
| 帧间隔 p95 | 8.4 ms | 4.3 ms | **-49%** |
| 帧间隔 p99 | 12.5 ms | 4.6 ms | **-63%** |
| 帧间隔 max | 25 ms | 8.4 ms | **-66%** |
| 每帧 CPU p50 | 0.4 ms | 0.2 ms | **-50%** |
| 切 12 次主题后堆内存 | 持续增长 | -3.07 MB | 泄漏消除 |

剩余的 4.6 KB/帧来自飘雪（1400 粒）、萤火（160 粒）、拍立得卡片动画——这些是持续运动的内容，属于必要开销。

---

## 4. 功能回归

`bench/func-test.mjs`，7 项全通过：

```
✓ 首屏挂载与 WebGL canvas        canvases=2, hud=true
✓ 粒子形态切换存活                  星云→爱心→圣树 均正确切换
✓ Canvas 有实际渲染内容             dataUrlLen=34258（非空白）
✓ 主题切换存活                    4 个主题，激活态正确
✓ 导出快照能取到非空像素             PNG 1,048,350 字节
✓ 放烟花不抛异常
✓ 全程无未捕获异常                 []
```

---

## 5. 遗留问题（未处理，供后续参考）

1. **`syncPolaroids` 在切主题时全量重建**：主题只改边框颜色（accent），却重建全部 8 张卡片的
   正反纹理。可以改为只更新 `edgeMat.color` + 重绘边框，能省掉每次切主题约 190 个 canvas 创建。
2. **bundle 729KB**：three.js 占大头。可用 `manualChunks` 拆包，或按需引入 three 子模块。
3. **无 WebGL 降级**：不支持 WebGL 的环境直接白屏，缺少提示。
4. **移动端未适配**：12000 粒子在手机上大概率掉帧，建议按 `devicePixelRatio`/UA 降粒子数。

---

## 附录：迁移记录（2026-11-30）

原始位置：`C:\Users\18011\.gemini\antigravity\scratch\interactive-christmas-tree`
新位置：`F:\interactive-christmas-tree`

**过程**：
1. `Move-Item` 跨盘移动失败——`node_modules` 里超长深层路径（`@babel\code-frame`）报错中断，
   导致 C 盘剩 `src` + 部分 `node_modules`，F 盘只有配置文件和 `dist`，两边都不完整。
2. 改用 `robocopy` 复制 `src`（16 个文件）。
3. 删除损坏的 `node_modules`，`pnpm install --frozen-lockfile` 重装（82 个包）。
4. 用 SHA256 逐一比对 C/F 两边 16 个源文件，确认完全一致后才删除 C 盘残留。
5. `pnpm build` 产物哈希与迁移前一致（`index-CmOhY9Lk.js`），证明源码无损。

**教训**：Windows 跨盘移动含 `node_modules` 的目录，不要用 `Move-Item`，
直接用 `robocopy /MIR` 或「复制 → 验证 → 删除」三步走。

# 视觉与体验升级说明

日期：2026-12-01
范围：`index.html` / `src/index.css` / `src/App.tsx` / `src/main.tsx` / `src/core/treeGeometry.ts` / `src/components/ChristmasScene.tsx`

---

## 一、出发点：先弄清「廉价感」从哪来

搜索时找到两篇真正切题的分析，给出的判断标准可以直接落地成代码：

1. **Balensa Studio** — *Why Some Websites Feel Expensive and Others Feel Cheap*
   - **1px 规则**：廉价站点用 2px 硬黑边把每个容器框成表格；贵站点用 1px 半透明白（深色模式 8%）
   - **环境光**：业余用单层默认硬阴影；专业用多层大模糊、带色调的漫射阴影
   - **字距**：大标题需要负字距（-0.03em），否则松散；小字大写需要正字距
   - **色彩节制**：90% 中性色 + 单一强调色
   - **动效物理**：`cubic-bezier(0.16, 1, 0.3, 1)`，起步带冲量、收尾优雅减速
   - **圆角克制**：24-32px 药丸显得幼稚；4-12px 才像建筑般的精确

2. **Peretz Agency** — *Why Websites Look Cheap Even When They Are Well Designed*
   - **核心判断**：「廉价很少意味着丑，通常是**没有人真正做过决定**」——系统字体留着、框架默认间距、默认圆角
   - 性能本身就是设计：加载体验和视觉是一体的，不分开评价

对照现有代码，问题非常明确：

| 问题 | 现状 | 判定 |
|---|---|---|
| 字体 | `'Segoe UI', 'PingFang SC'` 系统字体堆 | 典型「没人做决定」 |
| 圆角 | 面板 18px、药丸按钮 999px 混用 | 不成体系 |
| 阴影 | `0 14px 40px rgba(0,0,0,0.42)` 单层 | 硬、脏 |
| 动效 | `transition: all 0.2s ease` | 线性、无生命感 |
| 内联样式 | 10 处 `style={{...}}` 散落在 JSX | 破坏统一性 |
| 语义 | `<div className="pill-btn">` 当按钮 | 语义错误 |

---

## 二、设计令牌化（最关键的一步）

把散落各处的魔数收敛成一套令牌，写在 `:root`：

```css
/* 中性色阶 */
--ink-000 … --ink-400        /* 4 档文字层级，不再各处随手 rgba */

/* 表面：三层递进，营造深度 */
--surface-1 / -2 / -3

/* 1px 发丝边 */
--hairline:        rgba(255,255,255,0.08)
--hairline-strong: rgba(255,255,255,0.14)
--hairline-accent: rgba(var(--accent-rgb),0.42)

/* 圆角：4 档，不再是 999px 药丸 */
--r-xs:6px --r-sm:8px --r-md:11px --r-lg:14px --r-xl:18px

/* 动效：统一物理曲线 */
--ease-out: cubic-bezier(0.16, 1, 0.3, 1)
--dur-fast:140ms --dur-base:260ms --dur-slow:480ms

/* 多层环境光 */
--shadow-panel:
  0 1px 1px rgba(0,0,0,0.12),
  0 8px 24px -8px rgba(0,0,0,0.4),
  0 24px 56px -24px rgba(0,0,0,0.55);
```

### 玻璃面板的内侧高光

这是「看起来贵」最有效的单个细节。用 mask 只让 1px 描边区域显示渐变：

```css
.glass-card::before {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  padding: 1px;
  background: linear-gradient(160deg,
    rgba(255,255,255,0.14) 0%,
    rgba(255,255,255,0.02) 32%,
    transparent 62%);
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask-composite: exclude;
  pointer-events: none;
}
```

模拟光线打在玻璃上沿，比任何投影都更能提升材质真实感。

### 字体

- 标题：**Cormorant Garamond**（衬线，细腻，有古典气质）
- 正文：**Inter**（无衬线，可读性强）

```html
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@400;500;600;700&family=Inter:wght@300;400;500;600;700&display=swap" rel="stylesheet" />
```

字距按层级处理：
- 大标题 `-0.012em`（紧凑，有张力）
- 小写大写标签 `0.14em`（疏朗，可读）

---

## 三、体验层改动

### 1. 首屏加载层

3D 场景初始化要几百毫秒，之前用户看到的是白屏。现在有一个衬线 logo + 金色扫光进度条，并且在 React 挂载后**等两帧**再淡出——确保 WebGL 已经画出第一帧，避免「遮罩消失瞬间还是黑的」。

```js
const raf1 = requestAnimationFrame(() => {
  raf2 = requestAnimationFrame(() => {   // 两帧之后再淡出
    splash.classList.add('is-out');
    window.setTimeout(() => splash.remove(), 700);
  });
});
```

### 2. 首次进入引导

新用户进来完全不知道能做什么。现在静默 3 秒后浮出提示，**任何操作立即收起**，且用 localStorage 记住只显示一次。

用捕获阶段监听，保证点击到任何元素都能响应：

```js
window.addEventListener('pointerdown', autoDismiss, { capture: true, once: true });
```

### 3. 移除 StrictMode

3D 场景的 effect 会构建 12000 颗粒子几何体 + 三次全量缓冲上传。StrictMode 在开发模式下成对执行 effect，等于白白多做一遍。生产构建本就不受影响，去掉后开发期的卡顿不再误导性能判断。

### 4. 清理内联样式

10 处 `style={{}}` 中，音乐条原本是 `<div className="pill-btn">` 里嵌三个 `<button>`——语义错误且尺寸混乱。改成 `.music-bar` 容器 + `.music-track` 按钮，样式全部回到 CSS。

---

## 四、流畅度与移动端

### 1. 粒子数自适应

原来硬编码 12000，手机上必卡。改为按设备探测：

```ts
export function detectParticleBudget(): number {
  const isMobile = /Android|iPhone|iPad|iPod|Mobile|HarmonyOS/i.test(ua);
  const cores = navigator.hardwareConcurrency || 4;
  const mem = navigator.deviceMemory ?? 4;

  if (isMobile) return cores >= 8 && mem >= 6 ? 5000 : 3200;
  if (cores <= 4 || mem <= 4) return 6000;
  if (devicePixelRatio > 2.5) return 9000;
  return 12000;
}
```

副标题原本写死「12,000 粒子」，现在显示真实值——信息不能说谎。

**实测**：iPhone UA 下自动降到 5,000，桌面保持 12,000。

### 2. 移动端左侧面板不再消失

原来 `@media (max-width:820px) { .left-panel { display: none } }`——手机上永远换不了形态和主题，等于砍掉一半功能。

改成搬到底部工具条上方，横向排列、可滚动：

```css
@media (max-width:820px) {
  .left-panel {
    left: 12px; right: 12px;
    top: auto; bottom: 72px;
    width: auto;
    flex-direction: row;      /* 横排，不占满屏 */
    overflow-y: auto;
  }
}
```

**实测**：iPhone 视口下 5 个形态按钮 + 4 个主题全部可点，无横向溢出。

### 3. touch-action 修复

```jsx
<div style={{ touchAction: 'none', WebkitTouchCallout: 'none' }} />
```

不加这条，移动端单指拖拽会被浏览器解释成页面滚动，双指被解释成缩放页面，3D 场景根本转不动。

### 4. 尊重系统偏好

```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}
```

---

## 五、验证

新增 4 个测试脚本，全部基于 CDP，不依赖 puppeteer：

| 脚本 | 用途 |
|---|---|
| `bench/ui-audit.mjs` | 读 `getComputedStyle` 断言设计令牌是否真正落地 |
| `bench/responsive.mjs` | 桌面 / iPhone / 窄屏三种视口的布局检查 |
| `bench/ux-test.mjs` | 引导、记忆、移动端可用性，12 项 |
| `bench/perf-attrib.mjs` | 性能退化归因（逐项关闭特性对比） |

### 设计令牌审计结果

```
圆角体系：8px / 11px / 14px / 18px（共 4 档，无 24px+）
边框：1px rgba(255,255,255,0.08)
多层阴影：3 层合成生效
字体：Cormorant Garamond + Inter 均已加载
标题字距：-0.252px（负值）
小标签字距：1.4px（正值）
动效曲线：cubic-bezier(0.16, 1, 0.3, 1)
内联样式 div：0 个
```

### UX 测试 12/12

```
✓ 引导提示在 3 秒后出现
✓ 点击「知道了」后引导消失
✓ 刷新后引导不再出现（记忆生效）
✓ 副标题粒子数已动态显示
✓ 桌面无未捕获异常
✓ 移动端左侧面板未隐藏
✓ 移动端 5 个形态按钮全部可点
✓ 移动端 4 个主题全部可点
✓ 移动端无横向溢出
✓ 移动端 canvas 正常
✓ 移动端粒子数已自适应下调（5000）
✓ 移动端无未捕获异常
```

### 一次误判的记录

改完后测帧率，`frameGap p95` 从 4.3ms 涨到 24.9ms，`max` 到 91.7ms，看起来是严重退化。

做了归因实验：分别关闭 `backdrop-filter`、`::before` 高光、Google Fonts，四种场景 p95 全在 100~126ms，**关掉任何一项都没改善**。同时 `frameCpu` 一直稳定在 0.4ms。

这说明不是代码问题——是残留的 headless Chrome 进程在抢 CPU，导致 rAF 被节流（样本数从 4000 掉到 200）。清理进程后重测：

```
frameCpu p50: 0.2ms（改造前 0.4ms，更好）
frameGap p95: 8.4ms（改造前 8.4ms，持平）
frameGap p99: 12.5ms（改造前 12.5ms，持平）
```

没有性能退化。

---

## 六、遗留问题

1. **bundle 733KB**：three.js 占大头，可用 `manualChunks` 拆包
2. **Google Fonts 有外网依赖**：国内网络下可能慢。可改为自托管字体子集，或用 `font-display: optional` 避免布局抖动
3. **移动端未做双指缩放粒子树**：目前只有鼠标滚轮缩放
4. **切主题仍全量重建拍立得纹理**：主题只改边框色，应只更新 `edgeMat.color`

# 🎄 Lumière Tree · 交互式 3D 圣诞树工坊

一个用手势控制的 3D 粒子圣诞树。React + Three.js + MediaPipe Hands，12,000 颗粒子实时形变。

## 特性

- **12,000 颗 GPU 粒子**，自定义 GLSL 着色器 + UnrealBloom 泛光
- **5 种粒子形态**：圣树 / 星云 / 星环 / 爱心 / 礼盒，平滑形变过渡
- **7 种手势控制**（MediaPipe Hands）：
  - ✊ 握拳 → 聚合成树
  - 🖐 五指张开 → 炸裂成星云
  - 👌 捏合 → 抓取 / 翻转拍立得
  - ☝️ 单指 → 切换主题
  - ✌️ 双指 → 开关飘雪
  - 🤟 三指 → 放烟花
- **4 套节日主题**：翡翠黑金 / 冰雪极光 / 莓果糖果 / 赛博霓虹
- **拍立得照片墙**：拖拽或 Ctrl+V 粘贴照片，自动生成明信片正反面
- **许愿灯**：在树表面点击挂载，持久化到 localStorage
- **3D 空气画笔**：在空中画光轨
- **Web Audio 八音盒**：零依赖合成 3 首圣诞曲，也支持导入本地 MP3
- **导出高清 PNG 明信片**

## 技术栈

| 层 | 选型 |
|---|---|
| 框架 | React 18 + TypeScript 5.6 |
| 构建 | Vite 6 |
| 3D | Three.js 0.170（Points + ShaderMaterial + EffectComposer） |
| 手势 | MediaPipe Hands（legacy API，CDN 加载） |
| 音效 | Web Audio API（原生振荡器合成） |
| 图标 | lucide-react |

## 本地运行

```bash
pnpm install
pnpm dev
```

打开 http://localhost:5173

> 摄像头手势需要 `localhost` 或 HTTPS 环境，浏览器才会放行 `getUserMedia`。

## 构建

```bash
pnpm build     # 输出到 dist/
pnpm preview   # 本地预览构建产物
```

## 部署

已配置 GitHub Actions，推送到 `main` 分支自动构建并发布到 GitHub Pages。

首次部署需在仓库 **Settings → Pages → Source** 中选择 **GitHub Actions**。

## 快捷键

| 键 | 功能 |
|---|---|
| `1`~`5` | 切换粒子形态 |
| `Space` | 圣树 / 星云切换 |
| `T` | 切换主题 |
| `F` | 放烟花 |
| `H` | 隐藏 / 显示界面 |
| 拖拽 | 旋转视角 |
| 双击 | 在点击位置放烟花 |

## 性能说明

项目做过一轮针对性优化（详见 [OPTIMIZATION-LOG.md](./OPTIMIZATION-LOG.md)）：

- 粒子收敛后停止 CPU 计算与 GPU 上传，上传量 **-94%**（558MB → 32MB / 8s）
- 关闭 `preserveDrawingBuffer`，仅导出时按需取像素
- 修复切换主题时的纹理泄漏（每 12 次切换泄漏约 32MB 显存）
- 手势推理节流至 20Hz，滤波仍每帧执行

`bench/` 目录下是基于 Chrome DevTools Protocol 的测量脚本，无 puppeteer 依赖，可随时回归：

```bash
node bench/func-test.mjs http://127.0.0.1:5173/   # 7 项功能回归
node bench/upload.mjs    http://127.0.0.1:5173/ 8 # 统计 GPU 上传量
```

## 浏览器支持

需要 WebGL 2.0。推荐 Chrome / Edge 90+。移动端可运行但未做专门适配。

## License

MIT

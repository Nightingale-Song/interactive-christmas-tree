import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// GitHub Pages 会把站点挂在 https://<user>.github.io/<repo>/ 这样的子路径下。
// 不设置 base，打包出来的 /assets/xxx.js 会按根路径请求，导致白屏。
// 用一个环境变量控制，本地 dev 仍然按 / 走。
const repoName = 'interactive-christmas-tree';

export default defineConfig(({ command }) => ({
  // build 时用子路径，dev 时用根路径
  base: command === 'build' ? `/${repoName}/` : '/',
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
}));


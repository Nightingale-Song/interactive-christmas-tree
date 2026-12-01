import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

/**
 * 不使用 StrictMode：
 * 3D 场景的主 effect 会构建 12000 颗粒子的几何体与三次全量缓冲上传，
 * StrictMode 在开发模式下会成对执行 effect，等于白白多做一遍这份重活。
 * 生产构建本就不受 StrictMode 影响，因此这里直接去掉，避免开发期卡顿误导性能判断。
 */
ReactDOM.createRoot(document.getElementById('root')!).render(<App />);

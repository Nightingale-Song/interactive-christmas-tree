import { MEDIAPIPE_CDN_BASES } from '../config/themes';
import {
  classifyHandLandmarks,
  FilteredGestureOutput,
  GestureController,
  HandLandmark,
} from './gestureController';

interface MediaPipeHandsInstance {
  setOptions(options: Record<string, unknown>): void;
  onResults(cb: (res: { multiHandLandmarks?: HandLandmark[][] }) => void): void;
  send(input: { image: HTMLVideoElement }): Promise<void>;
  close(): Promise<void>;
}

declare global {
  interface Window {
    Hands?: new (config: { locateFile: (file: string) => string }) => MediaPipeHandsInstance;
  }
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[data-mp-src="${src}"]`);
    if (existing) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.dataset.mpSrc = src;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`加载失败: ${src}`));
    document.head.appendChild(script);
  });
}

export class CameraGestureEngine {
  private stream: MediaStream | null = null;
  private hands: MediaPipeHandsInstance | null = null;
  private rafId: number | null = null;
  private running = false;
  private busy = false;
  private controller = new GestureController();
  private latestLandmarks: HandLandmark[] | null = null;

  async start(
    videoEl: HTMLVideoElement,
    onUpdate: (out: FilteredGestureOutput) => void,
    onStatus: (status: 'loading' | 'active' | 'error', errorMsg?: string) => void,
  ): Promise<void> {
    this.stop();
    onStatus('loading');

    if (!navigator.mediaDevices?.getUserMedia) {
      onStatus('error', '当前浏览器不支持摄像头接口（需 localhost 或 HTTPS）');
      return;
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      videoEl.srcObject = this.stream;
      await videoEl.play();
    } catch {
      onStatus('error', '无法访问摄像头，请检查权限或继续使用鼠标/键盘交互');
      return;
    }

    let loadedBase = '';
    for (const base of MEDIAPIPE_CDN_BASES) {
      try {
        if (!window.Hands) {
          await loadScript(`${base}/hands.js`);
        }
        if (window.Hands) {
          loadedBase = base;
          break;
        }
      } catch {
        // try next CDN mirror
      }
    }

    if (!window.Hands || !loadedBase) {
      this.stopStreamOnly(videoEl);
      onStatus('error', '手势模型 CDN 加载失败（不影响鼠标/键盘全功能使用）');
      return;
    }

    try {
      this.hands = new window.Hands({
        locateFile: (file: string) => `${loadedBase}/${file}`,
      });
      this.hands.setOptions({
        maxNumHands: 1,
        modelComplexity: 1,
        minDetectionConfidence: 0.55,
        minTrackingConfidence: 0.55,
      });
      this.hands.onResults((results) => {
        const hand = results.multiHandLandmarks?.[0] ?? null;
        this.latestLandmarks = hand;
      });

      this.running = true;
      this.controller.reset();
      onStatus('active');

      // 手势推理在 rAF 里以 ~60fps 全速跑是浪费：模型本身跟不上，
      // 而且会和 3D 渲染抢主线程。限制到约 20Hz，渲染循环不受影响。
      const DETECT_INTERVAL_MS = 50;
      let lastDetectAt = 0;

      const tick = async () => {
        if (!this.running) return;
        const now = performance.now();

        if (
          now - lastDetectAt >= DETECT_INTERVAL_MS &&
          videoEl.readyState >= 2 &&
          this.hands &&
          !this.busy
        ) {
          lastDetectAt = now;
          this.busy = true;
          try {
            await this.hands.send({ image: videoEl });
          } catch {
            // ignore transient frame error
          } finally {
            this.busy = false;
          }
        }

        // 手势滤波仍然每帧更新，保证旋转跟手平滑
        const raw = this.latestLandmarks ? classifyHandLandmarks(this.latestLandmarks) : null;
        const filtered = this.controller.update(raw, now);
        onUpdate(filtered);
        this.rafId = requestAnimationFrame(() => {
          void tick();
        });
      };
      void tick();
    } catch {
      this.stop();
      onStatus('error', '手势引擎初始化失败');
    }
  }

  private stopStreamOnly(videoEl?: HTMLVideoElement | null): void {
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (videoEl) {
      videoEl.srcObject = null;
    }
  }

  stop(videoEl?: HTMLVideoElement | null): void {
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.hands) {
      void this.hands.close().catch(() => {});
      this.hands = null;
    }
    this.latestLandmarks = null;
    this.controller.reset();
    this.stopStreamOnly(videoEl);
  }
}

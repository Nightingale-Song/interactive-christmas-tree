import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Brush,
  Camera,
  CameraOff,
  Download,
  Eraser,
  Eye,
  EyeOff,
  Flame,
  Images,
  Music,
  Pause,
  Play,
  RotateCw,
  SkipForward,
  Snowflake,
  Sparkles,
  TreePine,
  Upload,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { ChristmasScene, ChristmasSceneHandle } from './components/ChristmasScene';
import { PARTICLE_COUNT } from './core/treeGeometry';
import { GalleryModal } from './components/GalleryModal';
import { StardustOverlay } from './components/StardustOverlay';
import { WishCreateModal, WishViewModal } from './components/WishModal';
import { SHAPE_LABELS, THEMES } from './config/themes';
import { ChristmasAudioEngine } from './core/audioEngine';
import { FilteredGestureOutput } from './core/gestureController';
import { CameraGestureEngine } from './core/mediapipeLoader';
import {
  compressImageFile,
  loadAutoStartCamera,
  loadPolaroids,
  loadWishes,
  saveAutoStartCamera,
  savePolaroids,
  saveWishes,
} from './core/storage';
import {
  GestureLabel,
  PolaroidItem,
  SceneSettings,
  ThemeId,
  TreeShapeId,
  WishItem,
} from './types';

const GESTURE_TEXT: Record<GestureLabel, string> = {
  none: '等待手势',
  fist: '✊ 握拳 · 聚合成树',
  open: '🖐 五指张开 · 炸裂照片墙',
  pinch: '👌 捏合 · 捏紧/松开切换正反面',
  one: '☝️ 单指 · 切换主题',
  two: '✌️ 双指 · 开关飘雪',
  three: '🤟 三指 · 绽放烟花',
};

export function App() {
  const sceneRef = useRef<ChristmasSceneHandle>(null);
  const audioRef = useRef<ChristmasAudioEngine | null>(null);
  const gestureEngineRef = useRef<CameraGestureEngine | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioUploadRef = useRef<HTMLInputElement>(null);

  if (!audioRef.current) {
    audioRef.current = new ChristmasAudioEngine();
  }
  if (!gestureEngineRef.current) {
    gestureEngineRef.current = new CameraGestureEngine();
  }

  const [settings, setSettings] = useState<SceneSettings>({
    theme: 'emerald',
    shape: 'tree',
    bloomEnabled: true,
    bloomStrength: THEMES.emerald.bloomStrength,
    snowEnabled: true,
    firefliesEnabled: true,
    autoRotate: true,
    rotateSpeed: 1.0,
    brushMode: false,
    photoWallOpen: false,
    uiHidden: false,
  });

  const [wishes, setWishes] = useState<WishItem[]>(() => loadWishes());
  const [polaroids, setPolaroids] = useState<PolaroidItem[]>(() => loadPolaroids());

  const [musicPlaying, setMusicPlaying] = useState(false);
  const [sfxEnabled, setSfxEnabled] = useState(true);
  const [trackName, setTrackName] = useState(() => audioRef.current!.getCurrentTrackName());

  const [placingWishMode, setPlacingWishMode] = useState(false);
  const [pendingWishCoords, setPendingWishCoords] = useState<{
    heightRatio: number;
    angle: number;
  } | null>(null);
  const [activeWish, setActiveWish] = useState<WishItem | null>(null);
  const [galleryOpen, setGalleryOpen] = useState(false);

  const [focusedPolaroid, setFocusedPolaroid] = useState<{
    item: PolaroidItem;
    flipped: boolean;
  } | null>(null);

  /**
   * focusedPolaroid 的镜像。
   *
   * 手势引擎在 start() 时按值持有 onUpdate 回调，之后不会再更新。
   * 如果回调直接读 focusedPolaroid 这个 state，它会永远看到启动那一刻的值（null），
   * 导致「聚焦后捏合永远走聚焦分支、翻不了面」。
   * 用 ref 让回调读到的始终是最新状态，且不让回调因依赖变化而重建。
   */
  const focusedPolaroidRef = useRef(focusedPolaroid);
  focusedPolaroidRef.current = focusedPolaroid;

  const [cameraOpen, setCameraOpen] = useState(false);
  const [gestureStatus, setGestureStatus] = useState<'idle' | 'loading' | 'active' | 'error'>('idle');
  const [gestureError, setGestureError] = useState<string>('');
  const [gestureLabel, setGestureLabel] = useState<GestureLabel>('none');
  const [autoStartCamera, setAutoStartCamera] = useState<boolean>(() => loadAutoStartCamera());

  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const lastPalmRef = useRef<{ x: number; y: number; pinch: number } | null>(null);
  // 当前已提交的手势标签镜像，用于避免每帧重复 setState
  const gestureLabelRef = useRef<GestureLabel>('none');

  // 首次进入引导：只显示一次，之后靠 localStorage 记住
  const ONBOARD_KEY = 'lumiere_tree_onboarded_v1';
  const [showOnboarding, setShowOnboarding] = useState(false);

  const dismissOnboarding = useCallback(() => {
    setShowOnboarding(false);
    try {
      localStorage.setItem(ONBOARD_KEY, '1');
    } catch {
      // localStorage 不可用时静默忽略，仅是引导，不影响功能
    }
  }, []);

  /**
   * 稍等片刻再浮出引导，避免和首屏加载层、摄像头权限框抢注意力。
   * 用户一旦有任何真实操作（拖拽、按键、点击画面），立即自动收起。
   */
  useEffect(() => {
    let seen = false;
    try {
      seen = localStorage.getItem(ONBOARD_KEY) === '1';
    } catch {
      seen = false;
    }
    if (seen) return;

    const showTimer = window.setTimeout(() => setShowOnboarding(true), 3000);

    const autoDismiss = () => dismissOnboarding();
    // 捕获阶段监听，保证任何交互都能第一时间收起提示
    window.addEventListener('pointerdown', autoDismiss, { capture: true, once: true });
    window.addEventListener('keydown', autoDismiss, { capture: true, once: true });

    return () => {
      window.clearTimeout(showTimer);
      window.removeEventListener('pointerdown', autoDismiss, { capture: true } as EventListenerOptions);
      window.removeEventListener('keydown', autoDismiss, { capture: true } as EventListenerOptions);
    };
  }, [dismissOnboarding]);

  const palette = useMemo(() => THEMES[settings.theme], [settings.theme]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  // Sync CSS theme variables
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--bg-top', palette.bgTop);
    root.style.setProperty('--bg-bottom', palette.bgBottom);
    root.style.setProperty('--accent', palette.accent);
    root.style.setProperty('--accent-rgb', palette.accentRgb);
  }, [palette]);

  /**
   * 移除首屏加载层。
   * 等两帧再淡出，确保 WebGL 已经画出了第一帧内容，
   * 否则会看到「遮罩消失瞬间画面仍是黑的」那种突兀感。
   */
  useEffect(() => {
    const splash = document.getElementById('boot-splash');
    if (!splash) return;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        splash.classList.add('is-out');
        window.setTimeout(() => splash.remove(), 700);
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, []);

  // Cleanup engines on unmount
  useEffect(() => {
    const audio = audioRef.current;
    const gesture = gestureEngineRef.current;
    return () => {
      audio?.dispose();
      gesture?.stop(videoRef.current);
    };
  }, []);

  const updateWishes = useCallback((next: WishItem[]) => {
    setWishes(next);
    saveWishes(next);
  }, []);

  const updatePolaroids = useCallback(
    (next: PolaroidItem[]) => {
      setPolaroids(next);
      // 保存失败要说出来：否则用户以为导入成功，刷新后照片全丢
      if (!savePolaroids(next)) {
        showToast('照片已装入，但本地存储已满，刷新后会丢失。建议减少张数或换小一点的图。');
      }
    },
    [showToast],
  );

  const switchTheme = useCallback(
    (themeId: ThemeId) => {
      const nextPal = THEMES[themeId];
      setSettings((s) => ({
        ...s,
        theme: themeId,
        bloomStrength: nextPal.bloomStrength,
      }));
      audioRef.current?.playChime(2);
      showToast(`已切换至「${nextPal.name}」主题`);
    },
    [showToast],
  );

  const switchShape = useCallback(
    (shape: TreeShapeId) => {
      // 切形态前退出照片聚焦：聚焦卡片是贴在相机前面的，
      // 不退出的话换成星云/爱心之后，它依然挂在正中央遮挡全部视野。
      sceneRef.current?.clearFocus();
      setSettings((s) => ({
        ...s,
        shape,
        photoWallOpen: shape === 'nebula' ? true : shape === 'tree' ? false : s.photoWallOpen,
      }));
      audioRef.current?.playChime(0);
    },
    [],
  );

  // Drag-and-drop & Ctrl+V instant photo replacement
  useEffect(() => {
    const importFiles = async (files: File[]) => {
      const imageFiles = files.filter((f) => f.type.startsWith('image/'));
      if (imageFiles.length === 0) return;
      const next = [...polaroids];
      const count = Math.min(imageFiles.length, next.length);
      for (let i = 0; i < count; i++) {
        try {
          const url = await compressImageFile(imageFiles[i]);
          next[i] = { ...next[i], imageDataUrl: url };
        } catch {
          // ignore
        }
      }
      updatePolaroids(next);
      audioRef.current?.playWishHang();
      showToast(`已装入 ${count} 张拍立得照片`);
    };

    const onDragOver = (e: DragEvent) => e.preventDefault();
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer?.files) {
        void importFiles(Array.from(e.dataTransfer.files));
      }
    };
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const files: File[] = [];
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length > 0) void importFiles(files);
    };

    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('paste', onPaste);
    };
  }, [polaroids, showToast, updatePolaroids]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.key === 'h' || e.key === 'H') {
        setSettings((s) => ({ ...s, uiHidden: !s.uiHidden }));
      } else if (e.key === 'Escape') {
        // 聚焦照片时 Esc 退出，这是用户的本能预期
        sceneRef.current?.clearFocus();
      } else if (e.code === 'Space') {
        e.preventDefault();
        setSettings((s) => {
          const nextShape = s.shape === 'tree' ? 'nebula' : 'tree';
          return {
            ...s,
            shape: nextShape,
            photoWallOpen: nextShape === 'nebula',
          };
        });
      } else if (e.key === 'f' || e.key === 'F') {
        sceneRef.current?.launchFirework();
      } else if (e.key === 't' || e.key === 'T') {
        const order: ThemeId[] = ['emerald', 'aurora', 'candy', 'cyber'];
        const nextId = order[(order.indexOf(settings.theme) + 1) % order.length];
        switchTheme(nextId);
      } else if (['1', '2', '3', '4', '5'].includes(e.key)) {
        const idx = Number(e.key) - 1;
        if (SHAPE_LABELS[idx]) switchShape(SHAPE_LABELS[idx].id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [settings.theme, switchShape, switchTheme]);

  // Handle filtered gesture commands
  const handleGestureOutput = useCallback(
    (out: FilteredGestureOutput) => {
      // 手势引擎以 ~60fps 回调。setState 传入相同值时 React 虽会跳过重渲染，
      // 但每帧仍要走一次调度。用 ref 提前比较，只有真正变化才 set。
      if (out.committedLabel !== gestureLabelRef.current) {
        gestureLabelRef.current = out.committedLabel;
        setGestureLabel(out.committedLabel);
      }

      // Smooth 6DOF palm rotation & pinch zoom
      if (out.committedLabel !== 'none') {
        const prev = lastPalmRef.current;
        if (prev && (out.committedLabel === 'fist' || out.committedLabel === 'open')) {
          const dx = out.palmX - prev.x;
          const dy = out.palmY - prev.y;
          if (Math.abs(dx) > 0.002 || Math.abs(dy) > 0.002) {
            sceneRef.current?.rotateByGesture(dx, dy);
          }
        }
        lastPalmRef.current = { x: out.palmX, y: out.palmY, pinch: out.pinchDist };
      } else {
        lastPalmRef.current = null;
      }

      /**
       * 翻面改由「捏合方向」驱动，不再依赖重复触发 pinch 状态。
       *
       * 原因：真实捏合时人手的松放间隔往往只有 100~200ms，
       * 而状态机要求松手满 150ms 才算退出，导致第二次捏合常被吞掉，
       * 表现就是「只能翻到一面，再捏没反应」。
       *
       * 方向信号是连续的：捏得更紧翻一面，松开翻回另一面，
       * 手不需要离开画面，也不需要退出捏合姿态。
       * 这一段放在 justCommitted 判断之前，因为翻面不等状态切换。
       */
      if (focusedPolaroidRef.current && out.pinchTrend !== 0) {
        sceneRef.current?.flipFocusedPolaroid();
      }

      if (!out.justCommitted) return;

      /**
       * 看照片时只锁住 open，仍允许 fist 退出。
       *
       * 捏合与「张开五指」在低分辨率摄像头下极易混淆：捏合时其余三指常半伸，
       * 正好满足 open 的判定。一旦看照片时被误判成 open，画面整个切到星云、
       * 照片被顶掉，用户体感是「手一松就炸了」。
       *
       * 握拳的误判风险低得多（需要四指全部收回），保留它作为退出方式，
       * 这样看照片时仍可用握拳、Esc、或提示条按钮退出。
       */
      const browsingPhoto = focusedPolaroidRef.current !== null;

      if (out.committedLabel === 'fist') {
        // switchShape 内部已会退出聚焦，这里无需重复调用
        switchShape('tree');
      } else if (out.committedLabel === 'open') {
        if (browsingPhoto) return; // 看照片时张开不炸裂，避免误判毁掉浏览
        switchShape('nebula');
      } else if (out.committedLabel === 'pinch') {
        // 只在「尚未聚焦」时捏合才用于进入聚焦；
        // 已聚焦时翻面交给上面的 pinchTrend 处理，避免一次捏合既翻面又切照片。
        if (!focusedPolaroidRef.current) {
          sceneRef.current?.focusRandomPolaroid();
        }
      } else if (out.committedLabel === 'one') {
        const order: ThemeId[] = ['emerald', 'aurora', 'candy', 'cyber'];
        setSettings((s) => {
          const next = order[(order.indexOf(s.theme) + 1) % order.length];
          return { ...s, theme: next, bloomStrength: THEMES[next].bloomStrength };
        });
        audioRef.current?.playChime(2);
      } else if (out.committedLabel === 'two') {
        setSettings((s) => ({ ...s, snowEnabled: !s.snowEnabled }));
      } else if (out.committedLabel === 'three') {
        sceneRef.current?.launchFirework();
      }
    },
    // 不再依赖 focusedPolaroid：改为读 focusedPolaroidRef，
    // 这样回调在组件生命周期内保持稳定，手势引擎不会持有过期闭包。
    [switchShape],
  );

  /**
   * 把真实的手势回调暴露到 window，仅在开发模式。
   *
   * 原因：手势引擎持有的是这个回调本身，任何「点按钮」的测试都绕过了它，
   * 无法发现闭包过期这类问题。暴露后可以用
   *   window.__injectGesture('pinch')
   * 精确模拟「捏合被识别」的那一刻，走的是与真实手势完全相同的代码路径。
   * 生产构建里这段会被 tree-shake 掉（import.meta.env.DEV 为 false）。
   */
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const w = window as unknown as {
      __injectGesture?: (
        label: string,
        justCommitted?: boolean,
        pinchTrend?: -1 | 0 | 1,
        pinchDist?: number,
      ) => void;
    };
    w.__injectGesture = (label, justCommitted = true, pinchTrend = 0, pinchDist = 0.2) => {
      handleGestureOutput({
        committedLabel: label as GestureLabel,
        rawLabel: label as GestureLabel,
        confidence: 1,
        palmX: 0.5,
        palmY: 0.5,
        pinchDist,
        justCommitted,
        pinchTrend,
      });
    };
    return () => {
      delete w.__injectGesture;
    };
  }, [handleGestureOutput]);

  /** 启动摄像头 + 手势引擎。抽出来给手动点击和自动启动共用。 */
  const startCameraGesture = useCallback(() => {
    setCameraOpen(true);
    setGestureError('');
    // 等 <video> 挂载到 DOM 后再取流
    window.setTimeout(() => {
      if (videoRef.current) {
        void gestureEngineRef.current?.start(
          videoRef.current,
          handleGestureOutput,
          (status, errMsg) => {
            setGestureStatus(status);
            if (errMsg) {
              setGestureError(errMsg);
              showToast(errMsg);
            }
          },
        );
      }
    }, 60);
  }, [handleGestureOutput, showToast]);

  const toggleCameraGesture = async () => {
    if (cameraOpen) {
      gestureEngineRef.current?.stop(videoRef.current);
      setCameraOpen(false);
      setGestureStatus('idle');
      gestureLabelRef.current = 'none';
      setGestureLabel('none');
      return;
    }
    startCameraGesture();
  };

  /**
   * 进页面即自动启动摄像头。
   *
   * 直接调用 getUserMedia：
   *   - 从未授权：浏览器弹出原生权限框，用户点「允许」即可
   *   - 已授权：静默开启，无任何弹窗
   *   - 曾被拒绝：getUserMedia 立刻抛 NotAllowedError，捕获后给出重新开启的引导
   *
   * 浏览器的权限弹窗本身无法用代码跳过（安全机制），但「每次都要点按钮」这件事已经消除。
   * 延迟 400ms 是为了让 WebGL 场景先完成首帧，避免启动摄像头时主线程争抢导致卡顿感。
   */
  useEffect(() => {
    if (!autoStartCamera) return;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      startCameraGesture();
    }, 400);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStartCamera]);

  const handleToggleAutoStart = useCallback(() => {
    setAutoStartCamera((prev) => {
      const next = !prev;
      saveAutoStartCamera(next);
      showToast(next ? '已开启：进入页面自动启动手势' : '已关闭自动启动手势');
      return next;
    });
  }, [showToast]);

  const handleToggleMusic = () => {
    const playing = audioRef.current!.toggleMusic();
    setMusicPlaying(playing);
    setTrackName(audioRef.current!.getCurrentTrackName());
  };

  const handleNextTrack = () => {
    const name = audioRef.current!.nextTrack();
    setTrackName(name);
    showToast(`曲目：${name}`);
  };

  const handleExportSnapshot = () => {
    const dataUrl = sceneRef.current?.exportSnapshot();
    if (!dataUrl) return;
    const link = document.createElement('a');
    link.download = `lumiere-christmas-tree-${Date.now()}.png`;
    link.href = dataUrl;
    link.click();
    audioRef.current?.playChime(4);
    showToast('已导出高清 PNG 明信片快照');
  };

  return (
    <div className="app-shell">
      {/* 3D Particle Christmas Tree & Postprocessing Canvas */}
      <ChristmasScene
        ref={sceneRef}
        settings={settings}
        wishes={wishes}
        polaroids={polaroids}
        placingWishMode={placingWishMode}
        onSelectWish={(wish) => {
          audioRef.current?.playChime(3);
          setActiveWish(wish);
        }}
        onPlaceWishAt={(heightRatio, angle) => {
          setPlacingWishMode(false);
          setPendingWishCoords({ heightRatio, angle });
        }}
        onFocusPolaroidChange={(item, flipped) => {
          setFocusedPolaroid(item ? { item, flipped } : null);
        }}
        onFireworkBurst={() => audioRef.current?.playSparkleBurst()}
      />

      {/* Pointer 2D Stardust Trail */}
      <StardustOverlay accentColor={palette.accent} />

      {/* Main Glassmorphism HUD */}
      <div className={`hud-layer ${settings.uiHidden ? 'hidden' : ''}`}>
        <div className="top-bar">
          <div className="glass-card brand-card">
            <div className="brand-title">
              <TreePine size={18} style={{ color: palette.accent }} />
              <span>Lumière Tree Studio</span>
            </div>
            <div className="brand-sub">
              {palette.name} · {PARTICLE_COUNT.toLocaleString()} 粒子 · 拖拽旋转 / 双击放烟花 / H 隐匿界面
            </div>
          </div>

          <div className="top-actions">
            {/* 音乐控制条 */}
            <div className="music-bar">
              <button
                className="icon-btn"
                onClick={handleToggleMusic}
                title={musicPlaying ? '暂停音乐' : '播放八音盒'}
              >
                {musicPlaying ? <Pause size={13} /> : <Play size={13} />}
              </button>
              <button
                className="music-track"
                onClick={handleToggleMusic}
                title={trackName}
              >
                <Music size={12} />
                <span>{trackName}</span>
              </button>
              <button className="icon-btn" onClick={handleNextTrack} title="下一首">
                <SkipForward size={13} />
              </button>
              <button
                className="icon-btn"
                onClick={() => audioUploadRef.current?.click()}
                title="导入本地音频 MP3/WAV"
              >
                <Upload size={13} />
              </button>
            </div>

            <button
              className={`pill-btn ${sfxEnabled ? 'active' : ''}`}
              onClick={() => {
                const next = !sfxEnabled;
                setSfxEnabled(next);
                audioRef.current?.setSfxEnabled(next);
              }}
              title="交互音效开关"
            >
              {sfxEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
            </button>

            <button
              className={`pill-btn ${cameraOpen ? 'active' : ''}`}
              onClick={() => void toggleCameraGesture()}
            >
              {cameraOpen ? <CameraOff size={14} /> : <Camera size={14} />}
              <span>{cameraOpen ? '关闭手势' : '摄像头手势'}</span>
            </button>

            <button
              className={`pill-btn ${autoStartCamera ? 'active' : ''}`}
              onClick={handleToggleAutoStart}
              title={
                autoStartCamera
                  ? '已开启：每次进入页面自动启动手势（需已授权摄像头）'
                  : '已关闭：需要手动点击「摄像头手势」'
              }
            >
              <Zap size={14} />
              <span>{autoStartCamera ? '自动启动' : '手动启动'}</span>
            </button>

            <button className="pill-btn" onClick={handleExportSnapshot} title="导出高清 PNG">
              <Download size={14} />
              <span>导出快照</span>
            </button>

            <button
              className="pill-btn"
              onClick={() => setSettings((s) => ({ ...s, uiHidden: true }))}
              title="隐藏 UI (快捷键 H)"
            >
              <EyeOff size={14} />
            </button>
          </div>
        </div>

        {/* Left Studio Panel: Morphing Shapes, Themes, Atmosphere */}
        <aside className="glass-card left-panel">
          <div>
            <div className="section-label">粒子形态 (1-5)</div>
            <div className="shape-grid">
              {SHAPE_LABELS.map((item) => (
                <button
                  key={item.id}
                  className={`chip-btn ${settings.shape === item.id ? 'active' : ''}`}
                  onClick={() => switchShape(item.id)}
                  title={item.hint}
                >
                  <span>{item.icon}</span>
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="section-label">节日主题 (T)</div>
            <div className="theme-list">
              {(Object.keys(THEMES) as ThemeId[]).map((tid) => {
                const t = THEMES[tid];
                return (
                  <button
                    key={tid}
                    className={`theme-row ${settings.theme === tid ? 'active' : ''}`}
                    onClick={() => switchTheme(tid)}
                  >
                    <span>{t.name}</span>
                    <span
                      className="theme-dot"
                      // currentColor 驱动发光，与 CSS 中的 box-shadow: 0 0 10px currentColor 配合
                      style={{ backgroundColor: t.accent, color: t.accent }}
                    />
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="section-label">光影与氛围</div>
            <div className="toggle-grid">
              <button
                className={`chip-btn ${settings.snowEnabled ? 'active' : ''}`}
                onClick={() => setSettings((s) => ({ ...s, snowEnabled: !s.snowEnabled }))}
              >
                <Snowflake size={13} />
                <span>飘雪</span>
              </button>
              <button
                className={`chip-btn ${settings.firefliesEnabled ? 'active' : ''}`}
                onClick={() =>
                  setSettings((s) => ({ ...s, firefliesEnabled: !s.firefliesEnabled }))
                }
              >
                <Sparkles size={13} />
                <span>萤火</span>
              </button>
              <button
                className={`chip-btn ${settings.autoRotate ? 'active' : ''}`}
                onClick={() => setSettings((s) => ({ ...s, autoRotate: !s.autoRotate }))}
              >
                <RotateCw size={13} />
                <span>自转</span>
              </button>
              <button
                className={`chip-btn ${settings.bloomEnabled ? 'active' : ''}`}
                onClick={() => setSettings((s) => ({ ...s, bloomEnabled: !s.bloomEnabled }))}
              >
                <Flame size={13} />
                <span>泛光</span>
              </button>
            </div>
          </div>

          <label className="slider-row">
            <span>泛光强度 ({settings.bloomStrength.toFixed(2)})</span>
            <input
              type="range"
              min={0}
              max={1.8}
              step={0.05}
              value={settings.bloomStrength}
              onChange={(e) =>
                setSettings((s) => ({ ...s, bloomStrength: Number(e.target.value) }))
              }
            />
          </label>
        </aside>

        {/* Bottom Dock */}
        <div className="glass-card bottom-dock">
          <button
            className={`pill-btn ${settings.photoWallOpen ? 'active' : ''}`}
            onClick={() =>
              setSettings((s) => ({ ...s, photoWallOpen: !s.photoWallOpen }))
            }
          >
            <Images size={14} />
            <span>{settings.photoWallOpen ? '收起照片墙' : '展开照片墙'}</span>
          </button>

          <button className="pill-btn" onClick={() => setGalleryOpen(true)}>
            <Upload size={14} />
            <span>相册管理</span>
          </button>

          <button
            className={`pill-btn ${placingWishMode ? 'active' : ''}`}
            onClick={() => {
              if (settings.shape !== 'tree') switchShape('tree');
              setPlacingWishMode((v) => !v);
              showToast(placingWishMode ? '已取消挂灯' : '请在圣诞树表面点击要挂许愿灯的位置');
            }}
          >
            <Sparkles size={14} />
            <span>{placingWishMode ? '取消挂灯' : `挂许愿灯 (${wishes.length})`}</span>
          </button>

          <button
            className={`pill-btn ${settings.brushMode ? 'active' : ''}`}
            onClick={() => {
              const next = !settings.brushMode;
              setSettings((s) => ({ ...s, brushMode: next }));
              showToast(next ? '3D 空气画笔已开启：按住左键在空中画光' : '已退出画笔模式');
            }}
          >
            <Brush size={14} />
            <span>{settings.brushMode ? '画笔绘制中' : '3D 光笔'}</span>
          </button>

          {settings.brushMode && (
            <button
              className="pill-btn"
              onClick={() => sceneRef.current?.clearBrushTrails()}
              title="清空 3D 画笔轨迹"
            >
              <Eraser size={14} />
              <span>清画笔</span>
            </button>
          )}

          <button
            className="pill-btn"
            onClick={() => sceneRef.current?.launchFirework()}
          >
            <Flame size={14} />
            <span>放烟花 (F)</span>
          </button>
        </div>

        {/* Placing Wish Banner */}
        {placingWishMode && (
          <div className="glass-card placing-banner">
            <span>点击圣诞树任意枝桠位置，即可挂载你的专属发光许愿灯</span>
            <button className="mini-btn" onClick={() => setPlacingWishMode(false)}>
              取消
            </button>
          </div>
        )}

        {/* 首次进入引导：新用户不知道能做什么，静默等待 3 秒后浮现 */}
        {showOnboarding && (
          <div className="glass-card onboarding-hint">
            <div className="onboarding-title">可以这样玩</div>
            <ul className="onboarding-list">
              <li>
                <kbd>拖拽</kbd> 旋转视角 · <kbd>双击</kbd> 放烟花
              </li>
              <li>
                左侧选形态与主题，或按 <kbd>1</kbd>~<kbd>5</kbd> / <kbd>T</kbd> 切换
              </li>
              <li>允许摄像头后，握拳成树、张开炸裂</li>
            </ul>
            <button className="mini-btn" onClick={dismissOnboarding}>
              知道了
            </button>
          </div>
        )}

        {/* Polaroid Focus Hint */}
        {focusedPolaroid && (
          <div className="glass-card polaroid-focus-hint">
            <span className="polaroid-hint-label">
              {focusedPolaroid.item.title} ·{' '}
              {focusedPolaroid.flipped ? '背面寄语' : '正面'}
            </span>
            <button
              className="mini-btn"
              onClick={() => sceneRef.current?.flipFocusedPolaroid()}
              title="翻转看另一面（手势：捏紧 / 松开）"
            >
              翻转
            </button>
            <button
              className="mini-btn"
              onClick={() => sceneRef.current?.focusNextPolaroid()}
              title="看下一张照片"
            >
              下一张
            </button>
            {/* 必须有明确的退出方式：手势只能进不能出，没有这个按钮就再也退不回去 */}
            <button
              className="mini-btn"
              onClick={() => sceneRef.current?.clearFocus()}
              title="关闭照片（Esc / 点空白处 / 握拳 / 张开手掌）"
            >
              关闭 ✕
            </button>
          </div>
        )}

        {/* Camera Gesture Monitor Card */}
        {cameraOpen && (
          <div className="glass-card camera-card">
            <div className="camera-preview-wrap">
              <video ref={videoRef} className="camera-video" playsInline muted />
              <div className="gesture-badge">
                {gestureStatus === 'loading'
                  ? '加载手势模型...'
                  : gestureStatus === 'error'
                    ? '摄像头受限'
                    : GESTURE_TEXT[gestureLabel]}
              </div>
            </div>
            {gestureError ? (
              <div className="gesture-legend" style={{ color: '#ff8fa3' }}>
                {gestureError}
                <div style={{ marginTop: 8 }}>
                  <button
                    className="mini-btn"
                    onClick={() => startCameraGesture()}
                    title="改完权限设置后点这里重试，无需刷新页面"
                  >
                    已允许，重试
                  </button>
                </div>
              </div>
            ) : (
              <div className="gesture-legend">
                ✊ 握拳聚合 · 🖐 张开炸裂 · 👌 捏紧/松开翻面
                <br />
                ☝️ 换主题 · ✌️ 开关雪 · 🤟 放烟花
              </div>
            )}
          </div>
        )}
      </div>

      {/* Unhide button when UI is hidden */}
      {settings.uiHidden && (
        <button
          className="pill-btn unhide-fab"
          onClick={() => setSettings((s) => ({ ...s, uiHidden: false }))}
        >
          <Eye size={14} />
          <span>恢复界面 (H)</span>
        </button>
      )}

      {/* Toast Notification */}
      {toast && <div className="glass-card toast-banner">{toast}</div>}

      {/* Modals */}
      {pendingWishCoords && (
        <WishCreateModal
          accentColor={palette.accent}
          onClose={() => setPendingWishCoords(null)}
          onConfirm={(author, message, color) => {
            const newWish: WishItem = {
              id: `wish-${Date.now()}`,
              author,
              message,
              color,
              createdAt: Date.now(),
              heightRatio: pendingWishCoords.heightRatio,
              angle: pendingWishCoords.angle,
            };
            updateWishes([...wishes, newWish]);
            setPendingWishCoords(null);
            audioRef.current?.playWishHang();
            showToast(`「${author}」的许愿灯已点亮！`);
          }}
        />
      )}

      {activeWish && (
        <WishViewModal
          wish={activeWish}
          onClose={() => setActiveWish(null)}
          onDelete={(id) => {
            updateWishes(wishes.filter((w) => w.id !== id));
            setActiveWish(null);
            showToast('已摘下许愿灯');
          }}
        />
      )}

      {galleryOpen && (
        <GalleryModal
          polaroids={polaroids}
          accentColor={palette.accent}
          onUpdatePolaroids={updatePolaroids}
          onClose={() => setGalleryOpen(false)}
        />
      )}

      <input
        ref={audioUploadRef}
        type="file"
        accept="audio/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            const name = audioRef.current!.loadCustomAudio(f);
            setMusicPlaying(true);
            setTrackName(`♪ ${name}`);
            showToast(`正在循环播放：${name}`);
          }
          e.target.value = '';
        }}
      />
    </div>
  );
}

export default App;

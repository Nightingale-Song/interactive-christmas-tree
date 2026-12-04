export type ThemeId = 'emerald' | 'aurora' | 'candy' | 'cyber';

export type TreeShapeId = 'tree' | 'nebula' | 'galaxy' | 'heart' | 'gift';

export type GestureLabel = 'none' | 'fist' | 'open' | 'pinch' | 'one' | 'two' | 'three';

export interface ThemePalette {
  id: ThemeId;
  name: string;
  subtitle: string;
  bgTop: string;
  bgBottom: string;
  accent: string;
  accentRgb: string;
  primaryLeaf: string;
  secondaryLeaf: string;
  ribbonColor: string;
  ornamentColors: string[];
  starColor: string;
  snowColor: string;
  bloomStrength: number;
  floorTint: string;
}

export interface WishItem {
  id: string;
  author: string;
  message: string;
  color: string;
  createdAt: number;
  // Normalized placement on tree cone [heightRatio 0.12..0.88, angle 0..2PI]
  heightRatio: number;
  angle: number;
}

export interface PolaroidItem {
  id: string;
  title: string;
  wish: string;
  dateLabel: string;
  /**
   * 用户上传/拖入的图片（base64 data URL，存 localStorage）。
   * 与 imageUrl 二选一，优先级更高。
   */
  imageDataUrl?: string;
  /**
   * 内置图片的静态资源路径（如 /photos/photo-1.jpg）。
   *
   * 内置照片放 public/ 由浏览器缓存，不占 localStorage 配额——
   * 8 张 base64 照片约 1.4MB，接近 5MB 上限，且每个访客都要重传一遍。
   */
  imageUrl?: string;
  artSeed: number;       // procedural winter illustration seed
}

export interface SceneSettings {
  theme: ThemeId;
  shape: TreeShapeId;
  bloomEnabled: boolean;
  bloomStrength: number;
  snowEnabled: boolean;
  firefliesEnabled: boolean;
  autoRotate: boolean;
  rotateSpeed: number;
  brushMode: boolean;
  photoWallOpen: boolean;
  uiHidden: boolean;
}

export interface GestureSnapshot {
  enabled: boolean;
  status: 'idle' | 'loading' | 'active' | 'error';
  error?: string;
  rawLabel: GestureLabel;
  committedLabel: GestureLabel;
  confidence: number;
  palmX: number; // filtered [0..1]
  palmY: number; // filtered [0..1]
  pinchDist: number;
}

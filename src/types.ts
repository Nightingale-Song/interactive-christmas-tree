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
  imageDataUrl?: string; // custom uploaded/dropped image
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

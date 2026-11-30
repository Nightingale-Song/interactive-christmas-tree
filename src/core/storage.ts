import { DEFAULT_POLAROIDS, DEFAULT_WISHES } from '../config/themes';
import { PolaroidItem, WishItem } from '../types';

const WISHES_KEY = 'lumiere_tree_wishes_v1';
const POLAROIDS_KEY = 'lumiere_tree_polaroids_v1';

export function loadWishes(): WishItem[] {
  try {
    const raw = localStorage.getItem(WISHES_KEY);
    if (!raw) return DEFAULT_WISHES;
    const parsed = JSON.parse(raw) as WishItem[];
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_WISHES;
  } catch {
    return DEFAULT_WISHES;
  }
}

export function saveWishes(wishes: WishItem[]): void {
  try {
    localStorage.setItem(WISHES_KEY, JSON.stringify(wishes));
  } catch {
    // ignore quota errors
  }
}

export function loadPolaroids(): PolaroidItem[] {
  try {
    const raw = localStorage.getItem(POLAROIDS_KEY);
    if (!raw) return DEFAULT_POLAROIDS;
    const parsed = JSON.parse(raw) as PolaroidItem[];
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_POLAROIDS;
  } catch {
    return DEFAULT_POLAROIDS;
  }
}

export function savePolaroids(items: PolaroidItem[]): void {
  try {
    localStorage.setItem(POLAROIDS_KEY, JSON.stringify(items));
  } catch {
    // ignore quota errors
  }
}

/**
 * Compress an uploaded/dropped image file into a lightweight data URL for smooth WebGL textures.
 */
export function compressImageFile(file: File, maxSize = 640): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('解析图片失败'));
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.84));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

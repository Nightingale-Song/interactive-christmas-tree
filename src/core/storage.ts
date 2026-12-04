import { DEFAULT_POLAROIDS, DEFAULT_WISHES } from '../config/themes';
import { PolaroidItem, WishItem } from '../types';

const WISHES_KEY = 'lumiere_tree_wishes_v1';
const POLAROIDS_KEY = 'lumiere_tree_polaroids_v1';
const AUTOSTART_CAMERA_KEY = 'lumiere_tree_autostart_camera_v1';

/**
 * 是否允许开机自动启动摄像头手势。
 * 默认开启：首次访问由浏览器弹一次授权框，之后每次打开页面都自动进入手势模式。
 */
export function loadAutoStartCamera(): boolean {
  try {
    const raw = localStorage.getItem(AUTOSTART_CAMERA_KEY);
    if (raw === null) return true;
    return raw === '1';
  } catch {
    return true;
  }
}

export function saveAutoStartCamera(enabled: boolean): void {
  try {
    localStorage.setItem(AUTOSTART_CAMERA_KEY, enabled ? '1' : '0');
  } catch {
    // ignore quota errors
  }
}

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

/**
 * 保存相册。返回是否成功——
 * localStorage 有配额上限（通常 5MB），超出会抛 QuotaExceededError。
 * 原来这里静默吞掉异常，用户看到导入成功、刷新后却全没了。
 * 改成返回布尔值，让调用方能如实告知。
 */
export function savePolaroids(items: PolaroidItem[]): boolean {
  try {
    localStorage.setItem(POLAROIDS_KEY, JSON.stringify(items));
    return true;
  } catch {
    return false;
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

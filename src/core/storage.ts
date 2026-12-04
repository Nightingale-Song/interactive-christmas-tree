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

/**
 * 内置相册数据的版本号。
 *
 * 作用：区分「用户改过的数据」与「代码里更新的默认值」。
 * 之前的实现只要 localStorage 有记录就直接用，导致内置照片更新后老用户永远看不到——
 * 因为旧记录会无条件覆盖新的默认值。
 *
 * 现在：存盘的记录带上写入时的版本号。
 *   - 版本号与当前一致：说明用户在这版代码里动过，尊重用户修改
 *   - 版本号缺失或过时：说明是旧代码留下的，允许新的默认值接管
 *
 * 每次修改 DEFAULT_POLAROIDS 的内置内容（换照片、改文案）时，把这个数字 +1。
 */
const POLAROIDS_VERSION = 2;
const POLAROIDS_VERSION_KEY = 'lumiere_tree_polaroids_version_v1';
/** 旧版本数据的备份 key：升级时把旧记录搬到这里，主 key 让给新数据 */
const LEGACY_POLAROIDS_KEY = 'lumiere_tree_polaroids_legacy_v1';

/**
 * 升级时把旧版本数据挪到备份 key，避免它继续占据主 key。
 * 只在版本号不匹配时执行一次。
 */
function migrateLegacyOnce(): void {
  try {
    const storedVersion = Number(localStorage.getItem(POLAROIDS_VERSION_KEY) || '0');
    if (storedVersion === POLAROIDS_VERSION) return;

    const raw = localStorage.getItem(POLAROIDS_KEY);
    if (raw) {
      // 只有含用户上传图的数据才值得备份；纯默认数据直接丢弃即可
      try {
        const parsed = JSON.parse(raw) as PolaroidItem[];
        if (Array.isArray(parsed) && parsed.some((p) => Boolean(p.imageDataUrl))) {
          localStorage.setItem(LEGACY_POLAROIDS_KEY, raw);
        }
      } catch {
        // 解析失败就跳过备份
      }
      localStorage.removeItem(POLAROIDS_KEY);
    }
  } catch {
    // localStorage 不可用时静默跳过
  }
}

export function loadPolaroids(): PolaroidItem[] {
  try {
    migrateLegacyOnce();

    const raw = localStorage.getItem(POLAROIDS_KEY);
    if (!raw) return DEFAULT_POLAROIDS;

    const storedVersion = Number(localStorage.getItem(POLAROIDS_VERSION_KEY) || '0');
    // 版本不一致说明是旧数据，让新的内置默认值接管
    if (storedVersion !== POLAROIDS_VERSION) return DEFAULT_POLAROIDS;

    const parsed = JSON.parse(raw) as PolaroidItem[];
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_POLAROIDS;
  } catch {
    return DEFAULT_POLAROIDS;
  }
}

/**
 * 读取旧版本备份的相册数据（如果还有）。
 *
 * 供相册界面的「恢复上次上传」按钮使用：
 * 升级后主 key 已让给新版默认数据，
 * 但用户之前上传的照片留在备份 key 里，不该让用户白丢。
 */
export function loadLegacyPolaroids(): PolaroidItem[] | null {
  try {
    const raw = localStorage.getItem(LEGACY_POLAROIDS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PolaroidItem[];
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    return parsed.some((p) => Boolean(p.imageDataUrl)) ? parsed : null;
  } catch {
    return null;
  }
}

/** 恢复备份后清掉它，避免重复提示 */
export function clearLegacyPolaroids(): void {
  try {
    localStorage.removeItem(LEGACY_POLAROIDS_KEY);
  } catch {
    // ignore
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
    // 同步记录版本号：此后这份数据被视为「用户在当前版本下的选择」，
    // 不会再被默认值覆盖，除非版本号再次提升。
    localStorage.setItem(POLAROIDS_VERSION_KEY, String(POLAROIDS_VERSION));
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

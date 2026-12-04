import React, { useMemo, useRef, useState } from 'react';
import { History, ImagePlus, RotateCcw, Upload, X } from 'lucide-react';
import { DEFAULT_POLAROIDS } from '../config/themes';
import { clearLegacyPolaroids, compressImageFile, loadLegacyPolaroids } from '../core/storage';
import { PolaroidItem } from '../types';

interface GalleryModalProps {
  polaroids: PolaroidItem[];
  accentColor: string;
  onUpdatePolaroids: (items: PolaroidItem[]) => void;
  onClose: () => void;
}

export const GalleryModal: React.FC<GalleryModalProps> = ({
  polaroids,
  accentColor,
  onUpdatePolaroids,
  onClose,
}) => {
  const batchInputRef = useRef<HTMLInputElement>(null);
  const singleInputRef = useRef<HTMLInputElement>(null);
  const targetIdxRef = useRef<number>(0);
  // 用内嵌提示条代替 alert，保持视觉一致且不打断操作
  const [notice, setNotice] = useState<string>('');
  const [importing, setImporting] = useState(false);

  const handleBatchUpload = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;

    // 关键：FileList 是绑定在 <input> 上的活对象。
    // onChange 里只要把 e.target.value 置空，这个 FileList 就立刻变成空，
    // 而下面的 for-await 循环在第一次 await 之后才去读 files[1]、files[2]，
    // 那时已经取不到文件了 —— 这就是「批量导入只能进一张」的根因。
    // 所以在任何异步操作之前，先把文件快照成普通数组。
    const files = Array.from(fileList);

    const next = [...polaroids];
    const limit = Math.min(files.length, next.length);
    let ok = 0;
    let failed = 0;

    setNotice('');
    setImporting(true);
    try {
      for (let i = 0; i < limit; i++) {
        try {
          const dataUrl = await compressImageFile(files[i]);
          next[i] = { ...next[i], imageDataUrl: dataUrl };
          ok++;
        } catch {
          failed++;
        }
      }
    } finally {
      setImporting(false);
    }

    onUpdatePolaroids(next);

    // 超出相册容量的部分要明确告知，不能静默丢弃
    const overflow = files.length - limit;
    if (overflow > 0) {
      setNotice(
        `相册共 ${next.length} 个位置，本次选择 ${files.length} 张：` +
          `已导入 ${ok} 张，${overflow} 张超出容量未导入。`,
      );
    } else if (failed > 0) {
      setNotice(`已导入 ${ok} 张，${failed} 张读取失败（可能不是有效图片）。`);
    } else {
      setNotice(`已成功导入 ${ok} 张照片。`);
    }
  };

  const handleSingleUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const idx = targetIdxRef.current;
    try {
      const dataUrl = await compressImageFile(files[0]);
      const next = polaroids.map((p, i) => (i === idx ? { ...p, imageDataUrl: dataUrl } : p));
      onUpdatePolaroids(next);
    } catch {
      // ignore
    }
  };

  const handleFieldChange = (idx: number, field: 'title' | 'wish', value: string) => {
    const next = polaroids.map((p, i) => (i === idx ? { ...p, [field]: value } : p));
    onUpdatePolaroids(next);
  };

  const resetOne = (idx: number) => {
    const def = DEFAULT_POLAROIDS[idx];
    const next = polaroids.map((p, i) =>
      i === idx ? { ...def, imageDataUrl: undefined } : p,
    );
    onUpdatePolaroids(next);
  };

  /**
   * 恢复上一次上传的相册。
   *
   * 场景：老版本把上传图存在 localStorage，新版内置照片更新后，
   * 旧数据被挪到备份 key 让位。但用户之前上传的照片不该白丢，
   * 这里读回备份供用户自行选择要不要恢复。
   * 用 useMemo 避免每次渲染都读一遍 localStorage。
   */
  const legacy = useMemo(() => loadLegacyPolaroids(), []);
  const handleRestoreLegacy = () => {
    if (!legacy) return;
    const count = legacy.filter((p) => p.imageDataUrl).length;
    onUpdatePolaroids(legacy);
    // 恢复成功后清掉备份，避免每次都提示
    clearLegacyPolaroids();
    setNotice(`已恢复上次上传的 ${count} 张照片。`);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="glass-card modal-box gallery-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">
            <ImagePlus size={18} style={{ color: accentColor }} />
            <span>拍立得记忆相册（本地处理，绝不上传）</span>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="btn-ghost"
              onClick={() => batchInputRef.current?.click()}
              disabled={importing}
            >
              <Upload size={14} />
              <span>{importing ? '导入中…' : '批量导入'}</span>
            </button>
            <button
              className="btn-ghost"
              onClick={() => onUpdatePolaroids(DEFAULT_POLAROIDS)}
              title="恢复成网站当前内置的照片与文案"
            >
              <RotateCcw size={14} />
              <span>还原默认</span>
            </button>
            {legacy && (
              <button
                className="btn-ghost"
                onClick={handleRestoreLegacy}
                title="找回你上一次在本机上传的照片"
              >
                <History size={14} />
                <span>恢复上次上传</span>
              </button>
            )}
            <button className="icon-btn" onClick={onClose} aria-label="关闭">
              <X size={16} />
            </button>
          </div>
        </div>

        <p className="gallery-tip">
          提示：也可以直接把本地图片拖入网页任意位置，或复制图片后按 Ctrl+V 快速换图。展开照片墙后点击卡片可 180° 翻转查看明信片背面寄语。
        </p>

        {notice && (
          <div className="gallery-notice" role="status">
            <span>{notice}</span>
            <button className="icon-btn" onClick={() => setNotice('')} aria-label="关闭提示">
              <X size={13} />
            </button>
          </div>
        )}

        <div className="gallery-grid">
          {polaroids.map((item, idx) => {
            // imageDataUrl 优先（用户临时上传），否则用内置静态图
            const thumbSrc = item.imageDataUrl || item.imageUrl;
            return (
            <div key={item.id} className="gallery-item">
              <div className="gallery-thumb">
                {thumbSrc ? (
                  <img src={thumbSrc} alt={item.title} />
                ) : (
                  <div className="thumb-placeholder">
                    <span>冬日绘景 #{item.artSeed}</span>
                  </div>
                )}
                <div className="thumb-actions">
                  <button
                    className="mini-btn"
                    onClick={() => {
                      targetIdxRef.current = idx;
                      singleInputRef.current?.click();
                    }}
                  >
                    换图
                  </button>
                  {item.imageDataUrl && (
                    <button className="mini-btn" onClick={() => resetOne(idx)}>
                      还原
                    </button>
                  )}
                </div>
              </div>
              <input
                type="text"
                className="gallery-input"
                maxLength={14}
                value={item.title}
                onChange={(e) => handleFieldChange(idx, 'title', e.target.value)}
                placeholder="正面标题"
              />
              <textarea
                rows={2}
                className="gallery-textarea"
                maxLength={64}
                value={item.wish}
                onChange={(e) => handleFieldChange(idx, 'wish', e.target.value)}
                placeholder="背面明信片寄语"
              />
            </div>
            );
          })}
        </div>

        <input
          ref={batchInputRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            void handleBatchUpload(e.target.files);
            e.target.value = '';
          }}
        />
        <input
          ref={singleInputRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            void handleSingleUpload(e.target.files);
            e.target.value = '';
          }}
        />
      </div>
    </div>
  );
};

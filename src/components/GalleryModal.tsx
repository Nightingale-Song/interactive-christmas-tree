import React, { useRef } from 'react';
import { ImagePlus, RotateCcw, Upload, X } from 'lucide-react';
import { DEFAULT_POLAROIDS } from '../config/themes';
import { compressImageFile } from '../core/storage';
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

  const handleBatchUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const next = [...polaroids];
    const limit = Math.min(files.length, next.length);
    for (let i = 0; i < limit; i++) {
      try {
        const dataUrl = await compressImageFile(files[i]);
        next[i] = { ...next[i], imageDataUrl: dataUrl };
      } catch {
        // skip invalid image
      }
    }
    onUpdatePolaroids(next);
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
            >
              <Upload size={14} />
              <span>批量导入</span>
            </button>
            <button
              className="btn-ghost"
              onClick={() => onUpdatePolaroids(DEFAULT_POLAROIDS)}
            >
              <RotateCcw size={14} />
              <span>全部还原</span>
            </button>
            <button className="icon-btn" onClick={onClose} aria-label="关闭">
              <X size={16} />
            </button>
          </div>
        </div>

        <p className="gallery-tip">
          提示：也可以直接把本地图片拖入网页任意位置，或复制图片后按 Ctrl+V 快速换图。展开照片墙后点击卡片可 180° 翻转查看明信片背面寄语。
        </p>

        <div className="gallery-grid">
          {polaroids.map((item, idx) => (
            <div key={item.id} className="gallery-item">
              <div className="gallery-thumb">
                {item.imageDataUrl ? (
                  <img src={item.imageDataUrl} alt={item.title} />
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
          ))}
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

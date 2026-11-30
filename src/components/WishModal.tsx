import React, { useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { WishItem } from '../types';

interface WishCreateModalProps {
  accentColor: string;
  onConfirm: (author: string, message: string, color: string) => void;
  onClose: () => void;
}

const WISH_COLORS = ['#ffd166', '#ff6b8b', '#7bf2ff', '#b8f28c', '#c77dff', '#ff9f1c'];

export const WishCreateModal: React.FC<WishCreateModalProps> = ({
  accentColor,
  onConfirm,
  onClose,
}) => {
  const [author, setAuthor] = useState('');
  const [message, setMessage] = useState('');
  const [color, setColor] = useState(WISH_COLORS[0]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!message.trim()) return;
    onConfirm(author.trim() || '匿名旅人', message.trim(), color);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="glass-card modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">
            <Sparkles size={18} style={{ color: accentColor }} />
            <span>挂上一枚圣诞许愿灯</span>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="wish-form">
          <label className="field-label">
            <span>署名</span>
            <input
              type="text"
              maxLength={18}
              placeholder="例如：星河 / Luna"
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
            />
          </label>
          <label className="field-label">
            <span>心愿寄语</span>
            <textarea
              rows={3}
              maxLength={100}
              required
              placeholder="写下你的冬日愿望或新年祝福..."
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
          </label>
          <div className="field-label">
            <span>灯饰光色</span>
            <div className="color-swatches">
              {WISH_COLORS.map((c) => (
                <button
                  type="button"
                  key={c}
                  className={`swatch-btn ${color === c ? 'active' : ''}`}
                  style={{ backgroundColor: c, boxShadow: color === c ? `0 0 12px ${c}` : 'none' }}
                  onClick={() => setColor(c)}
                  aria-label={`选择颜色 ${c}`}
                />
              ))}
            </div>
          </div>
          <div className="modal-actions">
            <button type="button" className="btn-ghost" onClick={onClose}>
              取消
            </button>
            <button
              type="submit"
              className="btn-primary"
              style={{ backgroundColor: accentColor, color: '#111' }}
            >
              点亮并挂到树上
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface WishViewModalProps {
  wish: WishItem;
  onDelete: (id: string) => void;
  onClose: () => void;
}

export const WishViewModal: React.FC<WishViewModalProps> = ({ wish, onDelete, onClose }) => {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="glass-card modal-box wish-view-box" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">
            <span
              className="wish-dot"
              style={{ backgroundColor: wish.color, boxShadow: `0 0 12px ${wish.color}` }}
            />
            <span>来自「{wish.author}」的心愿</span>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </div>
        <p className="wish-quote">“{wish.message}”</p>
        <div className="modal-actions">
          <button className="btn-ghost danger" onClick={() => onDelete(wish.id)}>
            摘下此灯饰
          </button>
          <button className="btn-ghost" onClick={onClose}>
            收起
          </button>
        </div>
      </div>
    </div>
  );
};

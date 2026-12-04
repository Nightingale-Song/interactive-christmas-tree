import * as THREE from 'three';
import { PolaroidItem } from '../types';

function drawProceduralWinterArt(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  seed: number,
): void {
  const palettes = [
    ['#0b1d3a', '#1d4e78', '#ffd166'],
    ['#2b0d17', '#6a1b34', '#ffb703'],
    ['#041e22', '#0f5257', '#7bf2ff'],
    ['#160b2e', '#3c1e6e', '#ff70e0'],
    ['#10231b', '#1e523a', '#ffe07d'],
    ['#1a1423', '#3d314a', '#f7b267'],
    ['#0f172a', '#1e3a5f', '#f4a261'],
    ['#1f0e1f', '#511c48', '#80ffdb'],
  ];
  const [skyTop, skyBot, glow] = palettes[(seed - 1) % palettes.length];

  const grad = ctx.createLinearGradient(x, y, x, y + h);
  grad.addColorStop(0, skyTop);
  grad.addColorStop(1, skyBot);
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, w, h);

  // Glowing moon or aurora arc
  ctx.save();
  ctx.beginPath();
  const moonX = x + w * (0.25 + ((seed * 37) % 50) / 100);
  const moonY = y + h * 0.28;
  const moonGrad = ctx.createRadialGradient(moonX, moonY, 4, moonX, moonY, w * 0.28);
  moonGrad.addColorStop(0, glow);
  moonGrad.addColorStop(0.4, `${glow}55`);
  moonGrad.addColorStop(1, 'transparent');
  ctx.fillStyle = moonGrad;
  ctx.arc(moonX, moonY, w * 0.28, 0, Math.PI * 2);
  ctx.fill();

  // Snow hills
  ctx.fillStyle = 'rgba(240, 248, 255, 0.9)';
  ctx.beginPath();
  ctx.moveTo(x, y + h);
  ctx.lineTo(x, y + h * 0.78);
  ctx.quadraticCurveTo(x + w * 0.35, y + h * 0.68, x + w * 0.68, y + h * 0.79);
  ctx.quadraticCurveTo(x + w * 0.85, y + h * 0.84, x + w, y + h * 0.74);
  ctx.lineTo(x + w, y + h);
  ctx.closePath();
  ctx.fill();

  // Silhouetted pine trees
  const drawPine = (px: number, py: number, scale: number) => {
    ctx.fillStyle = skyTop;
    for (let tier = 0; tier < 3; tier++) {
      ctx.beginPath();
      const topY = py - (52 - tier * 12) * scale;
      const baseY = py - tier * 13 * scale;
      const halfW = (24 - tier * 4) * scale;
      ctx.moveTo(px, topY);
      ctx.lineTo(px - halfW, baseY);
      ctx.lineTo(px + halfW, baseY);
      ctx.closePath();
      ctx.fill();
    }
  };
  drawPine(x + w * 0.22, y + h * 0.84, 1.0);
  drawPine(x + w * 0.78, y + h * 0.86, 0.85);
  drawPine(x + w * 0.52, y + h * 0.82, 1.35);

  // Warm cabin window
  if (seed % 2 === 0) {
    const cx = x + w * 0.34;
    const cy = y + h * 0.74;
    ctx.fillStyle = '#1c120c';
    ctx.fillRect(cx, cy, 42, 30);
    ctx.beginPath();
    ctx.moveTo(cx - 6, cy);
    ctx.lineTo(cx + 21, cy - 18);
    ctx.lineTo(cx + 48, cy);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = glow;
    ctx.fillRect(cx + 12, cy + 9, 14, 12);
  }

  // Stars & falling snow dots
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  for (let s = 0; s < 38; s++) {
    const sx = x + ((s * 73 + seed * 19) % 100) * (w / 100);
    const sy = y + ((s * 41 + seed * 29) % 85) * (h / 100);
    const sr = 1 + ((s + seed) % 3) * 0.9;
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
): void {
  const chars = Array.from(text);
  let line = '';
  let currY = y;
  for (const ch of chars) {
    const test = line + ch;
    if (ctx.measureText(test).width > maxWidth && line.length > 0) {
      ctx.fillText(line, x, currY);
      line = ch;
      currY += lineHeight;
    } else {
      line = test;
    }
  }
  if (line) {
    ctx.fillText(line, x, currY);
  }
}

export async function createPolaroidFrontTexture(
  item: PolaroidItem,
  accentColor: string,
): Promise<THREE.CanvasTexture> {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 640;
  const ctx = canvas.getContext('2d')!;

  // Cotton paper off-white base
  ctx.fillStyle = '#faf6ee';
  ctx.fillRect(0, 0, 512, 640);

  // Subtle warm vignette & gold double frame
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 4;
  ctx.strokeRect(14, 14, 484, 612);
  ctx.strokeStyle = 'rgba(180, 145, 80, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(22, 22, 468, 596);

  const imgX = 36;
  const imgY = 38;
  const imgW = 440;
  const imgH = 440;

  // imageDataUrl 优先（用户临时上传，存 localStorage）
  // imageUrl 次之（内置照片，走 public/ 静态资源，不占配额）
  const src = item.imageDataUrl || item.imageUrl;

  if (src) {
    await new Promise<void>((resolve) => {
      const img = new Image();
      // 内置照片是同源静态资源，加 crossOrigin 防止某些浏览器把它当作
      // 跨域资源从而污染 canvas（污染后 toDataURL 会抛错）
      if (item.imageUrl && !item.imageDataUrl) {
        img.crossOrigin = 'anonymous';
      }
      img.onload = () => {
        ctx.save();
        ctx.beginPath();
        ctx.rect(imgX, imgY, imgW, imgH);
        ctx.clip();
        const scale = Math.max(imgW / img.width, imgH / img.height);
        const dw = img.width * scale;
        const dh = img.height * scale;
        ctx.drawImage(img, imgX + (imgW - dw) / 2, imgY + (imgH - dh) / 2, dw, dh);
        ctx.restore();
        resolve();
      };
      img.onerror = () => {
        drawProceduralWinterArt(ctx, imgX, imgY, imgW, imgH, item.artSeed);
        resolve();
      };
      img.src = src;
    });
  } else {
    drawProceduralWinterArt(ctx, imgX, imgY, imgW, imgH, item.artSeed);
  }

  // Inner photo border
  ctx.strokeStyle = 'rgba(0,0,0,0.12)';
  ctx.lineWidth = 2;
  ctx.strokeRect(imgX, imgY, imgW, imgH);

  // Caption area
  ctx.fillStyle = '#241c15';
  ctx.font = 'bold 28px "Microsoft YaHei", "PingFang SC", sans-serif';
  ctx.fillText(item.title, 40, 540);

  ctx.fillStyle = '#8b7355';
  ctx.font = '600 18px "Segoe UI", sans-serif';
  ctx.fillText(item.dateLabel, 40, 582);

  // Small gold emblem
  ctx.fillStyle = accentColor;
  ctx.font = '24px serif';
  ctx.fillText('✦', 446, 582);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export function createPolaroidBackTexture(
  item: PolaroidItem,
  accentColor: string,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 640;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#f5efe2';
  ctx.fillRect(0, 0, 512, 640);

  // Postcard double border
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 4;
  ctx.strokeRect(16, 16, 480, 608);
  ctx.strokeStyle = 'rgba(130, 100, 55, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(24, 24, 464, 592);

  // Stamp top-right
  ctx.strokeStyle = '#9e2a2b';
  ctx.lineWidth = 2;
  ctx.strokeRect(388, 48, 76, 90);
  ctx.fillStyle = '#9e2a2b';
  ctx.font = 'bold 16px sans-serif';
  ctx.fillText('XMAS', 402, 86);
  ctx.font = '14px sans-serif';
  ctx.fillText('2026', 408, 110);

  // Wax seal circle
  ctx.beginPath();
  ctx.arc(95, 96, 36, 0, Math.PI * 2);
  ctx.fillStyle = '#9e2a2b';
  ctx.fill();
  ctx.strokeStyle = '#d4a373';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.fillStyle = '#ffe5b4';
  ctx.font = 'bold 26px serif';
  ctx.fillText('❄', 82, 106);

  // Header
  ctx.fillStyle = '#5c4b37';
  ctx.font = 'bold 24px "Microsoft YaHei", sans-serif';
  ctx.fillText(`致此刻 · ${item.title}`, 48, 190);

  // Horizontal ruled lines
  ctx.strokeStyle = 'rgba(140, 115, 80, 0.22)';
  ctx.lineWidth = 1.5;
  for (let row = 0; row < 6; row++) {
    const ly = 248 + row * 48;
    ctx.beginPath();
    ctx.moveTo(48, ly);
    ctx.lineTo(464, ly);
    ctx.stroke();
  }

  // Handwritten wish message
  ctx.fillStyle = '#2d2218';
  ctx.font = '24px "KaiTi", "STKaiti", "Microsoft YaHei", serif';
  wrapText(ctx, item.wish, 52, 238, 405, 48);

  // Footer
  ctx.fillStyle = '#8b7355';
  ctx.font = '17px sans-serif';
  ctx.fillText('LUMIÈRE TREE POSTCARD · 点击正面返回', 48, 578);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

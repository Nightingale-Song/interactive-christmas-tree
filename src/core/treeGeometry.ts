import * as THREE from 'three';
import { ThemePalette, TreeShapeId } from '../types';

/**
 * 粒子数量按设备能力自适应。
 *
 * 桌面独显跑 12000 毫无压力；但手机、集显笔记本、省电模式下，
 * 每帧要处理的顶点数与泛光后处理开销会直接拖垮帧率。
 * 先用显存与核心数做一次粗判，再交给运行时帧率监测兜底微调。
 */
export function detectParticleBudget(): number {
  if (typeof navigator === 'undefined') return 12000;

  const ua = navigator.userAgent;
  const isMobile = /Android|iPhone|iPad|iPod|Mobile|HarmonyOS/i.test(ua);
  const cores = navigator.hardwareConcurrency || 4;
  // deviceMemory 仅 Chromium 支持，缺失时按 4GB 保守估计
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
  const dpr = window.devicePixelRatio || 1;

  if (isMobile) {
    // 手机屏幕小、GPU 弱，粒子数降一个数量级仍然很好看
    return cores >= 8 && mem >= 6 ? 5000 : 3200;
  }
  if (cores <= 4 || mem <= 4) return 6000;
  if (dpr > 2.5) return 9000; // 4K/高分屏，填充率吃紧
  return 12000;
}

/** 运行时可变：由场景组件在启动时按上面探测结果赋值 */
export let PARTICLE_COUNT = detectParticleBudget();

export function setParticleCount(n: number): void {
  PARTICLE_COUNT = n;
}

export const TREE_HEIGHT = 17.5;
export const TREE_BASE_RADIUS = 7.2;

export interface ShapeTargets {
  positions: Float32Array;
  colors: Float32Array;
  sizes: Float32Array;
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

function pseudoNoise(i: number, salt: number): number {
  const n = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return n - Math.floor(n);
}

/**
 * Compute target particle positions, colors, and sizes for any of the 5 morphing shapes.
 */
export function buildShapeTargets(shape: TreeShapeId, palette: ThemePalette): ShapeTargets {
  const positions = new Float32Array(PARTICLE_COUNT * 3);
  const colors = new Float32Array(PARTICLE_COUNT * 3);
  const sizes = new Float32Array(PARTICLE_COUNT);

  const primary = new THREE.Color(palette.primaryLeaf);
  const secondary = new THREE.Color(palette.secondaryLeaf);
  const ribbon = new THREE.Color(palette.ribbonColor);
  const star = new THREE.Color(palette.starColor);
  const ornaments = palette.ornamentColors.map((hex) => new THREE.Color(hex));

  const tempColor = new THREE.Color();

  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const i3 = i * 3;
    const r1 = pseudoNoise(i, 1.13);
    const r2 = pseudoNoise(i, 2.71);
    const r3 = pseudoNoise(i, 4.37);

    if (shape === 'tree') {
      // 72% layered phyllotaxis foliage, 16% golden spiral garland, 12% glowing baubles & trunk
      if (i < PARTICLE_COUNT * 0.72) {
        const t = i / (PARTICLE_COUNT * 0.72);
        const yNorm = Math.pow(t, 0.85);
        const tierWave = 1 + 0.14 * Math.sin(yNorm * Math.PI * 10);
        const coneRadius = TREE_BASE_RADIUS * Math.pow(1 - yNorm, 0.92) * tierWave;
        const shellFactor = 0.35 + 0.65 * Math.sqrt(r1);
        const radius = coneRadius * shellFactor;
        const theta = i * GOLDEN_ANGLE + r2 * 0.35;

        positions[i3] = Math.cos(theta) * radius;
        positions[i3 + 1] = yNorm * TREE_HEIGHT - TREE_HEIGHT * 0.45 + (r3 - 0.5) * 0.25;
        positions[i3 + 2] = Math.sin(theta) * radius;

        tempColor.copy(primary).lerp(secondary, yNorm * 0.65 + r1 * 0.35);
        sizes[i] = 0.22 + r2 * 0.24;
      } else if (i < PARTICLE_COUNT * 0.88) {
        // Double helical luminous ribbon wrapping around the tree
        const ribbonIdx = i - Math.floor(PARTICLE_COUNT * 0.72);
        const ribbonTotal = PARTICLE_COUNT * 0.16;
        const strand = ribbonIdx % 2;
        const t = ribbonIdx / ribbonTotal;
        const radius = (TREE_BASE_RADIUS + 0.38) * Math.pow(1 - t, 0.9) + (r1 - 0.5) * 0.18;
        const angle = t * Math.PI * 11 + strand * Math.PI;

        positions[i3] = Math.cos(angle) * radius;
        positions[i3 + 1] = t * TREE_HEIGHT - TREE_HEIGHT * 0.45 + (r2 - 0.5) * 0.12;
        positions[i3 + 2] = Math.sin(angle) * radius;

        tempColor.copy(ribbon).lerp(star, r3 * 0.4);
        sizes[i] = 0.26 + r2 * 0.28;
      } else if (i < PARTICLE_COUNT * 0.96) {
        // Bright ornament clusters on outer shell
        const t = 0.08 + r1 * 0.86;
        const radius = TREE_BASE_RADIUS * Math.pow(1 - t, 0.9) * (0.94 + r2 * 0.1);
        const angle = r3 * Math.PI * 2;
        positions[i3] = Math.cos(angle) * radius;
        positions[i3 + 1] = t * TREE_HEIGHT - TREE_HEIGHT * 0.45;
        positions[i3 + 2] = Math.sin(angle) * radius;

        const orb = ornaments[i % ornaments.length];
        tempColor.copy(orb);
        sizes[i] = 0.44 + r2 * 0.34;
      } else {
        // Warm trunk & golden base skirt
        const t = r1;
        const trunkRadius = 0.75 + r2 * 0.45;
        const angle = r3 * Math.PI * 2;
        positions[i3] = Math.cos(angle) * trunkRadius;
        positions[i3 + 1] = -TREE_HEIGHT * 0.45 - t * 2.2;
        positions[i3 + 2] = Math.sin(angle) * trunkRadius;

        tempColor.set('#8d5524').lerp(ribbon, 0.32);
        sizes[i] = 0.24 + r2 * 0.15;
      }
    } else if (shape === 'nebula') {
      // Explosive multi-shell cosmic nebula
      const shell = i % 3;
      const baseR = shell === 0 ? 5.5 : shell === 1 ? 10.5 : 16.5;
      const radius = baseR * (0.45 + r1 * 0.85);
      const phi = Math.acos(2 * r2 - 1);
      const theta = r3 * Math.PI * 2 + i * 0.002;

      positions[i3] = radius * Math.sin(phi) * Math.cos(theta);
      positions[i3 + 1] = radius * Math.cos(phi) * 0.72 + 0.8;
      positions[i3 + 2] = radius * Math.sin(phi) * Math.sin(theta);

      const pick = ornaments[i % ornaments.length];
      tempColor.copy(secondary).lerp(pick, 0.4 + r1 * 0.6);
      sizes[i] = 0.22 + r2 * 0.36;
    } else if (shape === 'galaxy') {
      // Twin-arm spiral galaxy disc
      const arm = i % 2;
      const t = Math.pow(r1, 0.75);
      const radius = 0.6 + t * 14.5;
      const spinAngle = radius * 0.55 + arm * Math.PI + (r2 - 0.5) * 0.65;
      const thickness = (1 - t * 0.7) * 2.2 * (r3 - 0.5);

      positions[i3] = Math.cos(spinAngle) * radius;
      positions[i3 + 1] = thickness + 0.6;
      positions[i3 + 2] = Math.sin(spinAngle) * radius;

      tempColor.copy(star).lerp(ornaments[arm % ornaments.length], t).lerp(primary, r2 * 0.25);
      sizes[i] = 0.2 + (1 - t * 0.4) * 0.34;
    } else if (shape === 'heart') {
      // Parametric 3D heart surface
      const u = r1 * Math.PI * 2;
      const v = (r2 - 0.5) * Math.PI;
      const scale = 0.46;
      const x = 16 * Math.pow(Math.sin(u), 3);
      const y =
        13 * Math.cos(u) -
        5 * Math.cos(2 * u) -
        2 * Math.cos(3 * u) -
        Math.cos(4 * u);
      const z = Math.sin(v) * 4.5 * (0.4 + 0.6 * Math.abs(Math.sin(u)));
      const shell = 0.78 + 0.28 * r3;

      positions[i3] = x * scale * shell;
      positions[i3 + 1] = y * scale * shell + 1.2;
      positions[i3 + 2] = z * scale * 1.3;

      const rose = new THREE.Color('#ff4d79');
      const warmGold = new THREE.Color(palette.starColor);
      tempColor.copy(rose).lerp(warmGold, r3 * 0.45).lerp(ornaments[0], r2 * 0.2);
      sizes[i] = 0.24 + r3 * 0.3;
    } else {
      // 'gift': 3D holiday gift box + ribbon cross + bow on top
      const half = 4.6;
      if (i < PARTICLE_COUNT * 0.78) {
        // Cube faces
        const face = i % 6;
        const a = (r1 - 0.5) * 2 * half;
        const b = (r2 - 0.5) * 2 * half;
        const jitter = (r3 - 0.5) * 0.16;
        let x = 0, y = 0, z = 0;
        if (face === 0) { x = half + jitter; y = a; z = b; }
        else if (face === 1) { x = -half + jitter; y = a; z = b; }
        else if (face === 2) { x = a; y = half + jitter; z = b; }
        else if (face === 3) { x = a; y = -half + jitter; z = b; }
        else if (face === 4) { x = a; y = b; z = half + jitter; }
        else { x = a; y = b; z = -half + jitter; }

        const isCrossRibbon =
          (Math.abs(x) < 0.85 || Math.abs(z) < 0.85) && (Math.abs(y) > half - 0.4 || Math.abs(x) < 0.85 || Math.abs(z) < 0.85);
        const onRibbonBand =
          (Math.abs(a) < 0.85 || Math.abs(b) < 0.85) && (face === 2 || face === 3)
          || ((face === 0 || face === 1 || face === 4 || face === 5) && Math.abs(b) < 0.85);

        positions[i3] = x;
        positions[i3 + 1] = y + 0.3;
        positions[i3 + 2] = z;

        if (onRibbonBand || (isCrossRibbon && face === 2)) {
          tempColor.copy(ribbon);
          sizes[i] = 0.34 + r3 * 0.2;
        } else {
          tempColor.copy(primary).lerp(ornaments[1 % ornaments.length], 0.55);
          sizes[i] = 0.24 + r3 * 0.18;
        }
      } else {
        // Bow loops on top of gift
        const t = r1 * Math.PI * 2;
        const loop = i % 2 === 0 ? 1 : -1;
        const bx = loop * Math.abs(Math.sin(t)) * 3.4 * Math.cos(t * 0.5);
        const bz = Math.sin(t) * 1.45 + (r2 - 0.5) * 0.6;
        const by = half + 0.55 + Math.abs(Math.sin(t)) * 2.1 + (r3 - 0.5) * 0.3;

        positions[i3] = bx;
        positions[i3 + 1] = by;
        positions[i3 + 2] = bz;
        tempColor.copy(star);
        sizes[i] = 0.32 + r2 * 0.25;
      }
    }

    colors[i3] = tempColor.r;
    colors[i3 + 1] = tempColor.g;
    colors[i3 + 2] = tempColor.b;
  }

  return { positions, colors, sizes };
}

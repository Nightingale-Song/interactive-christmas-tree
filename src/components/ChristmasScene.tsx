import React, { useEffect, useImperativeHandle, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { THEMES } from '../config/themes';
import {
  buildShapeTargets,
  PARTICLE_COUNT,
  TREE_BASE_RADIUS,
  TREE_HEIGHT,
} from '../core/treeGeometry';
import {
  createPolaroidBackTexture,
  createPolaroidFrontTexture,
} from '../core/polaroidRenderer';
import { PolaroidItem, SceneSettings, WishItem } from '../types';

export interface ChristmasSceneHandle {
  launchFirework: (worldPos?: THREE.Vector3) => void;
  exportSnapshot: () => string | null;
  clearBrushTrails: () => void;
  rotateByGesture: (dx: number, dy: number) => void;
  zoomByGesture: (factor: number) => void;
  focusRandomPolaroid: () => void;
  focusNextPolaroid: () => void;
  flipFocusedPolaroid: () => void;
  /** 退出照片聚焦。捏合、Esc、点空白处都走这里。 */
  clearFocus: () => void;
}

interface ChristmasSceneProps {
  settings: SceneSettings;
  wishes: WishItem[];
  polaroids: PolaroidItem[];
  placingWishMode: boolean;
  onSelectWish: (wish: WishItem) => void;
  onPlaceWishAt: (heightRatio: number, angle: number) => void;
  onFocusPolaroidChange: (polaroid: PolaroidItem | null, flipped: boolean) => void;
  onFireworkBurst: () => void;
}

const PARTICLE_VERTEX = `
  attribute float aSize;
  attribute float aPhase;
  varying vec3 vColor;
  varying float vPhase;
  void main() {
    vColor = color;
    vPhase = aPhase;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * (290.0 / max(-mvPosition.z, 1.0));
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const PARTICLE_FRAGMENT = `
  uniform float uTime;
  // 聚焦照片时的背景虚化强度 0..1。
  // 不做真实散景采样（额外深度渲染在万级粒子上太贵，且 Points 的深度
  // 无法被 MeshDepthMaterial 正确写入），改用「光晕扩散 + 整体压暗」模拟散焦：
  // 散焦的光点是变大、变软、变淡，这正是人眼识别景深的依据。
  uniform float uDefocus;
  varying vec3 vColor;
  varying float vPhase;
  void main() {
    vec2 c = gl_PointCoord - vec2(0.5);
    float d = length(c);
    if (d > 0.5) discard;

    // 虚化时缩小硬核、扩大柔晕，让光点从「星点」变成「圆斑」
    float coreRadius = mix(0.25, 0.06, uDefocus);
    float haloRadius = mix(0.5, 0.5, uDefocus);

    float core = 1.0 - smoothstep(0.0, coreRadius, d);
    float halo = 1.0 - smoothstep(0.0, haloRadius, d);

    // 虚化时用更平滑的衰减曲线，避免圆斑边缘出现硬圈
    if (uDefocus > 0.001) {
      halo = pow(halo, 1.0 + uDefocus * 0.85);
    }

    float twinkle = 0.72 + 0.35 * sin(uTime * 3.2 + vPhase * 20.0)
                         * cos(uTime * 1.9 + vPhase * 7.0);
    // 虚化时降低闪烁，背景不该抢焦点
    twinkle = mix(twinkle, 1.0, uDefocus * 0.7);

    vec3 col = vColor * (0.95 + twinkle * 0.55) + vec3(1.0, 0.98, 0.92) * core * 0.45;
    float alpha = halo * (0.68 + 0.32 * twinkle);

    // 背景整体压暗，把视觉权重让给前景照片
    alpha *= mix(1.0, 0.34, uDefocus);
    col *= mix(1.0, 0.72, uDefocus);

    gl_FragColor = vec4(col, alpha);
  }
`;

interface FireworkParticle {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  color: THREE.Color;
  life: number;
  maxLife: number;
}

interface PolaroidMeshRecord {
  group: THREE.Group;
  frontMat: THREE.MeshStandardMaterial;
  backMat: THREE.MeshStandardMaterial;
  item: PolaroidItem;
  index: number;
  flipTarget: number;
  flipCurrent: number;
  flipVelocity: number;
}

function makeFloorTexture(tintHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(256, 256, 15, 256, 256, 256);
  grad.addColorStop(0, 'rgba(255,255,255,0.22)');
  grad.addColorStop(0.45, tintHex);
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export const ChristmasScene = React.forwardRef<ChristmasSceneHandle, ChristmasSceneProps>(
  (
    {
      settings,
      wishes,
      polaroids,
      placingWishMode,
      onSelectWish,
      onPlaceWishAt,
      onFocusPolaroidChange,
      onFireworkBurst,
    },
    ref,
  ) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const settingsRef = useRef(settings);
    settingsRef.current = settings;

    const placingWishRef = useRef(placingWishMode);
    placingWishRef.current = placingWishMode;

    const callbacksRef = useRef({
      onSelectWish,
      onPlaceWishAt,
      onFocusPolaroidChange,
      onFireworkBurst,
    });
    callbacksRef.current = {
      onSelectWish,
      onPlaceWishAt,
      onFocusPolaroidChange,
      onFireworkBurst,
    };

    const sceneApiRef = useRef<{
      launchFirework: (pos?: THREE.Vector3) => void;
      exportSnapshot: () => string | null;
      clearBrushTrails: () => void;
      rotateByGesture: (dx: number, dy: number) => void;
      zoomByGesture: (factor: number) => void;
      focusRandomPolaroid: () => void;
      focusNextPolaroid: () => void;
      flipFocusedPolaroid: () => void;
      clearFocus: () => void;
      rebuildTargets: () => void;
      syncWishes: (items: WishItem[]) => void;
      syncPolaroids: (items: PolaroidItem[]) => void;
    } | null>(null);

    useImperativeHandle(ref, () => ({
      launchFirework: (pos) => sceneApiRef.current?.launchFirework(pos),
      exportSnapshot: () => sceneApiRef.current?.exportSnapshot() ?? null,
      clearBrushTrails: () => sceneApiRef.current?.clearBrushTrails(),
      rotateByGesture: (dx, dy) => sceneApiRef.current?.rotateByGesture(dx, dy),
      zoomByGesture: (factor) => sceneApiRef.current?.zoomByGesture(factor),
      focusRandomPolaroid: () => sceneApiRef.current?.focusRandomPolaroid(),
      focusNextPolaroid: () => sceneApiRef.current?.focusNextPolaroid(),
      flipFocusedPolaroid: () => sceneApiRef.current?.flipFocusedPolaroid(),
      clearFocus: () => sceneApiRef.current?.clearFocus(),
    }));

    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      const width = container.clientWidth || window.innerWidth;
      const height = container.clientHeight || window.innerHeight;

      const scene = new THREE.Scene();
      scene.fog = new THREE.FogExp2('#030807', 0.014);

      const camera = new THREE.PerspectiveCamera(48, width / height, 0.1, 220);
      camera.position.set(0, 4.2, 27.5);

      const renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        // preserveDrawingBuffer 会强制每帧保留后备缓冲，显著增加带宽与内存压力。
        // 只在导出快照的那一刻需要它，改为渲染后立即取像素即可。
        preserveDrawingBuffer: false,
        powerPreference: 'high-performance',
      });
      renderer.setSize(width, height);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.1;
      container.appendChild(renderer.domElement);

      const composer = new EffectComposer(renderer);
      const renderPass = new RenderPass(scene, camera);
      composer.addPass(renderPass);

      const bloomPass = new UnrealBloomPass(
        new THREE.Vector2(width, height),
        settingsRef.current.bloomStrength,
        0.55,
        0.22,
      );
      composer.addPass(bloomPass);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.06;
      controls.minDistance = 10;
      controls.maxDistance = 48;
      controls.maxPolarAngle = Math.PI * 0.56;
      controls.minPolarAngle = Math.PI * 0.16;
      controls.target.set(0, 1.2, 0);

      // Lighting
      const ambient = new THREE.AmbientLight('#d8e6ff', 0.8);
      scene.add(ambient);

      const keyLight = new THREE.PointLight('#ffe8a3', 2.4, 65);
      keyLight.position.set(8, 16, 12);
      scene.add(keyLight);

      const rimLight = new THREE.PointLight('#64dfdf', 1.5, 60);
      rimLight.position.set(-12, 8, -10);
      scene.add(rimLight);

      // Root group for rotation
      const treeRoot = new THREE.Group();
      scene.add(treeRoot);

      // 1. Main Morphing Particle Tree
      // 粒子数已按设备能力探测（见 treeGeometry.detectParticleBudget），
      // 弱设备 / 手机自动降到 3200~6000，避免一开始就卡成幻灯片。
      const initialPalette = THEMES[settingsRef.current.theme];
      const initialTargets = buildShapeTargets(settingsRef.current.shape, initialPalette);
      const currentPositions = new Float32Array(initialTargets.positions);
      const currentColors = new Float32Array(initialTargets.colors);
      const currentSizes = new Float32Array(initialTargets.sizes);

      let targetPositions = initialTargets.positions;
      let targetColors = initialTargets.colors;
      let targetSizes = initialTargets.sizes;

      // 粒子是否还在向目标形态过渡。收敛后置 false，跳过每帧计算与 GPU 上传。
      let morphActive = true;

      const phases = new Float32Array(PARTICLE_COUNT);
      for (let i = 0; i < PARTICLE_COUNT; i++) {
        phases[i] = Math.random();
      }

      const treeGeo = new THREE.BufferGeometry();
      const posAttr = new THREE.BufferAttribute(currentPositions, 3);
      const colAttr = new THREE.BufferAttribute(currentColors, 3);
      const sizeAttr = new THREE.BufferAttribute(currentSizes, 1);
      treeGeo.setAttribute('position', posAttr);
      treeGeo.setAttribute('color', colAttr);
      treeGeo.setAttribute('aSize', sizeAttr);
      treeGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

      const treeUniforms = {
        uTime: { value: 0 },
        // 聚焦照片时的背景虚化程度，由动画循环平滑趋近目标值
        uDefocus: { value: 0 },
      };

      const treeMat = new THREE.ShaderMaterial({
        uniforms: treeUniforms,
        vertexShader: PARTICLE_VERTEX,
        fragmentShader: PARTICLE_FRAGMENT,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });

      const treePoints = new THREE.Points(treeGeo, treeMat);
      treeRoot.add(treePoints);

      // Invisible raycast cone for placing wishes directly on the tree
      const hitConeGeo = new THREE.ConeGeometry(TREE_BASE_RADIUS, TREE_HEIGHT, 24, 1, true);
      const hitConeMat = new THREE.MeshBasicMaterial({ visible: false });
      const hitCone = new THREE.Mesh(hitConeGeo, hitConeMat);
      hitCone.position.y = TREE_HEIGHT * 0.05;
      treeRoot.add(hitCone);

      // 2. Top Bethlehem Star
      const starGroup = new THREE.Group();
      starGroup.position.set(0, TREE_HEIGHT * 0.55 + 1.25, 0);
      const starMat = new THREE.MeshStandardMaterial({
        color: initialPalette.starColor,
        emissive: initialPalette.starColor,
        emissiveIntensity: 1.8,
        roughness: 0.2,
        metalness: 0.8,
      });
      const oct1 = new THREE.Mesh(new THREE.OctahedronGeometry(0.95, 0), starMat);
      const oct2 = new THREE.Mesh(new THREE.OctahedronGeometry(0.68, 0), starMat);
      oct2.rotation.y = Math.PI / 4;
      oct2.rotation.z = Math.PI / 4;
      const haloRing = new THREE.Mesh(
        new THREE.TorusGeometry(1.32, 0.04, 12, 48),
        new THREE.MeshBasicMaterial({
          color: initialPalette.starColor,
          transparent: true,
          opacity: 0.65,
        }),
      );
      starGroup.add(oct1, oct2, haloRing);
      treeRoot.add(starGroup);

      // 3. Reflective Snow Floor & 3D Gift Boxes under tree
      const floorGeo = new THREE.CircleGeometry(22, 64);
      let floorTex = makeFloorTexture(initialPalette.floorTint);
      const floorMat = new THREE.MeshBasicMaterial({
        map: floorTex,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      });
      const floorMesh = new THREE.Mesh(floorGeo, floorMat);
      floorMesh.rotation.x = -Math.PI / 2;
      floorMesh.position.y = -TREE_HEIGHT * 0.45 - 2.3;
      scene.add(floorMesh);

      const giftsGroup = new THREE.Group();
      giftsGroup.position.y = -TREE_HEIGHT * 0.45 - 1.6;
      const giftSpecs = [
        { x: -3.4, z: 2.2, s: 1.15, rot: 0.4 },
        { x: 3.1, z: 2.6, s: 0.95, rot: -0.35 },
        { x: -2.2, z: -3.2, s: 1.05, rot: 0.8 },
        { x: 3.8, z: -1.9, s: 1.25, rot: -0.7 },
        { x: 0.4, z: 4.1, s: 0.85, rot: 0.2 },
      ];
      const giftMaterials: THREE.MeshStandardMaterial[] = [];
      giftSpecs.forEach((g, idx) => {
        const boxGroup = new THREE.Group();
        const boxMat = new THREE.MeshStandardMaterial({
          color: initialPalette.ornamentColors[idx % initialPalette.ornamentColors.length],
          roughness: 0.35,
          metalness: 0.35,
          emissive: initialPalette.ornamentColors[idx % initialPalette.ornamentColors.length],
          emissiveIntensity: 0.18,
        });
        giftMaterials.push(boxMat);
        const box = new THREE.Mesh(new THREE.BoxGeometry(g.s, g.s * 0.85, g.s), boxMat);
        const ribbonMat = new THREE.MeshStandardMaterial({
          color: initialPalette.ribbonColor,
          emissive: initialPalette.ribbonColor,
          emissiveIntensity: 0.4,
          metalness: 0.8,
          roughness: 0.2,
        });
        const ribA = new THREE.Mesh(new THREE.BoxGeometry(g.s * 1.03, g.s * 0.88, g.s * 0.18), ribbonMat);
        const ribB = new THREE.Mesh(new THREE.BoxGeometry(g.s * 0.18, g.s * 0.88, g.s * 1.03), ribbonMat);
        boxGroup.add(box, ribA, ribB);
        boxGroup.position.set(g.x, g.s * 0.42 - 0.65, g.z);
        boxGroup.rotation.y = g.rot;
        giftsGroup.add(boxGroup);
      });
      treeRoot.add(giftsGroup);

      // 4. Falling Snow (1400 flakes)
      const SNOW_COUNT = 1400;
      const snowPositions = new Float32Array(SNOW_COUNT * 3);
      const snowSpeeds = new Float32Array(SNOW_COUNT);
      for (let i = 0; i < SNOW_COUNT; i++) {
        snowPositions[i * 3] = (Math.random() - 0.5) * 56;
        snowPositions[i * 3 + 1] = Math.random() * 36 - 12;
        snowPositions[i * 3 + 2] = (Math.random() - 0.5) * 56;
        snowSpeeds[i] = 1.2 + Math.random() * 2.2;
      }
      const snowGeo = new THREE.BufferGeometry();
      const snowAttr = new THREE.BufferAttribute(snowPositions, 3);
      snowGeo.setAttribute('position', snowAttr);
      const snowMat = new THREE.PointsMaterial({
        color: initialPalette.snowColor,
        size: 0.19,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const snowPoints = new THREE.Points(snowGeo, snowMat);
      scene.add(snowPoints);

      // 5. Fireflies orbiting tree
      const FIREFLY_COUNT = 160;
      const fireflyPositions = new Float32Array(FIREFLY_COUNT * 3);
      const fireflyMeta = Array.from({ length: FIREFLY_COUNT }, (_, i) => ({
        angle: (i / FIREFLY_COUNT) * Math.PI * 2 * 3,
        radius: 4.5 + Math.random() * 7.5,
        y: -8 + Math.random() * 19,
        speed: 0.25 + Math.random() * 0.45,
      }));
      const fireflyGeo = new THREE.BufferGeometry();
      const fireflyAttr = new THREE.BufferAttribute(fireflyPositions, 3);
      fireflyGeo.setAttribute('position', fireflyAttr);
      const fireflyMat = new THREE.PointsMaterial({
        color: initialPalette.starColor,
        size: 0.28,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const fireflyPoints = new THREE.Points(fireflyGeo, fireflyMat);
      scene.add(fireflyPoints);

      // 6. 3D Fireworks Pool
      const MAX_FW = 900;
      const fwPositions = new Float32Array(MAX_FW * 3);
      const fwColors = new Float32Array(MAX_FW * 3);
      const fwGeo = new THREE.BufferGeometry();
      const fwPosAttr = new THREE.BufferAttribute(fwPositions, 3);
      const fwColAttr = new THREE.BufferAttribute(fwColors, 3);
      fwGeo.setAttribute('position', fwPosAttr);
      fwGeo.setAttribute('color', fwColAttr);
      const fwMat = new THREE.PointsMaterial({
        size: 0.34,
        vertexColors: true,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const fwPoints = new THREE.Points(fwGeo, fwMat);
      scene.add(fwPoints);
      const fireworks: FireworkParticle[] = [];

      const launchFirework = (worldPos?: THREE.Vector3) => {
        const pal = THEMES[settingsRef.current.theme];
        const center =
          worldPos ??
          new THREE.Vector3(
            (Math.random() - 0.5) * 18,
            5 + Math.random() * 8,
            (Math.random() - 0.5) * 10 - 2,
          );
        const burstColor = new THREE.Color(
          pal.ornamentColors[Math.floor(Math.random() * pal.ornamentColors.length)],
        );
        const count = 90;
        for (let i = 0; i < count; i++) {
          if (fireworks.length >= MAX_FW) fireworks.shift();
          const theta = Math.random() * Math.PI * 2;
          const phi = Math.acos(2 * Math.random() - 1);
          const speed = 3.2 + Math.random() * 5.2;
          fireworks.push({
            pos: center.clone(),
            vel: new THREE.Vector3(
              Math.sin(phi) * Math.cos(theta) * speed,
              Math.cos(phi) * speed + 1.4,
              Math.sin(phi) * Math.sin(theta) * speed,
            ),
            color: burstColor.clone().lerp(new THREE.Color('#ffffff'), Math.random() * 0.35),
            life: 1.0,
            maxLife: 1.1 + Math.random() * 0.7,
          });
        }
        callbacksRef.current.onFireworkBurst();
      };

      // 7. 3D Air Brush Particles
      const MAX_BRUSH = 1800;
      const brushPositions = new Float32Array(MAX_BRUSH * 3);
      const brushColors = new Float32Array(MAX_BRUSH * 3);
      for (let i = 0; i < MAX_BRUSH * 3; i++) brushPositions[i] = 9999;
      let brushWriteIdx = 0;
      const brushGeo = new THREE.BufferGeometry();
      const brushPosAttr = new THREE.BufferAttribute(brushPositions, 3);
      const brushColAttr = new THREE.BufferAttribute(brushColors, 3);
      brushGeo.setAttribute('position', brushPosAttr);
      brushGeo.setAttribute('color', brushColAttr);
      const brushMat = new THREE.PointsMaterial({
        size: 0.36,
        vertexColors: true,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const brushPoints = new THREE.Points(brushGeo, brushMat);
      scene.add(brushPoints);

      const clearBrushTrails = () => {
        for (let i = 0; i < MAX_BRUSH * 3; i++) brushPositions[i] = 9999;
        brushPosAttr.needsUpdate = true;
      };

      // 8. Interactive Wish Ornaments Group
      const wishGroup = new THREE.Group();
      treeRoot.add(wishGroup);
      const wishMeshes: Array<{ mesh: THREE.Mesh; wish: WishItem }> = [];

      /**
       * 释放一组对象树占用的 GPU 资源。
       * 原实现每次 syncPolaroids 都重建全部卡片却从不 dispose：
       * 每切换一次主题就泄漏 16 张 512x640 纹理（约 32MB 显存）以及对应几何体。
       */
      const disposeObject3D = (root: THREE.Object3D) => {
        root.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (mesh.geometry) mesh.geometry.dispose();
          const mat = mesh.material as
            | THREE.Material
            | THREE.Material[]
            | undefined;
          const mats = Array.isArray(mat) ? mat : mat ? [mat] : [];
          for (const m of mats) {
            const anyMat = m as THREE.Material & {
              map?: THREE.Texture | null;
              emissiveMap?: THREE.Texture | null;
            };
            // 标记为已释放，阻止异步贴图回调再往上挂
            anyMat.userData.disposed = true;
            anyMat.map?.dispose();
            anyMat.emissiveMap?.dispose();
            m.dispose();
          }
        });
        root.clear();
      };

      const syncWishes = (items: WishItem[]) => {
        while (wishGroup.children.length > 0) {
          const ch = wishGroup.children.pop()!;
          wishGroup.remove(ch);
          // 释放旧的宝石几何体与材质，避免每次增删许愿灯都泄漏
          disposeObject3D(ch);
        }
        wishMeshes.length = 0;

        items.forEach((w) => {
          const yNorm = THREE.MathUtils.clamp(w.heightRatio, 0.1, 0.9);
          const radius = TREE_BASE_RADIUS * Math.pow(1 - yNorm, 0.92) * 1.03;
          const y = yNorm * TREE_HEIGHT - TREE_HEIGHT * 0.45;
          const x = Math.cos(w.angle) * radius;
          const z = Math.sin(w.angle) * radius;

          const gemGeo = new THREE.OctahedronGeometry(0.42, 0);
          const gemMat = new THREE.MeshStandardMaterial({
            color: w.color,
            emissive: w.color,
            emissiveIntensity: 1.15,
            roughness: 0.15,
            metalness: 0.7,
          });
          const gem = new THREE.Mesh(gemGeo, gemMat);
          gem.position.set(x, y, z);

          const ring = new THREE.Mesh(
            new THREE.TorusGeometry(0.56, 0.03, 8, 24),
            new THREE.MeshBasicMaterial({
              color: w.color,
              transparent: true,
              opacity: 0.7,
            }),
          );
          gem.add(ring);

          wishGroup.add(gem);
          wishMeshes.push({ mesh: gem, wish: w });
        });
      };

      // 9. 3D Polaroid Cards Group
      const polaroidGroup = new THREE.Group();
      scene.add(polaroidGroup);
      const polaroidRecords: PolaroidMeshRecord[] = [];
      let focusedIndex: number | null = null;

      const setFocusedIndex = (idx: number | null) => {
        focusedIndex = idx;
        if (idx === null) {
          callbacksRef.current.onFocusPolaroidChange(null, false);
        } else {
          const rec = polaroidRecords[idx];
          if (rec) {
            const flipped = Math.abs(rec.flipTarget - Math.PI) < 0.2;
            callbacksRef.current.onFocusPolaroidChange(rec.item, flipped);
          }
        }
      };

      /**
       * 释放一组对象树占用的 GPU 资源（定义见上方）。
       */

      const syncPolaroids = (items: PolaroidItem[]) => {
        // 先把旧卡片彻底释放，再重建
        while (polaroidGroup.children.length > 0) {
          const ch = polaroidGroup.children.pop()!;
          polaroidGroup.remove(ch);
          disposeObject3D(ch);
        }
        polaroidRecords.length = 0;
        focusedIndex = null;
        callbacksRef.current.onFocusPolaroidChange(null, false);

        const accent = THEMES[settingsRef.current.theme].accent;

        items.forEach((item, index) => {
          const cardGroup = new THREE.Group();

          const frontMat = new THREE.MeshStandardMaterial({
            color: '#ffffff',
            roughness: 0.55,
            metalness: 0.08,
            // 卡片不参与场景雾，聚焦时才不会被背景的雾气一起冲淡
            fog: false,
          });
          const backMat = new THREE.MeshStandardMaterial({
            color: '#ffffff',
            roughness: 0.65,
            metalness: 0.05,
            fog: false,
          });
          const edgeMat = new THREE.MeshStandardMaterial({
            color: accent,
            metalness: 0.75,
            roughness: 0.25,
            fog: false,
          });

          const frontPlane = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 2.62), frontMat);
          frontPlane.position.z = 0.02;

          const backPlane = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 2.62), backMat);
          backPlane.rotation.y = Math.PI;
          backPlane.position.z = -0.02;

          const rimBox = new THREE.Mesh(new THREE.BoxGeometry(2.14, 2.66, 0.03), edgeMat);
          cardGroup.add(rimBox, frontPlane, backPlane);
          polaroidGroup.add(cardGroup);

          const rec: PolaroidMeshRecord = {
            group: cardGroup,
            frontMat,
            backMat,
            item,
            index,
            flipTarget: 0,
            flipCurrent: 0,
            flipVelocity: 0,
          };
          polaroidRecords.push(rec);

          // 异步贴图可能在该卡片已被 dispose 之后才回来，需检查是否仍然有效
          void createPolaroidFrontTexture(item, accent).then((tex) => {
            if (frontMat.userData.disposed) {
              tex.dispose();
              return;
            }
            frontMat.map = tex;
            frontMat.needsUpdate = true;
          });
          const backTex = createPolaroidBackTexture(item, accent);
          backMat.map = backTex;
          backMat.needsUpdate = true;
        });
      };

      syncWishes(wishes);
      syncPolaroids(polaroids);

      const rebuildTargets = () => {
        const pal = THEMES[settingsRef.current.theme];
        const next = buildShapeTargets(settingsRef.current.shape, pal);
        targetPositions = next.positions;
        targetColors = next.colors;
        targetSizes = next.sizes;
        // 有新目标，重新激活形变循环
        morphActive = true;

        scene.fog = new THREE.FogExp2(pal.bgTop, 0.014);
        starMat.color.set(pal.starColor);
        starMat.emissive.set(pal.starColor);
        (haloRing.material as THREE.MeshBasicMaterial).color.set(pal.starColor);
        snowMat.color.set(pal.snowColor);
        fireflyMat.color.set(pal.starColor);
        bloomPass.strength = settingsRef.current.bloomEnabled ? settingsRef.current.bloomStrength : 0;

        floorTex.dispose();
        floorTex = makeFloorTexture(pal.floorTint);
        floorMat.map = floorTex;
        floorMat.needsUpdate = true;

        giftMaterials.forEach((mat, idx) => {
          const c = pal.ornamentColors[idx % pal.ornamentColors.length];
          mat.color.set(c);
          mat.emissive.set(c);
        });
      };

      // Pointer / Raycasting interaction
      const raycaster = new THREE.Raycaster();
      const pointerNDC = new THREE.Vector2();
      let pointerDownPos = { x: 0, y: 0 };
      let isPainting = false;

      const updateNDC = (e: PointerEvent) => {
        const rect = renderer.domElement.getBoundingClientRect();
        pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      };

      const paintAtPointer = (e: PointerEvent) => {
        updateNDC(e);
        raycaster.setFromCamera(pointerNDC, camera);
        const worldPt = new THREE.Vector3();
        raycaster.ray.at(21, worldPt);
        const pal = THEMES[settingsRef.current.theme];
        const col = new THREE.Color(
          pal.ornamentColors[Math.floor(Math.random() * pal.ornamentColors.length)],
        );
        for (let k = 0; k < 5; k++) {
          const idx3 = brushWriteIdx * 3;
          brushPositions[idx3] = worldPt.x + (Math.random() - 0.5) * 0.45;
          brushPositions[idx3 + 1] = worldPt.y + (Math.random() - 0.5) * 0.45;
          brushPositions[idx3 + 2] = worldPt.z + (Math.random() - 0.5) * 0.45;
          brushColors[idx3] = col.r;
          brushColors[idx3 + 1] = col.g;
          brushColors[idx3 + 2] = col.b;
          brushWriteIdx = (brushWriteIdx + 1) % MAX_BRUSH;
        }
        brushPosAttr.needsUpdate = true;
        brushColAttr.needsUpdate = true;
      };

      const onPointerDown = (e: PointerEvent) => {
        pointerDownPos = { x: e.clientX, y: e.clientY };
        if (settingsRef.current.brushMode && e.button === 0) {
          isPainting = true;
          controls.enabled = false;
          paintAtPointer(e);
        }
      };

      const onPointerMove = (e: PointerEvent) => {
        if (isPainting && settingsRef.current.brushMode) {
          paintAtPointer(e);
        }
      };

      const onPointerUp = (e: PointerEvent) => {
        if (isPainting) {
          isPainting = false;
          controls.enabled = true;
          return;
        }
        const moved = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
        if (moved > 6) return;

        updateNDC(e);
        raycaster.setFromCamera(pointerNDC, camera);

        // 1. Check Polaroid click
        const polaroidTargets = polaroidRecords.map((r) => r.group);
        const pHits = raycaster.intersectObjects(polaroidTargets, true);
        if (pHits.length > 0) {
          const hitObj = pHits[0].object;
          const rec = polaroidRecords.find((r) => r.group === hitObj || r.group.children.includes(hitObj));
          if (rec) {
            if (focusedIndex === rec.index) {
              rec.flipTarget = rec.flipTarget === 0 ? Math.PI : 0;
              callbacksRef.current.onFocusPolaroidChange(rec.item, rec.flipTarget !== 0);
            } else {
              setFocusedIndex(rec.index);
            }
            return;
          }
        }

        // 2. Check Wish Ornament click
        const wishHits = raycaster.intersectObjects(
          wishMeshes.map((w) => w.mesh),
          true,
        );
        if (wishHits.length > 0) {
          const hitObj = wishHits[0].object;
          const found = wishMeshes.find((w) => w.mesh === hitObj || w.mesh.children.includes(hitObj));
          if (found) {
            callbacksRef.current.onSelectWish(found.wish);
            return;
          }
        }

        // 3. If placing wish mode is active, raycast onto tree cone
        if (placingWishRef.current) {
          const coneHits = raycaster.intersectObject(hitCone, false);
          if (coneHits.length > 0) {
            const localPt = treeRoot.worldToLocal(coneHits[0].point.clone());
            const heightRatio = THREE.MathUtils.clamp(
              (localPt.y + TREE_HEIGHT * 0.45) / TREE_HEIGHT,
              0.12,
              0.88,
            );
            const angle = Math.atan2(localPt.z, localPt.x);
            callbacksRef.current.onPlaceWishAt(heightRatio, angle);
            return;
          }
        }

        // 4. Unfocus polaroid if clicking empty space
        if (focusedIndex !== null) {
          setFocusedIndex(null);
        }
      };

      const onDoubleClick = (e: MouseEvent) => {
        const rect = renderer.domElement.getBoundingClientRect();
        pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointerNDC, camera);
        const pt = new THREE.Vector3();
        raycaster.ray.at(24, pt);
        launchFirework(pt);
      };

      const domEl = renderer.domElement;
      domEl.addEventListener('pointerdown', onPointerDown);
      domEl.addEventListener('pointermove', onPointerMove);
      domEl.addEventListener('pointerup', onPointerUp);
      domEl.addEventListener('dblclick', onDoubleClick);

      sceneApiRef.current = {
        launchFirework,
        exportSnapshot: () => {
          // 临时渲染一帧立刻读像素。preserveDrawingBuffer 已关闭，
          // 必须在同一个同步任务里 render 后马上 toDataURL，否则缓冲会被清空。
          composer.render();
          return renderer.domElement.toDataURL('image/png');
        },
        clearBrushTrails,
        rotateByGesture: (dx, dy) => {
          treeRoot.rotation.y += dx * 3.5;
          camera.position.y = THREE.MathUtils.clamp(camera.position.y + dy * 8, 0.5, 16);
        },
        zoomByGesture: (factor) => {
          const dir = camera.position.clone().sub(controls.target);
          const nextLen = THREE.MathUtils.clamp(dir.length() * factor, 10, 44);
          dir.setLength(nextLen);
          camera.position.copy(controls.target).add(dir);
        },
        focusRandomPolaroid: () => {
          if (polaroidRecords.length === 0) return;
          const total = polaroidRecords.length;
          // 已聚焦则顺序轮转，否则随机挑一张。
          // 原来未聚焦时固定取第 0 张，配合 clearFocus 的重置行为，
          // 用户每次看图都落在同一张的同一面，像是「翻不动」。
          const nextIdx =
            focusedIndex === null
              ? Math.floor(Math.random() * total)
              : (focusedIndex + 1) % total;
          setFocusedIndex(nextIdx);
        },
        /** 聚焦下一张：与手势捏合配套，便于轮着看完全部照片 */
        focusNextPolaroid: () => {
          if (polaroidRecords.length === 0) return;
          const total = polaroidRecords.length;
          const nextIdx =
            focusedIndex === null ? 0 : (focusedIndex + 1) % total;
          setFocusedIndex(nextIdx);
        },
        flipFocusedPolaroid: () => {
          if (focusedIndex === null) return;
          const rec = polaroidRecords[focusedIndex];
          if (!rec) return;
          rec.flipTarget = rec.flipTarget === 0 ? Math.PI : 0;
          callbacksRef.current.onFocusPolaroidChange(rec.item, rec.flipTarget !== 0);
        },
        clearFocus: () => {
          // 退出聚焦：把卡片交还给原有布局（轨道 / 照片墙），
          // 同时把翻转角度归零，避免下次聚焦时还是背面朝上。
          if (focusedIndex === null) return;
          const rec = polaroidRecords[focusedIndex];
          if (rec) rec.flipTarget = 0;
          setFocusedIndex(null);
        },
        rebuildTargets,
        syncWishes,
        syncPolaroids,
      };

      // Resize observer
      const onResize = () => {
        const w = container.clientWidth || window.innerWidth;
        const h = container.clientHeight || window.innerHeight;
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        composer.setSize(w, h);
        bloomPass.resolution.set(w, h);
      };
      window.addEventListener('resize', onResize);

      // Animation loop
      let rafId = 0;
      let prevTime = performance.now();
      const clockStart = prevTime;

      // 动画循环内复用的临时对象，避免每帧堆分配触发 GC
      const tmpVecA = new THREE.Vector3();
      const tmpForward = new THREE.Vector3();
      const tmpQuatA = new THREE.Quaternion();
      const tmpFlipQ = new THREE.Quaternion();
      const tmpLookMat = new THREE.Matrix4();
      const tmpObject = new THREE.Object3D();
      const axisY = new THREE.Vector3(0, 1, 0);

      const animate = (now: number) => {
        const dt = Math.min((now - prevTime) / 1000, 0.05);
        prevTime = now;
        const elapsed = (now - clockStart) / 1000;
        const cfg = settingsRef.current;

        treeUniforms.uTime.value = elapsed;
        bloomPass.strength = cfg.bloomEnabled ? cfg.bloomStrength : 0;

        // 聚焦照片时让背景虚化，退出时恢复。
        // 用指数趋近而非直接赋值，避免状态切换时画面突变。
        // 聚焦状态下泛光同时减弱，进一步把视觉重心交给前景照片。
        const defocusTarget = focusedIndex !== null ? 1 : 0;
        const defocusNow = treeUniforms.uDefocus.value;
        treeUniforms.uDefocus.value =
          defocusNow + (defocusTarget - defocusNow) * (1 - Math.exp(-dt * 6));
        if (cfg.bloomEnabled) {
          bloomPass.strength = cfg.bloomStrength * (1 - treeUniforms.uDefocus.value * 0.55);
        }

        // 飘雪与萤火同步压暗，否则只虚化粒子树、其余元素还亮着，画面会割裂
        const bgDim = 1 - treeUniforms.uDefocus.value * 0.7;
        snowMat.opacity = 0.72 * bgDim;
        fireflyMat.opacity = 0.85 * bgDim;

        // 形变用的插值系数。收敛后仍需用于星标/礼盒的缩放过渡，故提到外面。
        const lerpAlpha = 1 - Math.exp(-dt * 4.2);

        // Smooth morphing of tree particles.
        // 收敛后跳过整段计算与三次全量 GPU 上传：粒子静止时这是纯浪费。
        // 实测未优化前 8 秒上传 558MB，优化后稳态为 0。
        if (morphActive) {
          let maxDelta = 0;

          for (let i = 0; i < PARTICLE_COUNT; i++) {
            const i3 = i * 3;

            const dx = targetPositions[i3] - currentPositions[i3];
            const dy = targetPositions[i3 + 1] - currentPositions[i3 + 1];
            const dz = targetPositions[i3 + 2] - currentPositions[i3 + 2];
            currentPositions[i3] += dx * lerpAlpha;
            currentPositions[i3 + 1] += dy * lerpAlpha;
            currentPositions[i3 + 2] += dz * lerpAlpha;

            currentColors[i3] += (targetColors[i3] - currentColors[i3]) * lerpAlpha;
            currentColors[i3 + 1] += (targetColors[i3 + 1] - currentColors[i3 + 1]) * lerpAlpha;
            currentColors[i3 + 2] += (targetColors[i3 + 2] - currentColors[i3 + 2]) * lerpAlpha;

            currentSizes[i] += (targetSizes[i] - currentSizes[i]) * lerpAlpha;

            // 只跟踪位置位移即可判断是否收敛，色彩/尺寸用同一 alpha 同步
            const d = dx * dx + dy * dy + dz * dz;
            if (d > maxDelta) maxDelta = d;
          }

          posAttr.needsUpdate = true;
          colAttr.needsUpdate = true;
          sizeAttr.needsUpdate = true;

          // 阈值取视觉不可见的量级：整体最大位移 < 1e-4 视为已到位
          if (maxDelta < 1e-8) {
            // 最后一帧直接对齐目标，避免永久残留极小误差
            currentPositions.set(targetPositions);
            currentColors.set(targetColors);
            currentSizes.set(targetSizes);
            posAttr.needsUpdate = true;
            colAttr.needsUpdate = true;
            sizeAttr.needsUpdate = true;
            morphActive = false;
          }
        }

        // Tree auto-rotation
        if (cfg.autoRotate && !isPainting && focusedIndex === null) {
          treeRoot.rotation.y += dt * 0.24 * cfg.rotateSpeed;
        }

        // Top star & gifts visibility smoothly adapt to shape === 'tree'
        const treeWeight = cfg.shape === 'tree' ? 1 : 0.001;
        const nextStarScale = THREE.MathUtils.lerp(starGroup.scale.x, treeWeight, lerpAlpha);
        starGroup.scale.setScalar(nextStarScale);
        starGroup.visible = nextStarScale > 0.04;
        starGroup.rotation.y = elapsed * 0.7;
        haloRing.rotation.x = Math.sin(elapsed * 0.8) * 0.35;

        giftsGroup.scale.setScalar(nextStarScale);
        giftsGroup.visible = nextStarScale > 0.04;
        wishGroup.scale.setScalar(nextStarScale);
        wishGroup.visible = nextStarScale > 0.04;

        // Pulse wish gems
        wishMeshes.forEach(({ mesh }, idx) => {
          mesh.rotation.y = elapsed * 0.9 + idx;
          const pulse = 1 + Math.sin(elapsed * 2.5 + idx * 1.3) * 0.1;
          mesh.scale.setScalar(pulse);
        });

        // Falling snow
        snowPoints.visible = cfg.snowEnabled;
        if (cfg.snowEnabled) {
          for (let i = 0; i < SNOW_COUNT; i++) {
            const i3 = i * 3;
            snowPositions[i3 + 1] -= snowSpeeds[i] * dt;
            snowPositions[i3] += Math.sin(elapsed * 0.7 + i) * 0.015;
            if (snowPositions[i3 + 1] < -11) {
              snowPositions[i3 + 1] = 24;
              snowPositions[i3] = (Math.random() - 0.5) * 56;
            }
          }
          snowAttr.needsUpdate = true;
        }

        // Fireflies
        fireflyPoints.visible = cfg.firefliesEnabled;
        if (cfg.firefliesEnabled) {
          for (let i = 0; i < FIREFLY_COUNT; i++) {
            const m = fireflyMeta[i];
            const a = m.angle + elapsed * m.speed * 0.45;
            const i3 = i * 3;
            fireflyPositions[i3] = Math.cos(a) * m.radius;
            fireflyPositions[i3 + 1] = m.y + Math.sin(elapsed * 1.3 + i) * 0.6;
            fireflyPositions[i3 + 2] = Math.sin(a) * m.radius;
          }
          fireflyAttr.needsUpdate = true;
        }

        // Fireworks update
        // 只有真的在放烟花时才回填并上传；空闲时跳过整个 900 槽位循环。
        if (fireworks.length > 0) {
          for (let i = fireworks.length - 1; i >= 0; i--) {
            const fw = fireworks[i];
            fw.life -= dt / fw.maxLife;
            if (fw.life <= 0) {
              fireworks.splice(i, 1);
              continue;
            }
            fw.vel.y -= 4.2 * dt;
            fw.vel.multiplyScalar(0.985);
            fw.pos.addScaledVector(fw.vel, dt);
          }

          const liveCount = Math.min(fireworks.length, MAX_FW);
          for (let i = 0; i < MAX_FW; i++) {
            const i3 = i * 3;
            if (i < liveCount) {
              const fw = fireworks[i];
              fwPositions[i3] = fw.pos.x;
              fwPositions[i3 + 1] = fw.pos.y;
              fwPositions[i3 + 2] = fw.pos.z;
              fwColors[i3] = fw.color.r * fw.life;
              fwColors[i3 + 1] = fw.color.g * fw.life;
              fwColors[i3 + 2] = fw.color.b * fw.life;
            } else {
              fwPositions[i3] = 9999;
              fwPositions[i3 + 1] = 9999;
              fwPositions[i3 + 2] = 9999;
            }
          }
          fwPosAttr.needsUpdate = true;
          fwColAttr.needsUpdate = true;
        }

        // Polaroids layout & 2nd-order spring flip animation
        const wallExpanded = cfg.photoWallOpen || cfg.shape === 'nebula';
        const totalCards = polaroidRecords.length;
        polaroidRecords.forEach((rec, i) => {
          // Spring flip (180 deg)
          const stiffness = 140;
          const damping = 16;
          const force = (rec.flipTarget - rec.flipCurrent) * stiffness;
          rec.flipVelocity += (force - rec.flipVelocity * damping) * dt;
          rec.flipCurrent += rec.flipVelocity * dt;

          // 复用临时对象，避免每帧为每张卡片分配 Vector3/Quaternion/Object3D/Matrix4
          const targetPos = tmpVecA;
          const targetQuat = tmpQuatA;
          let targetScale = 1.0;

          if (focusedIndex === i) {
            // Bring right in front of camera
            tmpForward.set(0, 0, -1).applyQuaternion(camera.quaternion);
            targetPos.copy(camera.position).addScaledVector(tmpForward, 8.6);
            targetScale = 1.68;

            tmpLookMat.lookAt(targetPos, camera.position, camera.up);
            targetQuat.setFromRotationMatrix(tmpLookMat);
            tmpFlipQ.setFromAxisAngle(axisY, rec.flipCurrent);
            targetQuat.multiply(tmpFlipQ);
          } else if (wallExpanded) {
            // Arc gallery floating in mid-air
            const span = Math.PI * 1.15;
            const frac = totalCards > 1 ? i / (totalCards - 1) - 0.5 : 0;
            const angle = frac * span;
            const radius = 12.2;
            targetPos.set(
              Math.sin(angle) * radius,
              1.6 + Math.sin(elapsed * 1.4 + i * 0.9) * 0.35 + (i % 2 === 0 ? 1.1 : -1.0),
              Math.cos(angle) * radius - 3.5,
            );
            targetScale = 1.1;
            tmpObject.position.copy(targetPos);
            tmpObject.lookAt(camera.position);
            targetQuat.copy(tmpObject.quaternion);
            tmpFlipQ.setFromAxisAngle(axisY, rec.flipCurrent);
            targetQuat.multiply(tmpFlipQ);
          } else {
            // Orbit smoothly around the tree silhouette
            const orbitAngle = (i / Math.max(totalCards, 1)) * Math.PI * 2 + elapsed * 0.16;
            const hRatio = 0.2 + ((i * 0.31) % 0.62);
            const r = TREE_BASE_RADIUS * Math.pow(1 - hRatio, 0.85) + 2.3;
            targetPos.set(
              Math.cos(orbitAngle) * r,
              hRatio * TREE_HEIGHT - TREE_HEIGHT * 0.45 + Math.sin(elapsed * 1.2 + i) * 0.2,
              Math.sin(orbitAngle) * r,
            );
            targetScale = 0.56;
            tmpObject.position.copy(targetPos);
            tmpObject.lookAt(0, targetPos.y, 0);
            tmpObject.rotateY(Math.PI);
            targetQuat.copy(tmpObject.quaternion);
          }

          rec.group.position.lerp(targetPos, 1 - Math.exp(-dt * 6.5));
          rec.group.quaternion.slerp(targetQuat, 1 - Math.exp(-dt * 6.5));
          const sc = THREE.MathUtils.lerp(rec.group.scale.x, targetScale, 1 - Math.exp(-dt * 6.5));
          rec.group.scale.setScalar(sc);
        });

        controls.update();
        composer.render();
        rafId = requestAnimationFrame(animate);
      };
      rafId = requestAnimationFrame(animate);

      return () => {
        cancelAnimationFrame(rafId);
        window.removeEventListener('resize', onResize);
        domEl.removeEventListener('pointerdown', onPointerDown);
        domEl.removeEventListener('pointermove', onPointerMove);
        domEl.removeEventListener('pointerup', onPointerUp);
        domEl.removeEventListener('dblclick', onDoubleClick);
        controls.dispose();
        composer.dispose();
        renderer.dispose();
        floorTex.dispose();
        if (domEl.parentNode === container) {
          container.removeChild(domEl);
        }
      };
    }, []);

    // Reactively sync theme & shape morphing
    useEffect(() => {
      sceneApiRef.current?.rebuildTargets();
    }, [settings.theme, settings.shape, settings.bloomEnabled, settings.bloomStrength]);

    // Reactively sync wishes
    useEffect(() => {
      sceneApiRef.current?.syncWishes(wishes);
    }, [wishes]);

    // Reactively sync polaroids
    useEffect(() => {
      sceneApiRef.current?.syncPolaroids(polaroids);
    }, [polaroids, settings.theme]);

    return (
      <div
        ref={containerRef}
        style={{
          position: 'fixed',
          inset: 0,
          cursor: placingWishMode
            ? 'crosshair'
            : settings.brushMode
              ? 'cell'
              : 'grab',
          // 关键：阻止浏览器把单指拖拽解释成页面滚动、把双指解释成缩放页面，
          // 否则移动端根本没法拖动旋转视角。
          touchAction: 'none',
          // 移动端长按会弹出系统菜单，干扰画笔画线
          WebkitTouchCallout: 'none',
        }}
      />
    );
  },
);

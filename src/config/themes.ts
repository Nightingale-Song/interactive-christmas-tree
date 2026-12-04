import { PolaroidItem, ThemeId, ThemePalette, WishItem } from '../types';

export const THEMES: Record<ThemeId, ThemePalette> = {
  emerald: {
    id: 'emerald',
    name: '翡翠黑金',
    subtitle: 'Grand Emerald & Gold',
    bgTop: '#030807',
    bgBottom: '#0b1d17',
    accent: '#f5c85c',
    accentRgb: '245, 200, 92',
    primaryLeaf: '#166f4c',
    secondaryLeaf: '#2fa872',
    ribbonColor: '#ffd97d',
    ornamentColors: ['#ffd166', '#e63946', '#fff1c1', '#ff9f1c'],
    starColor: '#ffe07d',
    snowColor: '#eef8ff',
    bloomStrength: 0.95,
    floorTint: '#0c241d',
  },
  aurora: {
    id: 'aurora',
    name: '冰雪极光',
    subtitle: 'Nordic Aurora Frost',
    bgTop: '#030714',
    bgBottom: '#0a1f36',
    accent: '#7bf2ff',
    accentRgb: '123, 242, 255',
    primaryLeaf: '#2e8bc0',
    secondaryLeaf: '#52e5c2',
    ribbonColor: '#a6f6ff',
    ornamentColors: ['#7bf2ff', '#b388ff', '#ffffff', '#64dfdf'],
    starColor: '#c8fbff',
    snowColor: '#ffffff',
    bloomStrength: 1.05,
    floorTint: '#0d2542',
  },
  candy: {
    id: 'candy',
    name: '莓果糖果',
    subtitle: 'Warm Berry & Gingerbread',
    bgTop: '#16060b',
    bgBottom: '#2b0d17',
    accent: '#ff8fa3',
    accentRgb: '255, 143, 163',
    primaryLeaf: '#2b7a58',
    secondaryLeaf: '#f4a261',
    ribbonColor: '#ffe3ec',
    ornamentColors: ['#ff4d6d', '#fff0f3', '#ffbe0b', '#fb5607'],
    starColor: '#ffe599',
    snowColor: '#fff5f7',
    bloomStrength: 0.88,
    floorTint: '#2b121c',
  },
  cyber: {
    id: 'cyber',
    name: '赛博霓虹',
    subtitle: 'Cyberpunk Holo Pine',
    bgTop: '#060312',
    bgBottom: '#16082e',
    accent: '#ff4ecd',
    accentRgb: '255, 78, 205',
    primaryLeaf: '#00f5d4',
    secondaryLeaf: '#9b5de5',
    ribbonColor: '#00bbf9',
    ornamentColors: ['#ff4ecd', '#00f5d4', '#fee440', '#00bbf9'],
    starColor: '#ff70e0',
    snowColor: '#d0f4ff',
    bloomStrength: 1.2,
    floorTint: '#140b2c',
  },
};

export const SHAPE_LABELS = [
  { id: 'tree', label: '圣树', icon: '🎄', hint: '经典叶序粒子树' },
  { id: 'nebula', label: '星云', icon: '✨', hint: '五指炸裂漫天星尘' },
  { id: 'galaxy', label: '星环', icon: '🪐', hint: '螺旋星系光盘' },
  { id: 'heart', label: '爱心', icon: '💖', hint: '立体心跳粒子' },
  { id: 'gift', label: '礼盒', icon: '🎁', hint: '旋转节日礼盒' },
] as const;

export const DEFAULT_WISHES: WishItem[] = [
  {
    id: 'wish-1',
    author: '星河',
    message: '愿这个冬天所有的遗憾，都化作来年春天绽放的惊喜。',
    color: '#ffd166',
    createdAt: 1,
    heightRatio: 0.72,
    angle: 0.4,
  },
  {
    id: 'wish-2',
    author: 'Luna',
    message: '平安喜乐，万事胜意，所求皆如愿，所行化坦途。',
    color: '#ff6b8b',
    createdAt: 2,
    heightRatio: 0.54,
    angle: 2.3,
  },
  {
    id: 'wish-3',
    author: '极光旅人',
    message: '愿你眼里有星辰大海，身边有温暖陪伴，岁岁常欢愉。',
    color: '#7bf2ff',
    createdAt: 3,
    heightRatio: 0.36,
    angle: 4.1,
  },
  {
    id: 'wish-4',
    author: '松果',
    message: '把烦恼挂在去年的树梢，把好运揣进明天的口袋。',
    color: '#b8f28c',
    createdAt: 4,
    heightRatio: 0.24,
    angle: 5.5,
  },
];

/**
 * 静态资源前缀。
 * GitHub Pages 把站点挂在 /<repo>/ 子路径下，写死 /photos/ 会 404。
 * BASE_URL 由 Vite 按 base 配置注入，dev 是 '/'，build 是 '/interactive-christmas-tree/'。
 */
const BASE = import.meta.env.BASE_URL;

export const DEFAULT_POLAROIDS: PolaroidItem[] = [
  {
    id: 'p-1',
    imageUrl: `${BASE}photos/photo-1.jpg`,
    title: '初雪落松枝',
    wish: '雪花落在松针上的声音，是冬天写给大地的情书。',
    dateLabel: 'DEC · 24',
    artSeed: 1,
  },
  {
    id: 'p-2',
    imageUrl: `${BASE}photos/photo-2.jpg`,
    title: '炉火与热红酒',
    wish: '屋外风雪再大，屋里永远有一盏为你留着的暖灯。',
    dateLabel: 'DEC · 25',
    artSeed: 2,
  },
  {
    id: 'p-3',
    imageUrl: `${BASE}photos/photo-3.jpg`,
    title: '极光下的约定',
    wish: '愿我们在新的一年里，依然有勇气奔赴远方的山海。',
    dateLabel: 'WINTER',
    artSeed: 3,
  },
  {
    id: 'p-4',
    imageUrl: `${BASE}photos/photo-4.jpg`,
    title: '星夜巡游',
    wish: '抬头看看那颗最亮的星，它正替我向你眨眼睛。',
    dateLabel: 'XMAS EVE',
    artSeed: 4,
  },
  {
    id: 'p-5',
    imageUrl: `${BASE}photos/photo-5.jpg`,
    title: '金色铃铛',
    wish: '叮叮当，好运正在派送中，请查收你的冬日惊喜。',
    dateLabel: 'HOLIDAY',
    artSeed: 5,
  },
  {
    id: 'p-6',
    imageUrl: `${BASE}photos/photo-6.jpg`,
    title: '雪屋童话',
    wish: '愿每个认真生活的人，都能被世界温柔以待。',
    dateLabel: 'NEW YEAR',
    artSeed: 6,
  },
  {
    id: 'p-7',
    imageUrl: `${BASE}photos/photo-7.jpg`,
    title: '糖霜姜饼人',
    wish: '生活有时微苦，但别忘了给自己加一点甜。',
    dateLabel: 'SWEET',
    artSeed: 7,
  },
  {
    id: 'p-8',
    imageUrl: `${BASE}photos/photo-8.jpg`,
    title: '烟花倒计时',
    wish: '倒数三二一，把所有美好都定格在璀璨的这一刻。',
    dateLabel: '2026 -> 27',
    artSeed: 8,
  },
];

// MediaPipe Hands 模型与 wasm 的 CDN 兜底列表，按国内可达性排序。
// jsdelivr/unpkg 在部分网络下会超时，加入国内镜像提高成功率。
export const MEDIAPIPE_CDN_BASES = [
  'https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240',
  'https://npm.elemecdn.com/@mediapipe/hands@0.4.1675469240',
  'https://unpkg.com/@mediapipe/hands@0.4.1675469240',
];

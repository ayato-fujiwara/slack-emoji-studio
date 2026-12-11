import type {
  AnimationCategory,
  AnimationId,
  EditorSettings,
} from '../../types/emoji';

export interface AnimationPresetMeta {
  id: AnimationId;
  label: string;
  shortDesc: string;
  category: AnimationCategory;
  defaultDurationSec: number;
  supportsDirection: boolean;
  supportsIntensity: boolean;
  needsPerFramePalette: boolean;
  usesEnclosingCircle: boolean;
  headroomScale: number;
  isAnimated: boolean;
}

export const ANIMATION_CATEGORIES: { id: AnimationCategory; label: string }[] = [
  { id: 'static', label: '静止画' },
  { id: 'rotation', label: '回転・ダンス' },
  { id: 'reaction', label: '定番リアクション' },
  { id: 'emotion', label: '感情・ネタ' },
  { id: 'effect', label: 'お祝い・エフェクト' },
];

export const ANIMATION_PRESETS: AnimationPresetMeta[] = [
  {
    id: 'static',
    label: '静止画 (PNG)',
    shortDesc: '高精細・滑らか透過PNG',
    category: 'static',
    defaultDurationSec: 1.0,
    supportsDirection: false,
    supportsIntensity: false,
    needsPerFramePalette: false,
    usesEnclosingCircle: false,
    headroomScale: 1.0,
    isAnimated: false,
  },
  {
    id: 'spin',
    label: 'ぐるぐる回転',
    shortDesc: '最小外接円中心で360°回転',
    category: 'rotation',
    defaultDurationSec: 1.0,
    supportsDirection: true,
    supportsIntensity: false,
    needsPerFramePalette: false,
    usesEnclosingCircle: true,
    headroomScale: 1.0,
    isAnimated: true,
  },
  {
    id: 'wobble',
    label: 'パタパタダンス',
    shortDesc: '左右にリズミカルに首振り',
    category: 'rotation',
    defaultDurationSec: 0.9,
    supportsDirection: true,
    supportsIntensity: true,
    needsPerFramePalette: false,
    usesEnclosingCircle: true,
    headroomScale: 0.96,
    isAnimated: true,
  },
  {
    id: 'flip3d',
    label: '3Dフリップ',
    shortDesc: 'コインのように横回転',
    category: 'rotation',
    defaultDurationSec: 1.1,
    supportsDirection: true,
    supportsIntensity: false,
    needsPerFramePalette: false,
    usesEnclosingCircle: false,
    headroomScale: 0.96,
    isAnimated: true,
  },
  {
    id: 'orbit',
    label: '円軌道公転',
    shortDesc: '円を描くように回る動き',
    category: 'rotation',
    defaultDurationSec: 1.0,
    supportsDirection: true,
    supportsIntensity: true,
    needsPerFramePalette: false,
    usesEnclosingCircle: true,
    headroomScale: 0.84,
    isAnimated: true,
  },
  {
    id: 'float',
    label: 'ぷかぷか浮遊',
    shortDesc: '上下にゆったり揺れる',
    category: 'reaction',
    defaultDurationSec: 1.8,
    supportsDirection: false,
    supportsIntensity: true,
    needsPerFramePalette: false,
    usesEnclosingCircle: true,
    headroomScale: 0.88,
    isAnimated: true,
  },
  {
    id: 'bounce',
    label: 'ぴょんぴょん',
    shortDesc: '着地で潰れて弾むジャンプ',
    category: 'reaction',
    defaultDurationSec: 0.8,
    supportsDirection: false,
    supportsIntensity: true,
    needsPerFramePalette: false,
    usesEnclosingCircle: false,
    headroomScale: 0.82,
    isAnimated: true,
  },
  {
    id: 'nod',
    label: 'うなずき',
    shortDesc: '「了解！」に合うコクリ動き',
    category: 'reaction',
    defaultDurationSec: 0.7,
    supportsDirection: false,
    supportsIntensity: true,
    needsPerFramePalette: false,
    usesEnclosingCircle: true,
    headroomScale: 0.9,
    isAnimated: true,
  },
  {
    id: 'heartbeat',
    label: 'どきどき鼓動',
    shortDesc: 'トクトクッと脈打つ拡大縮小',
    category: 'reaction',
    defaultDurationSec: 0.9,
    supportsDirection: false,
    supportsIntensity: true,
    needsPerFramePalette: false,
    usesEnclosingCircle: false,
    headroomScale: 0.86,
    isAnimated: true,
  },
  {
    id: 'shake',
    label: 'ぶるぶる震え',
    shortDesc: '焦り・限界・感動の小刻み振動',
    category: 'emotion',
    defaultDurationSec: 0.4,
    supportsDirection: false,
    supportsIntensity: true,
    needsPerFramePalette: false,
    usesEnclosingCircle: false,
    headroomScale: 0.88,
    isAnimated: true,
  },
  {
    id: 'zoom',
    label: '迫り来るズーム',
    shortDesc: '奥から手前にグッと拡大',
    category: 'emotion',
    defaultDurationSec: 1.0,
    supportsDirection: false,
    supportsIntensity: true,
    needsPerFramePalette: false,
    usesEnclosingCircle: false,
    headroomScale: 0.85,
    isAnimated: true,
  },
  {
    id: 'glitch',
    label: 'グリッチ',
    shortDesc: 'デジタルなズレ＆RGB乱れ',
    category: 'emotion',
    defaultDurationSec: 0.6,
    supportsDirection: false,
    supportsIntensity: true,
    needsPerFramePalette: true,
    usesEnclosingCircle: false,
    headroomScale: 0.9,
    isAnimated: true,
  },
  {
    id: 'peek',
    label: 'ひょっこり',
    shortDesc: '下からひょこっと顔を出す',
    category: 'emotion',
    defaultDurationSec: 1.4,
    supportsDirection: false,
    supportsIntensity: true,
    needsPerFramePalette: false,
    usesEnclosingCircle: false,
    headroomScale: 0.96,
    isAnimated: true,
  },
  {
    id: 'party',
    label: 'Partyモード',
    shortDesc: '虹色変化＋ノリノリダンス',
    category: 'effect',
    defaultDurationSec: 0.6,
    supportsDirection: true,
    supportsIntensity: true,
    needsPerFramePalette: true,
    usesEnclosingCircle: true,
    headroomScale: 0.86,
    isAnimated: true,
  },
  {
    id: 'rainbow',
    label: 'レインボー',
    shortDesc: '位置そのまま虹色に輝く',
    category: 'effect',
    defaultDurationSec: 1.2,
    supportsDirection: false,
    supportsIntensity: false,
    needsPerFramePalette: true,
    usesEnclosingCircle: false,
    headroomScale: 1.0,
    isAnimated: true,
  },
  {
    id: 'sparkle',
    label: 'キラキラ星',
    shortDesc: '周囲で星がきらめく祝福感',
    category: 'effect',
    defaultDurationSec: 1.2,
    supportsDirection: false,
    supportsIntensity: true,
    needsPerFramePalette: true,
    usesEnclosingCircle: false,
    headroomScale: 0.88,
    isAnimated: true,
  },
  {
    id: 'original',
    label: '元GIF保持',
    shortDesc: '読み込んだGIFフレームをそのまま最適化',
    category: 'source',
    defaultDurationSec: 1.0,
    supportsDirection: false,
    supportsIntensity: false,
    needsPerFramePalette: true,
    usesEnclosingCircle: false,
    headroomScale: 1.0,
    isAnimated: true,
  },
];

export interface SpeedPreset {
  id: string;
  label: string;
  durationSec: number;
  tag: string;
}

export const SPEED_PRESETS: SpeedPreset[] = [
  { id: 'ultra-slow', label: '超ゆったり', durationSec: 3.0, tag: '3.00秒' },
  { id: 'slow', label: 'ゆったり', durationSec: 2.0, tag: '2.00秒' },
  { id: 'gentle', label: '少しゆっくり', durationSec: 1.5, tag: '1.50秒' },
  { id: 'standard', label: '標準', durationSec: 1.0, tag: '1.00秒' },
  { id: 'fast', label: '速め', durationSec: 0.48, tag: '0.48秒' },
  { id: 'turbo', label: '超高速', durationSec: 0.24, tag: '0.24秒' },
];

export function getAnimationMeta(id: AnimationId): AnimationPresetMeta {
  return (
    ANIMATION_PRESETS.find((preset) => preset.id === id) ?? ANIMATION_PRESETS[1]
  );
}

export function createDefaultSettings(baseName = 'custom_emoji'): EditorSettings {
  return {
    animation: 'spin',
    durationSec: 1.0,
    direction: 'ccw',
    intensity: 100,
    easing: 'linear',
    fitMode: 'auto-mec',
    autoTrim: true,
    paddingPx: 4,
    scale: 1.0,
    offsetX: 0,
    offsetY: 0,
    baseRotationDeg: 0,
    flipH: false,
    flipV: false,
    bgRemoveMode: 'none',
    bgColorHex: '#FFFFFF',
    bgTolerance: 18,
    bgEdgeCleanup: true,
    outlineMode: 'none',
    outlineColor: '#FFFFFF',
    outlineWidth: 3,
    brightness: 100,
    contrast: 100,
    saturation: 100,
    hueShift: 0,
    alphaThreshold: 110,
    autoOptimize128KB: true,
    frameCountMode: 'auto',
    manualFrames: 20,
    maxColors: 128,
    supersample: true,
    dither: false,
    selectedGifFrameIndex: 0,
    emojiName: `${baseName}_spin_ccw`,
  };
}

export function suggestEmojiName(
  baseName: string,
  animation: AnimationId,
  direction: 'ccw' | 'cw',
): string {
  const cleanBase = baseName || 'emoji';
  if (animation === 'static') return `${cleanBase}_static`;
  if (animation === 'spin') return `${cleanBase}_spin_${direction}`;
  if (animation === 'original') return `${cleanBase}_emoji`;
  return `${cleanBase}_${animation}`;
}

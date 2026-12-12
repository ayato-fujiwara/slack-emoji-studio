import type {
  AnimationCategory,
  AnimationId,
  EditorSettings,
  LoadedMedia,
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
  { id: 'rotation', label: '回転' },
  { id: 'reaction', label: 'リアクション' },
  { id: 'emotion', label: 'モーション' },
  { id: 'effect', label: 'エフェクト' },
];

export const ANIMATION_PRESETS: AnimationPresetMeta[] = [
  {
    id: 'static',
    label: '静止画',
    shortDesc: 'PNG 透過',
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
    label: '回転',
    shortDesc: '360°回転',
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
    label: 'スイング',
    shortDesc: '左右首振り',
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
    label: '3D反転',
    shortDesc: '横回転',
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
    label: 'オービット',
    shortDesc: '円軌道',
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
    label: 'フロート',
    shortDesc: '上下浮遊',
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
    label: 'バウンス',
    shortDesc: '弾む動き',
    category: 'reaction',
    defaultDurationSec: 0.8,
    supportsDirection: false,
    supportsIntensity: true,
    needsPerFramePalette: false,
    usesEnclosingCircle: false,
    headroomScale: 0.74,
    isAnimated: true,
  },
  {
    id: 'nod',
    label: 'うなずき',
    shortDesc: '縦うなずき',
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
    label: 'パルス',
    shortDesc: '脈動',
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
    label: 'シェイク',
    shortDesc: '小刻み振動',
    category: 'emotion',
    defaultDurationSec: 0.4,
    supportsDirection: false,
    supportsIntensity: true,
    needsPerFramePalette: false,
    usesEnclosingCircle: false,
    headroomScale: 0.84,
    isAnimated: true,
  },
  {
    id: 'zoom',
    label: 'ズーム',
    shortDesc: '拡大縮小',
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
    shortDesc: 'RGBズレ',
    category: 'emotion',
    defaultDurationSec: 0.6,
    supportsDirection: false,
    supportsIntensity: true,
    needsPerFramePalette: true,
    usesEnclosingCircle: false,
    headroomScale: 0.84,
    isAnimated: true,
  },
  {
    id: 'peek',
    label: 'ピーク',
    shortDesc: '下から登場',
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
    label: 'パーティ',
    shortDesc: '虹色＋揺れ',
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
    shortDesc: '虹色変化',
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
    label: 'スパークル',
    shortDesc: '星エフェクト',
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
    label: '元GIF',
    shortDesc: '元フレーム保持',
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

export type EmojiNamingParameters = Pick<
  EditorSettings,
  | 'animation'
  | 'durationSec'
  | 'direction'
  | 'intensity'
  | 'easing'
  | 'flipH'
  | 'flipV'
  | 'baseRotationDeg'
  | 'outlineMode'
  | 'outlineColor'
  | 'selectedGifFrameIndex'
>;

export type EmojiNamingMediaContext = Pick<
  LoadedMedia,
  'format' | 'pageCount' | 'currentPage'
> & {
  frames?: { length: number };
};

export function normalizeSlackShortcode(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^[_-]+|[_-]+$/g, '') || 'custom_emoji'
  );
}

export function suggestEmojiName(
  baseName: string,
  params: EmojiNamingParameters,
  media?: EmojiNamingMediaContext | null,
): string {
  const cleanBase = normalizeSlackShortcode(baseName || 'custom_emoji');
  const tokens: string[] = [cleanBase];

  if ((media?.pageCount ?? 1) > 1 && (media?.currentPage ?? 0) > 0) {
    tokens.push(`p${(media?.currentPage ?? 0) + 1}`);
  }

  if (
    media?.format === 'gif' &&
    (media.frames?.length ?? 0) > 1 &&
    params.animation !== 'original' &&
    params.selectedGifFrameIndex > 0
  ) {
    tokens.push(`f${params.selectedGifFrameIndex + 1}`);
  }

  const meta = getAnimationMeta(params.animation);

  if (params.animation === 'static') {
    tokens.push('static');
  } else if (params.animation === 'original') {
    tokens.push('orig');
  } else {
    tokens.push(params.animation);

    if (meta.supportsDirection) {
      tokens.push(params.direction);
    }

    const durationMs = Math.max(10, Math.round(params.durationSec * 1000));
    tokens.push(`${durationMs}ms`);

    if (params.animation === 'spin' && params.easing !== 'linear') {
      tokens.push('ease');
    }

    const roundedIntensity = Math.round(params.intensity);
    if (meta.supportsIntensity && roundedIntensity !== 100) {
      tokens.push(`int${roundedIntensity}`);
    }
  }

  if (params.flipH && params.flipV) {
    tokens.push('fliphv');
  } else if (params.flipH) {
    tokens.push('fliph');
  } else if (params.flipV) {
    tokens.push('flipv');
  }

  const roundedRot = Math.round(params.baseRotationDeg);
  if (roundedRot !== 0) {
    tokens.push(`rot${roundedRot}`);
  }

  if (params.outlineMode !== 'none') {
    if (params.outlineMode === 'white') {
      tokens.push('outline_w');
    } else if (params.outlineMode === 'black') {
      tokens.push('outline_b');
    } else {
      const hex = params.outlineColor.replace(/[^a-fA-F0-9]/g, '').toLowerCase();
      tokens.push(hex ? `outline_${hex}` : 'outline');
    }
  }

  return normalizeSlackShortcode(tokens.join('_'));
}

export function createDefaultSettings(baseName = 'custom_emoji'): EditorSettings {
  const defaults: EditorSettings = {
    animation: 'spin',
    durationSec: 1.0,
    direction: 'ccw',
    intensity: 100,
    easing: 'linear',
    cropRect: null,
    fitMode: 'auto-mec',
    autoTrim: true,
    paddingPx: 4,
    scale: 1.0,
    offsetX: 0,
    offsetY: 0,
    baseRotationDeg: 0,
    flipH: false,
    flipV: false,
    cutoutEnabled: false,
    cutoutModel: 'isnet_quint8',
    cutoutThreshold: 50,
    cutoutExpandPx: 0,
    cutoutFeatherPx: 1,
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
    emojiName: '',
  };
  defaults.emojiName = suggestEmojiName(baseName, defaults);
  return defaults;
}

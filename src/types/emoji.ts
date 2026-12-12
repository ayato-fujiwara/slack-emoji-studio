export type SourceFormat =
  | 'ai'
  | 'pdf'
  | 'psd'
  | 'png'
  | 'jpg'
  | 'heic'
  | 'gif'
  | 'webp'
  | 'svg'
  | 'demo';

export interface PsdLayerItem {
  id: string;
  name: string;
  visible: boolean;
  initialVisible?: boolean;
  opacity: number;
  blendMode?: GlobalCompositeOperation;
  left: number;
  top: number;
  canvas: HTMLCanvasElement | null;
  isLikelyBackground: boolean;
}

export interface SourceFrame {
  canvas: HTMLCanvasElement;
  delayMs: number;
}

export interface LoadedMedia {
  fileName: string;
  baseName: string;
  format: SourceFormat;
  width: number;
  height: number;
  canvas: HTMLCanvasElement;
  frames?: SourceFrame[];
  pageCount?: number;
  currentPage?: number;
  renderPage?: (pageIndex: number) => Promise<HTMLCanvasElement>;
  psdLayers?: PsdLayerItem[];
  psdCompositeCanvas?: HTMLCanvasElement;
  dispose?: () => void;
}

export type AnimationId =
  | 'static'
  | 'spin'
  | 'wobble'
  | 'flip3d'
  | 'orbit'
  | 'float'
  | 'bounce'
  | 'nod'
  | 'heartbeat'
  | 'shake'
  | 'zoom'
  | 'glitch'
  | 'peek'
  | 'party'
  | 'rainbow'
  | 'sparkle'
  | 'original';

export type AnimationCategory =
  | 'static'
  | 'rotation'
  | 'reaction'
  | 'emotion'
  | 'effect'
  | 'source';

export type FitMode = 'auto-mec' | 'bbox' | 'manual';
export type BgRemoveMode = 'none' | 'flood-corners' | 'color-key';
export type OutlineMode = 'none' | 'white' | 'black' | 'custom';
export type EasingMode = 'linear' | 'ease-in-out';
export type CutoutModel = 'isnet_quint8' | 'isnet_fp16';
export type CropAspectMode = 'free' | '1:1';

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CutoutMaskData {
  width: number;
  height: number;
  aiAlpha: Uint8Array | null;
  manualKeep: Uint8Array;
  manualErase: Uint8Array;
}

export interface EditorSettings {
  animation: AnimationId;
  durationSec: number;
  direction: 'ccw' | 'cw';
  intensity: number;
  easing: EasingMode;
  cropRect: CropRect | null;
  fitMode: FitMode;
  autoTrim: boolean;
  paddingPx: number;
  scale: number;
  offsetX: number;
  offsetY: number;
  baseRotationDeg: number;
  flipH: boolean;
  flipV: boolean;
  cutoutEnabled: boolean;
  cutoutModel: CutoutModel;
  cutoutThreshold: number;
  cutoutExpandPx: number;
  cutoutFeatherPx: number;
  bgRemoveMode: BgRemoveMode;
  bgColorHex: string;
  bgTolerance: number;
  bgEdgeCleanup: boolean;
  outlineMode: OutlineMode;
  outlineColor: string;
  outlineWidth: number;
  brightness: number;
  contrast: number;
  saturation: number;
  hueShift: number;
  alphaThreshold: number;
  autoOptimize128KB: boolean;
  frameCountMode: 'auto' | 'manual';
  manualFrames: number;
  maxColors: number;
  supersample: boolean;
  dither: boolean;
  selectedGifFrameIndex: number;
  emojiName: string;
}

export type PreviewTheme = 'light' | 'dark' | 'split' | 'checker';
export type StudioTab = 'editor' | 'speed-compare';

export interface GifBinaryVerification {
  valid: boolean;
  width: number;
  height: number;
  frameCount: number;
  disposals: number[];
  transparentFlags: number[];
  delaysCs: number[];
  loopCount: number | null;
  byteSize: number;
  underFrameLimit: boolean;
  underSlackLimit: boolean;
}

export interface GifExportResult {
  blob: Blob;
  bytes: Uint8Array;
  url: string;
  fileName: string;
  frameCount: number;
  delayMs: number;
  actualDurationSec: number;
  colorCount: number;
  wasOptimized: boolean;
  optimizationNote: string | null;
  borderClipPixels: number;
  hasVisibleContent: boolean;
  emptyFrameCount: number;
  verification: GifBinaryVerification;
}

export interface PngExportResult {
  blob: Blob;
  bytes: Uint8Array;
  url: string;
  fileName: string;
  borderClipPixels: number;
  hasVisibleContent: boolean;
}

export interface ExportCompleteInfo {
  kind: 'gif' | 'png' | 'zip';
  fileName: string;
  shortcode: string;
}

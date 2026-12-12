import type {
  CutoutMaskData,
  EditorSettings,
  LoadedMedia,
  PsdLayerItem,
} from '../../types/emoji';
import { compositePsdLayers } from '../loaders';
import { applyBackgroundRemovalCanvas } from './backgroundRemove';
import { applySourceCropCanvas } from './crop';
import { applyCutoutMaskCanvas, computeFinalAlphaMask } from './cutoutMask';
import {
  computeAlphaBBox,
  computeMinEnclosingCircle,
  extractBoundaryPoints,
  type AlphaBBox,
  type EnclosingCircle,
} from './geometry';
import {
  applyColorAdjustmentsCanvas,
  applyStickerOutlineCanvas,
} from './imageEffects';

export interface PreparedSource {
  canvas: HTMLCanvasElement;
  bbox: AlphaBBox;
  mec: EnclosingCircle;
  frames?: PreparedSource[];
  frameDelaysMs?: number[];
}

export type PreprocessSettings = Pick<
  EditorSettings,
  | 'animation'
  | 'cropRect'
  | 'selectedGifFrameIndex'
  | 'cutoutEnabled'
  | 'cutoutThreshold'
  | 'cutoutExpandPx'
  | 'cutoutFeatherPx'
  | 'bgRemoveMode'
  | 'bgColorHex'
  | 'bgTolerance'
  | 'bgEdgeCleanup'
  | 'brightness'
  | 'contrast'
  | 'saturation'
  | 'hueShift'
  | 'autoTrim'
  | 'outlineMode'
  | 'outlineColor'
  | 'outlineWidth'
>;

export function isPsdLayerVisibilityUnmodified(
  layers: PsdLayerItem[],
): boolean {
  return layers.every((l) => l.visible === (l.initialVisible ?? l.visible));
}

export function getUncroppedBaseCanvas(
  media: LoadedMedia,
  settings: Pick<EditorSettings, 'selectedGifFrameIndex'>,
): HTMLCanvasElement {
  if (media.format === 'psd' && media.psdLayers && media.psdLayers.length > 0) {
    if (
      media.psdCompositeCanvas &&
      isPsdLayerVisibilityUnmodified(media.psdLayers)
    ) {
      return media.psdCompositeCanvas;
    }
    return compositePsdLayers(media.width, media.height, media.psdLayers);
  }
  if (media.format === 'gif' && media.frames && media.frames.length > 0) {
    const idx = Math.min(
      Math.max(0, settings.selectedGifFrameIndex),
      media.frames.length - 1,
    );
    return media.frames[idx].canvas;
  }
  return media.canvas;
}

export function getRawBaseCanvas(
  media: LoadedMedia,
  settings: Pick<EditorSettings, 'selectedGifFrameIndex' | 'cropRect'>,
): HTMLCanvasElement {
  const uncropped = getUncroppedBaseCanvas(media, settings);
  return applySourceCropCanvas(uncropped, settings.cropRect);
}

/**
 * Translates canonical subject framing (`anchorBBox` / `anchorMec` in pre-trim coordinates)
 * into trimmed & sticker-outlined canvas coordinates so that `(X - trimOffset + outlinePad) - pivot`
 * cancels `trimOffset` and `outlinePad` identically, keeping the subject 100% stationary while
 * adjusting `cutoutThreshold`, `cutoutExpandPx`, and `cutoutFeatherPx`.
 */
export function computeAnchoredCutoutFraming(params: {
  anchorBBox: AlphaBBox;
  anchorMec: EnclosingCircle;
  trimOffsetX: number;
  trimOffsetY: number;
  outlinePad: number;
  outlineRadius: number;
}): { bbox: AlphaBBox; mec: EnclosingCircle } {
  const {
    anchorBBox,
    anchorMec,
    trimOffsetX,
    trimOffsetY,
    outlinePad,
    outlineRadius,
  } = params;
  const shiftX = -trimOffsetX + outlinePad;
  const shiftY = -trimOffsetY + outlinePad;

  return {
    bbox: {
      minX: anchorBBox.minX + shiftX - outlineRadius,
      minY: anchorBBox.minY + shiftY - outlineRadius,
      maxX: anchorBBox.maxX + shiftX + outlineRadius,
      maxY: anchorBBox.maxY + shiftY + outlineRadius,
      width: Math.max(1, anchorBBox.width + outlineRadius * 2),
      height: Math.max(1, anchorBBox.height + outlineRadius * 2),
      cx: anchorBBox.cx + shiftX,
      cy: anchorBBox.cy + shiftY,
      isEmpty: anchorBBox.isEmpty,
    },
    mec: {
      cx: anchorMec.cx + shiftX,
      cy: anchorMec.cy + shiftY,
      radius: Math.max(1, anchorMec.radius + outlineRadius),
    },
  };
}

function computeCanonicalCutoutAnchor(
  baseCanvas: HTMLCanvasElement,
  settings: PreprocessSettings,
  cutoutMask: CutoutMaskData,
): { anchorBBox: AlphaBBox; anchorMec: EnclosingCircle } | null {
  if (
    baseCanvas.width !== cutoutMask.width ||
    baseCanvas.height !== cutoutMask.height
  ) {
    return null;
  }

  const w = baseCanvas.width;
  const h = baseCanvas.height;
  let anchorRgba: Uint8ClampedArray | Uint8Array;

  if (settings.bgRemoveMode === 'none') {
    const bCtx = baseCanvas.getContext('2d', { willReadFrequently: true });
    if (!bCtx) return null;
    const baseData = bCtx.getImageData(0, 0, w, h).data;
    const canonicalAlpha = computeFinalAlphaMask(cutoutMask, {
      threshold: 50,
      expandPx: 0,
      featherPx: 0,
    });
    const combined = new Uint8Array(w * h * 4);
    for (let i = 0; i < canonicalAlpha.length; i++) {
      const idx = i * 4;
      combined[idx + 3] = Math.round((baseData[idx + 3] * canonicalAlpha[i]) / 255);
    }
    anchorRgba = combined;
  } else {
    const canonicalCanvas = applyBackgroundRemovalCanvas(
      applyCutoutMaskCanvas(baseCanvas, cutoutMask, {
        threshold: 50,
        expandPx: 0,
        featherPx: 0,
      }),
      {
        mode: settings.bgRemoveMode,
        bgColorHex: settings.bgColorHex,
        tolerance: settings.bgTolerance,
        edgeCleanup: settings.bgEdgeCleanup,
      },
    );
    const cCtx = canonicalCanvas.getContext('2d', { willReadFrequently: true });
    if (!cCtx) return null;
    anchorRgba = cCtx.getImageData(0, 0, w, h).data;
  }

  // Use threshold 32 so faint AI probability noise wisps never yank subject centering
  let usedThreshold = 32;
  let anchorBBox = computeAlphaBBox(anchorRgba, w, h, usedThreshold);
  if (anchorBBox.isEmpty) {
    usedThreshold = 8;
    anchorBBox = computeAlphaBBox(anchorRgba, w, h, usedThreshold);
  }
  if (anchorBBox.isEmpty) return null;

  const boundary = extractBoundaryPoints(anchorRgba, w, h, usedThreshold);
  const anchorMec = computeMinEnclosingCircle(
    boundary,
    { x: anchorBBox.cx, y: anchorBBox.cy },
    Math.max(anchorBBox.width, anchorBBox.height),
  );
  return { anchorBBox, anchorMec };
}

function prepareSingleCanvas(
  baseCanvas: HTMLCanvasElement,
  settings: PreprocessSettings,
  cutoutMask: CutoutMaskData | null,
): PreparedSource {
  let working = baseCanvas;
  let anchorFraming: {
    anchorBBox: AlphaBBox;
    anchorMec: EnclosingCircle;
  } | null = null;

  if (settings.cutoutEnabled && cutoutMask) {
    anchorFraming = computeCanonicalCutoutAnchor(baseCanvas, settings, cutoutMask);
    working = applyCutoutMaskCanvas(working, cutoutMask, {
      threshold: settings.cutoutThreshold,
      expandPx: settings.cutoutExpandPx,
      featherPx: settings.cutoutFeatherPx,
    });
  }

  working = applyBackgroundRemovalCanvas(working, {
    mode: settings.bgRemoveMode,
    bgColorHex: settings.bgColorHex,
    tolerance: settings.bgTolerance,
    edgeCleanup: settings.bgEdgeCleanup,
  });

  working = applyColorAdjustmentsCanvas(working, {
    brightness: settings.brightness,
    contrast: settings.contrast,
    saturation: settings.saturation,
    hueShift: settings.hueShift,
  });

  const ctx = working.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return {
      canvas: working,
      bbox: {
        minX: 0,
        minY: 0,
        maxX: working.width - 1,
        maxY: working.height - 1,
        width: working.width,
        height: working.height,
        cx: working.width * 0.5,
        cy: working.height * 0.5,
        isEmpty: false,
      },
      mec: {
        cx: working.width * 0.5,
        cy: working.height * 0.5,
        radius: Math.max(working.width, working.height) * 0.5,
      },
    };
  }

  let imgData = ctx.getImageData(0, 0, working.width, working.height);
  let bbox = computeAlphaBBox(imgData.data, working.width, working.height, 8);
  let trimOffsetX = 0;
  let trimOffsetY = 0;

  if (settings.autoTrim && !bbox.isEmpty) {
    trimOffsetX = bbox.minX;
    trimOffsetY = bbox.minY;
    const trimmed = document.createElement('canvas');
    trimmed.width = Math.max(1, bbox.width);
    trimmed.height = Math.max(1, bbox.height);
    const tCtx = trimmed.getContext('2d', { willReadFrequently: true });
    if (tCtx) {
      tCtx.drawImage(
        working,
        bbox.minX,
        bbox.minY,
        bbox.width,
        bbox.height,
        0,
        0,
        bbox.width,
        bbox.height,
      );
      working = trimmed;
      imgData = tCtx.getImageData(0, 0, working.width, working.height);
      bbox = computeAlphaBBox(imgData.data, working.width, working.height, 8);
    }
  }

  let outlinePad = 0;
  let outlineRadius = 0;

  if (settings.outlineMode !== 'none' && settings.outlineWidth > 0) {
    const color =
      settings.outlineMode === 'white'
        ? '#FFFFFF'
        : settings.outlineMode === 'black'
          ? '#1A1D21'
          : settings.outlineColor;
    const span = anchorFraming
      ? Math.max(anchorFraming.anchorBBox.width, anchorFraming.anchorBBox.height)
      : Math.max(bbox.width, bbox.height);
    const preOutlineW = working.width;
    working = applyStickerOutlineCanvas(working, color, settings.outlineWidth, span);
    outlinePad = (working.width - preOutlineW) * 0.5;
    outlineRadius = Math.max(0, outlinePad - 2);

    const oCtx = working.getContext('2d', { willReadFrequently: true });
    if (oCtx) {
      imgData = oCtx.getImageData(0, 0, working.width, working.height);
      bbox = computeAlphaBBox(imgData.data, working.width, working.height, 8);
    }
  }

  if (anchorFraming && !bbox.isEmpty) {
    const anchored = computeAnchoredCutoutFraming({
      anchorBBox: anchorFraming.anchorBBox,
      anchorMec: anchorFraming.anchorMec,
      trimOffsetX,
      trimOffsetY,
      outlinePad,
      outlineRadius,
    });
    return {
      canvas: working,
      bbox: anchored.bbox,
      mec: anchored.mec,
    };
  }

  const boundary = extractBoundaryPoints(imgData.data, working.width, working.height, 8);
  const mec = computeMinEnclosingCircle(
    boundary,
    { x: bbox.cx, y: bbox.cy },
    Math.max(bbox.width, bbox.height),
  );

  return {
    canvas: working,
    bbox,
    mec,
  };
}

export function prepareMediaSource(
  media: LoadedMedia,
  settings: PreprocessSettings,
  cutoutMask: CutoutMaskData | null = null,
): PreparedSource {
  const primary = prepareSingleCanvas(
    getRawBaseCanvas(media, settings),
    settings,
    cutoutMask,
  );

  if (
    settings.animation === 'original' &&
    media.frames &&
    media.frames.length > 1
  ) {
    const preparedFrames = media.frames.map((frame) =>
      prepareSingleCanvas(
        applySourceCropCanvas(frame.canvas, settings.cropRect),
        settings,
        cutoutMask,
      ),
    );
    return {
      ...primary,
      frames: preparedFrames,
      frameDelaysMs: media.frames.map((f) => f.delayMs),
    };
  }

  return primary;
}

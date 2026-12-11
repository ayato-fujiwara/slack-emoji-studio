import type { CutoutMaskData, EditorSettings, LoadedMedia } from '../../types/emoji';
import { compositePsdLayers } from '../loaders';
import { applyBackgroundRemovalCanvas } from './backgroundRemove';
import { applySourceCropCanvas } from './crop';
import { applyCutoutMaskCanvas } from './cutoutMask';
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

export function getUncroppedBaseCanvas(
  media: LoadedMedia,
  settings: Pick<EditorSettings, 'selectedGifFrameIndex'>,
): HTMLCanvasElement {
  if (media.format === 'psd' && media.psdLayers && media.psdLayers.length > 0) {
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

function prepareSingleCanvas(
  baseCanvas: HTMLCanvasElement,
  settings: EditorSettings,
  cutoutMask: CutoutMaskData | null,
): PreparedSource {
  let working = baseCanvas;

  if (settings.cutoutEnabled && cutoutMask) {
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

  if (settings.autoTrim && !bbox.isEmpty) {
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

  if (settings.outlineMode !== 'none' && settings.outlineWidth > 0) {
    const color =
      settings.outlineMode === 'white'
        ? '#FFFFFF'
        : settings.outlineMode === 'black'
          ? '#1A1D21'
          : settings.outlineColor;
    const span = Math.max(bbox.width, bbox.height);
    working = applyStickerOutlineCanvas(working, color, settings.outlineWidth, span);
    const oCtx = working.getContext('2d', { willReadFrequently: true });
    if (oCtx) {
      imgData = oCtx.getImageData(0, 0, working.width, working.height);
      bbox = computeAlphaBBox(imgData.data, working.width, working.height, 8);
    }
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
  settings: EditorSettings,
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

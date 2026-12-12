import type {
  CutoutMaskData,
  EditorSettings,
  LoadedMedia,
  PsdLayerItem,
} from '../../types/emoji';
import { compositePsdLayers } from '../loaders';
import { hexToRgb, removeBackgroundRgba } from './backgroundRemove';
import { applySourceCropCanvas } from './crop';
import { computeFinalAlphaMask } from './cutoutMask';
import {
  computeAlphaBBox,
  computeMinEnclosingCircle,
  extractBoundaryPoints,
  type AlphaBBox,
  type EnclosingCircle,
  type Point2D,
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

/**
 * Applies flat-color background removal and cutout mask in a single shared RGBA pass,
 * allowing manual `keep` brush strokes to override flat-color removal cleanly.
 */
export function applyCutoutAndBgRemovalRgba(
  origRgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  settings: Pick<
    PreprocessSettings,
    | 'cutoutEnabled'
    | 'cutoutThreshold'
    | 'cutoutExpandPx'
    | 'cutoutFeatherPx'
    | 'bgRemoveMode'
    | 'bgColorHex'
    | 'bgTolerance'
    | 'bgEdgeCleanup'
  >,
  cutoutMask: CutoutMaskData | null,
): Uint8ClampedArray {
  const working = new Uint8ClampedArray(origRgba);

  if (settings.bgRemoveMode !== 'none') {
    removeBackgroundRgba(working, width, height, {
      mode: settings.bgRemoveMode,
      targetRgb: hexToRgb(settings.bgColorHex),
      tolerance: settings.bgTolerance,
      edgeCleanup: settings.bgEdgeCleanup,
    });
  }

  if (
    settings.cutoutEnabled &&
    cutoutMask &&
    cutoutMask.width === width &&
    cutoutMask.height === height
  ) {
    const finalMaskAlpha = computeFinalAlphaMask(cutoutMask, {
      threshold: settings.cutoutThreshold,
      expandPx: settings.cutoutExpandPx,
      featherPx: settings.cutoutFeatherPx,
    });
    const total = width * height;
    const hasBgRemoval = settings.bgRemoveMode !== 'none';

    for (let i = 0; i < total; i++) {
      const idx = i * 4;
      const mA = finalMaskAlpha[i];
      const keep = cutoutMask.manualKeep[i];
      let combined: number;

      if (hasBgRemoval && keep > 0) {
        const keepRatio = keep / 255;
        const baseA = Math.round(
          working[idx + 3] + (origRgba[idx + 3] - working[idx + 3]) * keepRatio,
        );
        if (baseA > 0) {
          if (working[idx + 3] === 0) {
            working[idx] = origRgba[idx];
            working[idx + 1] = origRgba[idx + 1];
            working[idx + 2] = origRgba[idx + 2];
          } else {
            working[idx] = Math.round(
              working[idx] + (origRgba[idx] - working[idx]) * keepRatio,
            );
            working[idx + 1] = Math.round(
              working[idx + 1] + (origRgba[idx + 1] - working[idx + 1]) * keepRatio,
            );
            working[idx + 2] = Math.round(
              working[idx + 2] + (origRgba[idx + 2] - working[idx + 2]) * keepRatio,
            );
          }
        }
        combined = Math.round((baseA * mA) / 255);
      } else {
        combined = Math.round((working[idx + 3] * mA) / 255);
      }

      working[idx + 3] = combined;
      if (combined === 0) {
        working[idx] = 0;
        working[idx + 1] = 0;
        working[idx + 2] = 0;
      }
    }
  }

  return working;
}

function applyCutoutAndBgRemovalCanvas(
  source: HTMLCanvasElement,
  settings: PreprocessSettings,
  cutoutMask: CutoutMaskData | null,
): HTMLCanvasElement {
  const hasCutout =
    settings.cutoutEnabled &&
    cutoutMask &&
    cutoutMask.width === source.width &&
    cutoutMask.height === source.height;
  if (!hasCutout && settings.bgRemoveMode === 'none') {
    return source;
  }

  const sCtx = source.getContext('2d', { willReadFrequently: true });
  if (!sCtx) return source;
  const orig = sCtx.getImageData(0, 0, source.width, source.height).data;
  const processed = applyCutoutAndBgRemovalRgba(
    orig,
    source.width,
    source.height,
    settings,
    cutoutMask,
  );

  const out = document.createElement('canvas');
  out.width = source.width;
  out.height = source.height;
  const oCtx = out.getContext('2d', { willReadFrequently: true });
  if (!oCtx) return source;
  oCtx.putImageData(
    new ImageData(new Uint8ClampedArray(processed), source.width, source.height),
    0,
    0,
  );
  return out;
}

/**
 * Computes the bounding box enclosing all non-empty frame bounding boxes,
 * preserving relative motion across animated frames.
 */
export function computeUnionAlphaBBox(
  bboxes: readonly AlphaBBox[],
  fallbackWidth: number,
  fallbackHeight: number,
): AlphaBBox {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const b of bboxes) {
    if (b.isEmpty) continue;
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }

  if (!Number.isFinite(minX) || maxX < minX || maxY < minY) {
    return {
      minX: 0,
      minY: 0,
      maxX: Math.max(0, fallbackWidth - 1),
      maxY: Math.max(0, fallbackHeight - 1),
      width: Math.max(1, fallbackWidth),
      height: Math.max(1, fallbackHeight),
      cx: fallbackWidth * 0.5,
      cy: fallbackHeight * 0.5,
      isEmpty: true,
    };
  }

  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
    cx: (minX + maxX + 1) * 0.5,
    cy: (minY + maxY + 1) * 0.5,
    isEmpty: false,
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
  const bCtx = baseCanvas.getContext('2d', { willReadFrequently: true });
  if (!bCtx) return null;
  const baseData = bCtx.getImageData(0, 0, w, h).data;
  const anchorRgba = applyCutoutAndBgRemovalRgba(
    baseData,
    w,
    h,
    {
      ...settings,
      cutoutEnabled: true,
      cutoutThreshold: 50,
      cutoutExpandPx: 0,
      cutoutFeatherPx: 0,
    },
    cutoutMask,
  );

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
  }
  working = applyCutoutAndBgRemovalCanvas(working, settings, cutoutMask);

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

  if (anchorFraming && !bbox.isEmpty && settings.autoTrim) {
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

  if (!settings.autoTrim && !bbox.isEmpty) {
    const fullBBox: AlphaBBox = {
      minX: 0,
      minY: 0,
      maxX: working.width - 1,
      maxY: working.height - 1,
      width: working.width,
      height: working.height,
      cx: working.width * 0.5,
      cy: working.height * 0.5,
      isEmpty: false,
    };
    const boundary = extractBoundaryPoints(imgData.data, working.width, working.height, 8);
    const mec = computeMinEnclosingCircle(
      boundary,
      { x: fullBBox.cx, y: fullBBox.cy },
      Math.max(fullBBox.width, fullBBox.height),
    );
    return {
      canvas: working,
      bbox: fullBBox,
      mec,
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
  if (
    settings.animation === 'original' &&
    media.frames &&
    media.frames.length > 1
  ) {
    const processedFrames: HTMLCanvasElement[] = [];
    const frameBBoxes: AlphaBBox[] = [];

    for (const frame of media.frames) {
      let fCanvas = applySourceCropCanvas(frame.canvas, settings.cropRect);
      fCanvas = applyCutoutAndBgRemovalCanvas(fCanvas, settings, cutoutMask);
      fCanvas = applyColorAdjustmentsCanvas(fCanvas, {
        brightness: settings.brightness,
        contrast: settings.contrast,
        saturation: settings.saturation,
        hueShift: settings.hueShift,
      });
      processedFrames.push(fCanvas);
      const fCtx = fCanvas.getContext('2d', { willReadFrequently: true });
      if (fCtx) {
        const data = fCtx.getImageData(0, 0, fCanvas.width, fCanvas.height).data;
        frameBBoxes.push(computeAlphaBBox(data, fCanvas.width, fCanvas.height, 8));
      } else {
        frameBBoxes.push({
          minX: 0,
          minY: 0,
          maxX: fCanvas.width - 1,
          maxY: fCanvas.height - 1,
          width: fCanvas.width,
          height: fCanvas.height,
          cx: fCanvas.width * 0.5,
          cy: fCanvas.height * 0.5,
          isEmpty: false,
        });
      }
    }

    const baseW = processedFrames[0]?.width ?? 1;
    const baseH = processedFrames[0]?.height ?? 1;
    const unionBBox = computeUnionAlphaBBox(frameBBoxes, baseW, baseH);

    let finalCanvases = processedFrames;
    if (!unionBBox.isEmpty && settings.autoTrim &&
        (unionBBox.width < baseW || unionBBox.height < baseH)) {
      finalCanvases = processedFrames.map((src) => {
        const trimmed = document.createElement('canvas');
        trimmed.width = Math.max(1, unionBBox.width);
        trimmed.height = Math.max(1, unionBBox.height);
        const tCtx = trimmed.getContext('2d', { willReadFrequently: true });
        if (tCtx) {
          tCtx.drawImage(
            src,
            unionBBox.minX,
            unionBBox.minY,
            unionBBox.width,
            unionBBox.height,
            0,
            0,
            unionBBox.width,
            unionBBox.height,
          );
        }
        return trimmed;
      });
    }

    if (
      settings.outlineMode !== 'none' &&
      settings.outlineWidth > 0 &&
      !unionBBox.isEmpty
    ) {
      const color =
        settings.outlineMode === 'white'
          ? '#FFFFFF'
          : settings.outlineMode === 'black'
            ? '#1A1D21'
            : settings.outlineColor;
      const sharedSpan = Math.max(unionBBox.width, unionBBox.height);
      finalCanvases = finalCanvases.map((c) =>
        applyStickerOutlineCanvas(c, color, settings.outlineWidth, sharedSpan),
      );
    }

    const finalW = finalCanvases[0]?.width ?? baseW;
    const finalH = finalCanvases[0]?.height ?? baseH;
    const postBBoxes: AlphaBBox[] = [];
    const allBoundaryPoints: Point2D[] = [];

    for (const c of finalCanvases) {
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (!ctx) continue;
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      postBBoxes.push(computeAlphaBBox(data, c.width, c.height, 8));
      const pts = extractBoundaryPoints(data, c.width, c.height, 8);
      for (let k = 0; k < pts.length; k++) {
        allBoundaryPoints.push(pts[k]);
      }
    }

    let sharedBBox: AlphaBBox;
    let sharedMec: EnclosingCircle;

    if (unionBBox.isEmpty) {
      sharedBBox = {
        minX: 0,
        minY: 0,
        maxX: Math.max(0, finalW - 1),
        maxY: Math.max(0, finalH - 1),
        width: Math.max(1, finalW),
        height: Math.max(1, finalH),
        cx: finalW * 0.5,
        cy: finalH * 0.5,
        isEmpty: true,
      };
      sharedMec = {
        cx: finalW * 0.5,
        cy: finalH * 0.5,
        radius: Math.max(finalW, finalH) * 0.5,
      };
    } else if (!settings.autoTrim) {
      sharedBBox = {
        minX: 0,
        minY: 0,
        maxX: Math.max(0, finalW - 1),
        maxY: Math.max(0, finalH - 1),
        width: Math.max(1, finalW),
        height: Math.max(1, finalH),
        cx: finalW * 0.5,
        cy: finalH * 0.5,
        isEmpty: false,
      };
      sharedMec = computeMinEnclosingCircle(
        allBoundaryPoints,
        { x: sharedBBox.cx, y: sharedBBox.cy },
        Math.max(sharedBBox.width, sharedBBox.height),
      );
    } else {
      sharedBBox = computeUnionAlphaBBox(postBBoxes, finalW, finalH);
      sharedMec = computeMinEnclosingCircle(
        allBoundaryPoints,
        { x: sharedBBox.cx, y: sharedBBox.cy },
        Math.max(sharedBBox.width, sharedBBox.height),
      );
    }

    const preparedFrames: PreparedSource[] = finalCanvases.map((canvas) => ({
      canvas,
      bbox: sharedBBox,
      mec: sharedMec,
    }));
    const selIdx = Math.min(
      Math.max(0, settings.selectedGifFrameIndex),
      preparedFrames.length - 1,
    );

    return {
      ...preparedFrames[selIdx],
      frames: preparedFrames,
      frameDelaysMs: media.frames.map((f) => f.delayMs),
    };
  }

  return prepareSingleCanvas(
    getRawBaseCanvas(media, settings),
    settings,
    cutoutMask,
  );
}

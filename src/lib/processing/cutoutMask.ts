import type { CutoutMaskData } from '../../types/emoji';

export interface CutoutRefineOptions {
  /** 5..95, default 50. Higher = tighter cutout, lower = keep softer edges */
  threshold: number;
  /** -10..+10 px. Negative erodes inward, positive dilates outward */
  expandPx: number;
  /** 0..6 px. Separable blur softening mask edges */
  featherPx: number;
}

export function createCutoutMask(
  width: number,
  height: number,
  aiAlpha: Uint8Array | null = null,
): CutoutMaskData {
  const len = width * height;
  return {
    width,
    height,
    aiAlpha: aiAlpha ? new Uint8Array(aiAlpha) : null,
    manualKeep: new Uint8Array(len),
    manualErase: new Uint8Array(len),
  };
}

export function snapshotManualLayers(mask: CutoutMaskData): {
  manualKeep: Uint8Array;
  manualErase: Uint8Array;
} {
  return {
    manualKeep: new Uint8Array(mask.manualKeep),
    manualErase: new Uint8Array(mask.manualErase),
  };
}

/**
 * Checks whether an image appears to have a solid opaque background (e.g., photos / JPG / HEIC)
 * by sampling corners and border midpoints.
 */
export function hasOpaqueBackgroundRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): boolean {
  if (width < 2 || height < 2) return false;
  const pts: [number, number][] = [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
    [Math.floor(width / 2), 0],
    [Math.floor(width / 2), height - 1],
    [0, Math.floor(height / 2)],
    [width - 1, Math.floor(height / 2)],
  ];
  let opaqueCount = 0;
  for (const [x, y] of pts) {
    if (rgba[(y * width + x) * 4 + 3] >= 245) opaqueCount++;
  }
  return opaqueCount >= 7;
}

/**
 * Paints a continuous circular brush stroke from (x0, y0) to (x1, y1) onto the manual override layers.
 */
export function paintBrushStrokeOnMask(
  mask: CutoutMaskData,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  options: {
    mode: 'keep' | 'erase';
    radiusPx: number;
    hardness: number; // 0..1 (1 = crisp hard edge, 0.35 = soft brush)
  },
): void {
  const { width, height, manualKeep, manualErase } = mask;
  const radius = Math.max(1, options.radiusPx);
  const innerR = radius * Math.max(0.05, Math.min(0.99, options.hardness));
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const stepSize = Math.max(1, radius * 0.25);
  const steps = Math.max(1, Math.ceil(dist / stepSize));

  const rCeil = Math.ceil(radius);

  for (let s = 0; s <= steps; s++) {
    const t = steps === 0 ? 0 : s / steps;
    const cx = x0 + (x1 - x0) * t;
    const cy = y0 + (y1 - y0) * t;

    const minX = Math.max(0, Math.floor(cx - rCeil));
    const maxX = Math.min(width - 1, Math.ceil(cx + rCeil));
    const minY = Math.max(0, Math.floor(cy - rCeil));
    const maxY = Math.min(height - 1, Math.ceil(cy + rCeil));

    for (let y = minY; y <= maxY; y++) {
      const dy = y + 0.5 - cy;
      const rowOff = y * width;
      for (let x = minX; x <= maxX; x++) {
        const dx = x + 0.5 - cx;
        const d = Math.hypot(dx, dy);
        if (d > radius) continue;

        const strength =
          d <= innerR
            ? 255
            : Math.round(255 * Math.max(0, 1 - (d - innerR) / (radius - innerR)));
        const pos = rowOff + x;

        if (options.mode === 'keep') {
          if (strength > manualKeep[pos]) manualKeep[pos] = strength;
          const remainingErase = Math.round(manualErase[pos] * (1 - strength / 255));
          manualErase[pos] = remainingErase;
        } else {
          if (strength > manualErase[pos]) manualErase[pos] = strength;
          const remainingKeep = Math.round(manualKeep[pos] * (1 - strength / 255));
          manualKeep[pos] = remainingKeep;
        }
      }
    }
  }
}

/**
 * Separable 1D morphological min (erode) or max (dilate) filter in O(W * H * r) for small r <= 12.
 */
function morphShiftAlpha(
  src: Uint8Array,
  width: number,
  height: number,
  radius: number,
  dilate: boolean,
): Uint8Array {
  const r = Math.max(1, Math.min(12, Math.round(radius)));
  const temp = new Uint8Array(width * height);
  const out = new Uint8Array(width * height);

  // Horizontal pass
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const xStart = Math.max(0, x - r);
      const xEnd = Math.min(width - 1, x + r);
      let extreme = dilate ? 0 : 255;
      for (let k = xStart; k <= xEnd; k++) {
        const v = src[row + k];
        if (dilate ? v > extreme : v < extreme) extreme = v;
      }
      temp[row + x] = extreme;
    }
  }

  // Vertical pass
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      const yStart = Math.max(0, y - r);
      const yEnd = Math.min(height - 1, y + r);
      let extreme = dilate ? 0 : 255;
      for (let k = yStart; k <= yEnd; k++) {
        const v = temp[k * width + x];
        if (dilate ? v > extreme : v < extreme) extreme = v;
      }
      out[y * width + x] = extreme;
    }
  }

  return out;
}

/**
 * Fast O(W * H) separable box blur (running sum) used to feather mask edges smoothly.
 */
function boxBlurAlphaOnce(
  src: Uint8Array,
  width: number,
  height: number,
  radius: number,
): Uint8Array {
  const r = Math.max(1, Math.min(8, Math.round(radius)));
  const temp = new Uint8Array(width * height);
  const out = new Uint8Array(width * height);

  // Horizontal
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    let count = 0;
    for (let x = 0; x <= Math.min(width - 1, r); x++) {
      sum += src[row + x];
      count++;
    }
    for (let x = 0; x < width; x++) {
      temp[row + x] = Math.round(sum / count);
      const removeIdx = x - r;
      if (removeIdx >= 0) {
        sum -= src[row + removeIdx];
        count--;
      }
      const addIdx = x + r + 1;
      if (addIdx < width) {
        sum += src[row + addIdx];
        count++;
      }
    }
  }

  // Vertical
  for (let x = 0; x < width; x++) {
    let sum = 0;
    let count = 0;
    for (let y = 0; y <= Math.min(height - 1, r); y++) {
      sum += temp[y * width + x];
      count++;
    }
    for (let y = 0; y < height; y++) {
      out[y * width + x] = Math.round(sum / count);
      const removeIdx = y - r;
      if (removeIdx >= 0) {
        sum -= temp[removeIdx * width + x];
        count--;
      }
      const addIdx = y + r + 1;
      if (addIdx < height) {
        sum += temp[addIdx * width + x];
        count++;
      }
    }
  }

  return out;
}

/**
 * Computes the final 0..255 alpha mask from AI probabilities + threshold/expand/feather + manual brush overrides.
 */
export function computeFinalAlphaMask(
  mask: CutoutMaskData,
  options: CutoutRefineOptions,
): Uint8Array {
  const { width, height, aiAlpha, manualKeep, manualErase } = mask;
  const len = width * height;
  let working: Uint8Array = new Uint8Array(len);

  if (aiAlpha) {
    const mid = (Math.max(5, Math.min(95, options.threshold)) / 100) * 255;
    const halfBand = 24;
    const low = mid - halfBand;
    const high = mid + halfBand;
    const invSpan = 255 / Math.max(1, high - low);

    for (let i = 0; i < len; i++) {
      const a = aiAlpha[i];
      if (a <= low) {
        working[i] = 0;
      } else if (a >= high) {
        working[i] = 255;
      } else {
        working[i] = Math.round((a - low) * invSpan);
      }
    }
  } else {
    working.fill(255);
  }

  const expand = Math.round(options.expandPx);
  if (expand !== 0) {
    working = morphShiftAlpha(working, width, height, Math.abs(expand), expand > 0);
  }

  const feather = Math.round(options.featherPx);
  if (feather > 0) {
    working = boxBlurAlphaOnce(working, width, height, feather);
  }

  // Apply non-destructive manual keep / erase overrides on top
  for (let i = 0; i < len; i++) {
    let a = working[i];
    const keep = manualKeep[i];
    if (keep > 0) {
      a = Math.round(a + (255 - a) * (keep / 255));
    }
    const erase = manualErase[i];
    if (erase > 0) {
      a = Math.round(a * (1 - erase / 255));
    }
    working[i] = a;
  }

  return working;
}

export function applyCutoutMaskCanvas(
  source: HTMLCanvasElement,
  mask: CutoutMaskData,
  options: CutoutRefineOptions,
): HTMLCanvasElement {
  if (source.width !== mask.width || source.height !== mask.height) {
    return source;
  }

  const out = document.createElement('canvas');
  out.width = source.width;
  out.height = source.height;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) return source;

  ctx.drawImage(source, 0, 0);
  const imgData = ctx.getImageData(0, 0, out.width, out.height);
  const d = imgData.data;
  const finalAlpha = computeFinalAlphaMask(mask, options);

  for (let i = 0; i < finalAlpha.length; i++) {
    const idx = i * 4;
    const origA = d[idx + 3];
    const mA = finalAlpha[i];
    const combined = Math.round((origA * mA) / 255);
    d[idx + 3] = combined;
    if (combined === 0) {
      d[idx] = 0;
      d[idx + 1] = 0;
      d[idx + 2] = 0;
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return out;
}

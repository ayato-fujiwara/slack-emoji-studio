import type { CropRect, CutoutMaskData } from '../../types/emoji';
import { clampCropRect } from './crop';

export type MaskActionMode = 'erase' | 'keep' | 'isolate';

export type CutoutToolId =
  | 'magnetic'
  | 'brush'
  | 'wand'
  | 'lasso'
  | 'poly-lasso'
  | 'rect'
  | 'ellipse';

export interface CutoutRefineOptions {
  /** 5..95, default 50. Higher = tighter cutout, lower = keep softer edges */
  threshold: number;
  /** -10..+10 px. Negative erodes inward, positive dilates outward */
  expandPx: number;
  /** 0..6 px. Separable blur softening mask edges */
  featherPx: number;
}

export interface DirtyRect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface MaskSnapshot {
  aiAlpha: Uint8Array | null;
  manualKeep: Uint8Array;
  manualErase: Uint8Array;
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

export function snapshotManualLayers(
  mask: CutoutMaskData,
  cloneAiAlpha = false,
): MaskSnapshot {
  return {
    aiAlpha:
      cloneAiAlpha && mask.aiAlpha
        ? new Uint8Array(mask.aiAlpha)
        : mask.aiAlpha,
    manualKeep: new Uint8Array(mask.manualKeep),
    manualErase: new Uint8Array(mask.manualErase),
  };
}

export function restoreMaskSnapshot(
  mask: CutoutMaskData,
  snapshot: MaskSnapshot,
): void {
  // Older manual snapshots may still reference the current alpha buffer.
  if (snapshot.aiAlpha !== mask.aiAlpha) {
    mask.aiAlpha = snapshot.aiAlpha ? new Uint8Array(snapshot.aiAlpha) : null;
  }
  mask.manualKeep.set(snapshot.manualKeep);
  mask.manualErase.set(snapshot.manualErase);
}

/**
 * Resolves `cropRect` (or full image dimensions when null) into clamped integer bounds.
 */
export function resolveEffectiveCropRect(
  cropRect: CropRect | null,
  fullWidth: number,
  fullHeight: number,
): CropRect {
  const safeW = Math.max(1, Math.round(fullWidth));
  const safeH = Math.max(1, Math.round(fullHeight));
  if (!cropRect) {
    return { x: 0, y: 0, width: safeW, height: safeH };
  }
  return clampCropRect(cropRect, safeW, safeH);
}

/**
 * Writes a cropped sub-mask back into the full-image master mask at `rect`
 * so manual strokes and AI alpha survive non-destructive crop changes.
 */
export function writeSubMaskToMaster(
  master: CutoutMaskData,
  sub: CutoutMaskData,
  rect: CropRect,
): void {
  const copyW = Math.min(sub.width, rect.width, master.width - rect.x);
  const copyH = Math.min(sub.height, rect.height, master.height - rect.y);
  if (copyW <= 0 || copyH <= 0) return;

  if (sub.aiAlpha) {
    // Manual strokes normally leave alpha unchanged. Only copy the full plane
    // on the first changed pixel so earlier undo entries stay immutable.
    let alpha = master.aiAlpha ?? new Uint8Array(master.width * master.height).fill(255);
    for (let y = 0; y < copyH; y++) {
      const mRow = (rect.y + y) * master.width + rect.x;
      const sRow = y * sub.width;
      for (let x = 0; x < copyW; x++) {
        const value = sub.aiAlpha[sRow + x];
        if (alpha[mRow + x] === value) continue;
        if (alpha === master.aiAlpha) alpha = alpha.slice();
        alpha[mRow + x] = value;
      }
    }
    master.aiAlpha = alpha;
  } else {
    master.aiAlpha = null;
  }

  for (let y = 0; y < copyH; y++) {
    const mRow = (rect.y + y) * master.width + rect.x;
    const sRow = y * sub.width;
    for (let x = 0; x < copyW; x++) {
      master.manualKeep[mRow + x] = sub.manualKeep[sRow + x];
      master.manualErase[mRow + x] = sub.manualErase[sRow + x];
    }
  }
}

/**
 * Extracts a cropped sub-mask from the full-image master mask at `rect`.
 */
export function extractSubMaskFromMaster(
  master: CutoutMaskData,
  rect: CropRect,
): CutoutMaskData {
  const sub = createCutoutMask(
    rect.width,
    rect.height,
    master.aiAlpha ? new Uint8Array(rect.width * rect.height).fill(255) : null,
  );
  const copyW = Math.min(rect.width, master.width - rect.x);
  const copyH = Math.min(rect.height, master.height - rect.y);
  if (copyW <= 0 || copyH <= 0) return sub;

  for (let y = 0; y < copyH; y++) {
    const mRow = (rect.y + y) * master.width + rect.x;
    const sRow = y * rect.width;
    for (let x = 0; x < copyW; x++) {
      if (sub.aiAlpha && master.aiAlpha) {
        sub.aiAlpha[sRow + x] = master.aiAlpha[mRow + x];
      }
      sub.manualKeep[sRow + x] = master.manualKeep[mRow + x];
      sub.manualErase[sRow + x] = master.manualErase[mRow + x];
    }
  }
  return sub;
}

/**
 * Copies mask buffers in-place when dimensions match, keeping object identity stable for canvas editors.
 */
export function copyMaskInPlace(
  target: CutoutMaskData,
  source: CutoutMaskData,
): void {
  if (target.width !== source.width || target.height !== source.height) return;
  if (source.aiAlpha) {
    if (!target.aiAlpha) {
      target.aiAlpha = new Uint8Array(source.aiAlpha);
    } else {
      target.aiAlpha.set(source.aiAlpha);
    }
  } else {
    target.aiAlpha = null;
  }
  target.manualKeep.set(source.manualKeep);
  target.manualErase.set(source.manualErase);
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

export function composeMaskPixel(
  baseA: number,
  keep: number,
  erase: number,
): number {
  let a = baseA;
  if (keep > 0) {
    a = Math.round(a + (255 - a) * (keep / 255));
  }
  if (erase > 0) {
    a = Math.round(a * (1 - erase / 255));
  }
  return a;
}

function thresholdParams(threshold: number) {
  const mid = (Math.max(5, Math.min(95, threshold)) / 100) * 255;
  const halfBand = 24;
  const low = mid - halfBand;
  const high = mid + halfBand;
  const invSpan = 255 / Math.max(1, high - low);
  return { low, high, invSpan };
}

function evalThresholdedAi(
  a: number,
  low: number,
  high: number,
  invSpan: number,
): number {
  if (a <= low) return 0;
  if (a >= high) return 255;
  return Math.round((a - low) * invSpan);
}

/**
 * Paints a continuous circular brush stroke from (x0, y0) to (x1, y1) onto the manual override layers
 * and returns the affected pixel bounding box (`DirtyRect`) for partial canvas redraws.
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
): DirtyRect | null {
  const { width, height, manualKeep, manualErase } = mask;
  const radius = Math.max(1, options.radiusPx);
  const innerR = radius * Math.max(0.05, Math.min(0.99, options.hardness));
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const stepSize = Math.max(1, radius * 0.25);
  const steps = Math.max(1, Math.ceil(dist / stepSize));

  const rCeil = Math.ceil(radius);
  let dirtyMinX = width;
  let dirtyMinY = height;
  let dirtyMaxX = -1;
  let dirtyMaxY = -1;

  for (let s = 0; s <= steps; s++) {
    const t = steps === 0 ? 0 : s / steps;
    const cx = x0 + (x1 - x0) * t;
    const cy = y0 + (y1 - y0) * t;

    const minX = Math.max(0, Math.floor(cx - rCeil));
    const maxX = Math.min(width - 1, Math.ceil(cx + rCeil));
    const minY = Math.max(0, Math.floor(cy - rCeil));
    const maxY = Math.min(height - 1, Math.ceil(cy + rCeil));

    if (minX <= maxX && minY <= maxY) {
      if (minX < dirtyMinX) dirtyMinX = minX;
      if (minY < dirtyMinY) dirtyMinY = minY;
      if (maxX > dirtyMaxX) dirtyMaxX = maxX;
      if (maxY > dirtyMaxY) dirtyMaxY = maxY;
    }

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

  if (dirtyMaxX < dirtyMinX || dirtyMaxY < dirtyMinY) return null;
  return {
    minX: dirtyMinX,
    minY: dirtyMinY,
    maxX: dirtyMaxX,
    maxY: dirtyMaxY,
  };
}

/**
 * Applies a 0..255 selection coverage buffer onto `manualKeep` / `manualErase`.
 * - `'keep'`: restores pixels inside selection
 * - `'erase'`: removes pixels inside selection
 * - `'isolate'`: keeps pixels inside selection and removes everything outside
 */
function applySelectionMapToMask(
  mask: CutoutMaskData,
  selection: Uint8Array,
  action: MaskActionMode,
  bounds: DirtyRect | null,
): DirtyRect | null {
  const { width, height, manualKeep, manualErase } = mask;

  if (action === 'isolate') {
    const total = width * height;
    for (let pos = 0; pos < total; pos++) {
      const s = selection[pos];
      if (s >= 255) {
        manualKeep[pos] = 255;
        manualErase[pos] = 0;
      } else if (s <= 0) {
        manualKeep[pos] = 0;
        manualErase[pos] = 255;
      } else {
        manualKeep[pos] = 255;
        manualErase[pos] = 255 - s;
      }
    }
    return { minX: 0, minY: 0, maxX: width - 1, maxY: height - 1 };
  }

  if (!bounds) return null;
  const minX = Math.max(0, bounds.minX);
  const maxX = Math.min(width - 1, bounds.maxX);
  const minY = Math.max(0, bounds.minY);
  const maxY = Math.min(height - 1, bounds.maxY);
  if (maxX < minX || maxY < minY) return null;

  for (let y = minY; y <= maxY; y++) {
    const row = y * width;
    for (let x = minX; x <= maxX; x++) {
      const pos = row + x;
      const s = selection[pos];
      if (s === 0) continue;
      if (action === 'keep') {
        if (s > manualKeep[pos]) manualKeep[pos] = s;
        manualErase[pos] = Math.round(manualErase[pos] * (1 - s / 255));
      } else {
        if (s > manualErase[pos]) manualErase[pos] = s;
        manualKeep[pos] = Math.round(manualKeep[pos] * (1 - s / 255));
      }
    }
  }

  return { minX, minY, maxX, maxY };
}

/**
 * Photoshop-style Magic Wand (自動選択ツール):
 * Selects contiguous (4-connected flood-fill) or global pixels matching the clicked seed color
 * within perceptual RGB+Alpha tolerance, with optional 1px anti-aliased boundary softening.
 */
export function applyMagicWandToMask(
  mask: CutoutMaskData,
  rgba: Uint8ClampedArray | Uint8Array,
  seedX: number,
  seedY: number,
  options: {
    action: MaskActionMode;
    tolerance: number; // 1..100
    contiguous: boolean;
    antiAlias?: boolean;
  },
): DirtyRect | null {
  const { width, height } = mask;
  if (width <= 0 || height <= 0) return null;

  const sx = Math.max(0, Math.min(width - 1, Math.floor(seedX)));
  const sy = Math.max(0, Math.min(height - 1, Math.floor(seedY)));
  const seedIdx = (sy * width + sx) * 4;
  const sr = rgba[seedIdx];
  const sg = rgba[seedIdx + 1];
  const sb = rgba[seedIdx + 2];
  const sa = rgba[seedIdx + 3];

  const tol = Math.max(1, Math.min(100, options.tolerance));
  const maxDist = Math.max(2, (tol / 100) * 220);
  const maxDistSq = maxDist * maxDist;
  const seedTransparent = sa < 10;
  const transparentAlphaMax = Math.max(10, Math.round(tol * 2.4));

  const colorDistSq = (pos: number): number => {
    const idx = pos * 4;
    const a = rgba[idx + 3];
    if (seedTransparent) {
      return a <= transparentAlphaMax ? 0 : (a - sa) * (a - sa) * 4;
    }
    const dr = rgba[idx] - sr;
    const dg = rgba[idx + 1] - sg;
    const db = rgba[idx + 2] - sb;
    const da = a - sa;
    return 0.299 * dr * dr + 0.587 * dg * dg + 0.114 * db * db + 0.25 * da * da;
  };

  const total = width * height;
  const selection = new Uint8Array(total);
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  const markSelected = (pos: number, val: number) => {
    selection[pos] = val;
    const x = pos % width;
    const y = (pos - x) / width;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };

  if (options.contiguous) {
    const visited = new Uint8Array(total);
    const queue = new Int32Array(total);
    let head = 0;
    let tail = 0;

    const seedPos = sy * width + sx;
    visited[seedPos] = 1;
    queue[tail++] = seedPos;

    const tryNeighbor = (nx: number, ny: number) => {
      const nPos = ny * width + nx;
      if (visited[nPos]) return;
      visited[nPos] = 1;
      if (colorDistSq(nPos) <= maxDistSq) {
        queue[tail++] = nPos;
      }
    };

    while (head < tail) {
      const pos = queue[head++];
      markSelected(pos, 255);
      const x = pos % width;
      const y = (pos - x) / width;
      if (x > 0) tryNeighbor(x - 1, y);
      if (x < width - 1) tryNeighbor(x + 1, y);
      if (y > 0) tryNeighbor(x, y - 1);
      if (y < height - 1) tryNeighbor(x, y + 1);
    }
  } else {
    for (let pos = 0; pos < total; pos++) {
      if (colorDistSq(pos) <= maxDistSq) {
        markSelected(pos, 255);
      }
    }
  }

  if (maxX >= minX && options.antiAlias !== false) {
    const aaMaxDist = maxDist * 1.25 + 6;
    const aaMaxDistSq = aaMaxDist * aaMaxDist;
    const scanMinX = Math.max(0, minX - 1);
    const scanMaxX = Math.min(width - 1, maxX + 1);
    const scanMinY = Math.max(0, minY - 1);
    const scanMaxY = Math.min(height - 1, maxY + 1);

    const softCandidates: Array<{ pos: number; val: number }> = [];
    for (let y = scanMinY; y <= scanMaxY; y++) {
      const row = y * width;
      for (let x = scanMinX; x <= scanMaxX; x++) {
        const pos = row + x;
        if (selection[pos] > 0) continue;

        let touchesCore = false;
        for (let dy = -1; dy <= 1 && !touchesCore; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = x + dx;
            if (nx < 0 || nx >= width) continue;
            if (selection[ny * width + nx] === 255) {
              touchesCore = true;
              break;
            }
          }
        }
        if (!touchesCore) continue;

        const d2 = colorDistSq(pos);
        if (d2 <= aaMaxDistSq) {
          const d = Math.sqrt(d2);
          const ratio = Math.max(
            0,
            Math.min(1, 1 - (d - maxDist) / Math.max(1, aaMaxDist - maxDist)),
          );
          const val = Math.round(255 * ratio);
          if (val > 0) {
            softCandidates.push({ pos, val });
          }
        }
      }
    }

    for (const item of softCandidates) {
      markSelected(item.pos, item.val);
    }
  }

  const bounds =
    maxX >= minX && maxY >= minY ? { minX, minY, maxX, maxY } : null;
  return applySelectionMapToMask(mask, selection, options.action, bounds);
}

/**
 * Rasterizes a closed freehand or polygonal lasso path onto `CutoutMaskData`
 * using 4x vertical sub-scanline even-odd fill (pure JS, zero DOM Canvas dependency).
 */
export function applyPolygonSelectionToMask(
  mask: CutoutMaskData,
  points: ReadonlyArray<{ x: number; y: number }>,
  options: {
    action: MaskActionMode;
    antiAlias?: boolean;
  },
): DirtyRect | null {
  const { width, height } = mask;
  if (points.length < 3 || width <= 0 || height <= 0) return null;

  let fMinX = Infinity;
  let fMinY = Infinity;
  let fMaxX = -Infinity;
  let fMaxY = -Infinity;
  for (const pt of points) {
    if (pt.x < fMinX) fMinX = pt.x;
    if (pt.x > fMaxX) fMaxX = pt.x;
    if (pt.y < fMinY) fMinY = pt.y;
    if (pt.y > fMaxY) fMaxY = pt.y;
  }

  const minX = Math.max(0, Math.floor(fMinX));
  const maxX = Math.min(width - 1, Math.ceil(fMaxX));
  const minY = Math.max(0, Math.floor(fMinY));
  const maxY = Math.min(height - 1, Math.ceil(fMaxY));
  if (maxX < minX || maxY < minY) {
    if (options.action === 'isolate') {
      return applySelectionMapToMask(
        mask,
        new Uint8Array(width * height),
        'isolate',
        null,
      );
    }
    return null;
  }

  const selection = new Uint8Array(width * height);
  const subSamples = options.antiAlias !== false ? 4 : 1;
  const rowAccum = new Float32Array(maxX - minX + 1);
  const intersections: number[] = [];
  const n = points.length;

  for (let y = minY; y <= maxY; y++) {
    rowAccum.fill(0);

    for (let s = 0; s < subSamples; s++) {
      const sy = y + (s + 0.5) / subSamples;
      intersections.length = 0;

      for (let i = 0, j = n - 1; i < n; j = i++) {
        const pi = points[i];
        const pj = points[j];
        if ((pi.y <= sy && pj.y > sy) || (pj.y <= sy && pi.y > sy)) {
          const t = (sy - pi.y) / (pj.y - pi.y);
          intersections.push(pi.x + t * (pj.x - pi.x));
        }
      }

      intersections.sort((a, b) => a - b);

      for (let k = 0; k + 1 < intersections.length; k += 2) {
        const xStart = Math.max(minX, intersections[k]);
        const xEnd = Math.min(maxX + 1, intersections[k + 1]);
        if (xEnd <= xStart) continue;

        if (subSamples === 1) {
          const ix0 = Math.max(minX, Math.ceil(xStart - 0.5));
          const ix1 = Math.min(maxX, Math.floor(xEnd - 0.5));
          for (let x = ix0; x <= ix1; x++) {
            rowAccum[x - minX] += 1;
          }
        } else {
          const firstPx = Math.floor(xStart);
          const lastPx = Math.floor(xEnd);
          if (firstPx === lastPx) {
            if (firstPx >= minX && firstPx <= maxX) {
              rowAccum[firstPx - minX] += xEnd - xStart;
            }
          } else {
            if (firstPx >= minX && firstPx <= maxX) {
              rowAccum[firstPx - minX] += firstPx + 1 - xStart;
            }
            const innerStart = Math.max(minX, firstPx + 1);
            const innerEnd = Math.min(maxX, lastPx - 1);
            for (let x = innerStart; x <= innerEnd; x++) {
              rowAccum[x - minX] += 1;
            }
            if (lastPx >= minX && lastPx <= maxX && xEnd > lastPx) {
              rowAccum[lastPx - minX] += xEnd - lastPx;
            }
          }
        }
      }
    }

    const rowOff = y * width;
    for (let x = minX; x <= maxX; x++) {
      const cov = rowAccum[x - minX] / subSamples;
      if (cov > 0) {
        selection[rowOff + x] = Math.max(0, Math.min(255, Math.round(cov * 255)));
      }
    }
  }

  return applySelectionMapToMask(mask, selection, options.action, {
    minX,
    minY,
    maxX,
    maxY,
  });
}

/**
 * Applies a Rectangular or Elliptical marquee selection onto `CutoutMaskData`.
 */
export function applyShapeSelectionToMask(
  mask: CutoutMaskData,
  rect: { x: number; y: number; width: number; height: number },
  options: {
    shape: 'rect' | 'ellipse';
    action: MaskActionMode;
    antiAlias?: boolean;
  },
): DirtyRect | null {
  const { width, height } = mask;
  const rx0 = Math.min(rect.x, rect.x + rect.width);
  const rx1 = Math.max(rect.x, rect.x + rect.width);
  const ry0 = Math.min(rect.y, rect.y + rect.height);
  const ry1 = Math.max(rect.y, rect.y + rect.height);

  if (rx1 - rx0 < 1 || ry1 - ry0 < 1) return null;

  const selection = new Uint8Array(width * height);

  if (options.shape === 'rect') {
    const minX = Math.max(0, Math.round(rx0));
    const maxX = Math.min(width - 1, Math.round(rx1) - 1);
    const minY = Math.max(0, Math.round(ry0));
    const maxY = Math.min(height - 1, Math.round(ry1) - 1);
    if (maxX < minX || maxY < minY) return null;

    for (let y = minY; y <= maxY; y++) {
      const row = y * width;
      for (let x = minX; x <= maxX; x++) {
        selection[row + x] = 255;
      }
    }
    return applySelectionMapToMask(mask, selection, options.action, {
      minX,
      minY,
      maxX,
      maxY,
    });
  }

  // Ellipse marquee with optional 1px analytical anti-aliasing
  const cx = (rx0 + rx1) * 0.5;
  const cy = (ry0 + ry1) * 0.5;
  const radX = Math.max(0.5, (rx1 - rx0) * 0.5);
  const radY = Math.max(0.5, (ry1 - ry0) * 0.5);

  const minX = Math.max(0, Math.floor(rx0 - 1));
  const maxX = Math.min(width - 1, Math.ceil(rx1 + 1));
  const minY = Math.max(0, Math.floor(ry0 - 1));
  const maxY = Math.min(height - 1, Math.ceil(ry1 + 1));
  if (maxX < minX || maxY < minY) return null;

  const aa = options.antiAlias !== false;
  const invRadX2 = 1 / (radX * radX);
  const invRadY2 = 1 / (radY * radY);

  for (let y = minY; y <= maxY; y++) {
    const dy = y + 0.5 - cy;
    const row = y * width;
    for (let x = minX; x <= maxX; x++) {
      const dx = x + 0.5 - cx;
      const u = Math.hypot(dx / radX, dy / radY);
      if (!aa) {
        if (u <= 1) selection[row + x] = 255;
      } else {
        const grad = Math.hypot(dx * invRadX2, dy * invRadY2);
        const signedPx = grad > 1e-6 ? (u - 1) / grad : u - 1;
        const cov = Math.max(0, Math.min(1, 0.5 - signedPx));
        if (cov > 0) {
          selection[row + x] = Math.round(cov * 255);
        }
      }
    }
  }

  return applySelectionMapToMask(mask, selection, options.action, {
    minX,
    minY,
    maxX,
    maxY,
  });
}

/**
 * Inverts the entire cutout mask (kept <-> erased) in-place while preserving Undo compatibility.
 */
export function invertCutoutMask(
  mask: CutoutMaskData,
  currentThreshold = 50,
): DirtyRect {
  const { width, height, aiAlpha, manualKeep, manualErase } = mask;
  const len = width * height;
  const { low, high, invSpan } = thresholdParams(currentThreshold);

  if (aiAlpha) {
    for (let i = 0; i < len; i++) {
      const oldBase = evalThresholdedAi(aiAlpha[i], low, high, invSpan);
      const k = manualKeep[i];
      const e = manualErase[i];
      const oldRaw = composeMaskPixel(oldBase, k, e);
      aiAlpha[i] = 255 - aiAlpha[i];

      if (k === 0 && e === 0) {
        continue;
      } else if (k === 255 && e === 0) {
        manualKeep[i] = 0;
        manualErase[i] = 255;
      } else if (k === 0 && e === 255) {
        manualKeep[i] = 255;
        manualErase[i] = 0;
      } else {
        manualKeep[i] = 255;
        manualErase[i] = oldRaw;
      }
    }
  } else {
    for (let i = 0; i < len; i++) {
      const oldRaw = composeMaskPixel(255, manualKeep[i], manualErase[i]);
      manualKeep[i] = 0;
      manualErase[i] = oldRaw;
    }
  }

  return { minX: 0, minY: 0, maxX: width - 1, maxY: height - 1 };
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
 * Computes the base 0..255 alpha mask from AI probabilities + threshold/expand/feather
 * BEFORE applying manual brush overrides (preserved for backward compatibility).
 */
export function computeBaseAlphaMask(
  mask: Pick<CutoutMaskData, 'width' | 'height' | 'aiAlpha'>,
  options: CutoutRefineOptions,
): Uint8Array {
  const { width, height, aiAlpha } = mask;
  const len = width * height;
  let working: Uint8Array = new Uint8Array(len);

  if (aiAlpha) {
    const { low, high, invSpan } = thresholdParams(options.threshold);
    for (let i = 0; i < len; i++) {
      working[i] = evalThresholdedAi(aiAlpha[i], low, high, invSpan);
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

  return working;
}

export function composeFinalAlphaMaskFromBase(
  baseAlpha: Uint8Array,
  manualKeep: Uint8Array,
  manualErase: Uint8Array,
  out?: Uint8Array,
): Uint8Array {
  const len = baseAlpha.length;
  const dst = out && out.length === len ? out : new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    dst[i] = composeMaskPixel(baseAlpha[i], manualKeep[i], manualErase[i]);
  }
  return dst;
}

/**
 * Computes the final 0..255 alpha mask:
 * 1. Raw matte = AI probabilities (thresholded) + non-destructive manual keep/erase layers
 * 2. Edge shift (`expandPx`) & feather (`featherPx`) applied across the combined matte
 *    so manual Magic Wand / Lasso / Marquee / Brush cutouts also get clean edge shift & feathering.
 */
export function computeFinalAlphaMask(
  mask: CutoutMaskData,
  options: CutoutRefineOptions,
): Uint8Array {
  const { width, height, aiAlpha, manualKeep, manualErase } = mask;
  const len = width * height;
  let working: Uint8Array = new Uint8Array(len);
  const { low, high, invSpan } = thresholdParams(options.threshold);

  for (let i = 0; i < len; i++) {
    const aiBase = aiAlpha
      ? evalThresholdedAi(aiAlpha[i], low, high, invSpan)
      : 255;
    working[i] = composeMaskPixel(aiBase, manualKeep[i], manualErase[i]);
  }

  const expand = Math.round(options.expandPx);
  if (expand !== 0) {
    working = morphShiftAlpha(working, width, height, Math.abs(expand), expand > 0);
  }

  const feather = Math.round(options.featherPx);
  if (feather > 0) {
    working = boxBlurAlphaOnce(working, width, height, feather);
  }

  return working;
}

/**
 * Evaluates `computeFinalAlphaMask` bit-identically over just the affected `dirty` sub-region
 * (expanded by `|expandPx| + featherPx`), enabling sub-millisecond 60fps partial canvas redraws.
 */
export function computeFinalAlphaSubRegion(
  mask: CutoutMaskData,
  options: CutoutRefineOptions,
  dirty: DirtyRect,
): { rect: DirtyRect; alpha: Uint8Array; width: number; height: number } {
  const { width: W, height: H, aiAlpha, manualKeep, manualErase } = mask;
  const rawExpand = Math.round(options.expandPx);
  const r1 = rawExpand !== 0 ? Math.max(1, Math.min(12, Math.abs(rawExpand))) : 0;
  const dilate = rawExpand > 0;
  const rawFeather = Math.round(options.featherPx);
  const r2 = rawFeather > 0 ? Math.max(1, Math.min(8, rawFeather)) : 0;
  const totalPad = r1 + r2;

  const outRect: DirtyRect = {
    minX: Math.max(0, dirty.minX - totalPad),
    minY: Math.max(0, dirty.minY - totalPad),
    maxX: Math.min(W - 1, dirty.maxX + totalPad),
    maxY: Math.min(H - 1, dirty.maxY + totalPad),
  };

  const midRect: DirtyRect = {
    minX: Math.max(0, outRect.minX - r2),
    minY: Math.max(0, outRect.minY - r2),
    maxX: Math.min(W - 1, outRect.maxX + r2),
    maxY: Math.min(H - 1, outRect.maxY + r2),
  };

  const inRect: DirtyRect = {
    minX: Math.max(0, midRect.minX - r1),
    minY: Math.max(0, midRect.minY - r1),
    maxX: Math.min(W - 1, midRect.maxX + r1),
    maxY: Math.min(H - 1, midRect.maxY + r1),
  };

  const inW = inRect.maxX - inRect.minX + 1;
  const inH = inRect.maxY - inRect.minY + 1;
  const rawBuf = new Uint8Array(inW * inH);
  const { low, high, invSpan } = thresholdParams(options.threshold);

  for (let gy = inRect.minY; gy <= inRect.maxY; gy++) {
    const gRow = gy * W;
    const lRow = (gy - inRect.minY) * inW;
    for (let gx = inRect.minX; gx <= inRect.maxX; gx++) {
      const gIdx = gRow + gx;
      const aiBase = aiAlpha
        ? evalThresholdedAi(aiAlpha[gIdx], low, high, invSpan)
        : 255;
      rawBuf[lRow + (gx - inRect.minX)] = composeMaskPixel(
        aiBase,
        manualKeep[gIdx],
        manualErase[gIdx],
      );
    }
  }

  const midW = midRect.maxX - midRect.minX + 1;
  const midH = midRect.maxY - midRect.minY + 1;
  let midBuf: Uint8Array;

  if (r1 > 0) {
    const morphH = new Uint8Array(midW * inH);
    for (let gy = inRect.minY; gy <= inRect.maxY; gy++) {
      const inRow = (gy - inRect.minY) * inW;
      const mRow = (gy - inRect.minY) * midW;
      for (let gx = midRect.minX; gx <= midRect.maxX; gx++) {
        const kStart = Math.max(0, gx - r1);
        const kEnd = Math.min(W - 1, gx + r1);
        let extreme = dilate ? 0 : 255;
        for (let k = kStart; k <= kEnd; k++) {
          const v = rawBuf[inRow + (k - inRect.minX)];
          if (dilate ? v > extreme : v < extreme) extreme = v;
        }
        morphH[mRow + (gx - midRect.minX)] = extreme;
      }
    }

    midBuf = new Uint8Array(midW * midH);
    for (let gx = midRect.minX; gx <= midRect.maxX; gx++) {
      const lx = gx - midRect.minX;
      for (let gy = midRect.minY; gy <= midRect.maxY; gy++) {
        const kStart = Math.max(0, gy - r1);
        const kEnd = Math.min(H - 1, gy + r1);
        let extreme = dilate ? 0 : 255;
        for (let k = kStart; k <= kEnd; k++) {
          const v = morphH[(k - inRect.minY) * midW + lx];
          if (dilate ? v > extreme : v < extreme) extreme = v;
        }
        midBuf[(gy - midRect.minY) * midW + lx] = extreme;
      }
    }
  } else {
    midBuf = rawBuf;
  }

  const outW = outRect.maxX - outRect.minX + 1;
  const outH = outRect.maxY - outRect.minY + 1;

  if (r2 > 0) {
    const blurH = new Uint8Array(outW * midH);
    for (let gy = midRect.minY; gy <= midRect.maxY; gy++) {
      const mRow = (gy - midRect.minY) * midW;
      const bRow = (gy - midRect.minY) * outW;
      for (let gx = outRect.minX; gx <= outRect.maxX; gx++) {
        const kStart = Math.max(0, gx - r2);
        const kEnd = Math.min(W - 1, gx + r2);
        let sum = 0;
        for (let k = kStart; k <= kEnd; k++) {
          sum += midBuf[mRow + (k - midRect.minX)];
        }
        blurH[bRow + (gx - outRect.minX)] = Math.round(
          sum / (kEnd - kStart + 1),
        );
      }
    }

    const outBuf = new Uint8Array(outW * outH);
    for (let gx = outRect.minX; gx <= outRect.maxX; gx++) {
      const lx = gx - outRect.minX;
      for (let gy = outRect.minY; gy <= outRect.maxY; gy++) {
        const kStart = Math.max(0, gy - r2);
        const kEnd = Math.min(H - 1, gy + r2);
        let sum = 0;
        for (let k = kStart; k <= kEnd; k++) {
          sum += blurH[(k - midRect.minY) * outW + lx];
        }
        outBuf[(gy - outRect.minY) * outW + lx] = Math.round(
          sum / (kEnd - kStart + 1),
        );
      }
    }
    return { rect: outRect, alpha: outBuf, width: outW, height: outH };
  }

  return { rect: outRect, alpha: midBuf, width: outW, height: outH };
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

export interface MagneticEdgeMap {
  width: number;
  height: number;
  edgeStrength: Uint8Array;
  ridge: Uint8Array;
  nx: Int8Array;
  ny: Int8Array;
  distBuf: Float32Array;
  prevBuf: Int32Array;
  stampBuf: Uint32Array;
  currentStamp: number;
  heapNodes: Int32Array;
  heapCosts: Float32Array;
}

/**
 * Precomputes multi-channel color+alpha gradient edges, non-maximum ridges,
 * and reusable O(1)-reset Dijkstra buffers for the Magnetic (Live-Wire) tool.
 */
export function buildMagneticEdgeMap(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): MagneticEdgeMap {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const total = w * h;

  const edgeStrength = new Uint8Array(total);
  const ridge = new Uint8Array(total);
  const nx = new Int8Array(total);
  const ny = new Int8Array(total);

  if (w >= 2 && h >= 2) {
    // 1) 3x3 separable [1, 2, 1]/4 Gaussian smoothing over R, G, B, A
    const tmp = new Float32Array(total * 4);
    const smooth = new Float32Array(total * 4);

    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const xm1 = x > 0 ? x - 1 : 0;
        const xp1 = x + 1 < w ? x + 1 : w - 1;
        const i0 = (row + xm1) * 4;
        const i1 = (row + x) * 4;
        const i2 = (row + xp1) * 4;
        const dst = (row + x) * 4;
        tmp[dst] = (rgba[i0] + 2 * rgba[i1] + rgba[i2]) * 0.25;
        tmp[dst + 1] = (rgba[i0 + 1] + 2 * rgba[i1 + 1] + rgba[i2 + 1]) * 0.25;
        tmp[dst + 2] = (rgba[i0 + 2] + 2 * rgba[i1 + 2] + rgba[i2 + 2]) * 0.25;
        tmp[dst + 3] = (rgba[i0 + 3] + 2 * rgba[i1 + 3] + rgba[i2 + 3]) * 0.25;
      }
    }

    for (let y = 0; y < h; y++) {
      const ym1 = y > 0 ? y - 1 : 0;
      const yp1 = y + 1 < h ? y + 1 : h - 1;
      for (let x = 0; x < w; x++) {
        const i0 = (ym1 * w + x) * 4;
        const i1 = (y * w + x) * 4;
        const i2 = (yp1 * w + x) * 4;
        const dst = i1;
        smooth[dst] = (tmp[i0] + 2 * tmp[i1] + tmp[i2]) * 0.25;
        smooth[dst + 1] = (tmp[i0 + 1] + 2 * tmp[i1 + 1] + tmp[i2 + 1]) * 0.25;
        smooth[dst + 2] = (tmp[i0 + 2] + 2 * tmp[i1 + 2] + tmp[i2 + 2]) * 0.25;
        smooth[dst + 3] = (tmp[i0 + 3] + 2 * tmp[i1 + 3] + tmp[i2 + 3]) * 0.25;
      }
    }

    // 2) Multi-channel structure-tensor Sobel gradients (normalized by 1/4)
    const rawMag = new Float32Array(total);
    const chWeights = [0.3, 0.59, 0.11, 1.0] as const;

    for (let y = 0; y < h; y++) {
      const ym1 = y > 0 ? y - 1 : 0;
      const yp1 = y + 1 < h ? y + 1 : h - 1;
      for (let x = 0; x < w; x++) {
        const xm1 = x > 0 ? x - 1 : 0;
        const xp1 = x + 1 < w ? x + 1 : w - 1;

        const pTL = (ym1 * w + xm1) * 4;
        const pTC = (ym1 * w + x) * 4;
        const pTR = (ym1 * w + xp1) * 4;
        const pML = (y * w + xm1) * 4;
        const pMR = (y * w + xp1) * 4;
        const pBL = (yp1 * w + xm1) * 4;
        const pBC = (yp1 * w + x) * 4;
        const pBR = (yp1 * w + xp1) * 4;

        let sxx = 0;
        let syy = 0;
        let sxy = 0;
        for (let c = 0; c < 4; c++) {
          const gx =
            (smooth[pTR + c] +
              2 * smooth[pMR + c] +
              smooth[pBR + c] -
              (smooth[pTL + c] + 2 * smooth[pML + c] + smooth[pBL + c])) *
            0.25;
          const gy =
            (smooth[pBL + c] +
              2 * smooth[pBC + c] +
              smooth[pBR + c] -
              (smooth[pTL + c] + 2 * smooth[pTC + c] + smooth[pTR + c])) *
            0.25;
          const wc = chWeights[c];
          sxx += wc * gx * gx;
          syy += wc * gy * gy;
          sxy += wc * gx * gy;
        }

        const trace = sxx + syy;
        const diff = sxx - syy;
        const disc = Math.sqrt(diff * diff + 4 * sxy * sxy);
        const lambda = 0.5 * (trace + disc);
        const mag = Math.sqrt(Math.max(0, lambda));
        const pos = y * w + x;
        rawMag[pos] = mag;

        if (mag > 1e-4) {
          let vx: number;
          let vy: number;
          if (Math.abs(sxy) > 1e-6) {
            if (sxx >= syy) {
              vx = lambda - syy;
              vy = sxy;
            } else {
              vx = sxy;
              vy = lambda - sxx;
            }
          } else if (sxx >= syy) {
            vx = 1;
            vy = 0;
          } else {
            vx = 0;
            vy = 1;
          }
          const vLen = Math.hypot(vx, vy);
          if (vLen > 1e-6) {
            nx[pos] = Math.max(-127, Math.min(127, Math.round((vx / vLen) * 127)));
            ny[pos] = Math.max(-127, Math.min(127, Math.round((vy / vLen) * 127)));
          }
        }
      }
    }

    // 3) 16x16 block local contrast + global scale adaptive normalization
    const blockSize = 16;
    const gridW = Math.max(1, Math.ceil(w / blockSize));
    const gridH = Math.max(1, Math.ceil(h / blockSize));
    const blockMax = new Float32Array(gridW * gridH);

    for (let y = 0; y < h; y++) {
      const by = Math.min(gridH - 1, Math.floor(y / blockSize));
      const row = y * w;
      const bRow = by * gridW;
      for (let x = 0; x < w; x++) {
        const bx = Math.min(gridW - 1, Math.floor(x / blockSize));
        const m = rawMag[row + x];
        if (m > blockMax[bRow + bx]) blockMax[bRow + bx] = m;
      }
    }

    const sortedBlocks = Array.from(blockMax).sort((a, b) => a - b);
    const p90Idx = Math.min(
      sortedBlocks.length - 1,
      Math.floor(sortedBlocks.length * 0.9),
    );
    const gGlobal = sortedBlocks[p90Idx] ?? 0;

    for (let y = 0; y < h; y++) {
      const fy = (y + 0.5) / blockSize - 0.5;
      const by0 = Math.max(0, Math.min(gridH - 1, Math.floor(fy)));
      const by1 = Math.max(0, Math.min(gridH - 1, by0 + 1));
      const ty = Math.max(0, Math.min(1, fy - by0));
      const row = y * w;

      for (let x = 0; x < w; x++) {
        const fx = (x + 0.5) / blockSize - 0.5;
        const bx0 = Math.max(0, Math.min(gridW - 1, Math.floor(fx)));
        const bx1 = Math.max(0, Math.min(gridW - 1, bx0 + 1));
        const tx = Math.max(0, Math.min(1, fx - bx0));

        const v00 = blockMax[by0 * gridW + bx0];
        const v10 = blockMax[by0 * gridW + bx1];
        const v01 = blockMax[by1 * gridW + bx0];
        const v11 = blockMax[by1 * gridW + bx1];
        const gLocal =
          (v00 * (1 - tx) + v10 * tx) * (1 - ty) +
          (v01 * (1 - tx) + v11 * tx) * ty;

        const pos = row + x;
        const g = rawMag[pos];
        const gEff = Math.max(0, g - 2.5);
        const denom = gEff + 0.35 * gLocal + 0.15 * gGlobal + 4.0;
        const s = denom > 0 ? gEff / denom : 0;
        edgeStrength[pos] = Math.max(0, Math.min(255, Math.round(255 * s)));

        // 4) 1px Non-Maximum Ridge detection along gradient normal
        if (g > 2.5) {
          const ox = Math.round(nx[pos] / 127);
          const oy = Math.round(ny[pos] / 127);
          if (ox !== 0 || oy !== 0) {
            const px1 = x + ox;
            const py1 = y + oy;
            const px2 = x - ox;
            const py2 = y - oy;
            const g1 =
              px1 >= 0 && px1 < w && py1 >= 0 && py1 < h
                ? rawMag[py1 * w + px1]
                : 0;
            const g2 =
              px2 >= 0 && px2 < w && py2 >= 0 && py2 < h
                ? rawMag[py2 * w + px2]
                : 0;
            if (g >= g1 && g >= g2) ridge[pos] = 255;
            else if (g >= g1 || g >= g2) ridge[pos] = 128;
          }
        }
      }
    }
  }

  return {
    width: w,
    height: h,
    edgeStrength,
    ridge,
    nx,
    ny,
    distBuf: new Float32Array(total),
    prevBuf: new Int32Array(total),
    stampBuf: new Uint32Array(total),
    currentStamp: 1,
    heapNodes: new Int32Array(4096),
    heapCosts: new Float32Array(4096),
  };
}

/**
 * Snaps a cursor coordinate onto the strongest nearby edge ridge within `searchRadiusPx`.
 */
export function snapPointToMagneticEdge(
  edgeMap: MagneticEdgeMap,
  x: number,
  y: number,
  searchRadiusPx: number,
  edgeSensitivity: number,
): { x: number; y: number; snapped: boolean } {
  const { width, height, edgeStrength, ridge } = edgeMap;
  const clampedX = Math.max(0, Math.min(width, x));
  const clampedY = Math.max(0, Math.min(height, y));
  if (width <= 1 || height <= 1) {
    return { x: clampedX, y: clampedY, snapped: false };
  }

  const r = Math.max(2, Math.min(48, Math.round(searchRadiusPx)));
  const sens = Math.max(10, Math.min(100, edgeSensitivity)) / 100;
  const gamma = 1.65 - 1.15 * sens;

  const cx = Math.max(0, Math.min(width - 1, Math.floor(clampedX)));
  const cy = Math.max(0, Math.min(height - 1, Math.floor(clampedY)));
  const minX = Math.max(0, cx - r);
  const maxX = Math.min(width - 1, cx + r);
  const minY = Math.max(0, cy - r);
  const maxY = Math.min(height - 1, cy + r);

  let bestScore = -1;
  let bestX = cx;
  let bestY = cy;
  let bestStrength = 0;

  for (let py = minY; py <= maxY; py++) {
    const dy = py - cy;
    const row = py * width;
    for (let px = minX; px <= maxX; px++) {
      const dx = px - cx;
      const d = Math.hypot(dx, dy);
      if (d > r) continue;
      const pos = row + px;
      const str = edgeStrength[pos];
      if (str < 18) continue;

      const sAdj = Math.pow(str / 255, gamma);
      const ridgeBonus = 1 + 0.25 * (ridge[pos] / 255);
      const score = sAdj * ridgeBonus * (1 - 0.42 * (d / (r + 1)));
      if (score > bestScore) {
        bestScore = score;
        bestX = px;
        bestY = py;
        bestStrength = str;
      }
    }
  }

  if (bestStrength >= 18) {
    return { x: bestX + 0.5, y: bestY + 0.5, snapped: true };
  }
  return { x: clampedX, y: clampedY, snapped: false };
}

/**
 * Computes a minimum-cost Live-Wire path along local edges from `startPt` to `endPt`
 * inside a bounded corridor using reusable O(1)-reset Dijkstra buffers.
 */
export function computeMagneticLiveWire(
  edgeMap: MagneticEdgeMap,
  startPt: { x: number; y: number },
  endPt: { x: number; y: number },
  options: {
    searchRadiusPx: number;
    edgeSensitivity: number;
  },
): Array<{ x: number; y: number }> {
  const { width, height, edgeStrength, ridge, nx, ny } = edgeMap;
  if (width <= 1 || height <= 1) {
    return [startPt, endPt];
  }

  const sx = Math.max(0, Math.min(width - 1, Math.floor(startPt.x)));
  const sy = Math.max(0, Math.min(height - 1, Math.floor(startPt.y)));
  const ex = Math.max(0, Math.min(width - 1, Math.floor(endPt.x)));
  const ey = Math.max(0, Math.min(height - 1, Math.floor(endPt.y)));

  if (sx === ex && sy === ey) {
    return [startPt, endPt];
  }

  const segDx = ex - sx;
  const segDy = ey - sy;
  const span = Math.hypot(segDx, segDy);
  const corridorHalf = Math.max(20, Math.round(options.searchRadiusPx * 2.0));
  const stride = span > 320 ? Math.min(4, Math.ceil(span / 240)) : 1;

  const minX = Math.max(0, Math.min(sx, ex) - corridorHalf);
  const maxX = Math.min(width - 1, Math.max(sx, ex) + corridorHalf);
  const minY = Math.max(0, Math.min(sy, ey) - corridorHalf);
  const maxY = Math.min(height - 1, Math.max(sy, ey) + corridorHalf);

  const sens = Math.max(10, Math.min(100, options.edgeSensitivity)) / 100;
  const gamma = 1.65 - 1.15 * sens;
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    lut[i] = Math.pow(i / 255, gamma);
  }

  // O(1) stamp reset
  let stamp = edgeMap.currentStamp + 1;
  if (stamp >= 0xfffffff0) {
    edgeMap.stampBuf.fill(0);
    stamp = 1;
  }
  edgeMap.currentStamp = stamp;

  const { distBuf, prevBuf, stampBuf } = edgeMap;
  const startPos = sy * width + sx;
  const endPos = ey * width + ex;

  stampBuf[startPos] = stamp;
  distBuf[startPos] = 0;
  prevBuf[startPos] = -1;

  let heapNodes = edgeMap.heapNodes;
  let heapCosts = edgeMap.heapCosts;
  let heapSize = 0;

  const pushHeap = (node: number, cost: number) => {
    if (heapSize >= heapNodes.length) {
      const nextCap = heapNodes.length * 2;
      const nextNodes = new Int32Array(nextCap);
      const nextCosts = new Float32Array(nextCap);
      nextNodes.set(heapNodes);
      nextCosts.set(heapCosts);
      heapNodes = nextNodes;
      heapCosts = nextCosts;
      edgeMap.heapNodes = nextNodes;
      edgeMap.heapCosts = nextCosts;
    }
    let idx = heapSize++;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (heapCosts[parent] <= cost) break;
      heapNodes[idx] = heapNodes[parent];
      heapCosts[idx] = heapCosts[parent];
      idx = parent;
    }
    heapNodes[idx] = node;
    heapCosts[idx] = cost;
  };

  const popHeap = (): { node: number; cost: number } => {
    const topNode = heapNodes[0];
    const topCost = heapCosts[0];
    const lastIdx = --heapSize;
    if (lastIdx > 0) {
      const moveNode = heapNodes[lastIdx];
      const moveCost = heapCosts[lastIdx];
      let idx = 0;
      const half = lastIdx >> 1;
      while (idx < half) {
        let child = (idx << 1) + 1;
        const right = child + 1;
        if (right < lastIdx && heapCosts[right] < heapCosts[child]) {
          child = right;
        }
        if (moveCost <= heapCosts[child]) break;
        heapNodes[idx] = heapNodes[child];
        heapCosts[idx] = heapCosts[child];
        idx = child;
      }
      heapNodes[idx] = moveNode;
      heapCosts[idx] = moveCost;
    }
    return { node: topNode, cost: topCost };
  };

  const segLenSq = segDx * segDx + segDy * segDy;
  const maxPerpDist = corridorHalf + stride;

  const inCorridor = (px: number, py: number): boolean => {
    if (px < minX || px > maxX || py < minY || py > maxY) return false;
    if (segLenSq <= 0) return true;
    const t = Math.max(
      0,
      Math.min(1, ((px - sx) * segDx + (py - sy) * segDy) / segLenSq),
    );
    const projX = sx + t * segDx;
    const projY = sy + t * segDy;
    return Math.hypot(px - projX, py - projY) <= maxPerpDist;
  };

  pushHeap(startPos, 0);
  const dirs: ReadonlyArray<readonly [number, number, number]> = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 1],
    [0, -1, 1],
    [1, 1, Math.SQRT2],
    [1, -1, Math.SQRT2],
    [-1, 1, Math.SQRT2],
    [-1, -1, Math.SQRT2],
  ];

  let found = false;
  const maxExpanded = 25000;
  let expanded = 0;

  while (heapSize > 0 && expanded < maxExpanded) {
    const { node: curPos, cost: curDist } = popHeap();
    if (curDist > distBuf[curPos] + 1e-6) continue;
    if (curPos === endPos) {
      found = true;
      break;
    }
    expanded++;

    const cx = curPos % width;
    const cy = (curPos - cx) / width;

    const relaxNeighbor = (qx: number, qy: number, stepLen: number) => {
      if (qx < 0 || qx >= width || qy < 0 || qy >= height) return;
      if (!inCorridor(qx, qy)) return;

      const qPos = qy * width + qx;
      const sAdj = lut[edgeStrength[qPos]];
      const rNorm = ridge[qPos] / 255;

      const dx = qx - cx;
      const dy = qy - cy;
      const dLen = Math.hypot(dx, dy) || 1;
      const dotNormal = Math.abs(
        (dx / dLen) * (nx[qPos] / 127) + (dy / dLen) * (ny[qPos] / 127),
      );

      const linkWeight =
        0.04 +
        0.62 * (1 - sAdj) +
        0.22 * (1 - rNorm * sAdj) +
        0.16 * sAdj * dotNormal;
      const nextDist = curDist + stepLen * linkWeight;

      if (stampBuf[qPos] !== stamp || nextDist < distBuf[qPos]) {
        stampBuf[qPos] = stamp;
        distBuf[qPos] = nextDist;
        prevBuf[qPos] = curPos;
        pushHeap(qPos, nextDist);
      }
    };

    for (let i = 0; i < 8; i++) {
      const [ox, oy, baseLen] = dirs[i];
      relaxNeighbor(cx + ox * stride, cy + oy * stride, baseLen * stride);
    }

    // Ensure exact endpoint reachability when stride > 1
    if (
      stride > 1 &&
      Math.abs(ex - cx) <= stride &&
      Math.abs(ey - cy) <= stride &&
      curPos !== endPos
    ) {
      relaxNeighbor(ex, ey, Math.hypot(ex - cx, ey - cy));
    }
  }

  if (!found) {
    return [startPt, endPt];
  }

  const rev: Array<{ x: number; y: number }> = [];
  let trace = endPos;
  const maxTrace = width * height;
  let guard = 0;
  while (trace !== -1 && guard < maxTrace) {
    const px = trace % width;
    const py = (trace - px) / width;
    rev.push({ x: px + 0.5, y: py + 0.5 });
    if (trace === startPos) break;
    trace = prevBuf[trace];
    guard++;
  }

  if (rev.length < 2) {
    return [startPt, endPt];
  }

  rev.reverse();
  rev[0] = { x: startPt.x, y: startPt.y };
  rev[rev.length - 1] = { x: endPt.x, y: endPt.y };
  return rev;
}

/**
 * Computes pixel bounds and default radius for the manual cutout brush.
 */
export function computeBrushRadiusBounds(
  imgWidth: number,
  imgHeight: number,
): { min: number; max: number; initial: number } {
  const maxDim = Math.max(imgWidth, imgHeight, 64);
  const min = 1;
  const max = Math.max(24, Math.min(200, Math.round(maxDim * 0.2)));
  const initial = Math.max(2, Math.min(max, Math.round(maxDim * 0.04)));
  return { min, max, initial };
}

/**
 * Steps brush radius in pixels with symmetric adaptive step sizes across bands.
 */
export function stepBrushRadiusPx(
  current: number,
  direction: -1 | 1,
  coarse: boolean,
  min: number,
  max: number,
): number {
  const clamped = Math.max(min, Math.min(max, Math.round(current)));
  const ref = direction > 0 ? clamped : clamped - 1;
  const baseStep = ref < 10 ? 1 : ref < 30 ? 2 : ref < 80 ? 5 : 10;
  const delta = (coarse ? baseStep * 3 : baseStep) * direction;
  return Math.max(min, Math.min(max, clamped + delta));
}

/**
 * Matches US ANSI and Japanese JIS bracket shortcuts for brush / capture radius stepping.
 */
export function matchBrushSizeShortcut(
  key: string,
  shiftKey: boolean,
): { direction: -1 | 1; coarse: boolean } | null {
  if (key === '[' || key === '「' || key === '［') {
    return { direction: -1, coarse: shiftKey };
  }
  if (key === '{' || key === '｛') {
    return { direction: -1, coarse: true };
  }
  if (key === ']' || key === '」' || key === '］') {
    return { direction: 1, coarse: shiftKey };
  }
  if (key === '}' || key === '｝') {
    return { direction: 1, coarse: true };
  }
  return null;
}

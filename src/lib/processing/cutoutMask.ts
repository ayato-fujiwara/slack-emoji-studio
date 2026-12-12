import type { CutoutMaskData } from '../../types/emoji';

export type MaskActionMode = 'erase' | 'keep' | 'isolate';

export type CutoutToolId =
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
  if (snapshot.aiAlpha && mask.aiAlpha) {
    if (snapshot.aiAlpha !== mask.aiAlpha) {
      mask.aiAlpha.set(snapshot.aiAlpha);
    }
  } else {
    mask.aiAlpha = snapshot.aiAlpha ? new Uint8Array(snapshot.aiAlpha) : null;
  }
  mask.manualKeep.set(snapshot.manualKeep);
  mask.manualErase.set(snapshot.manualErase);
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

import type { BgRemoveMode } from '../../types/emoji';

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export function hexToRgb(hex: string): RgbColor {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return { r: 255, g: 255, b: 255 };
  return {
    r: (num >> 16) & 0xff,
    g: (num >> 8) & 0xff,
    b: num & 0xff,
  };
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * Detects the dominant opaque corner color to assist with 1-click background removal.
 */
export function detectDominantCornerColor(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): RgbColor | null {
  const corners = [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
  ];
  const opaque: RgbColor[] = [];
  for (const [x, y] of corners) {
    const idx = (y * width + x) * 4;
    if (rgba[idx + 3] > 200) {
      opaque.push({ r: rgba[idx], g: rgba[idx + 1], b: rgba[idx + 2] });
    }
  }
  if (opaque.length === 0) return null;
  const sum = opaque.reduce(
    (acc, c) => ({ r: acc.r + c.r, g: acc.g + c.g, b: acc.b + c.b }),
    { r: 0, g: 0, b: 0 },
  );
  return {
    r: Math.round(sum.r / opaque.length),
    g: Math.round(sum.g / opaque.length),
    b: Math.round(sum.b / opaque.length),
  };
}

/**
 * Removes background pixels in-place from an RGBA buffer.
 * - `flood-corners`: BFS flood-fill starting from outer border pixels, preserving interior art.
 * - `color-key`: Removes all pixels across the canvas matching `targetRgb`.
 */
export function removeBackgroundRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: {
    mode: BgRemoveMode;
    targetRgb: RgbColor;
    tolerance: number;
    edgeCleanup: boolean;
  },
): void {
  const { mode, targetRgb, tolerance, edgeCleanup } = options;
  if (mode === 'none') return;

  // Max Euclidean distance in RGB space is ~441.67
  const maxDist = Math.max(4, tolerance * 4.42);
  const maxDistSq = maxDist * maxDist;

  const distSqToTarget = (idx: number, ref: RgbColor) => {
    const dr = rgba[idx] - ref.r;
    const dg = rgba[idx + 1] - ref.g;
    const db = rgba[idx + 2] - ref.b;
    return dr * dr + dg * dg + db * db;
  };

  if (mode === 'color-key') {
    for (let i = 0; i < width * height; i++) {
      const idx = i * 4;
      if (rgba[idx + 3] === 0) continue;
      if (distSqToTarget(idx, targetRgb) <= maxDistSq) {
        rgba[idx] = 0;
        rgba[idx + 1] = 0;
        rgba[idx + 2] = 0;
        rgba[idx + 3] = 0;
      }
    }
    return;
  }

  // Flood-fill from all border pixels matching targetRgb (or opaque corner seed)
  const visited = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;

  const tryEnqueue = (x: number, y: number) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const pos = y * width + x;
    if (visited[pos]) return;
    const idx = pos * 4;
    if (rgba[idx + 3] === 0 || distSqToTarget(idx, targetRgb) <= maxDistSq) {
      visited[pos] = 1;
      queue[tail++] = pos;
    }
  };

  for (let x = 0; x < width; x++) {
    tryEnqueue(x, 0);
    tryEnqueue(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    tryEnqueue(0, y);
    tryEnqueue(width - 1, y);
  }

  while (head < tail) {
    const pos = queue[head++];
    const idx = pos * 4;
    rgba[idx] = 0;
    rgba[idx + 1] = 0;
    rgba[idx + 2] = 0;
    rgba[idx + 3] = 0;

    const x = pos % width;
    const y = (pos - x) / width;

    if (x > 0) tryEnqueue(x - 1, y);
    if (x < width - 1) tryEnqueue(x + 1, y);
    if (y > 0) tryEnqueue(x, y - 1);
    if (y < height - 1) tryEnqueue(x, y + 1);
  }

  if (edgeCleanup) {
    // Softly fade 1px fringe pixels directly adjacent to removed pixels that still lean toward targetRgb
    const softDistSq = maxDistSq * 2.2;
    const toFade: number[] = [];
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const pos = y * width + x;
        if (visited[pos]) continue;
        const idx = pos * 4;
        if (rgba[idx + 3] === 0) continue;
        const hasRemovedNeighbor =
          visited[pos - 1] ||
          visited[pos + 1] ||
          visited[pos - width] ||
          visited[pos + width];
        if (!hasRemovedNeighbor) continue;
        const d2 = distSqToTarget(idx, targetRgb);
        if (d2 <= softDistSq) {
          toFade.push(pos);
        }
      }
    }
    for (const pos of toFade) {
      const idx = pos * 4;
      const d = Math.sqrt(distSqToTarget(idx, targetRgb));
      const ratio = Math.min(1, Math.max(0, (d - maxDist * 0.8) / (maxDist * 0.7)));
      rgba[idx + 3] = Math.round(rgba[idx + 3] * ratio);
    }
  }
}

export function applyBackgroundRemovalCanvas(
  source: HTMLCanvasElement,
  options: {
    mode: BgRemoveMode;
    bgColorHex: string;
    tolerance: number;
    edgeCleanup: boolean;
  },
): HTMLCanvasElement {
  if (options.mode === 'none') return source;

  const out = document.createElement('canvas');
  out.width = source.width;
  out.height = source.height;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) return source;
  ctx.drawImage(source, 0, 0);

  const imgData = ctx.getImageData(0, 0, out.width, out.height);
  removeBackgroundRgba(imgData.data, out.width, out.height, {
    mode: options.mode,
    targetRgb: hexToRgb(options.bgColorHex),
    tolerance: options.tolerance,
    edgeCleanup: options.edgeCleanup,
  });
  ctx.putImageData(imgData, 0, 0);
  return out;
}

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

  const totalPixels = width * height;
  const removed = new Uint8Array(totalPixels);
  for (let i = 0; i < totalPixels; i++) {
    if (rgba[i * 4 + 3] === 0) {
      removed[i] = 1;
    }
  }

  if (mode === 'color-key') {
    for (let i = 0; i < totalPixels; i++) {
      if (removed[i]) continue;
      const idx = i * 4;
      if (distSqToTarget(idx, targetRgb) <= maxDistSq) {
        rgba[idx] = 0;
        rgba[idx + 1] = 0;
        rgba[idx + 2] = 0;
        rgba[idx + 3] = 0;
        removed[i] = 1;
      }
    }
  } else {
    // Flood-fill from all border pixels matching targetRgb (or already transparent)
    const queue = new Int32Array(totalPixels);
    let head = 0;
    let tail = 0;

    // Seed transparent pixels on borders too so flood enters contiguous target regions
    const borderVisited = new Uint8Array(totalPixels);
    const tryFloodNeighbor = (x: number, y: number) => {
      if (x < 0 || x >= width || y < 0 || y >= height) return;
      const pos = y * width + x;
      if (borderVisited[pos]) return;
      const idx = pos * 4;
      if (rgba[idx + 3] === 0 || distSqToTarget(idx, targetRgb) <= maxDistSq) {
        borderVisited[pos] = 1;
        removed[pos] = 1;
        queue[tail++] = pos;
      }
    };

    for (let x = 0; x < width; x++) {
      tryFloodNeighbor(x, 0);
      tryFloodNeighbor(x, height - 1);
    }
    for (let y = 1; y < height - 1; y++) {
      tryFloodNeighbor(0, y);
      tryFloodNeighbor(width - 1, y);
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

      if (x > 0) tryFloodNeighbor(x - 1, y);
      if (x < width - 1) tryFloodNeighbor(x + 1, y);
      if (y > 0) tryFloodNeighbor(x, y - 1);
      if (y < height - 1) tryFloodNeighbor(x, y + 1);
    }
  }

  if (edgeCleanup) {
    // Softly fade 1px fringe pixels adjacent to removed pixels AND decontaminate RGB
    // so downstream GIF 1-bit alpha binarization does not resurrect background halos.
    const softDist = Math.max(maxDist * 1.85, maxDist + 42);
    const softDistSq = softDist * softDist;
    const isFringe = new Uint8Array(totalPixels);
    const fringeList: number[] = [];

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const pos = y * width + x;
        if (removed[pos]) continue;
        const idx = pos * 4;
        if (rgba[idx + 3] === 0) continue;

        let hasRemovedNeighbor = false;
        for (let dy = -1; dy <= 1 && !hasRemovedNeighbor; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = x + dx;
            if (nx < 0 || nx >= width) continue;
            if (removed[ny * width + nx]) {
              hasRemovedNeighbor = true;
              break;
            }
          }
        }
        if (!hasRemovedNeighbor) continue;

        if (distSqToTarget(idx, targetRgb) <= softDistSq) {
          isFringe[pos] = 1;
          fringeList.push(pos);
        }
      }
    }

    for (const pos of fringeList) {
      const idx = pos * 4;
      const d = Math.sqrt(distSqToTarget(idx, targetRgb));
      const ratio = Math.min(
        1,
        Math.max(0, (d - maxDist) / Math.max(1, softDist - maxDist)),
      );
      const newAlpha = Math.round(rgba[idx + 3] * ratio);
      if (newAlpha < 8) {
        rgba[idx] = 0;
        rgba[idx + 1] = 0;
        rgba[idx + 2] = 0;
        rgba[idx + 3] = 0;
        continue;
      }

      const x = pos % width;
      const y = (pos - x) / width;
      let sumW = 0;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;

      for (let dy = -2; dy <= 2; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -2; dx <= 2; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const nPos = ny * width + nx;
          if (removed[nPos] || isFringe[nPos]) continue;
          const nIdx = nPos * 4;
          if (rgba[nIdx + 3] < 180) continue;
          const w = 1 / (dx * dx + dy * dy);
          sumW += w;
          sumR += rgba[nIdx] * w;
          sumG += rgba[nIdx + 1] * w;
          sumB += rgba[nIdx + 2] * w;
        }
      }

      if (sumW > 0) {
        rgba[idx] = Math.max(0, Math.min(255, Math.round(sumR / sumW)));
        rgba[idx + 1] = Math.max(0, Math.min(255, Math.round(sumG / sumW)));
        rgba[idx + 2] = Math.max(0, Math.min(255, Math.round(sumB / sumW)));
      } else {
        // Analytical un-matting fallback for isolated 1px foreground strokes
        const estA = Math.max(0.2, ratio);
        const unmatte = (obs: number, bg: number) =>
          Math.max(0, Math.min(255, Math.round((obs - (1 - estA) * bg) / estA)));
        rgba[idx] = unmatte(rgba[idx], targetRgb.r);
        rgba[idx + 1] = unmatte(rgba[idx + 1], targetRgb.g);
        rgba[idx + 2] = unmatte(rgba[idx + 2], targetRgb.b);
      }
      rgba[idx + 3] = newAlpha;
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

import type { CropRect } from '../../types/emoji';
import { clampCropRect, createFullCropRect } from './crop';

// Use box averages so saliency doesn't depend on the browser's canvas resampler.
function thumbnail(rgba: Uint8ClampedArray, width: number, height: number) {
  const step = Math.ceil(Math.max(width, height) / 128);
  const w = Math.ceil(width / step);
  const h = Math.ceil(height / step);
  if (step === 1) return { data: rgba, w, h, step };
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const right = Math.min(x + step, width);
      const bottom = Math.min(y + step, height);
      const count = (right - x) * (bottom - y);
      let r = 0, g = 0, b = 0;
      for (let row = y; row < bottom; row++) {
        for (let col = x; col < right; col++) {
          const i = 4 * (row * width + col);
          r += rgba[i];
          g += rgba[i + 1];
          b += rgba[i + 2];
        }
      }
      const index = 4 * ((y / step) * w + x / step);
      data[index] = r / count;
      data[index + 1] = g / count;
      data[index + 2] = b / count;
    }
  }
  return { data, w, h, step };
}

// Estimate the cost of reaching the background from each pixel. Gradual changes
// in sky, water or lighting are cheap to cross, sharp outlines are expensive.
function backgroundDistance(data: Uint8ClampedArray, w: number, h: number) {
  const distance = new Float32Array(w * h);
  const cost = (i: number, j: number) => {
    const r = data[i * 4] - data[j * 4];
    const g = data[i * 4 + 1] - data[j * 4 + 1];
    const b = data[i * 4 + 2] - data[j * 4 + 2];
    return Math.max(0, Math.sqrt(r * r + g * g + b * b) - 16);
  };

  // On plain backdrops a subject may extend to the edge. Only seed border
  // pixels matching the backdrop when at least three corners agree.
  const corners = [0, w - 1, w * (h - 1), w * h - 1];
  const backdrop = corners.find(i => corners.filter(j => cost(i, j) === 0).length >= 3);
  distance.fill(Infinity);
  for (let i = 0; i < distance.length; i++) {
    if (i < w || i >= w * (h - 1) || i % w === 0 || i % w === w - 1) {
      distance[i] = backdrop === undefined ? 0 : cost(i, backdrop);
    }
  }

  // Two forward/backward pairs approximate the shortest paths without a heap.
  for (const step of [1, -1, 1, -1]) {
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = step === 1 ? y * w + x : w * h - 1 - (y * w + x);
        distance[i] = Math.min(
          distance[i],
          distance[i - step] + cost(i, i - step),
          distance[i - step * w] + cost(i, i - step * w),
        );
      }
    }
  }
  return { distance, hasBackdrop: backdrop !== undefined };
}

// Use the largest connected region as the anchor. Include nearby fragments
// (e.g. a fin separated by a shadow), but ignore isolated highlights.
export function findSubjectCrop(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): CropRect {
  const full = createFullCropRect(width, height);
  const { data, w, h, step } = thumbnail(rgba, width, height);
  if (w < 3 || h < 3) return full;
  const { distance, hasBackdrop } = backgroundDistance(data, w, h);
  const queue = new Int32Array(w * h);
  const regions: {
    left: number; top: number; right: number; bottom: number; area: number;
  }[] = [];
  let count = 0;
  function visit(i: number) {
    if (distance[i] < 18) return;
    distance[i] = 0;
    queue[count++] = i;
  }

  for (let i = 0; i < distance.length; i++) {
    count = 0;
    visit(i);
    if (!count) continue;
    let left = w, top = h, right = 0, bottom = 0;
    for (let head = 0; head < count; head++) {
      const p = queue[head];
      const x = p % w;
      const y = Math.floor(p / w);
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x + 1);
      bottom = Math.max(bottom, y + 1);
      if (x > 0) visit(p - 1);
      if (x < w - 1) visit(p + 1);
      if (y > 0) visit(p - w);
      if (y < h - 1) visit(p + w);
    }
    if (count >= w * h * 0.002) {
      regions.push({ left, top, right, bottom, area: count });
    }
  }

  regions.sort((a, b) => b.area - a.area);
  const main = regions[0];
  if (!main || main.area < w * h * 0.01 || main.area > w * h * 0.85) return full;
  let { left, top, right, bottom } = main;
  const pad = Math.max(2, Math.max(right - left, bottom - top) * 0.12);
  for (const region of regions.slice(1)) {
    if (region.area < main.area * 0.15) break;
    if (region.left > main.right + pad || region.right < main.left - pad ||
        region.top > main.bottom + pad || region.bottom < main.top - pad) continue;
    left = Math.min(left, region.left);
    top = Math.min(top, region.top);
    right = Math.max(right, region.right);
    bottom = Math.max(bottom, region.bottom);
  }

  // On a varied background, a lone patch in one corner can be just a limb
  // or a gap in the scenery. Preserve the full image when this is ambiguous.
  const inCorner = (left <= pad || right + pad >= w) && (top <= pad || bottom + pad >= h);
  if (!hasBackdrop && inCorner && right - left < w / 2 && bottom - top < h / 2) return full;

  const x = Math.max(0, Math.floor((left - pad) * step));
  const y = Math.max(0, Math.floor((top - pad) * step));
  return clampCropRect({
    x, y,
    width: Math.min(width, Math.ceil((right + pad) * step)) - x,
    height: Math.min(height, Math.ceil((bottom + pad) * step)) - y,
  }, width, height);
}

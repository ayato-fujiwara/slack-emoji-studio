import { describe, expect, it } from 'vitest';
import {
  computeAlphaBBox,
  computeMinEnclosingCircle,
  countBorderClipPixels,
  extractBoundaryPoints,
} from '../lib/processing/geometry';
import { removeBackgroundRgba } from '../lib/processing/backgroundRemove';

function makeRgba(w: number, h: number): Uint8ClampedArray {
  return new Uint8ClampedArray(w * h * 4);
}

function setPixel(
  rgba: Uint8ClampedArray,
  w: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  a: number,
) {
  const i = (y * w + x) * 4;
  rgba[i] = r;
  rgba[i + 1] = g;
  rgba[i + 2] = b;
  rgba[i + 3] = a;
}

describe('geometry & background removal', () => {
  it('computes exact alpha bounding box ignoring transparent margins', () => {
    const rgba = makeRgba(10, 10);
    setPixel(rgba, 10, 2, 3, 10, 20, 30, 255);
    setPixel(rgba, 10, 6, 7, 10, 20, 30, 200);

    const bbox = computeAlphaBBox(rgba, 10, 10, 8);
    expect(bbox.isEmpty).toBe(false);
    expect(bbox.minX).toBe(2);
    expect(bbox.maxX).toBe(6);
    expect(bbox.minY).toBe(3);
    expect(bbox.maxY).toBe(7);
    expect(bbox.width).toBe(5);
    expect(bbox.height).toBe(5);
    expect(bbox.cx).toBe(4.5);
    expect(bbox.cy).toBe(5.5);
  });

  it('computes enclosing circle covering asymmetric C-shape without outside points', () => {
    const rgba = makeRgba(32, 32);
    // Draw a curved C-shape inside 32x32
    for (let y = 4; y <= 26; y++) {
      for (let x = 6; x <= 24; x++) {
        if (x < 12 || y < 9 || y > 21) {
          setPixel(rgba, 32, x, y, 50, 100, 150, 255);
        }
      }
    }

    const bbox = computeAlphaBBox(rgba, 32, 32, 8);
    const boundary = extractBoundaryPoints(rgba, 32, 32, 8);
    const mec = computeMinEnclosingCircle(
      boundary,
      { x: bbox.cx, y: bbox.cy },
      Math.max(bbox.width, bbox.height),
    );

    expect(boundary.length).toBeGreaterThan(20);
    // Every boundary point must lie inside (or within 0.05px of) mec.radius
    for (const p of boundary) {
      const dist = Math.hypot(p.x - mec.cx, p.y - mec.cy);
      expect(dist).toBeLessThanOrEqual(mec.radius + 0.05);
    }
  });

  it('detects border clip pixels accurately', () => {
    const clean = makeRgba(16, 16);
    setPixel(clean, 16, 8, 8, 255, 0, 0, 255);
    expect(countBorderClipPixels(clean, 16, 16, 1)).toBe(0);

    setPixel(clean, 16, 0, 8, 255, 0, 0, 255);
    setPixel(clean, 16, 15, 15, 255, 0, 0, 128);
    expect(countBorderClipPixels(clean, 16, 16, 1)).toBe(2);
  });

  it('flood-corners background removal removes exterior white without eating enclosed white belly', () => {
    const w = 9;
    const h = 9;
    const rgba = makeRgba(w, h);

    // Fill entire canvas white
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        setPixel(rgba, w, x, y, 255, 255, 255, 255);
      }
    }
    // Draw closed black outline ring from (2,2)..(6,6), keeping center (3..5, 3..5) white!
    for (let y = 2; y <= 6; y++) {
      for (let x = 2; x <= 6; x++) {
        if (x === 2 || x === 6 || y === 2 || y === 6) {
          setPixel(rgba, w, x, y, 20, 20, 20, 255);
        }
      }
    }

    removeBackgroundRgba(rgba, w, h, {
      mode: 'flood-corners',
      targetRgb: { r: 255, g: 255, b: 255 },
      tolerance: 15,
      edgeCleanup: false,
    });

    // Corner (0,0) must be transparent
    expect(rgba[3]).toBe(0);
    // Outline pixel (2,2) must stay opaque
    expect(rgba[(2 * w + 2) * 4 + 3]).toBe(255);
    // Enclosed interior white pixel (4,4) must remain opaque!
    expect(rgba[(4 * w + 4) * 4 + 3]).toBe(255);
  });
});

import { describe, expect, it } from 'vitest';
import { createFullCropRect } from '../lib/processing/crop';
import { findSubjectCrop } from '../lib/processing/subjectCrop';

function scene(width: number, height: number) {
  const pixels = new Uint8ClampedArray(width * height * 4).fill(255);
  function paint(x: number, y: number, w: number, h: number) {
    for (let row = y; row < y + h; row++) {
      for (let col = x; col < x + w; col++) {
        pixels.set([190, 40, 25, 255], (row * width + col) * 4);
      }
    }
  }
  return { pixels, paint, crop: () => findSubjectCrop(pixels, width, height) };
}

describe('subject-aware initial crop', () => {
  it('frames a wide off-centre subject on a gradient and ignores a distant spot', () => {
    const { pixels, paint, crop } = scene(1024, 576);
    for (let y = 0; y < 576; y++) {
      for (let x = 0; x < 1024; x++) {
        const i = (y * 1024 + x) * 4;
        pixels[i] = 30;
        pixels[i + 1] = 180 - y / 5;
      }
    }
    paint(310, 150, 635, 268);
    paint(35, 85, 28, 10);
    const original = pixels.slice();
    const rect = crop();
    expect(rect.x).toBeGreaterThan(150);
    expect(rect.x).toBeLessThan(310);
    expect(rect.y).toBeLessThan(150);
    expect(rect.x + rect.width).toBeGreaterThan(945);
    expect(rect.y + rect.height).toBeGreaterThan(418);
    expect(rect.width).toBeGreaterThan(rect.height);
    expect(pixels.every((v, i) => v === original[i])).toBe(true);
  });

  it('keeps adjacent fragments and clips padding to the edge of a portrait', () => {
    const { paint, crop } = scene(83, 151);
    paint(0, 15, 24, 60);
    paint(6, 80, 14, 25);
    const rect = crop();
    expect(rect.x).toBe(0);
    expect(rect.width).toBeLessThan(50);
    expect(rect.height).toBeGreaterThan(rect.width);
    expect(rect.y).toBeLessThan(15);
    expect(rect.y + rect.height).toBeGreaterThan(105);
    expect(rect.y + rect.height).toBeLessThanOrEqual(151);
  });

  it('includes a subject at a corner even for partial sampling blocks', () => {
    const { paint, crop } = scene(321, 167);
    paint(249, 110, 72, 57);
    const rect = crop();
    expect(rect.x).toBeGreaterThan(200);
    expect(rect.y).toBeGreaterThan(80);
    expect(rect.x + rect.width).toBe(321);
    expect(rect.y + rect.height).toBe(167);
  });

  it('does not isolate a corner fragment against a varied background', () => {
    const { pixels, paint, crop } = scene(80, 120);
    for (let y = 0; y < 120; y++) {
      for (let x = 0; x < 80; x++) {
        pixels[4 * (y * 80 + x)] = x + y;
      }
    }
    paint(2, 81, 29, 36);
    expect(crop()).toEqual(createFullCropRect(80, 120));
  });

  it('uses the full frame when there is no clear subject', () => {
    const { paint, crop } = scene(128, 80);
    expect(crop()).toEqual(createFullCropRect(128, 80));
    paint(20, 22, 2, 2);
    expect(crop()).toEqual(createFullCropRect(128, 80));
    paint(1, 1, 126, 78);
    expect(crop()).toEqual(createFullCropRect(128, 80));
  });
});

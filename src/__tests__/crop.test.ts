import { describe, expect, it } from 'vitest';
import {
  clampCropRect,
  createFullCropRect,
  fitSquareCropRect,
  isFullImageCrop,
  marqueeCropRect,
  moveCropRect,
  resizeCropRect,
} from '../lib/processing/crop';

describe('source crop geometry engine', () => {
  it('recognizes full-image crop rectangles and null', () => {
    expect(isFullImageCrop(null, 800, 600)).toBe(true);
    expect(isFullImageCrop(createFullCropRect(800, 600), 800, 600)).toBe(true);
    expect(isFullImageCrop({ x: 10, y: 0, width: 790, height: 600 }, 800, 600)).toBe(
      false,
    );
  });

  it('clamps out-of-bounds rectangles and enforces minimum size safely', () => {
    const clamped = clampCropRect({ x: -30, y: 520, width: 4, height: 200 }, 800, 600);
    expect(clamped.width).toBe(16);
    expect(clamped.height).toBe(200);
    expect(clamped.x).toBe(0);
    expect(clamped.y).toBe(400);

    // Tiny image smaller than default 16px minSize
    const tiny = clampCropRect({ x: -5, y: -5, width: 100, height: 100 }, 10, 12);
    expect(tiny).toEqual({ x: 0, y: 0, width: 10, height: 12 });
  });

  it('fits a landscape selection into a centered 1:1 square inside bounds', () => {
    const sq = fitSquareCropRect({ x: 100, y: 50, width: 400, height: 200 }, 800, 600);
    expect(sq.width).toBe(200);
    expect(sq.height).toBe(200);
    expect(sq.x).toBe(200);
    expect(sq.y).toBe(50);
  });

  it('moves crop rectangle while clamping against image borders', () => {
    const start = { x: 100, y: 100, width: 200, height: 150 };
    expect(moveCropRect(start, -250, -30, 800, 600)).toEqual({
      x: 0,
      y: 70,
      width: 200,
      height: 150,
    });
    expect(moveCropRect(start, 900, 900, 800, 600)).toEqual({
      x: 600,
      y: 450,
      width: 200,
      height: 150,
    });
  });

  it('resizes free and 1:1 locked rectangles from corners and edges', () => {
    const start = { x: 100, y: 100, width: 300, height: 200 };

    const freeSe = resizeCropRect(start, 'se', -50, 40, 800, 600, 'free');
    expect(freeSe).toEqual({ x: 100, y: 100, width: 250, height: 240 });

    const lockedNw = resizeCropRect(start, 'nw', 60, 20, 800, 600, '1:1');
    expect(lockedNw.width).toBe(lockedNw.height);
    expect(lockedNw.x + lockedNw.width).toBe(400);
    expect(lockedNw.y + lockedNw.height).toBe(300);

    const lockedEast = resizeCropRect(
      { x: 200, y: 200, width: 160, height: 160 },
      'e',
      40,
      0,
      800,
      600,
      '1:1',
    );
    expect(lockedEast.width).toBe(200);
    expect(lockedEast.height).toBe(200);
    expect(lockedEast.x).toBe(200);
    expect(lockedEast.y).toBe(180);
  });

  it('creates marquee selections in any drag quadrant for free and 1:1 modes', () => {
    const revFree = marqueeCropRect(400, 350, 150, 120, 800, 600, 'free');
    expect(revFree).toEqual({ x: 150, y: 120, width: 250, height: 230 });

    const revSquare = marqueeCropRect(400, 350, 200, 260, 800, 600, '1:1');
    expect(revSquare.width).toBe(200);
    expect(revSquare.height).toBe(200);
    expect(revSquare.x).toBe(200);
    expect(revSquare.y).toBe(150);
  });
});

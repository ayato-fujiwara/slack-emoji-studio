import { describe, expect, it } from 'vitest';
import {
  computeFinalAlphaMask,
  createCutoutMask,
  hasOpaqueBackgroundRgba,
  paintBrushStrokeOnMask,
  snapshotManualLayers,
} from '../lib/processing/cutoutMask';

describe('non-destructive cutout mask & brush fine-tuning', () => {
  it('detects opaque backgrounds vs transparent images', () => {
    const opaque = new Uint8ClampedArray(16 * 16 * 4).fill(255);
    expect(hasOpaqueBackgroundRgba(opaque, 16, 16)).toBe(true);

    const transparent = new Uint8ClampedArray(16 * 16 * 4);
    expect(hasOpaqueBackgroundRgba(transparent, 16, 16)).toBe(false);
  });

  it('applies threshold, erode/dilate edge shift, and feather cleanly', () => {
    const w = 20;
    const h = 20;
    const aiAlpha = new Uint8Array(w * h);
    // Solid square in center (6..13, 6..13)
    for (let y = 6; y <= 13; y++) {
      for (let x = 6; x <= 13; x++) {
        aiAlpha[y * w + x] = 200;
      }
    }

    const mask = createCutoutMask(w, h, aiAlpha);

    // Base threshold 50 keeps alpha=200 pixels
    const base = computeFinalAlphaMask(mask, {
      threshold: 50,
      expandPx: 0,
      featherPx: 0,
    });
    expect(base[10 * w + 10]).toBe(255);
    expect(base[5 * w + 10]).toBe(0);

    // High threshold 90 removes alpha=200 pixels (since 200 < 0.9*255 - 24 = 205.5)
    const tight = computeFinalAlphaMask(mask, {
      threshold: 90,
      expandPx: 0,
      featherPx: 0,
    });
    expect(tight[10 * w + 10]).toBe(0);

    // Dilate +2 expands into y=4..5
    const dilated = computeFinalAlphaMask(mask, {
      threshold: 50,
      expandPx: 2,
      featherPx: 0,
    });
    expect(dilated[4 * w + 10]).toBe(255);

    // Erode -2 shrinks inward from y=6
    const eroded = computeFinalAlphaMask(mask, {
      threshold: 50,
      expandPx: -2,
      featherPx: 0,
    });
    expect(eroded[6 * w + 10]).toBe(0);
    expect(eroded[10 * w + 10]).toBe(255);

    // Feather produces smooth intermediate values at border
    const feathered = computeFinalAlphaMask(mask, {
      threshold: 50,
      expandPx: 0,
      featherPx: 2,
    });
    expect(feathered[6 * w + 10]).toBeGreaterThan(0);
    expect(feathered[6 * w + 10]).toBeLessThan(255);
  });

  it('supports manual keep/erase brush strokes and undo snapshots', () => {
    const w = 24;
    const h = 24;
    const aiAlpha = new Uint8Array(w * h); // AI erased everything
    const mask = createCutoutMask(w, h, aiAlpha);

    const snapBefore = snapshotManualLayers(mask);

    // Paint a keep stroke across y=12 from x=4 to x=20
    paintBrushStrokeOnMask(mask, 4, 12, 20, 12, {
      mode: 'keep',
      radiusPx: 3,
      hardness: 0.95,
    });

    const afterKeep = computeFinalAlphaMask(mask, {
      threshold: 50,
      expandPx: 0,
      featherPx: 0,
    });
    expect(afterKeep[12 * w + 4]).toBe(255);
    expect(afterKeep[12 * w + 12]).toBe(255);
    expect(afterKeep[12 * w + 20]).toBe(255);

    // Erase the middle around (12, 12)
    paintBrushStrokeOnMask(mask, 12, 12, 12, 12, {
      mode: 'erase',
      radiusPx: 3,
      hardness: 0.95,
    });

    const afterErase = computeFinalAlphaMask(mask, {
      threshold: 50,
      expandPx: 0,
      featherPx: 0,
    });
    expect(afterErase[12 * w + 12]).toBe(0);
    expect(afterErase[12 * w + 4]).toBe(255);

    // Undo snapshot remains untouched
    expect(snapBefore.manualKeep[12 * w + 4]).toBe(0);
  });
});

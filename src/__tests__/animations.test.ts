import { describe, expect, it } from 'vitest';
import { ANIMATION_PRESETS } from '../lib/animations/registry';
import { computeAnimationFrameState } from '../lib/animations/renderer';
import { computeMinEnclosingCircle, extractBoundaryPoints } from '../lib/processing/geometry';
import { computeUnionAlphaBBox } from '../lib/processing/preprocess';

describe('animation math & rotation direction', () => {
  it('bounds the point budget for fragmented masks and still encloses every opaque pixel', () => {
    const size = 64;
    const mask = new Uint8ClampedArray(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = y % 2; x < size; x += 2) mask[4 * (size * y + x) + 3] = 255;
    }
    const points = extractBoundaryPoints(mask, size, size);
    expect(points.length).toBeLessThanOrEqual(2 * size);
    const { cx, cy, radius } = computeMinEnclosingCircle(points, { x: 32, y: 32 }, size);
    let farthest = 0;
    for (let y = 0; y < size; y++) {
      for (let x = y % 2; x < size; x += 2) {
        farthest = Math.max(farthest, Math.hypot(x + 0.5 - cx, y + 0.5 - cy));
      }
    }
    expect(farthest).toBeCloseTo(radius, 6);
  });

  it('produces negative rotation radians for CCW and positive for CW in Canvas 2D', () => {
    const ccwQuarter = computeAnimationFrameState('spin', 0.25, {
      direction: 'ccw',
      intensity: 100,
      easing: 'linear',
    });
    expect(ccwQuarter.rotationRad).toBeCloseTo(-Math.PI / 2, 5);

    const cwQuarter = computeAnimationFrameState('spin', 0.25, {
      direction: 'cw',
      intensity: 100,
      easing: 'linear',
    });
    expect(cwQuarter.rotationRad).toBeCloseTo(Math.PI / 2, 5);
  });

  it('produces finite, bounded values for all registered animations across loop progress', () => {
    const samples = [0, 0.15, 0.25, 0.5, 0.75, 0.99];
    for (const preset of ANIMATION_PRESETS) {
      for (const t of samples) {
        const st = computeAnimationFrameState(preset.id, t, {
          direction: 'ccw',
          intensity: 100,
          easing: 'linear',
        });
        expect(Number.isFinite(st.txNorm)).toBe(true);
        expect(Number.isFinite(st.tyNorm)).toBe(true);
        expect(Number.isFinite(st.scaleX)).toBe(true);
        expect(Number.isFinite(st.scaleY)).toBe(true);
        expect(Number.isFinite(st.rotationRad)).toBe(true);
        expect(Number.isFinite(st.hueDeg)).toBe(true);
      }
    }
  });

  it('keeps default bounce, shake, glitch, and other non-peek presets clear of 128x128 borders', () => {
    const shapes = [
      { name: 'circle-100', w: 100, h: 100, mecRadius: 50, points: Array.from({ length: 16 }, (_, i) => ({ x: 50 * Math.cos((2 * Math.PI * i) / 16), y: 50 * Math.sin((2 * Math.PI * i) / 16) })) },
      { name: 'square-100', w: 100, h: 100, mecRadius: 50 * Math.SQRT2, points: [{ x: -50, y: -50 }, { x: 50, y: -50 }, { x: 50, y: 50 }, { x: -50, y: 50 }] },
      { name: 'portrait-50x100', w: 50, h: 100, mecRadius: Math.hypot(25, 50), points: [{ x: -25, y: -50 }, { x: 25, y: -50 }, { x: 25, y: 50 }, { x: -25, y: 50 }] },
    ];

    const availDiameter = 128 - 4 * 2; // default paddingPx=4
    for (const preset of ANIMATION_PRESETS) {
      if (preset.id === 'peek') continue; // peek intentionally slides in from bottom edge
      for (const shape of shapes) {
        const baseScale = preset.usesEnclosingCircle
          ? (availDiameter * 0.5 * preset.headroomScale) / shape.mecRadius
          : (availDiameter * preset.headroomScale) / Math.max(shape.w, shape.h);

        for (let k = 0; k < 64; k++) {
          const st = computeAnimationFrameState(preset.id, k / 64, {
            direction: 'ccw',
            intensity: 100,
            easing: 'linear',
          });
          const cos = Math.cos(st.rotationRad);
          const sin = Math.sin(st.rotationRad);
          const glitchShifts = st.glitchOffsetNorm !== 0 ? [-st.glitchOffsetNorm * 128, 0, st.glitchOffsetNorm * 128] : [0];

          for (const extraX of glitchShifts) {
            for (const pt of shape.points) {
              const sx = pt.x * baseScale * st.scaleX;
              const sy = pt.y * baseScale * st.scaleY;
              const rx = sx * cos - sy * sin;
              const ry = sx * sin + sy * cos;
              const outX = 64 + st.txNorm * 128 + extraX + rx;
              const outY = 64 + st.tyNorm * 128 + ry;
              expect(outX, `${preset.id}/${shape.name}@${k}`).toBeGreaterThan(1);
              expect(outX, `${preset.id}/${shape.name}@${k}`).toBeLessThan(127);
              expect(outY, `${preset.id}/${shape.name}@${k}`).toBeGreaterThan(1);
              expect(outY, `${preset.id}/${shape.name}@${k}`).toBeLessThan(127);
            }
          }
        }
      }
    }
  });

  it('computes shared union bounding box across moving frames so original GIF motion is preserved', () => {
    const movingBBoxes = [
      { minX: 8, minY: 48, maxX: 39, maxY: 79, width: 32, height: 32, cx: 24, cy: 64, isEmpty: false },
      { minX: 48, minY: 48, maxX: 79, maxY: 79, width: 32, height: 32, cx: 64, cy: 64, isEmpty: false },
      { minX: 88, minY: 48, maxX: 119, maxY: 79, width: 32, height: 32, cx: 104, cy: 64, isEmpty: false },
    ];

    const union = computeUnionAlphaBBox(movingBBoxes, 128, 128);
    expect(union.isEmpty).toBe(false);
    expect(union.minX).toBe(8);
    expect(union.maxX).toBe(119);
    expect(union.width).toBe(112);
    expect(union.height).toBe(32);
    expect(union.cx).toBe(64);
    expect(union.cy).toBe(64);
  });
});

import { describe, expect, it } from 'vitest';
import { ANIMATION_PRESETS } from '../lib/animations/registry';
import { computeAnimationFrameState } from '../lib/animations/renderer';

describe('animation math & rotation direction', () => {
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
});

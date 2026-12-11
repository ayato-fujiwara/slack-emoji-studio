import { describe, expect, it } from 'vitest';
import {
  createDefaultSettings,
  normalizeSlackShortcode,
  suggestEmojiName,
} from '../lib/animations/registry';

describe('parameter-aware Slack emoji naming engine', () => {
  it('distinguishes cycle speeds in milliseconds (1s vs 2s vs 0.48s)', () => {
    const base = createDefaultSettings('shark');
    expect(suggestEmojiName('shark', { ...base, durationSec: 1.0 })).toBe(
      'shark_spin_ccw_1000ms',
    );
    expect(suggestEmojiName('shark', { ...base, durationSec: 2.0 })).toBe(
      'shark_spin_ccw_2000ms',
    );
    expect(suggestEmojiName('shark', { ...base, durationSec: 0.48 })).toBe(
      'shark_spin_ccw_480ms',
    );
  });

  it('includes direction for directional motions and omits it for non-directional ones', () => {
    const base = createDefaultSettings('shark');
    expect(
      suggestEmojiName('shark', {
        ...base,
        animation: 'orbit',
        direction: 'cw',
        durationSec: 1.2,
      }),
    ).toBe('shark_orbit_cw_1200ms');

    expect(
      suggestEmojiName('shark', {
        ...base,
        animation: 'bounce',
        durationSec: 0.8,
      }),
    ).toBe('shark_bounce_800ms');
  });

  it('handles static and original GIF modes plus multi-page and multi-frame contexts', () => {
    const base = createDefaultSettings('shark');
    expect(suggestEmojiName('shark', { ...base, animation: 'static' })).toBe(
      'shark_static',
    );
    expect(
      suggestEmojiName(
        'shark',
        { ...base, animation: 'spin', durationSec: 1.5 },
        { format: 'ai', pageCount: 3, currentPage: 1 },
      ),
    ).toBe('shark_p2_spin_ccw_1500ms');

    expect(
      suggestEmojiName(
        'cat',
        { ...base, animation: 'original' },
        { format: 'gif', frames: { length: 12 } },
      ),
    ).toBe('cat_orig');

    expect(
      suggestEmojiName(
        'cat',
        {
          ...base,
          animation: 'bounce',
          durationSec: 0.8,
          selectedGifFrameIndex: 3,
        },
        { format: 'gif', frames: { length: 12 } },
      ),
    ).toBe('cat_f4_bounce_800ms');
  });

  it('appends non-default motion and visual modifiers cleanly without polluting defaults', () => {
    const base = createDefaultSettings('shark');
    const modified = suggestEmojiName('shark', {
      ...base,
      animation: 'spin',
      direction: 'cw',
      durationSec: 1.0,
      easing: 'ease-in-out',
      flipH: true,
      baseRotationDeg: -45,
      outlineMode: 'white',
    });
    expect(modified).toBe('shark_spin_cw_1000ms_ease_fliph_rot-45_outline_w');

    const intenseCustomOutline = suggestEmojiName('shark', {
      ...base,
      animation: 'party',
      direction: 'ccw',
      durationSec: 0.6,
      intensity: 145,
      outlineMode: 'custom',
      outlineColor: '#3B82F6',
    });
    expect(intenseCustomOutline).toBe(
      'shark_party_ccw_600ms_int145_outline_3b82f6',
    );
  });

  it('normalizes arbitrary strings into valid lowercase Slack shortcodes', () => {
    expect(normalizeSlackShortcode('  Shark.Spin 1.5s! ')).toBe('shark_spin_1_5s');
    expect(normalizeSlackShortcode('___')).toBe('custom_emoji');
  });
});

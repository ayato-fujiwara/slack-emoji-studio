import { describe, expect, it } from 'vitest';
import { outputProblem } from '../lib/export/outputCheck';
import { SLACK_EMOJI_MAX_BYTES, verifyGifBytes } from '../lib/export/gifVerifier';

describe('single and starter pack export checks', () => {
  it('rejects invisible results and checks the exclusive byte limit for PNGs', () => {
    const png = { bytes: new Uint8Array(SLACK_EMOJI_MAX_BYTES - 1), hasVisibleContent: true };
    expect(outputProblem(png)).toBeNull();
    expect(outputProblem({ ...png, hasVisibleContent: false })).toContain('可視ピクセル');
    expect(outputProblem({ ...png, bytes: new Uint8Array(SLACK_EMOJI_MAX_BYTES) }))
      .toContain('128KB未満');
  });

  it('does not accept a GIF just because it has visible pixels and is small', () => {
    const bytes = new Uint8Array(100);
    const verification = verifyGifBytes(bytes);
    expect(outputProblem({ bytes, hasVisibleContent: true, verification })).toContain('GIF');
  });
});

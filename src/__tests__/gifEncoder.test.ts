import { GifReader } from 'omggif';
import { describe, expect, it } from 'vitest';
import {
  computeFrameSchedule,
  encodeFramesToGifBytes,
  encodeWithAutoOptimize,
  sampleOriginalFrameIndices,
} from '../lib/export/gifEncoder';
import {
  SLACK_EMOJI_MAX_BYTES,
  verifyGifBytes,
} from '../lib/export/gifVerifier';

function makeSyntheticCircleFrame(
  size: number,
  cx: number,
  cy: number,
  radius: number,
  color: [number, number, number],
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (Math.hypot(x - cx, y - cy) <= radius) {
        const i = (y * size + x) * 4;
        rgba[i] = color[0];
        rgba[i + 1] = color[1];
        rgba[i + 2] = color[2];
        rgba[i + 3] = 255;
      }
    }
  }
  return rgba;
}

describe('GIF89a encoder & Slack 128KB verifier', () => {
  it('encodes transparent 128x128 GIF89a with disposal=2, loop=0, and >=2cs delays', () => {
    const frames: Uint8ClampedArray[] = [];
    const delays: number[] = [];
    for (let i = 0; i < 12; i++) {
      const angle = (2 * Math.PI * i) / 12;
      const cx = 64 + Math.cos(angle) * 20;
      const cy = 64 + Math.sin(angle) * 20;
      frames.push(makeSyntheticCircleFrame(128, cx, cy, 24, [95, 145, 185]));
      delays.push(50);
    }

    const bytes = encodeFramesToGifBytes({
      width: 128,
      height: 128,
      framesRgba: frames,
      delaysMs: delays,
      maxColors: 64,
      perFramePalette: false,
      dither: false,
    });

    const report = verifyGifBytes(bytes);
    expect(report.valid).toBe(true);
    expect(report.width).toBe(128);
    expect(report.height).toBe(128);
    expect(report.frameCount).toBe(12);
    expect(report.loopCount).toBe(0);
    expect(report.disposals.every((d) => d === 2)).toBe(true);
    expect(report.transparentFlags.every((t) => t === 1)).toBe(true);
    expect(report.delaysCs.every((d) => d === 5)).toBe(true);
    expect(report.underSlackLimit).toBe(true);

    // Cross-verify decodability with omggif GifReader
    const reader = new GifReader(bytes);
    expect(reader.numFrames()).toBe(12);
    expect(reader.width).toBe(128);
    expect(reader.height).toBe(128);
    expect(reader.loopCount()).toBe(0);
  });

  it('auto-optimizes high-entropy multi-frame input strictly under 128KB', () => {
    // Rich multi-hue diagonal gradient pattern that exceeds 128KB at 36 frames / 128 colors
    // and triggers the automatic palette/frame optimizer cleanly
    const result = encodeWithAutoOptimize({
      width: 128,
      height: 128,
      initialFrameCount: 36,
      initialMaxColors: 128,
      perFramePalette: true,
      dither: false,
      autoOptimize128KB: true,
      renderFramesAtCount: (count, quantStep) => {
        const framesRgba: Uint8ClampedArray[] = [];
        const delaysMs: number[] = [];
        const delayMs = Math.max(20, Math.round(1800 / count / 10) * 10);
        for (let f = 0; f < count; f++) {
          const rgba = new Uint8ClampedArray(128 * 128 * 4);
          const phase = f * 17;
          for (let y = 10; y < 118; y++) {
            for (let x = 10; x < 118; x++) {
              const i = (y * 128 + x) * 4;
              const r = (x * 3 + y * 5 + phase) & 0xff;
              const g = (x * 7 + y * 2 + phase * 2) & 0xff;
              const b = ((x ^ y) * 4 + phase) & 0xff;
              rgba[i] = Math.min(255, Math.round(r / quantStep) * quantStep);
              rgba[i + 1] = Math.min(255, Math.round(g / quantStep) * quantStep);
              rgba[i + 2] = Math.min(255, Math.round(b / quantStep) * quantStep);
              rgba[i + 3] = 255;
            }
          }
          framesRgba.push(rgba);
          delaysMs.push(delayMs);
        }
        return { framesRgba, delaysMs };
      },
    });

    expect(result.wasOptimized).toBe(true);
    expect(result.bytes.length).toBeLessThanOrEqual(SLACK_EMOJI_MAX_BYTES);
    const verified = verifyGifBytes(result.bytes);
    expect(verified.valid).toBe(true);
    expect(verified.underSlackLimit).toBe(true);
  });

  it('computes safe centisecond-aligned frame schedules >= 20ms', () => {
    const turbo = computeFrameSchedule(0.24, 'auto', 20);
    expect(turbo.delayMs).toBeGreaterThanOrEqual(20);
    expect(turbo.frameCount).toBe(12);

    const slow = computeFrameSchedule(3.0, 'auto', 20);
    expect(slow.delayMs).toBeGreaterThanOrEqual(20);
    expect(slow.actualDurationSec).toBeCloseTo(3.0, 1);
  });

  it('samples exact target frame count uniformly for original GIF thinning (e.g. 17 -> 12)', () => {
    const samples = sampleOriginalFrameIndices(17, 12);
    expect(samples.length).toBe(12);
    expect(samples[0].index).toBe(0);
    expect(samples[samples.length - 1].nextIndex).toBe(17);

    // Strictly increasing indices and contiguous delay partition summing to 17
    let covered = 0;
    for (let i = 0; i < samples.length; i++) {
      if (i > 0) {
        expect(samples[i].index).toBeGreaterThan(samples[i - 1].index);
        expect(samples[i].index).toBe(samples[i - 1].nextIndex);
      }
      covered += samples[i].nextIndex - samples[i].index;
    }
    expect(covered).toBe(17);
  });

  it('converges strictly <= 128KB even on high-entropy noise and never inflates <6 initial frames', () => {
    // Pseudo-random per-frame high-entropy pattern
    let seed = 1337;
    const nextByte = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return (seed >>> 16) & 0xff;
    };
    const rawFrames = Array.from({ length: 5 }, () => {
      const rgba = new Uint8ClampedArray(128 * 128 * 4);
      for (let i = 0; i < rgba.length; i += 4) {
        rgba[i] = nextByte();
        rgba[i + 1] = nextByte();
        rgba[i + 2] = nextByte();
        rgba[i + 3] = 255;
      }
      return rgba;
    });

    const result = encodeWithAutoOptimize({
      width: 128,
      height: 128,
      initialFrameCount: 5,
      initialMaxColors: 128,
      perFramePalette: true,
      dither: false,
      autoOptimize128KB: true,
      renderFramesAtCount: (count, quantStep) => {
        const picked = rawFrames.slice(0, count).map((src) => {
          const out = new Uint8ClampedArray(src.length);
          for (let i = 0; i < src.length; i += 4) {
            out[i] = Math.min(255, Math.round(src[i] / quantStep) * quantStep);
            out[i + 1] = Math.min(255, Math.round(src[i + 1] / quantStep) * quantStep);
            out[i + 2] = Math.min(255, Math.round(src[i + 2] / quantStep) * quantStep);
            out[i + 3] = 255;
          }
          return out;
        });
        return {
          framesRgba: picked,
          delaysMs: picked.map(() => 100),
        };
      },
    });

    expect(result.frameCount).toBeLessThanOrEqual(5);
    expect(result.bytes.length).toBeLessThanOrEqual(SLACK_EMOJI_MAX_BYTES);
    expect(verifyGifBytes(result.bytes).underSlackLimit).toBe(true);
  });
});

import { GifReader, GifWriter } from 'omggif';
import { describe, expect, it } from 'vitest';
import {
  decodeGifForPlayback,
  findFrameIndexAtTimeMs,
  getFrameStartProgress,
} from '../lib/export/gifDecoder';
import {
  computeFrameSchedule,
  distributeFrameDelaysMs,
  encodeFramesToGifBytes,
  encodeWithAutoOptimize,
  sampleOriginalFrameIndices,
} from '../lib/export/gifEncoder';
import {
  isUnderSlackByteLimit,
  SLACK_EMOJI_MAX_BYTES,
  SLACK_EMOJI_MAX_FRAMES,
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
  it('rejects the exact 128 KiB boundary, missing trailer and incorrect dimensions', () => {
    const bytes = encodeFramesToGifBytes({
      width: 128, height: 128,
      framesRgba: [makeSyntheticCircleFrame(128, 64, 64, 18, [95, 145, 185])],
      delaysMs: [100], maxColors: 32, perFramePalette: false, dither: false,
    });
    const padded = new Uint8Array(SLACK_EMOJI_MAX_BYTES);
    padded.set(bytes);
    expect(verifyGifBytes(padded).underSlackLimit).toBe(false);
    expect(verifyGifBytes(bytes.subarray(0, -1)).underSlackLimit).toBe(false);
    const wide = bytes.slice();
    wide[6] = 129;
    expect(verifyGifBytes(wide).underSlackLimit).toBe(false);
    expect(isUnderSlackByteLimit(131_071)).toBe(true);
    expect(isUnderSlackByteLimit(131_072)).toBe(false);
    expect(isUnderSlackByteLimit(0)).toBe(false);
  });

  it('uses image blocks rather than graphic control extensions to count frames', () => {
    const first = makeSyntheticCircleFrame(128, 24, 64, 18, [95, 145, 185]);
    const second = makeSyntheticCircleFrame(128, 80, 64, 18, [95, 145, 185]);
    const bytes = encodeFramesToGifBytes({
      width: 128, height: 128, framesRgba: [first, second], delaysMs: [50, 50],
      maxColors: 32, perFramePalette: false, dither: false,
    });
    const end = new GifReader(bytes).frameInfo(0);
    const offset = end.data_offset + end.data_length;
    const noSecondControl = new Uint8Array([...bytes.slice(0, offset), ...bytes.slice(offset + 8)]);
    expect(verifyGifBytes(noSecondControl).frameCount).toBe(2);
    expect(verifyGifBytes(noSecondControl).underSlackLimit).toBe(false);
  });

  it('rejects a merged source delay that would wrap a 16-bit GIF delay to 30ms', () => {
    expect(() => encodeFramesToGifBytes({
      width: 128, height: 128,
      framesRgba: [makeSyntheticCircleFrame(128, 64, 64, 18, [95, 145, 185])],
      delaysMs: [655_390], maxColors: 32, perFramePalette: false, dither: false,
    })).toThrow(/表示時間が長すぎます/);
  });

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
    expect(result.bytes.length).toBeLessThan(SLACK_EMOJI_MAX_BYTES);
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
    expect(samples.at(-1)?.index).toBe(16);
    expect(samples[samples.length - 1].nextIndex).toBe(17);
    expect(sampleOriginalFrameIndices(51, 50).at(-1)?.index).toBe(50);
    expect(sampleOriginalFrameIndices(17, 1)).toEqual([{ index: 0, nextIndex: 17 }]);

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

  it('composites partial frames and applies restore-previous and clear-rect disposal', () => {
    const bytes = new Uint8Array(1024);
    const writer = new GifWriter(bytes, 3, 1, { palette: [0, 0xff0000] });
    writer.addFrame(0, 0, 1, 1, [1], { delay: 10, disposal: 1 });
    writer.addFrame(1, 0, 1, 1, [1], { delay: 20, disposal: 3 });
    writer.addFrame(2, 0, 1, 1, [1], { delay: 30, disposal: 2 });
    writer.addFrame(0, 0, 1, 1, [0], { delay: 40, transparent: 0 });
    const playback = decodeGifForPlayback(bytes.slice(0, writer.end()));
    expect(playback.totalDurationMs).toBe(1000);
    expect(playback.frames.map(({ rgba }) => [rgba[3], rgba[7], rgba[11]])).toEqual([
      [255, 0, 0],
      [255, 255, 0],
      [255, 0, 255],
      [255, 0, 0],
    ]);
  });

  it('converges below 128KB even on high-entropy noise and never inflates <6 initial frames', () => {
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
    expect(result.bytes.length).toBeLessThan(SLACK_EMOJI_MAX_BYTES);
    expect(verifyGifBytes(result.bytes).underSlackLimit).toBe(true);
  });

  it('enforces Slack 50-frame limit across all auto durations (0.20s..4.00s) and manual mode', () => {
    for (let cs = 20; cs <= 400; cs += 2) {
      const dur = cs / 100;
      const sched = computeFrameSchedule(dur, 'auto', 20);
      expect(sched.frameCount).toBeLessThanOrEqual(SLACK_EMOJI_MAX_FRAMES);
      expect(sched.delayMs).toBeGreaterThanOrEqual(20);
    }

    const sched320 = computeFrameSchedule(3.2, 'auto', 20);
    expect(sched320.frameCount).toBeLessThanOrEqual(SLACK_EMOJI_MAX_FRAMES);

    const manualShort = computeFrameSchedule(0.24, 'manual', 60);
    expect(manualShort.frameCount).toBe(12);
    expect(manualShort.actualDurationSec).toBeCloseTo(0.24, 2);

    const manualLong = computeFrameSchedule(3.0, 'manual', 60);
    expect(manualLong.frameCount).toBe(SLACK_EMOJI_MAX_FRAMES);
  });

  it('distributes centisecond delays to preserve exact target loop duration (e.g. 3000ms / 41f)', () => {
    const delays = distributeFrameDelaysMs(3000, 41);
    expect(delays.length).toBe(41);
    expect(delays.every((d) => d >= 20 && d % 10 === 0)).toBe(true);
    expect(delays.reduce((a, b) => a + b, 0)).toBe(3000);
  });

  it('caps >50 initial frames and flags all-transparent outputs as empty', () => {
    const transparentFrames = Array.from({ length: 75 }, () => new Uint8ClampedArray(128 * 128 * 4));
    const res = encodeWithAutoOptimize({
      width: 128,
      height: 128,
      initialFrameCount: 75,
      initialMaxColors: 128,
      perFramePalette: false,
      dither: false,
      autoOptimize128KB: true,
      renderFramesAtCount: (count) => ({
        framesRgba: transparentFrames.slice(0, count),
        delaysMs: Array.from({ length: count }, () => 40),
      }),
    });

    expect(res.frameCount).toBeLessThanOrEqual(SLACK_EMOJI_MAX_FRAMES);
    expect(res.hasVisibleContent).toBe(false);
    expect(res.emptyFrameCount).toBe(res.frameCount);

    // 53-frame raw GIF fails verifier frame limit check
    const frames53 = Array.from({ length: 53 }, () =>
      makeSyntheticCircleFrame(128, 64, 64, 16, [10, 100, 200]),
    );
    const bytes53 = encodeFramesToGifBytes({
      width: 128,
      height: 128,
      framesRgba: frames53,
      delaysMs: frames53.map(() => 60),
      maxColors: 32,
      perFramePalette: false,
      dither: false,
    });
    const report53 = verifyGifBytes(bytes53);
    expect(report53.frameCount).toBe(53);
    expect(report53.underFrameLimit).toBe(false);
    expect(report53.underSlackLimit).toBe(false);
  });

  it('decodes variable-delay GIF playback accurately for canvas pause and frame-stepping', () => {
    const f0 = makeSyntheticCircleFrame(128, 24, 64, 12, [255, 0, 0]);
    const f1 = makeSyntheticCircleFrame(128, 64, 64, 12, [0, 255, 0]);
    const f2 = makeSyntheticCircleFrame(128, 104, 64, 12, [0, 0, 255]);
    const bytes = encodeFramesToGifBytes({
      width: 128,
      height: 128,
      framesRgba: [f0, f1, f2],
      delaysMs: [100, 200, 700],
      maxColors: 16,
      perFramePalette: true,
      dither: false,
    });

    const playback = decodeGifForPlayback(bytes);
    expect(playback.frames.length).toBe(3);
    expect(playback.totalDurationMs).toBe(1000);
    expect(playback.frames.map((f) => f.delayMs)).toEqual([100, 200, 700]);

    const delays = playback.frames.map((f) => f.delayMs);
    expect(findFrameIndexAtTimeMs(delays, 50)).toBe(0);
    expect(findFrameIndexAtTimeMs(delays, 150)).toBe(1);
    expect(findFrameIndexAtTimeMs(delays, 500)).toBe(2);

    const p1 = getFrameStartProgress(delays, 1);
    const p2 = getFrameStartProgress(delays, 2);
    expect(findFrameIndexAtTimeMs(delays, p1 * 1000)).toBe(1);
    expect(findFrameIndexAtTimeMs(delays, p2 * 1000)).toBe(2);
  });
});

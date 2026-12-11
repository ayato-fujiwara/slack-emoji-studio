import { applyPalette, GIFEncoder, quantize } from 'gifenc';
import type { EditorSettings, GifExportResult } from '../../types/emoji';
import { getAnimationMeta, normalizeSlackShortcode } from '../animations/registry';
import { renderEmojiFrame } from '../animations/renderer';
import { countBorderClipPixels } from '../processing/geometry';
import { binarizeAlphaForGif } from '../processing/imageEffects';
import type { PreparedSource } from '../processing/preprocess';
import {
  SLACK_EMOJI_SAFE_TARGET_BYTES,
  verifyGifBytes,
} from './gifVerifier';

export interface FrameSchedule {
  frameCount: number;
  delayMs: number;
  actualDurationSec: number;
}

/**
 * Computes an integer frame count and centisecond-aligned delay (>= 20ms)
 * matching browser/Slack GIF playback rules without timing clamping.
 */
export function computeFrameSchedule(
  durationSec: number,
  frameCountMode: 'auto' | 'manual',
  manualFrames: number,
): FrameSchedule {
  const clampedDur = Math.max(0.16, Math.min(5.0, durationSec));

  if (frameCountMode === 'manual') {
    const frames = Math.max(4, Math.min(60, Math.round(manualFrames)));
    const rawDelayCs = Math.max(2, Math.round((clampedDur * 100) / frames));
    const delayMs = rawDelayCs * 10;
    return {
      frameCount: frames,
      delayMs,
      actualDurationSec: Number(((frames * delayMs) / 1000).toFixed(2)),
    };
  }

  // Pick a target delay in centiseconds (2..10 cs) so slow loops don't bloat frame counts
  let targetDelayCs = 5; // 50ms (20 fps) default
  if (clampedDur <= 0.3) {
    targetDelayCs = 2; // 20ms (50 fps)
  } else if (clampedDur <= 0.6) {
    targetDelayCs = 3; // 30ms (33 fps)
  } else if (clampedDur <= 1.2) {
    targetDelayCs = 5; // 50ms (20 fps)
  } else if (clampedDur <= 2.2) {
    targetDelayCs = 5; // 50ms
  } else if (clampedDur <= 3.2) {
    targetDelayCs = 6; // 60ms
  } else {
    targetDelayCs = 8; // 80ms
  }

  const frames = Math.max(6, Math.min(54, Math.round((clampedDur * 100) / targetDelayCs)));
  const finalDelayCs = Math.max(2, Math.round((clampedDur * 100) / frames));
  const delayMs = finalDelayCs * 10;

  return {
    frameCount: frames,
    delayMs,
    actualDurationSec: Number(((frames * delayMs) / 1000).toFixed(2)),
  };
}

function collectOpaquePixels(
  frames: Uint8ClampedArray[],
  maxSamplesLimit = 4096,
): Uint8Array {
  // Sample evenly across frames to keep global palette quantization fast and accurate
  let opaqueCount = 0;
  for (const frame of frames) {
    for (let i = 3; i < frame.length; i += 4) {
      if (frame[i] >= 128) opaqueCount++;
    }
  }
  if (opaqueCount === 0) return new Uint8Array(0);

  const stride =
    opaqueCount > maxSamplesLimit ? Math.ceil(opaqueCount / maxSamplesLimit) : 1;
  const maxSamples = Math.ceil(opaqueCount / stride);
  const out = new Uint8Array(maxSamples * 4);
  let writePtr = 0;
  let seen = 0;

  for (const frame of frames) {
    for (let i = 0; i < frame.length; i += 4) {
      if (frame[i + 3] < 128) continue;
      if (seen % stride === 0 && writePtr + 3 < out.length) {
        out[writePtr++] = frame[i];
        out[writePtr++] = frame[i + 1];
        out[writePtr++] = frame[i + 2];
        out[writePtr++] = 255;
      }
      seen++;
    }
  }

  return out.subarray(0, writePtr);
}

function buildTransparentAwarePalette(
  opaqueSample: Uint8Array,
  maxColors: number,
): { fullPalette: number[][]; opaquePalette: number[][] } {
  const maxOpaque = Math.max(1, Math.min(255, maxColors - 1));
  if (opaqueSample.length === 0) {
    return {
      fullPalette: [
        [0, 0, 0],
        [0, 0, 0],
      ],
      opaquePalette: [[0, 0, 0]],
    };
  }

  const rawOpaque = quantize(opaqueSample, maxOpaque, { format: 'rgb444' });
  const opaquePalette =
    rawOpaque.length > 0 ? rawOpaque.slice(0, maxOpaque) : [[0, 0, 0]];
  const fullPalette = [[0, 0, 0], ...opaquePalette];
  return { fullPalette, opaquePalette };
}

function applyOrderedDitherCopy(
  src: Uint8ClampedArray,
  width: number,
  height: number,
): Uint8ClampedArray {
  const bayer2x2 = [
    [-6, 4],
    [6, -4],
  ];
  const out = new Uint8ClampedArray(src.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      if (src[idx + 3] === 0) continue;
      const delta = bayer2x2[y & 1][x & 1];
      out[idx] = Math.max(0, Math.min(255, src[idx] + delta));
      out[idx + 1] = Math.max(0, Math.min(255, src[idx + 1] + delta));
      out[idx + 2] = Math.max(0, Math.min(255, src[idx + 2] + delta));
      out[idx + 3] = 255;
    }
  }
  return out;
}

function mapFrameIndices(
  rgba: Uint8ClampedArray,
  opaquePalette: number[][],
  width: number,
  height: number,
  dither: boolean,
): Uint8Array {
  const mappedInput = dither ? applyOrderedDitherCopy(rgba, width, height) : rgba;
  const opaqueIndices = applyPalette(mappedInput, opaquePalette, 'rgb444');
  const totalPixels = width * height;
  const out = new Uint8Array(totalPixels);

  for (let i = 0; i < totalPixels; i++) {
    if (rgba[i * 4 + 3] === 0) {
      out[i] = 0;
    } else {
      out[i] = opaqueIndices[i] + 1;
    }
  }
  return out;
}

export interface EncodeRawFramesOptions {
  width: number;
  height: number;
  framesRgba: Uint8ClampedArray[];
  delaysMs: number[];
  maxColors: number;
  perFramePalette: boolean;
  dither: boolean;
}

/**
 * Pure RGBA-array-to-GIF89a encoder (testable in Node without DOM Canvas).
 * Enforces transparent index 0, disposal=2, loop=0, and >= 20ms frame delay.
 */
export function encodeFramesToGifBytes(options: EncodeRawFramesOptions): Uint8Array {
  const { width, height, framesRgba, delaysMs, maxColors, perFramePalette, dither } =
    options;

  if (framesRgba.length === 0) {
    throw new Error('エンコードするフレームがありません。');
  }

  const encoder = GIFEncoder();
  let sharedFullPalette: number[][] | null = null;
  let sharedOpaquePalette: number[][] | null = null;

  if (!perFramePalette) {
    const sample = collectOpaquePixels(framesRgba);
    const built = buildTransparentAwarePalette(sample, maxColors);
    sharedFullPalette = built.fullPalette;
    sharedOpaquePalette = built.opaquePalette;
  }

  for (let i = 0; i < framesRgba.length; i++) {
    const rgba = framesRgba[i];
    let fullPalette = sharedFullPalette;
    let opaquePalette = sharedOpaquePalette;

    if (perFramePalette || !fullPalette || !opaquePalette) {
      const sample = collectOpaquePixels([rgba], 1536);
      const built = buildTransparentAwarePalette(sample, maxColors);
      fullPalette = built.fullPalette;
      opaquePalette = built.opaquePalette;
    }

    const indices = mapFrameIndices(rgba, opaquePalette, width, height, dither);
    const colorDepth = Math.max(2, Math.ceil(Math.log2(fullPalette.length)));
    const delayMs = Math.max(20, Math.round((delaysMs[i] ?? 50) / 10) * 10);

    encoder.writeFrame(indices, width, height, {
      palette: i === 0 || perFramePalette ? fullPalette : undefined,
      transparent: true,
      transparentIndex: 0,
      dispose: 2,
      repeat: 0,
      delay: delayMs,
      colorDepth,
    });
  }

  encoder.finish();
  return encoder.bytes();
}

export interface OptimizeGifOptions {
  width: number;
  height: number;
  renderFramesAtCount: (
    frameCount: number,
    quantizeStep: number,
  ) => { framesRgba: Uint8ClampedArray[]; delaysMs: number[] };
  initialFrameCount: number;
  initialMaxColors: number;
  perFramePalette: boolean;
  dither: boolean;
  autoOptimize128KB: boolean;
}

export function encodeWithAutoOptimize(options: OptimizeGifOptions): {
  bytes: Uint8Array;
  frameCount: number;
  delayMs: number;
  colorCount: number;
  wasOptimized: boolean;
  optimizationNote: string | null;
} {
  const {
    width,
    height,
    renderFramesAtCount,
    initialFrameCount,
    initialMaxColors,
    perFramePalette,
    dither,
    autoOptimize128KB,
  } = options;

  const firstRender = renderFramesAtCount(initialFrameCount, 1);
  let bytes = encodeFramesToGifBytes({
    width,
    height,
    framesRgba: firstRender.framesRgba,
    delaysMs: firstRender.delaysMs,
    maxColors: initialMaxColors,
    perFramePalette,
    dither,
  });

  if (!autoOptimize128KB || bytes.length <= SLACK_EMOJI_SAFE_TARGET_BYTES) {
    return {
      bytes,
      frameCount: firstRender.framesRgba.length,
      delayMs: firstRender.delaysMs[0] ?? 50,
      colorCount: initialMaxColors,
      wasOptimized: false,
      optimizationNote: null,
    };
  }

  // Step 1: Reduce color palette in big clean steps
  const overshoot = bytes.length / SLACK_EMOJI_SAFE_TARGET_BYTES;
  const colorLadder =
    overshoot > 1.35
      ? [32, 16].filter((c) => c < initialMaxColors)
      : [64, 32, 16].filter((c) => c < initialMaxColors);

  for (const colors of colorLadder) {
    const attempt = encodeFramesToGifBytes({
      width,
      height,
      framesRgba: firstRender.framesRgba,
      delaysMs: firstRender.delaysMs,
      maxColors: colors,
      perFramePalette,
      dither,
    });
    bytes = attempt;
    if (bytes.length <= SLACK_EMOJI_SAFE_TARGET_BYTES) {
      return {
        bytes,
        frameCount: firstRender.framesRgba.length,
        delayMs: firstRender.delaysMs[0] ?? 50,
        colorCount: colors,
        wasOptimized: true,
        optimizationNote: `128KB未満に最適化（色数 ${colors}色）`,
      };
    }
  }

  // Step 2: Estimate target frame count directly from current bytes/frame cost
  const activeColors = colorLadder[colorLadder.length - 1] ?? Math.min(32, initialMaxColors);
  const estimatedTarget = Math.max(
    6,
    Math.floor((initialFrameCount * SLACK_EMOJI_SAFE_TARGET_BYTES * 0.88) / Math.max(1, bytes.length)),
  );
  const frameCandidates = Array.from(
    new Set([
      Math.min(initialFrameCount - 1, estimatedTarget),
      Math.max(6, Math.floor(estimatedTarget * 0.72)),
    ]),
  ).filter((n) => n >= 6 && n < initialFrameCount);

  for (const reducedFrames of frameCandidates) {
    const renderReduced = renderFramesAtCount(reducedFrames, 1);
    const attempt = encodeFramesToGifBytes({
      width,
      height,
      framesRgba: renderReduced.framesRgba,
      delaysMs: renderReduced.delaysMs,
      maxColors: Math.min(32, activeColors),
      perFramePalette,
      dither,
    });
    bytes = attempt;
    if (bytes.length <= SLACK_EMOJI_SAFE_TARGET_BYTES) {
      return {
        bytes,
        frameCount: renderReduced.framesRgba.length,
        delayMs: renderReduced.delaysMs[0] ?? 50,
        colorCount: Math.min(32, activeColors),
        wasOptimized: true,
        optimizationNote: `128KB未満に最適化（${renderReduced.framesRgba.length}f・${Math.min(32, activeColors)}色）`,
      };
    }
  }

  // Step 3: Quantization snap + 16 colors fallback
  const fallbackFrames = Math.max(6, Math.min(12, estimatedTarget));
  const snapped = renderFramesAtCount(fallbackFrames, 24);
  bytes = encodeFramesToGifBytes({
    width,
    height,
    framesRgba: snapped.framesRgba,
    delaysMs: snapped.delaysMs,
    maxColors: 16,
    perFramePalette,
    dither: false,
  });

  return {
    bytes,
    frameCount: snapped.framesRgba.length,
    delayMs: snapped.delaysMs[0] ?? 50,
    colorCount: 16,
    wasOptimized: true,
    optimizationNote: `128KB未満に軽量化（${snapped.framesRgba.length}f・16色）`,
  };
}

export function exportAnimatedGif(
  prepared: PreparedSource,
  settings: EditorSettings,
): GifExportResult {
  const size = 128;
  const meta = getAnimationMeta(settings.animation);
  const isOriginalGif =
    settings.animation === 'original' &&
    prepared.frames &&
    prepared.frames.length > 1;

  const schedule = isOriginalGif
    ? {
        frameCount: prepared.frames!.length,
        delayMs: prepared.frameDelaysMs?.[0] ?? 50,
        actualDurationSec: Number(
          (
            (prepared.frameDelaysMs ?? []).reduce((a, b) => a + b, 0) / 1000
          ).toFixed(2),
        ),
      }
    : computeFrameSchedule(
        settings.durationSec,
        settings.frameCountMode,
        settings.manualFrames,
      );

  const totalDurationMs = isOriginalGif
    ? (prepared.frameDelaysMs ?? []).reduce((a, b) => a + b, 0)
    : schedule.frameCount * schedule.delayMs;

  let maxBorderClips = 0;

  const renderFramesAtCount = (frameCount: number, quantizeStep: number) => {
    const framesRgba: Uint8ClampedArray[] = [];
    const delaysMs: number[] = [];

    if (isOriginalGif && prepared.frames && prepared.frameDelaysMs) {
      const srcLen = prepared.frames.length;
      const step = Math.max(1, Math.round(srcLen / frameCount));
      for (let i = 0; i < srcLen; i += step) {
        const canvas = renderEmojiFrame(prepared, settings, i / srcLen, {
          outputSize: size,
          forGif: true,
          quantizeStep,
          originalFrameIndex: i,
        });
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) continue;
        const data = new Uint8ClampedArray(ctx.getImageData(0, 0, size, size).data);
        binarizeAlphaForGif(data, settings.alphaThreshold, quantizeStep);
        maxBorderClips = Math.max(
          maxBorderClips,
          countBorderClipPixels(data, size, size, 1),
        );
        framesRgba.push(data);
        const combinedDelay = prepared.frameDelaysMs
          .slice(i, i + step)
          .reduce((a, b) => a + b, 0);
        delaysMs.push(Math.max(20, Math.round(combinedDelay / 10) * 10));
      }
      return { framesRgba, delaysMs };
    }

    const perFrameDelayMs = Math.max(
      20,
      Math.round(totalDurationMs / frameCount / 10) * 10,
    );

    for (let i = 0; i < frameCount; i++) {
      const t = i / frameCount;
      const canvas = renderEmojiFrame(prepared, settings, t, {
        outputSize: size,
        forGif: true,
        quantizeStep,
      });
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) continue;
      const data = new Uint8ClampedArray(ctx.getImageData(0, 0, size, size).data);
      maxBorderClips = Math.max(
        maxBorderClips,
        countBorderClipPixels(data, size, size, 1),
      );
      framesRgba.push(data);
      delaysMs.push(perFrameDelayMs);
    }

    return { framesRgba, delaysMs };
  };

  const result = encodeWithAutoOptimize({
    width: size,
    height: size,
    renderFramesAtCount,
    initialFrameCount: schedule.frameCount,
    initialMaxColors: settings.maxColors,
    perFramePalette: meta.needsPerFramePalette,
    dither: settings.dither,
    autoOptimize128KB: settings.autoOptimize128KB,
  });

  const verification = verifyGifBytes(result.bytes);
  const blobBytes = new Uint8Array(result.bytes);
  const blob = new Blob([blobBytes], { type: 'image/gif' });
  const url = URL.createObjectURL(blob);
  const cleanName = normalizeSlackShortcode(settings.emojiName || 'custom_emoji');

  return {
    blob,
    bytes: result.bytes,
    url,
    fileName: `${cleanName}.gif`,
    frameCount: result.frameCount,
    delayMs: result.delayMs,
    actualDurationSec: Number(
      ((result.frameCount * result.delayMs) / 1000).toFixed(2),
    ),
    colorCount: result.colorCount,
    wasOptimized: result.wasOptimized,
    optimizationNote: result.optimizationNote,
    borderClipPixels: maxBorderClips,
    verification,
  };
}

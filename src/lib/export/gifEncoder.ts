import { applyPalette, GIFEncoder, quantize } from 'gifenc';
import type { EditorSettings, GifExportResult } from '../../types/emoji';
import { getAnimationMeta, normalizeSlackShortcode } from '../animations/registry';
import { renderEmojiFrame, type RenderCanvas, type RenderSource } from '../animations/renderer';
import {
  countBorderClipPixels,
  hasVisiblePixels,
} from '../processing/geometry';
import {
  isUnderSlackByteLimit,
  SLACK_EMOJI_MAX_FRAMES,
  SLACK_EMOJI_SAFE_TARGET_BYTES,
  verifyGifBytes,
} from './gifVerifier';

export interface OriginalFrameSample {
  index: number;
  nextIndex: number;
}

/**
 * Uniformly samples `targetCount` strictly-increasing frame indices across `0..srcLen-1`
 * and returns contiguous `[index, nextIndex)` slices so total source duration is preserved.
 */
export function sampleOriginalFrameIndices(
  srcLen: number,
  targetCount: number,
): OriginalFrameSample[] {
  if (srcLen <= 0) return [];
  const count = Math.max(1, Math.min(srcLen, Math.round(targetCount)));
  if (count === 1) return [{ index: 0, nextIndex: srcLen }];
  const out: OriginalFrameSample[] = [];
  // Preserve both ends of the motion, including a long-held final pose.
  const indexAt = (k: number) => Math.round((k * (srcLen - 1)) / (count - 1));
  for (let k = 0; k < count; k++) {
    const index = indexAt(k);
    const nextIndex = k + 1 < count ? indexAt(k + 1) : srcLen;
    out.push({ index, nextIndex });
  }
  return out;
}

export interface FrameSchedule {
  frameCount: number;
  delayMs: number;
  actualDurationSec: number;
}

/**
 * Distributes `targetDurationMs` across `frameCount` frames in 10ms (1cs) steps (>= 20ms each)
 * using cumulative rounding so total loop duration matches the target without rounding drift.
 */
export function distributeFrameDelaysMs(
  targetDurationMs: number,
  frameCount: number,
): number[] {
  const count = Math.max(1, Math.round(frameCount));
  const totalCs = Math.max(count * 2, Math.round(targetDurationMs / 10));
  const delays: number[] = [];
  for (let i = 0; i < count; i++) {
    const startCs = Math.round((i * totalCs) / count);
    const endCs = Math.round(((i + 1) * totalCs) / count);
    delays.push(Math.max(2, endCs - startCs) * 10);
  }
  return delays;
}

/**
 * Computes an integer frame count (<= 50 Slack max) and centisecond-aligned delay (>= 20ms)
 * matching browser/Slack GIF playback rules without timing clamping.
 */
export function computeFrameSchedule(
  durationSec: number,
  frameCountMode: 'auto' | 'manual',
  manualFrames: number,
): FrameSchedule {
  const clampedDur = Math.max(0.16, Math.min(5.0, durationSec));
  const targetDurationMs = Math.round(clampedDur * 1000);
  const maxFeasibleFrames = Math.max(1, Math.floor(Math.round(clampedDur * 100) / 2));

  if (frameCountMode === 'manual') {
    const frames = Math.max(
      1,
      Math.min(
        SLACK_EMOJI_MAX_FRAMES,
        maxFeasibleFrames,
        Math.max(4, Math.round(manualFrames)),
      ),
    );
    const delays = distributeFrameDelaysMs(targetDurationMs, frames);
    const totalMs = delays.reduce((a, b) => a + b, 0);
    const delayMs = Math.round(totalMs / frames / 10) * 10;
    return {
      frameCount: frames,
      delayMs,
      actualDurationSec: Number((totalMs / 1000).toFixed(2)),
    };
  }

  // Pick a target delay in centiseconds (2..8 cs) so slow loops don't bloat frame counts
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
    targetDelayCs = 7; // 70ms (keeps 3.04s..3.20s within 50 frames)
  } else {
    targetDelayCs = 8; // 80ms
  }

  const frames = Math.max(
    1,
    Math.min(
      SLACK_EMOJI_MAX_FRAMES,
      maxFeasibleFrames,
      Math.max(6, Math.round((clampedDur * 100) / targetDelayCs)),
    ),
  );
  const delays = distributeFrameDelaysMs(targetDurationMs, frames);
  const totalMs = delays.reduce((a, b) => a + b, 0);

  return {
    frameCount: frames,
    delayMs: delays[0] ?? 50,
    actualDurationSec: Number((totalMs / 1000).toFixed(2)),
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
    // A thinned original can combine several valid delays into a value
    // larger than the GIF control block's unsigned 16-bit centisecond field.
    if (delayMs > 65_535 * 10) {
      throw new Error('間引き後の1コマの表示時間が長すぎます。元のGIFの表示時間を短くしてください。');
    }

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
  totalDurationMs: number;
  colorCount: number;
  wasOptimized: boolean;
  optimizationNote: string | null;
  hasVisibleContent: boolean;
  emptyFrameCount: number;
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

  const safeInitialFrames = Math.max(1, Math.min(SLACK_EMOJI_MAX_FRAMES, initialFrameCount));

  const sumDelays = (delays: number[]) =>
    delays.reduce((acc, d) => acc + Math.max(20, Math.round(d / 10) * 10), 0);

  const summarizeVisibility = (frames: Uint8ClampedArray[]) => {
    let emptyFrameCount = 0;
    for (const f of frames) {
      if (!hasVisiblePixels(f, 1)) emptyFrameCount++;
    }
    return {
      emptyFrameCount,
      hasVisibleContent: emptyFrameCount < frames.length,
    };
  };

  const firstRender = renderFramesAtCount(safeInitialFrames, 1);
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
    const vis = summarizeVisibility(firstRender.framesRgba);
    return {
      bytes,
      frameCount: firstRender.framesRgba.length,
      delayMs: firstRender.delaysMs[0] ?? 50,
      totalDurationMs: sumDelays(firstRender.delaysMs),
      colorCount: initialMaxColors,
      wasOptimized: safeInitialFrames < initialFrameCount,
      optimizationNote:
        safeInitialFrames < initialFrameCount
          ? `Slack上限50フレームに調整（${safeInitialFrames}f）`
          : null,
      ...vis,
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
      const vis = summarizeVisibility(firstRender.framesRgba);
      return {
        bytes,
        frameCount: firstRender.framesRgba.length,
        delayMs: firstRender.delaysMs[0] ?? 50,
        totalDurationMs: sumDelays(firstRender.delaysMs),
        colorCount: colors,
        wasOptimized: true,
        optimizationNote: `128KB未満に最適化（色数 ${colors}色）`,
        ...vis,
      };
    }
  }

  // Step 2: Estimate target frame count directly from current bytes/frame cost
  const activeColors = colorLadder[colorLadder.length - 1] ?? Math.min(32, initialMaxColors);
  const estimatedTarget = Math.max(
    6,
    Math.floor((safeInitialFrames * SLACK_EMOJI_SAFE_TARGET_BYTES * 0.88) / Math.max(1, bytes.length)),
  );
  const frameCandidates = Array.from(
    new Set([
      Math.min(safeInitialFrames - 1, estimatedTarget),
      Math.max(6, Math.floor(estimatedTarget * 0.72)),
    ]),
  ).filter((n) => n >= 6 && n < safeInitialFrames);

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
      const vis = summarizeVisibility(renderReduced.framesRgba);
      return {
        bytes,
        frameCount: renderReduced.framesRgba.length,
        delayMs: renderReduced.delaysMs[0] ?? 50,
        totalDurationMs: sumDelays(renderReduced.delaysMs),
        colorCount: Math.min(32, activeColors),
        wasOptimized: true,
        optimizationNote: `128KB未満に最適化（${renderReduced.framesRgba.length}f・${Math.min(32, activeColors)}色）`,
        ...vis,
      };
    }
  }

  // Step 3: Quantization snap + 16 colors fallback (never exceed safeInitialFrames)
  const fallbackFrames = Math.min(
    safeInitialFrames,
    Math.max(1, Math.min(12, estimatedTarget)),
  );
  let lastRender = renderFramesAtCount(fallbackFrames, 24);
  let finalColors = Math.min(16, initialMaxColors);
  bytes = encodeFramesToGifBytes({
    width,
    height,
    framesRgba: lastRender.framesRgba,
    delaysMs: lastRender.delaysMs,
    maxColors: finalColors,
    perFramePalette,
    dither: false,
  });

  // Step 4: Progressive tightening ladder targeting less than 128 KiB.
  if (bytes.length > SLACK_EMOJI_SAFE_TARGET_BYTES) {
    const tighteningLadder = [
      { frames: 10, quantStep: 32, colors: 16 },
      { frames: 8, quantStep: 32, colors: 16 },
      { frames: 6, quantStep: 36, colors: 12 },
      { frames: 4, quantStep: 42, colors: 8 },
      { frames: 3, quantStep: 48, colors: 8 },
      { frames: 2, quantStep: 48, colors: 8 },
      { frames: 1, quantStep: 64, colors: 8 },
    ];

    let bestBytes = bytes;
    let bestRender = lastRender;
    let bestColors = finalColors;

    for (const step of tighteningLadder) {
      const targetFrames = Math.min(safeInitialFrames, step.frames);
      const targetColors = Math.min(initialMaxColors, step.colors);
      if (targetFrames > lastRender.framesRgba.length &&
          targetColors >= finalColors && !isUnderSlackByteLimit(bytes.length)) continue;

      const candidateRender = renderFramesAtCount(targetFrames, step.quantStep);
      const candidateBytes = encodeFramesToGifBytes({
        width,
        height,
        framesRgba: candidateRender.framesRgba,
        delaysMs: candidateRender.delaysMs,
        maxColors: targetColors,
        perFramePalette,
        dither: false,
      });

      lastRender = candidateRender;
      finalColors = targetColors;
      bytes = candidateBytes;

      if (candidateBytes.length < bestBytes.length) {
        bestBytes = candidateBytes;
        bestRender = candidateRender;
        bestColors = targetColors;
      }

      if (candidateBytes.length <= SLACK_EMOJI_SAFE_TARGET_BYTES) {
        break;
      }
    }

    if (bytes.length > bestBytes.length) {
      bytes = bestBytes;
      lastRender = bestRender;
      finalColors = bestColors;
    }
  }

  const vis = summarizeVisibility(lastRender.framesRgba);
  return {
    bytes,
    frameCount: lastRender.framesRgba.length,
    delayMs: lastRender.delaysMs[0] ?? 50,
    totalDurationMs: sumDelays(lastRender.delaysMs),
    colorCount: finalColors,
    wasOptimized: true,
    optimizationNote: `128KB未満に軽量化（${lastRender.framesRgba.length}f・${finalColors}色）`,
    ...vis,
  };
}

export function encodeAnimatedGif(
  prepared: RenderSource,
  settings: EditorSettings,
): Omit<GifExportResult, 'url' | 'blob'> {
  const size = 128;
  const meta = getAnimationMeta(settings.animation);
  const isOriginalGif =
    settings.animation === 'original' &&
    prepared.frames &&
    prepared.frames.length > 1;

  const schedule = isOriginalGif
    ? {
        frameCount: Math.min(SLACK_EMOJI_MAX_FRAMES, prepared.frames!.length),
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

  const targetDurationMs = Math.round(
    Math.max(0.16, Math.min(5.0, settings.durationSec)) * 1000,
  );

  let maxBorderClips = 0;

  const renderFramesAtCount = (frameCount: number, quantizeStep: number) => {
    maxBorderClips = 0;
    const framesRgba: Uint8ClampedArray[] = [];
    const delaysMs: number[] = [];
    const addFrame = (canvas: RenderCanvas) => {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('GIFフレームの取得に失敗しました。再試行してください。');
      const data = ctx.getImageData(0, 0, size, size).data;
      maxBorderClips = Math.max(maxBorderClips, countBorderClipPixels(data, size, size, 1));
      framesRgba.push(data);
    };

    if (isOriginalGif && prepared.frames && prepared.frameDelaysMs) {
      const srcLen = prepared.frames.length;
      const samples = sampleOriginalFrameIndices(srcLen, frameCount);
      let cumSrcMs = 0;
      let prevCumCs = 0;

      for (const { index: i, nextIndex } of samples) {
        const canvas = renderEmojiFrame(prepared, settings, i / srcLen, {
          outputSize: size,
          forGif: true,
          quantizeStep,
          originalFrameIndex: i,
        });
        addFrame(canvas);
        const combinedDelay = prepared.frameDelaysMs
          .slice(i, nextIndex)
          .reduce((a, b) => a + b, 0);
        cumSrcMs += combinedDelay;
        const targetCumCs = Math.round(cumSrcMs / 10);
        const delayCs = Math.max(2, targetCumCs - prevCumCs);
        prevCumCs += delayCs;
        delaysMs.push(delayCs * 10);
      }
      return { framesRgba, delaysMs };
    }

    const frameDelays = distributeFrameDelaysMs(targetDurationMs, frameCount);

    for (let i = 0; i < frameCount; i++) {
      const t = i / frameCount;
      const canvas = renderEmojiFrame(prepared, settings, t, {
        outputSize: size,
        forGif: true,
        quantizeStep,
      });
      addFrame(canvas);
      delaysMs.push(frameDelays[i] ?? 50);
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
  const cleanName = normalizeSlackShortcode(settings.emojiName || 'custom_emoji');

  return {
    bytes: result.bytes,
    fileName: `${cleanName}.gif`,
    frameCount: result.frameCount,
    delayMs: result.delayMs,
    actualDurationSec: Number((result.totalDurationMs / 1000).toFixed(2)),
    colorCount: result.colorCount,
    wasOptimized: result.wasOptimized,
    optimizationNote: result.optimizationNote,
    borderClipPixels: maxBorderClips,
    hasVisibleContent: result.hasVisibleContent,
    emptyFrameCount: result.emptyFrameCount,
    verification,
  };
}

export function withGifUrl(result: ReturnType<typeof encodeAnimatedGif>): GifExportResult {
  const blob = new Blob([new Uint8Array(result.bytes)], { type: 'image/gif' });
  return { ...result, blob, url: URL.createObjectURL(blob) };
}

export function exportAnimatedGif(prepared: RenderSource, settings: EditorSettings): GifExportResult {
  return withGifUrl(encodeAnimatedGif(prepared, settings));
}

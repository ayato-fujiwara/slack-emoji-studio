import { GifReader } from 'omggif';
import type { LoadedMedia, SourceFrame } from '../../types/emoji';
import {
  sampleOriginalFrameIndices,
  type OriginalFrameSample,
} from '../export/gifEncoder';

export const GIF_MAX_DIMENSION = 8192;
export const GIF_MAX_RAW_PIXELS = 25_000_000;
export const GIF_MAX_INPUT_FRAMES = 600;
export const GIF_MAX_STORED_FRAMES = 120;
export const GIF_MAX_STORED_PIXELS = 32_000_000;

export interface GifDecodePlan {
  targetWidth: number;
  targetHeight: number;
  scale: number;
  sampleSlices: OriginalFrameSample[];
}

/**
 * Computes a bounded memory plan for decoding animated GIFs so long/high-res GIFs
 * never exhaust browser memory while preserving total playback timing.
 */
export function computeGifDecodePlan(
  rawWidth: number,
  rawHeight: number,
  numFrames: number,
): GifDecodePlan {
  if (numFrames <= 0) {
    throw new Error('GIFフレームが見つかりませんでした。');
  }
  if (
    rawWidth <= 0 ||
    rawHeight <= 0 ||
    rawWidth > GIF_MAX_DIMENSION ||
    rawHeight > GIF_MAX_DIMENSION ||
    rawWidth * rawHeight > GIF_MAX_RAW_PIXELS
  ) {
    throw new Error(
      'GIF画像の解像度が大きすぎるため読み込めません（上限 8192px / 2500万画素）。',
    );
  }
  if (numFrames > GIF_MAX_INPUT_FRAMES) {
    throw new Error(
      `GIFのフレーム数が多すぎるため読み込めません（上限 ${GIF_MAX_INPUT_FRAMES}フレーム）。`,
    );
  }

  const sampleSlices: OriginalFrameSample[] =
    numFrames > GIF_MAX_STORED_FRAMES
      ? sampleOriginalFrameIndices(numFrames, GIF_MAX_STORED_FRAMES)
      : Array.from({ length: numFrames }, (_, i) => ({
          index: i,
          nextIndex: i + 1,
        }));

  const storedCount = sampleSlices.length;
  const maxSide = storedCount === 1 ? 1024 : 512;
  const dimScale = maxSide / Math.max(rawWidth, rawHeight);
  const totalRawPixels = rawWidth * rawHeight * storedCount;
  const budgetScale =
    totalRawPixels > GIF_MAX_STORED_PIXELS
      ? Math.sqrt(GIF_MAX_STORED_PIXELS / totalRawPixels)
      : 1;

  const scale = Math.min(1, dimScale, budgetScale);
  const targetWidth = Math.max(1, Math.round(rawWidth * scale));
  const targetHeight = Math.max(1, Math.round(rawHeight * scale));

  return {
    targetWidth,
    targetHeight,
    scale,
    sampleSlices,
  };
}

/**
 * Decodes all frames of an animated/static GIF sequentially into bounded RGBA canvases
 * while faithfully honoring GIF disposal methods (0/1 keep, 2 clear rect, 3 restore).
 */
export function loadGifBuffer(
  bytes: Uint8Array,
  fileName: string,
  baseName: string,
): LoadedMedia {
  const reader = new GifReader(bytes);
  const width = reader.width;
  const height = reader.height;
  const numFrames = reader.numFrames();
  const plan = computeGifDecodePlan(width, height, numFrames);

  const compCanvas = document.createElement('canvas');
  compCanvas.width = width;
  compCanvas.height = height;
  const compCtx = compCanvas.getContext('2d', { willReadFrequently: true });
  if (!compCtx) {
    throw new Error('Canvas 2D コンテキストの初期化に失敗しました。');
  }

  const scratch = new Uint8ClampedArray(width * height * 4);
  const frames: SourceFrame[] = [];
  let prevBackup: ImageData | null = null;
  let sliceCursor = 0;

  for (let i = 0; i < numFrames; i++) {
    const info = reader.frameInfo(i);

    if (info.disposal === 3) {
      prevBackup = compCtx.getImageData(0, 0, width, height);
    }

    const current = compCtx.getImageData(0, 0, width, height);
    scratch.set(current.data);
    reader.decodeAndBlitFrameRGBA(i, scratch);

    const nextImageData = new ImageData(new Uint8ClampedArray(scratch), width, height);
    compCtx.putImageData(nextImageData, 0, 0);

    // GIF delay is in centiseconds; clamp 0/1cs to 50ms/20ms browser safe minimum
    const rawMs = info.delay * 10;
    const delayMs = rawMs <= 10 ? 50 : Math.max(20, rawMs);

    const activeSlice = plan.sampleSlices[sliceCursor];
    if (activeSlice) {
      if (i === activeSlice.index) {
        const frameCanvas = document.createElement('canvas');
        frameCanvas.width = plan.targetWidth;
        frameCanvas.height = plan.targetHeight;
        const fCtx = frameCanvas.getContext('2d', { willReadFrequently: true });
        if (fCtx) {
          fCtx.imageSmoothingEnabled = true;
          fCtx.imageSmoothingQuality = 'high';
          fCtx.drawImage(compCanvas, 0, 0, plan.targetWidth, plan.targetHeight);
        }
        frames.push({ canvas: frameCanvas, delayMs });
      } else if (frames.length > 0) {
        frames[frames.length - 1].delayMs += delayMs;
      }

      if (i + 1 >= activeSlice.nextIndex) {
        sliceCursor++;
      }
    }

    // Apply disposal after rendering this frame
    if (info.disposal === 2) {
      compCtx.clearRect(info.x, info.y, info.width, info.height);
    } else if (info.disposal === 3 && prevBackup) {
      compCtx.putImageData(prevBackup, 0, 0);
    }
  }

  compCanvas.width = 0;
  compCanvas.height = 0;

  return {
    fileName,
    baseName,
    format: 'gif',
    width: plan.targetWidth,
    height: plan.targetHeight,
    canvas: frames[0].canvas,
    frames,
  };
}

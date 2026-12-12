import { GifReader } from 'omggif';
import type { LoadedMedia, SourceFrame } from '../../types/emoji';
import { forEachGifFrame } from '../export/gifDecoder';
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

  // Decode into a single mutable image. Only frames we actually keep need
  // to reach a canvas, and only downscaling needs a full-size source canvas.
  const image = new ImageData(width, height);
  const source = plan.scale < 1 ? document.createElement('canvas') : null;
  if (source) {
    source.width = width;
    source.height = height;
  }
  const sourceCtx = source?.getContext('2d', { willReadFrequently: true });
  if (source && !sourceCtx) {
    throw new Error('Canvas 2D コンテキストの初期化に失敗しました。');
  }
  const frames: SourceFrame[] = [];
  try {
    forEachGifFrame(reader, image.data, (index, delayMs) => {
      if (index !== plan.sampleSlices[frames.length]?.index) {
        frames[frames.length - 1].delayMs += delayMs;
        return;
      }
      const canvas = document.createElement('canvas');
      canvas.width = plan.targetWidth;
      canvas.height = plan.targetHeight;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        throw new Error('Canvas 2D コンテキストの初期化に失敗しました。');
      }
      if (source && sourceCtx) {
        sourceCtx.putImageData(image, 0, 0);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(source, 0, 0, plan.targetWidth, plan.targetHeight);
      } else {
        ctx.putImageData(image, 0, 0);
      }
      frames.push({ canvas, delayMs });
    });
  } finally {
    if (source) {
      source.width = 0;
      source.height = 0;
    }
  }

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

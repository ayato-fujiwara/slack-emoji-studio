import { GifReader } from 'omggif';
import type { LoadedMedia, SourceFrame } from '../../types/emoji';

/**
 * Decodes all frames of an animated/static GIF into independent RGBA canvases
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

  if (numFrames <= 0) {
    throw new Error('GIFフレームが見つかりませんでした。');
  }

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

    // Snapshot full composited frame
    const frameCanvas = document.createElement('canvas');
    frameCanvas.width = width;
    frameCanvas.height = height;
    const fCtx = frameCanvas.getContext('2d', { willReadFrequently: true });
    if (fCtx) {
      fCtx.drawImage(compCanvas, 0, 0);
    }

    // GIF delay is in centiseconds; clamp 0/1cs to 50ms/20ms browser safe minimum
    const rawMs = info.delay * 10;
    const delayMs = rawMs <= 10 ? 50 : Math.max(20, rawMs);
    frames.push({ canvas: frameCanvas, delayMs });

    // Apply disposal after rendering this frame
    if (info.disposal === 2) {
      compCtx.clearRect(info.x, info.y, info.width, info.height);
    } else if (info.disposal === 3 && prevBackup) {
      compCtx.putImageData(prevBackup, 0, 0);
    }
  }

  return {
    fileName,
    baseName,
    format: 'gif',
    width,
    height,
    canvas: frames[0].canvas,
    frames,
  };
}

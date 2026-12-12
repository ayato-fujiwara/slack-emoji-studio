import { GifReader } from 'omggif';

export interface DecodedGifFrame {
  rgba: Uint8ClampedArray;
  delayMs: number;
  startMs: number;
  endMs: number;
}

export interface DecodedGifPlayback {
  width: number;
  height: number;
  frames: DecodedGifFrame[];
  totalDurationMs: number;
}

/**
 * Decodes an encoded GIF byte array into full composited RGBA frames with timing intervals
 * (pure Uint8ClampedArray implementation supporting disposal 0/1/2/3 without DOM Canvas).
 */
export function decodeGifForPlayback(bytes: Uint8Array): DecodedGifPlayback {
  const reader = new GifReader(bytes);
  const width = reader.width;
  const height = reader.height;
  const numFrames = reader.numFrames();
  const pixelBytes = width * height * 4;

  const comp = new Uint8ClampedArray(pixelBytes);
  const prevBackup = new Uint8ClampedArray(pixelBytes);
  const frames: DecodedGifFrame[] = [];
  let cursorMs = 0;

  for (let i = 0; i < numFrames; i++) {
    const info = reader.frameInfo(i);
    if (info.disposal === 3) {
      prevBackup.set(comp);
    }

    reader.decodeAndBlitFrameRGBA(i, comp);

    const rawMs = info.delay * 10;
    const delayMs = rawMs <= 10 ? 50 : Math.max(20, rawMs);
    const startMs = cursorMs;
    const endMs = startMs + delayMs;
    cursorMs = endMs;

    frames.push({
      rgba: new Uint8ClampedArray(comp),
      delayMs,
      startMs,
      endMs,
    });

    if (info.disposal === 2) {
      const x0 = Math.max(0, info.x);
      const y0 = Math.max(0, info.y);
      const x1 = Math.min(width, info.x + info.width);
      const y1 = Math.min(height, info.y + info.height);
      for (let y = y0; y < y1; y++) {
        let rowStart = (y * width + x0) * 4;
        const rowEnd = (y * width + x1) * 4;
        while (rowStart < rowEnd) {
          comp[rowStart++] = 0;
        }
      }
    } else if (info.disposal === 3) {
      comp.set(prevBackup);
    }
  }

  return {
    width,
    height,
    frames,
    totalDurationMs: Math.max(20, cursorMs),
  };
}

/**
 * Finds the active frame index for a given elapsed time within variable-delay frames.
 */
export function findFrameIndexAtTimeMs(
  delaysMs: readonly number[],
  elapsedMs: number,
): number {
  if (delaysMs.length <= 1) return 0;
  let total = 0;
  for (let i = 0; i < delaysMs.length; i++) {
    total += Math.max(20, delaysMs[i]);
  }
  if (total <= 0) return 0;

  const wrapped = ((elapsedMs % total) + total) % total;
  let acc = 0;
  for (let i = 0; i < delaysMs.length; i++) {
    acc += Math.max(20, delaysMs[i]);
    if (wrapped < acc) return i;
  }
  return delaysMs.length - 1;
}

/**
 * Computes a normalized [0, 1) timeline progress landing deterministically inside `frameIndex`.
 */
export function getFrameStartProgress(
  delaysMs: readonly number[],
  frameIndex: number,
): number {
  if (delaysMs.length <= 1) return 0;
  const clampedIdx = Math.max(0, Math.min(delaysMs.length - 1, frameIndex));
  let total = 0;
  let start = 0;
  for (let i = 0; i < delaysMs.length; i++) {
    const d = Math.max(20, delaysMs[i]);
    if (i < clampedIdx) start += d;
    total += d;
  }
  if (total <= 0) return 0;
  return Math.max(0, Math.min(0.9999, (start + 0.5) / total));
}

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

/** The caller can copy or downsample the shared buffer before disposal. */
export function forEachGifFrame(
  reader: GifReader,
  comp: Uint8ClampedArray,
  onFrame: (index: number, delayMs: number) => void,
): void {
  const { width, height } = reader;
  let prevBackup: Uint8ClampedArray | undefined;
  for (let i = 0; i < reader.numFrames(); i++) {
    const info = reader.frameInfo(i);
    if (!info.width || !info.height ||
        info.x + info.width > width || info.y + info.height > height) {
      throw new Error('GIFフレームの範囲が不正です。画像を再書き出ししてください。');
    }
    if (info.disposal === 3) {
      prevBackup ??= new Uint8ClampedArray(comp.length);
      prevBackup.set(comp);
    }

    reader.decodeAndBlitFrameRGBA(i, comp);
    const rawMs = info.delay * 10;
    onFrame(i, rawMs <= 10 ? 50 : rawMs);

    if (info.disposal === 2) {
      for (let y = info.y; y < info.y + info.height; y++) {
        const start = (y * width + info.x) * 4;
        comp.fill(0, start, start + info.width * 4);
      }
    } else if (info.disposal === 3 && prevBackup) {
      comp.set(prevBackup);
    }
  }
}

/** Retain every composited frame for the small, already-encoded output preview. */
export function decodeGifForPlayback(bytes: Uint8Array): DecodedGifPlayback {
  const reader = new GifReader(bytes);
  const { width, height } = reader;
  const comp = new Uint8ClampedArray(width * height * 4);
  const frames: DecodedGifFrame[] = [];
  let cursorMs = 0;
  forEachGifFrame(reader, comp, (_, delayMs) => {
    const startMs = cursorMs;
    cursorMs += delayMs;
    frames.push({ rgba: comp.slice(), delayMs, startMs, endMs: cursorMs });
  });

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

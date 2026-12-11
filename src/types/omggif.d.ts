declare module 'omggif' {
  export interface GifFrameInfo {
    x: number;
    y: number;
    width: number;
    height: number;
    has_local_palette: boolean;
    palette_offset: number | null;
    palette_size: number | null;
    data_offset: number;
    data_length: number;
    transparent_index: number | null;
    interlaced: boolean;
    delay: number;
    disposal: number;
  }

  export class GifReader {
    readonly width: number;
    readonly height: number;
    constructor(buf: Uint8Array);
    numFrames(): number;
    loopCount(): number | null;
    frameInfo(frameNum: number): GifFrameInfo;
    decodeAndBlitFrameRGBA(frameNum: number, pixels: Uint8Array | Uint8ClampedArray): void;
  }

  export class GifWriter {
    constructor(
      buf: Uint8Array,
      width: number,
      height: number,
      options?: { loop?: number; palette?: number[]; background?: number },
    );
    addFrame(
      x: number,
      y: number,
      w: number,
      h: number,
      indexedPixels: Uint8Array | number[],
      options?: {
        palette?: number[];
        delay?: number;
        disposal?: number;
        transparent?: number;
      },
    ): number;
    end(): number;
  }
}

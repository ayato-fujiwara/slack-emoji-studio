import type { GifBinaryVerification } from '../../types/emoji';

export const SLACK_EMOJI_MAX_BYTES = 131_072; // Exclusive upper bound (128 KiB)
export const SLACK_EMOJI_SAFE_TARGET_BYTES = 128_000;
export const SLACK_EMOJI_MAX_FRAMES = 50;

export function isUnderSlackByteLimit(byteSize: number): boolean {
  return byteSize > 0 && byteSize < SLACK_EMOJI_MAX_BYTES;
}

/**
 * Inspects raw GIF89a binary bytes directly to verify Slack compatibility:
 * - GIF89a header & 128x128 dimensions
 * - NETSCAPE2.0 loopCount === 0 (infinite)
 * - Graphic Control Extensions (disposal === 2, transparent === 1, delays in centiseconds >= 2)
 */
export function verifyGifBytes(bytes: Uint8Array): GifBinaryVerification {
  if (bytes.length < 14) {
    return {
      valid: false,
      width: 0,
      height: 0,
      frameCount: 0,
      disposals: [],
      transparentFlags: [],
      delaysCs: [],
      loopCount: null,
      byteSize: bytes.length,
      underFrameLimit: false,
      underSlackLimit: false,
    };
  }

  const header = String.fromCharCode(
    bytes[0],
    bytes[1],
    bytes[2],
    bytes[3],
    bytes[4],
    bytes[5],
  );
  const validHeader = header === 'GIF89a' || header === 'GIF87a';
  const width = bytes[6] | (bytes[7] << 8);
  const height = bytes[8] | (bytes[9] << 8);

  const disposals: number[] = [];
  const transparentFlags: number[] = [];
  const delaysCs: number[] = [];
  let loopCount: number | null = null;
  let frameCount = 0;
  let hasTrailer = false;
  let controlsMatch = true;

  // Walk GIF blocks carefully so LZW payload bytes cannot be misidentified as GCE markers
  let p = 13;
  const packed = bytes[10];
  if ((packed & 0x80) !== 0) {
    const gctSize = 1 << ((packed & 0x07) + 1);
    p += gctSize * 3;
  }

  const skipSubBlocks = () => {
    while (p < bytes.length) {
      const len = bytes[p++];
      if (len === 0) break;
      p += len;
    }
  };

  while (p < bytes.length) {
    const introducer = bytes[p++];
    if (introducer === 0x3b) {
      hasTrailer = true;
      break; // Trailer
    } else if (introducer === 0x21) {
      if (p >= bytes.length) break;
      const label = bytes[p++];
      if (label === 0xf9) {
        // Graphic Control Extension (fixed 4-byte block + 0x00 terminator)
        const blockSize = bytes[p++];
        if (blockSize === 4 && bytes[p + 4] === 0) {
          const gcePacked = bytes[p];
          disposals.push((gcePacked >> 2) & 0x07);
          transparentFlags.push(gcePacked & 0x01);
          const delayCs = bytes[p + 1] | (bytes[p + 2] << 8);
          delaysCs.push(delayCs);
          p += 5;
        } else {
          break;
        }
      } else if (label === 0xff) {
        // Application Extension
        const blockSize = bytes[p++];
        if (blockSize === 11 && p + 11 < bytes.length) {
          const appId = String.fromCharCode(...bytes.slice(p, p + 11));
          p += 11;
          if (
            appId === 'NETSCAPE2.0' &&
            p + 4 < bytes.length &&
            bytes[p] === 0x03 &&
            bytes[p + 1] === 0x01
          ) {
            loopCount = bytes[p + 2] | (bytes[p + 3] << 8);
          }
          skipSubBlocks();
        } else {
          p += blockSize;
          skipSubBlocks();
        }
      } else {
        skipSubBlocks();
      }
    } else if (introducer === 0x2c) {
      // Image Descriptor (9 bytes)
      if (p + 9 > bytes.length) break;
      frameCount++;
      // The Studio encoder writes one graphic control extension before each image.
      if (disposals.length !== frameCount) controlsMatch = false;
      const imgPacked = bytes[p + 8];
      p += 9;
      if ((imgPacked & 0x80) !== 0) {
        const lctSize = 1 << ((imgPacked & 0x07) + 1);
        p += lctSize * 3;
      }
      if (p < bytes.length) {
        p++; // LZW min code size
      }
      skipSubBlocks();
    } else {
      break;
    }
  }

  const valid = validHeader && hasTrailer && frameCount > 0;
  const underFrameLimit = frameCount > 0 && frameCount <= SLACK_EMOJI_MAX_FRAMES;
  const underSlackLimit =
    valid && underFrameLimit && isUnderSlackByteLimit(bytes.length) &&
    width === 128 && height === 128 && loopCount === 0 &&
    controlsMatch && disposals.length === frameCount &&
    disposals.every((d) => d === 2) && transparentFlags.every((t) => t === 1) &&
    delaysCs.every((d) => d >= 2);

  return {
    valid,
    width,
    height,
    frameCount,
    disposals,
    transparentFlags,
    delaysCs,
    loopCount,
    byteSize: bytes.length,
    underFrameLimit,
    underSlackLimit,
  };
}

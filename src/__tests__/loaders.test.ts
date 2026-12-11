import { readFileSync } from 'node:fs';
import { initializeCanvas, readPsd, writePsdUint8Array } from 'ag-psd';
import { GifReader } from 'omggif';
import { describe, expect, it } from 'vitest';
import { encodeFramesToGifBytes } from '../lib/export/gifEncoder';
import { hasPdfHeader } from '../lib/loaders/aiPdfLoader';
import { hasHeicHeader } from '../lib/loaders/heicLoader';
import { detectFormat, sanitizeEmojiName } from '../lib/loaders';

describe('media format loaders & parsers', () => {
  it('validates PDF-compatible .ai header and rejects legacy non-PDF headers', () => {
    const validPdf = new TextEncoder().encode('%PDF-1.6\n%âãÏÓ\n');
    expect(hasPdfHeader(validPdf)).toBe(true);

    const legacyPs = new TextEncoder().encode('%!PS-Adobe-3.0\n%%Creator: Adobe Illustrator\n');
    expect(hasPdfHeader(legacyPs)).toBe(false);
  });

  it('round-trips PSD layer structure via ag-psd without Canvas dependency', () => {
    initializeCanvas(
      (width, height) => ({ width, height }) as unknown as HTMLCanvasElement,
      undefined,
      (width, height) =>
        ({
          width,
          height,
          data: new Uint8ClampedArray(width * height * 4),
        }) as unknown as ImageData,
    );

    const psdBytes = writePsdUint8Array({
      width: 32,
      height: 32,
      children: [
        {
          name: 'Background',
          hidden: false,
          imageData: {
            width: 32,
            height: 32,
            data: new Uint8ClampedArray(32 * 32 * 4).fill(255),
          },
        },
        {
          name: 'Shark',
          hidden: false,
          imageData: {
            width: 16,
            height: 16,
            data: new Uint8ClampedArray(16 * 16 * 4).fill(180),
          },
        },
      ],
    });

    const parsed = readPsd(psdBytes, { useImageData: true });
    expect(parsed.width).toBe(32);
    expect(parsed.height).toBe(32);
    expect(parsed.children?.length).toBe(2);
    expect(parsed.children?.[0]?.name).toBe('Background');
    expect(parsed.children?.[1]?.name).toBe('Shark');
  });

  it('round-trips animated GIF frames & delays via omggif', () => {
    const f1 = new Uint8ClampedArray(16 * 16 * 4);
    const f2 = new Uint8ClampedArray(16 * 16 * 4);
    f1[3] = 255;
    f2[3] = 255;
    const gifBytes = encodeFramesToGifBytes({
      width: 16,
      height: 16,
      framesRgba: [f1, f2],
      delaysMs: [40, 80],
      maxColors: 16,
      perFramePalette: false,
      dither: false,
    });

    const reader = new GifReader(gifBytes);
    expect(reader.numFrames()).toBe(2);
    expect(reader.frameInfo(0).delay).toBe(4);
    expect(reader.frameInfo(1).delay).toBe(8);
  });

  it('sanitizes Japanese/mixed filenames into Slack-friendly emoji slugs', () => {
    expect(sanitizeEmojiName('Shark_footage_サメのぬいぐるみ.ai')).toBe(
      'shark_footage',
    );
    expect(sanitizeEmojiName('サメだけ.png')).toBe('custom_emoji');
  });

  it('bundles valid PDF-compatible shark.ai sample in public/samples/shark.ai', () => {
    const sampleUrl = new URL('../../public/samples/shark.ai', import.meta.url);
    const bytes = readFileSync(sampleUrl);
    expect(bytes.length).toBeGreaterThan(100_000);
    expect(hasPdfHeader(new Uint8Array(bytes))).toBe(true);
  });

  it('detects .heic/.heif files and validates ISO BMFF ftyp HEIC header', () => {
    const fakeHeic = new File([new Uint8Array([0])], 'IMG_1234.HEIC', {
      type: 'image/heic',
    });
    const fakeHeif = new File([new Uint8Array([0])], 'photo.heif', { type: '' });
    expect(detectFormat(fakeHeic)).toBe('heic');
    expect(detectFormat(fakeHeif)).toBe('heic');

    // Minimal valid ISO BMFF ftyp box with major brand 'heic'
    const validHeicBytes = new Uint8Array([
      0x00, 0x00, 0x00, 0x18,
      0x66, 0x74, 0x79, 0x70, // ftyp
      0x68, 0x65, 0x69, 0x63, // heic
      0x00, 0x00, 0x00, 0x00,
      0x6d, 0x69, 0x66, 0x31, // mif1
      0x68, 0x65, 0x69, 0x63, // heic
    ]);
    expect(hasHeicHeader(validHeicBytes)).toBe(true);
    expect(hasHeicHeader(new TextEncoder().encode('%PDF-1.6'))).toBe(false);
  });
});

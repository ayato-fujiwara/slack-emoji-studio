import { readFileSync } from 'node:fs';
import { initializeCanvas, readPsd, writePsdUint8Array } from 'ag-psd';
import { GifReader } from 'omggif';
import { describe, expect, it } from 'vitest';
import { encodeFramesToGifBytes } from '../lib/export/gifEncoder';
import { hasPdfHeader, loadAiOrPdf } from '../lib/loaders/aiPdfLoader';
import {
  computeGifDecodePlan,
  GIF_MAX_STORED_FRAMES,
  GIF_MAX_STORED_PIXELS,
} from '../lib/loaders/gifLoader';
import { hasHeicHeader } from '../lib/loaders/heicLoader';
import {
  assertPsdDecodeBudget,
  computeNormalizedPsdBounds,
  loadPsdBuffer,
  mapPsdBlendMode,
  PSD_MAX_DIMENSION,
  scaleLayerBounds,
} from '../lib/loaders/psdLoader';
import { detectFormat, sanitizeEmojiName } from '../lib/loaders';
import {
  getUncroppedBaseCanvas,
  isPsdLayerVisibilityUnmodified,
} from '../lib/processing/preprocess';
import type { LoadedMedia, PsdLayerItem } from '../types/emoji';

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

  it('bundles valid vector and photo samples with thumbnails in public/samples/', () => {
    const vectorBytes = readFileSync(
      new URL('../../public/samples/shark-vector.ai', import.meta.url),
    );
    expect(vectorBytes.length).toBeGreaterThan(100_000);
    expect(hasPdfHeader(new Uint8Array(vectorBytes))).toBe(true);

    const vectorThumb = readFileSync(
      new URL('../../public/samples/shark-vector-thumb.png', import.meta.url),
    );
    expect(Array.from(vectorThumb.subarray(0, 4))).toEqual([
      0x89, 0x50, 0x4e, 0x47,
    ]);

    const photoBytes = readFileSync(
      new URL('../../public/samples/shark-photo.jpg', import.meta.url),
    );
    expect(photoBytes.length).toBeGreaterThan(50_000);
    expect(Array.from(photoBytes.subarray(0, 3))).toEqual([0xff, 0xd8, 0xff]);

    const photoThumb = readFileSync(
      new URL('../../public/samples/shark-photo-thumb.jpg', import.meta.url),
    );
    expect(photoThumb.length).toBeGreaterThan(1_000);
    expect(Array.from(photoThumb.subarray(0, 3))).toEqual([0xff, 0xd8, 0xff]);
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

  it('rejects oversized PSD dimensions before reading any pixel data', async () => {
    // A PSD header and three empty metadata sections, with no raster bytes.
    const buffer = new ArrayBuffer(38);
    const header = new DataView(buffer);
    header.setUint32(0, 0x38425053); // 8BPS
    header.setUint16(4, 1);
    header.setUint16(12, 3);
    header.setUint32(14, 1);
    header.setUint32(18, 16_385);
    header.setUint16(22, 8);
    header.setUint16(24, 3);
    await expect(loadPsdBuffer(buffer, 'wide.psd', 'wide')).rejects.toThrow(/解像度が大きすぎる/);
  });

  it('accounts for PSD groups, hidden layers, masks and channel depth before decoding', () => {
    const regular = { left: 0, top: 0, right: 1024, bottom: 1024 };
    expect(() => assertPsdDecodeBudget({
      width: 1024, height: 1024, children: Array(16).fill(regular),
    })).not.toThrow();
    const large = { left: -1000, top: 0, right: 5000, bottom: 6000 };
    const media = { width: 6000, height: 6000 };
    expect(() => assertPsdDecodeBudget({ ...media, children: [large] })).not.toThrow();
    expect(() => assertPsdDecodeBudget({
      ...media, children: [{ children: [{ ...large, hidden: true, mask: large }] }],
    })).toThrow(/レイヤー/);
    expect(() => assertPsdDecodeBudget({
      ...media, bitsPerChannel: 16, children: [large],
    })).toThrow(/レイヤー/);
  });

  it('normalizes oversized PSD bounds, aligns scaled layer edges, and maps blend modes', () => {
    const norm = computeNormalizedPsdBounds(4000, 3000);
    expect(norm.width).toBe(PSD_MAX_DIMENSION);
    expect(norm.height).toBe(1152);
    expect(norm.scale).toBeCloseTo(1536 / 4000, 6);

    const small = computeNormalizedPsdBounds(800, 600);
    expect(small).toEqual({ width: 800, height: 600, scale: 1 });

    // Adjacent tiles remain seamless with zero 1px gap
    const leftTile = scaleLayerBounds(0, 0, 2000, 3000, norm.scale);
    const rightTile = scaleLayerBounds(2000, 0, 2000, 3000, norm.scale);
    expect(leftTile.left + leftTile.width).toBe(rightTile.left);
    expect(rightTile.left + rightTile.width).toBe(norm.width);

    expect(mapPsdBlendMode('multiply')).toBe('multiply');
    expect(mapPsdBlendMode('color dodge')).toBe('color-dodge');
    expect(mapPsdBlendMode('linear dodge')).toBe('lighter');
    expect(mapPsdBlendMode('pass through')).toBe('source-over');
    expect(mapPsdBlendMode(undefined)).toBe('source-over');
  });

  it('preserves psdCompositeCanvas when layer visibility is unmodified', () => {
    const compositeCanvas = { id: 'psd-composite' } as unknown as HTMLCanvasElement;
    const baseCanvas = { id: 'base' } as unknown as HTMLCanvasElement;
    const layers: PsdLayerItem[] = [
      {
        id: '0',
        name: 'BG',
        visible: true,
        initialVisible: true,
        opacity: 1,
        blendMode: 'source-over',
        left: 0,
        top: 0,
        canvas: null,
        isLikelyBackground: true,
      },
      {
        id: '1',
        name: 'Glow',
        visible: true,
        initialVisible: true,
        opacity: 0.8,
        blendMode: 'screen',
        left: 0,
        top: 0,
        canvas: null,
        isLikelyBackground: false,
      },
    ];

    const media: LoadedMedia = {
      fileName: 'art.psd',
      baseName: 'art',
      format: 'psd',
      width: 128,
      height: 128,
      canvas: baseCanvas,
      psdLayers: layers,
      psdCompositeCanvas: compositeCanvas,
    };

    expect(isPsdLayerVisibilityUnmodified(layers)).toBe(true);
    expect(getUncroppedBaseCanvas(media, { selectedGifFrameIndex: 0 })).toBe(
      compositeCanvas,
    );

    const toggledLayers = layers.map((l, idx) =>
      idx === 0 ? { ...l, visible: false } : l,
    );
    expect(isPsdLayerVisibilityUnmodified(toggledLayers)).toBe(false);
  });

  it('reports format-specific recovery guidance for corrupt PDF vs non-PDF AI and detects PDF MIME', async () => {
    const badBytes = new TextEncoder().encode('not a pdf');
    await expect(
      loadAiOrPdf(badBytes, 'broken.pdf', 'broken', 'pdf'),
    ).rejects.toThrow(/有効なPDFデータが見つかりませんでした/);
    await expect(
      loadAiOrPdf(badBytes, 'legacy.ai', 'legacy', 'ai'),
    ).rejects.toThrow(/この \.ai ファイルにはPDF互換データが含まれていません/);

    const pdfNoExt = new File([new Uint8Array([0])], 'document', {
      type: 'application/pdf',
    });
    expect(detectFormat(pdfNoExt)).toBe('pdf');
  });

  it('bounds memory budget for oversized or long animated GIFs', () => {
    const plan = computeGifDecodePlan(1920, 1080, 200);
    expect(plan.sampleSlices.length).toBe(GIF_MAX_STORED_FRAMES);
    expect(
      plan.targetWidth * plan.targetHeight * plan.sampleSlices.length,
    ).toBeLessThanOrEqual(GIF_MAX_STORED_PIXELS);
    expect(Math.max(plan.targetWidth, plan.targetHeight)).toBeLessThanOrEqual(512);

    expect(() => computeGifDecodePlan(10000, 1000, 10)).toThrow(
      /解像度が大きすぎる/,
    );
    expect(() => computeGifDecodePlan(128, 128, 700)).toThrow(
      /フレーム数が多すぎる/,
    );
  });
});

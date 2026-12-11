import type { LoadedMedia } from '../../types/emoji';
import { loadRasterOrSvg } from './rasterLoader';

const HEIC_BRANDS = new Set([
  'heic',
  'heix',
  'hevc',
  'hevx',
  'heim',
  'heis',
  'hevm',
  'hevs',
  'mif1',
  'msf1',
]);

/**
 * Checks whether raw bytes begin with an ISO BMFF `ftyp` box matching HEIC/HEIF brands.
 */
export function hasHeicHeader(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  const boxType = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
  if (boxType !== 'ftyp') return false;

  const boxSize = Math.min(
    bytes.length,
    ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0,
  );
  const scanEnd = Math.min(Math.max(12, boxSize), Math.min(bytes.length, 64));

  for (let offset = 8; offset + 4 <= scanEnd; offset += 4) {
    if (offset === 12) continue; // minor_version field
    const brand = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3],
    );
    if (HEIC_BRANDS.has(brand)) return true;
  }
  return false;
}

export async function loadHeicFile(
  file: Blob,
  fileName: string,
  baseName: string,
): Promise<LoadedMedia> {
  try {
    const { heicTo } = await import('heic-to');
    const pngBlob = await heicTo({
      blob: file,
      type: 'image/png',
    });
    const decoded = await loadRasterOrSvg(pngBlob, fileName, baseName, 'png');
    return {
      ...decoded,
      format: 'heic',
    };
  } catch (heicErr) {
    // Fallback: try native browser image decoding (e.g. Safari native HEIC or misnamed JPEG/PNG)
    try {
      const decoded = await loadRasterOrSvg(file, fileName, baseName, 'png');
      return {
        ...decoded,
        format: 'heic',
      };
    } catch {
      const detail =
        heicErr instanceof Error ? ` (${heicErr.message})` : '';
      throw new Error(
        `HEIC / HEIF ファイルの読み込みに失敗しました${detail}。破損していない .heic / .heif ファイルかご確認ください。`,
      );
    }
  }
}

import type { LoadedMedia, SourceFormat } from '../../types/emoji';
import { loadAiOrPdf } from './aiPdfLoader';
import { loadHeicFile } from './heicLoader';
import { compositePsdLayers, loadPsdBuffer } from './psdLoader';
import { loadRasterOrSvg } from './rasterLoader';

export function sanitizeEmojiName(fileName: string): string {
  const withoutExt = fileName.replace(/\.[^/.]+$/, '');
  const ascii = withoutExt
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');
  return ascii.slice(0, 40) || 'custom_emoji';
}

export function detectFormat(file: File): SourceFormat | null {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.ai')) return 'ai';
  if (lower.endsWith('.pdf')) return 'pdf';
  if (lower.endsWith('.psd')) return 'psd';
  if (lower.endsWith('.gif')) return 'gif';
  if (lower.endsWith('.png')) return 'png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'jpg';
  if (lower.endsWith('.heic') || lower.endsWith('.heif')) return 'heic';
  if (lower.endsWith('.webp')) return 'webp';
  if (lower.endsWith('.svg')) return 'svg';

  const mime = file.type.toLowerCase();
  if (mime === 'application/pdf') return 'pdf';
  if (mime === 'application/postscript') return 'ai';
  if (mime === 'image/vnd.adobe.photoshop' || mime === 'application/x-photoshop') return 'psd';
  if (mime === 'image/gif') return 'gif';
  if (mime === 'image/png') return 'png';
  if (mime === 'image/jpeg') return 'jpg';
  if (
    mime === 'image/heic' ||
    mime === 'image/heif' ||
    mime === 'image/heic-sequence' ||
    mime === 'image/heif-sequence'
  ) {
    return 'heic';
  }
  if (mime === 'image/webp') return 'webp';
  if (mime === 'image/svg+xml') return 'svg';

  return null;
}

export async function loadMediaFile(file: File): Promise<LoadedMedia> {
  const format = detectFormat(file);
  if (!format || format === 'demo') {
    throw new Error(
      `未対応のファイル形式です (${file.name})。.ai / .psd / .png / .jpg / .heic / .gif / .svg / .webp / .pdf に対応しています。`,
    );
  }

  const baseName = sanitizeEmojiName(file.name);

  if (format === 'ai' || format === 'pdf') {
    const buffer = await file.arrayBuffer();
    return loadAiOrPdf(new Uint8Array(buffer), file.name, baseName, format);
  }

  if (format === 'psd') {
    const buffer = await file.arrayBuffer();
    return loadPsdBuffer(buffer, file.name, baseName);
  }

  if (format === 'gif') {
    const buffer = await file.arrayBuffer();
    const { loadGifBuffer } = await import('./gifLoader');
    return loadGifBuffer(new Uint8Array(buffer), file.name, baseName);
  }

  if (format === 'heic') {
    return loadHeicFile(file, file.name, baseName);
  }

  return loadRasterOrSvg(file, file.name, baseName, format);
}

export {
  loadSamplePreset,
  loadSampleSharkAi,
  SAMPLE_PRESETS,
  type SampleId,
} from './sampleLoader';
export { compositePsdLayers };
export { hasPdfHeader } from './aiPdfLoader';
export { hasHeicHeader } from './heicLoader';

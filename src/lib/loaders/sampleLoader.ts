import type { LoadedMedia } from '../../types/emoji';
import { loadAiOrPdf } from './aiPdfLoader';
import { loadRasterOrSvg } from './rasterLoader';

function getSampleUrl(fileName: string): string {
  const base = import.meta.env.BASE_URL || '/';
  const prefix = base.endsWith('/') ? base : `${base}/`;
  return `${prefix}samples/${fileName}`;
}

export type SampleId = 'shark-vector' | 'shark-photo';

export interface SamplePresetMeta {
  id: SampleId;
  title: string;
  subtitle: string;
  thumbUrl: string;
  isTransparent: boolean;
}

export const SAMPLE_VECTOR_THUMB_URL = getSampleUrl('shark-vector-thumb.png');
export const SAMPLE_SHARK_THUMB_URL = SAMPLE_VECTOR_THUMB_URL;

export const SAMPLE_PRESETS: readonly SamplePresetMeta[] = [
  {
    id: 'shark-vector',
    title: 'イラスト (.ai)',
    subtitle: '透過ベクター',
    thumbUrl: SAMPLE_VECTOR_THUMB_URL,
    isTransparent: true,
  },
  {
    id: 'shark-photo',
    title: '写真 (.jpg)',
    subtitle: 'トリミング・切り抜き',
    thumbUrl: getSampleUrl('shark-photo-thumb.jpg'),
    isTransparent: false,
  },
];

export async function loadSamplePreset(
  id: SampleId = 'shark-vector',
): Promise<LoadedMedia> {
  if (id === 'shark-photo') {
    const res = await fetch(getSampleUrl('shark-photo.jpg'));
    if (!res.ok) {
      throw new Error(`サンプル写真の読み込みに失敗しました (${res.status})`);
    }
    const blob = await res.blob();
    const file = new File([blob], 'shark-photo.jpg', {
      type: blob.type || 'image/jpeg',
    });
    return loadRasterOrSvg(file, 'shark-photo.jpg', 'shark_photo', 'jpg');
  }

  const res = await fetch(getSampleUrl('shark-vector.ai'));
  if (!res.ok) {
    throw new Error(`サンプル .ai の読み込みに失敗しました (${res.status})`);
  }
  const buf = await res.arrayBuffer();
  return loadAiOrPdf(
    new Uint8Array(buf),
    'shark-vector.ai',
    'shark',
    'ai',
  );
}

export async function loadSampleSharkAi(): Promise<LoadedMedia> {
  return loadSamplePreset('shark-vector');
}

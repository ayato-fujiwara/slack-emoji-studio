import type { LoadedMedia } from '../../types/emoji';
import { loadAiOrPdf } from './aiPdfLoader';

function getSampleUrl(fileName: string): string {
  const base = import.meta.env.BASE_URL || '/';
  const prefix = base.endsWith('/') ? base : `${base}/`;
  return `${prefix}samples/${fileName}`;
}

export const SAMPLE_SHARK_THUMB_URL = getSampleUrl('shark_thumb.png');

export async function loadSampleSharkAi(): Promise<LoadedMedia> {
  const res = await fetch(getSampleUrl('shark.ai'));
  if (!res.ok) {
    throw new Error(`サンプル .ai の読み込みに失敗しました (${res.status})`);
  }
  const buf = await res.arrayBuffer();
  return loadAiOrPdf(
    new Uint8Array(buf),
    'Shark_footage_サメのぬいぐるみ.ai',
    'shark',
    'ai',
  );
}

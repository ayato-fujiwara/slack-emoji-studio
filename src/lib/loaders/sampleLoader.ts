import type { LoadedMedia } from '../../types/emoji';
import { loadAiOrPdf } from './aiPdfLoader';

export async function loadSampleSharkAi(): Promise<LoadedMedia> {
  const base = import.meta.env.BASE_URL || '/';
  const prefix = base.endsWith('/') ? base : `${base}/`;
  const res = await fetch(`${prefix}samples/shark.ai`);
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

import type { EditorSettings, PngExportResult } from '../../types/emoji';
import { renderEmojiFrame } from '../animations/renderer';
import { countBorderClipPixels } from '../processing/geometry';
import type { PreparedSource } from '../processing/preprocess';

export async function exportStaticPng(
  prepared: PreparedSource,
  settings: EditorSettings,
): Promise<PngExportResult> {
  const staticSettings: EditorSettings = {
    ...settings,
    animation: 'static',
  };
  const canvas = renderEmojiFrame(prepared, staticSettings, 0, {
    outputSize: 128,
    forGif: false,
  });

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let borderClipPixels = 0;
  if (ctx) {
    const imgData = ctx.getImageData(0, 0, 128, 128);
    borderClipPixels = countBorderClipPixels(imgData.data, 128, 128, 8);
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('PNGの書き出しに失敗しました。'));
    }, 'image/png');
  });

  const bytes = new Uint8Array(await blob.arrayBuffer());
  const url = URL.createObjectURL(blob);
  const cleanName = (settings.emojiName || 'custom_emoji')
    .replace(/_(spin|ccw|cw|static)$/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_');

  return {
    blob,
    bytes,
    url,
    fileName: `${cleanName}_static.png`,
    borderClipPixels,
  };
}

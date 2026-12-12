import type { EditorSettings, PngExportResult } from '../../types/emoji';
import { normalizeSlackShortcode } from '../animations/registry';
import { renderEmojiFrame } from '../animations/renderer';
import {
  countBorderClipPixels,
  hasVisiblePixels,
} from '../processing/geometry';
import type { PreparedSource } from '../processing/preprocess';

export async function exportStaticPng(
  prepared: PreparedSource,
  settings: EditorSettings,
  explicitShortcode?: string,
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
  let hasVisibleContent = !prepared.bbox.isEmpty;
  if (ctx) {
    const imgData = ctx.getImageData(0, 0, 128, 128);
    borderClipPixels = countBorderClipPixels(imgData.data, 128, 128, 8);
    hasVisibleContent = hasVisiblePixels(imgData.data, 8);
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('PNGの書き出しに失敗しました。'));
    }, 'image/png');
  });

  const bytes = new Uint8Array(await blob.arrayBuffer());
  const url = URL.createObjectURL(blob);
  const rawName = explicitShortcode || settings.emojiName || 'custom_emoji_static';
  const cleanName = normalizeSlackShortcode(rawName);

  return {
    blob,
    bytes,
    url,
    fileName: `${cleanName}.png`,
    borderClipPixels,
    hasVisibleContent,
  };
}

import type { LoadedMedia, SourceFormat } from '../../types/emoji';

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('画像のデコードに失敗しました。'));
    img.src = src;
  });
}

function drawNormalizedImage(
  img: HTMLImageElement,
  targetMaxDim = 1024,
  scaleSvgToTarget = false,
): HTMLCanvasElement {
  const natW = img.naturalWidth || 512;
  const natH = img.naturalHeight || 512;
  const maxSide = Math.max(natW, natH, 1);

  let width = natW;
  let height = natH;
  if (scaleSvgToTarget || maxSide > targetMaxDim) {
    const scale = targetMaxDim / maxSide;
    width = Math.max(1, Math.round(natW * scale));
    height = Math.max(1, Math.round(natH * scale));
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Canvas 2D コンテキストの初期化に失敗しました。');
  }
  ctx.clearRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, width, height);
  return canvas;
}

export async function loadRasterOrSvg(
  file: Blob,
  fileName: string,
  baseName: string,
  format: Extract<SourceFormat, 'png' | 'jpg' | 'webp' | 'svg'>,
): Promise<LoadedMedia> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(url);
    const canvas = drawNormalizedImage(img, 1024, format === 'svg');
    return {
      fileName,
      baseName,
      format,
      width: canvas.width,
      height: canvas.height,
      canvas,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

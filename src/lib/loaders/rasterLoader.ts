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

const DEMO_SHARK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <g stroke="#1E293B" stroke-width="14" stroke-linecap="round" stroke-linejoin="round">
    <!-- Dorsal Fin -->
    <path d="M250 135 C270 60 325 46 340 120 C318 134 288 145 250 135 Z" fill="#5D87A8"/>
    <!-- Tail Fin -->
    <path d="M372 308 C422 292 464 252 478 214 C462 276 446 314 426 336 C458 358 474 396 472 426 C442 396 406 370 364 358 Z" fill="#5D87A8"/>
    <!-- Side Fin Back -->
    <path d="M168 232 C130 220 98 236 92 262 C118 266 152 260 178 250 Z" fill="#4B7292"/>
    <!-- Body -->
    <path d="M84 228 C72 162 128 110 218 112 C308 114 378 184 392 296 C398 346 368 386 322 374 C272 362 240 318 206 286 C166 250 112 260 84 228 Z" fill="#6D97B8"/>
    <!-- Pale Belly -->
    <path d="M96 226 C126 248 168 242 208 274 C244 304 274 348 318 362 C292 368 252 344 218 310 C176 268 122 266 96 226 Z" fill="#EDF3F8" stroke="none"/>
    <!-- Re-stroke belly seam softly -->
    <path d="M96 228 C132 252 174 250 212 284 C246 314 278 354 322 368" fill="none" stroke="#1E293B" stroke-width="10"/>
    <!-- Front Pectoral Fin -->
    <path d="M226 248 C206 306 232 346 266 346 C272 314 268 274 252 246 Z" fill="#5D87A8"/>
    <!-- Cute Open Pink Mouth -->
    <path d="M94 214 C118 228 148 226 164 210 C152 238 122 246 94 214 Z" fill="#F48FB1"/>
    <!-- Gills -->
    <path d="M196 196 C192 210 194 224 200 234" fill="none" stroke="#1E293B" stroke-width="9"/>
    <path d="M214 198 C210 212 212 224 218 234" fill="none" stroke="#1E293B" stroke-width="9"/>
    <!-- Eye -->
    <circle cx="144" cy="172" r="14" fill="#1E293B" stroke="none"/>
    <circle cx="140" cy="167" r="4.5" fill="#FFFFFF" stroke="none"/>
    <!-- Blush -->
    <ellipse cx="164" cy="194" rx="12" ry="7" fill="#F9A8D4" stroke="none" opacity="0.75"/>
  </g>
</svg>`;

export async function createDemoSharkMedia(): Promise<LoadedMedia> {
  const blob = new Blob([DEMO_SHARK_SVG], { type: 'image/svg+xml' });
  const media = await loadRasterOrSvg(blob, 'shark_plushie.svg', 'shark_plushie', 'svg');
  return {
    ...media,
    format: 'demo',
  };
}

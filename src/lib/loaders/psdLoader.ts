import type { BlendMode, Layer, Psd } from 'ag-psd';
import type { LoadedMedia, PsdLayerItem } from '../../types/emoji';

export const PSD_MAX_DIMENSION = 1536;
const PSD_MAX_RAW_DIMENSION = 16_384;
const PSD_MAX_RGBA_PIXELS = 100_000_000;

// ag-psd decodes layers at full resolution before Studio can downscale them.
// Apply the existing pixel budget to the composite, all layers and masks.
export function assertPsdDecodeBudget(psd: Psd): void {
  const { width, height } = psd;
  if (
    width <= 0 || height <= 0 ||
    width > PSD_MAX_RAW_DIMENSION || height > PSD_MAX_RAW_DIMENSION ||
    width * height > PSD_MAX_RGBA_PIXELS
  ) {
    throw new Error(
      'PSDファイルの解像度が大きすぎるため読み込めません。縮小して書き出してから再度お試しください。',
    );
  }

  const bytesPerChannel = Math.max(1, (psd.bitsPerChannel ?? 8) / 8);
  let pixels = width * height;
  const pending = [...(psd.children ?? [])];
  while (pending.length) {
    const layer = pending.pop()!;
    if (layer.children) pending.push(...layer.children);
    for (const bounds of [layer, layer.mask, layer.realMask]) {
      if (!bounds) continue;
      const w = (bounds.right ?? 0) - (bounds.left ?? 0);
      const h = (bounds.bottom ?? 0) - (bounds.top ?? 0);
      if (w <= 0 || h <= 0) continue;
      if (w > PSD_MAX_RAW_DIMENSION || h > PSD_MAX_RAW_DIMENSION) {
        throw new Error('PSDのレイヤーまたはマスクが大きすぎます。縮小してから再度お試しください。');
      }
      pixels += w * h;
    }
  }
  if (pixels * bytesPerChannel > PSD_MAX_RGBA_PIXELS) {
    throw new Error('PSDの展開サイズが大きすぎます。レイヤーを統合するか、縮小してから再度お試しください。');
  }
}

export function computeNormalizedPsdBounds(
  rawWidth: number,
  rawHeight: number,
  maxDim = PSD_MAX_DIMENSION,
): { width: number; height: number; scale: number } {
  const safeW = Math.max(1, Math.round(rawWidth));
  const safeH = Math.max(1, Math.round(rawHeight));
  const maxSide = Math.max(safeW, safeH);
  if (maxSide <= maxDim) {
    return { width: safeW, height: safeH, scale: 1 };
  }
  const scale = maxDim / maxSide;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
    scale,
  };
}

export function scaleLayerBounds(
  left: number,
  top: number,
  layerWidth: number,
  layerHeight: number,
  scale: number,
): { left: number; top: number; width: number; height: number } {
  if (scale >= 1) {
    return {
      left: Math.round(left),
      top: Math.round(top),
      width: Math.max(1, Math.round(layerWidth)),
      height: Math.max(1, Math.round(layerHeight)),
    };
  }
  const scaledLeft = Math.round(left * scale);
  const scaledTop = Math.round(top * scale);
  const scaledRight = Math.round((left + layerWidth) * scale);
  const scaledBottom = Math.round((top + layerHeight) * scale);
  return {
    left: scaledLeft,
    top: scaledTop,
    width: Math.max(1, scaledRight - scaledLeft),
    height: Math.max(1, scaledBottom - scaledTop),
  };
}

export function mapPsdBlendMode(
  blendMode?: BlendMode | string,
): GlobalCompositeOperation {
  switch (blendMode) {
    case 'multiply':
      return 'multiply';
    case 'screen':
      return 'screen';
    case 'overlay':
      return 'overlay';
    case 'darken':
      return 'darken';
    case 'lighten':
      return 'lighten';
    case 'color dodge':
      return 'color-dodge';
    case 'color burn':
      return 'color-burn';
    case 'hard light':
      return 'hard-light';
    case 'soft light':
      return 'soft-light';
    case 'difference':
      return 'difference';
    case 'exclusion':
      return 'exclusion';
    case 'hue':
      return 'hue';
    case 'saturation':
      return 'saturation';
    case 'color':
      return 'color';
    case 'luminosity':
      return 'luminosity';
    case 'linear dodge':
      return 'lighter';
    default:
      return 'source-over';
  }
}

function downscaleCanvas(
  src: HTMLCanvasElement,
  targetWidth: number,
  targetHeight: number,
): HTMLCanvasElement {
  const dst = document.createElement('canvas');
  dst.width = Math.max(1, targetWidth);
  dst.height = Math.max(1, targetHeight);
  const ctx = dst.getContext('2d', { willReadFrequently: true });
  if (!ctx) return src;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, dst.width, dst.height);
  return dst;
}

function isFullOpaqueCanvas(
  canvas: HTMLCanvasElement,
  docWidth: number,
  docHeight: number,
): boolean {
  if (canvas.width < docWidth * 0.95 || canvas.height < docHeight * 0.95) {
    return false;
  }
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return false;
  const w = canvas.width;
  const h = canvas.height;
  const samples = [
    [0, 0],
    [w - 1, 0],
    [0, h - 1],
    [w - 1, h - 1],
    [Math.floor(w / 2), Math.floor(h / 2)],
  ];
  return samples.every(([x, y]) => {
    const px = ctx.getImageData(x, y, 1, 1).data;
    return px[3] >= 250;
  });
}

function flattenPsdLayers(
  layers: Layer[] | undefined,
  docWidth: number,
  docHeight: number,
  scale: number,
  compositeSourceCanvas: HTMLCanvasElement | undefined,
  prefix = '',
  parentBlendMode: GlobalCompositeOperation = 'source-over',
): PsdLayerItem[] {
  if (!layers || layers.length === 0) return [];
  const result: PsdLayerItem[] = [];

  layers.forEach((layer, idx) => {
    const id = `${prefix}${idx}`;
    const name = layer.name || `レイヤー ${idx + 1}`;
    const visible = !layer.hidden;
    const opacity = layer.opacity ?? 1;
    const mappedBlend = mapPsdBlendMode(layer.blendMode);
    const effectiveBlend =
      mappedBlend === 'source-over' ? parentBlendMode : mappedBlend;

    if (layer.children && layer.children.length > 0) {
      const nested = flattenPsdLayers(
        layer.children,
        docWidth,
        docHeight,
        scale,
        compositeSourceCanvas,
        `${id}-`,
        effectiveBlend,
      );
      for (const child of nested) {
        const childVis = visible && child.visible;
        result.push({
          ...child,
          visible: childVis,
          initialVisible: childVis,
          opacity: opacity * child.opacity,
        });
      }
      return;
    }

    const rawCanvas = layer.canvas ?? null;
    const rawLeft = layer.left ?? 0;
    const rawTop = layer.top ?? 0;
    let canvas: HTMLCanvasElement | null = null;
    let left = rawLeft;
    let top = rawTop;

    if (rawCanvas && rawCanvas.width > 0 && rawCanvas.height > 0) {
      if (scale < 1) {
        const scaled = scaleLayerBounds(
          rawLeft,
          rawTop,
          rawCanvas.width,
          rawCanvas.height,
          scale,
        );
        left = scaled.left;
        top = scaled.top;
        canvas = downscaleCanvas(rawCanvas, scaled.width, scaled.height);
        if (rawCanvas !== compositeSourceCanvas) {
          rawCanvas.width = 0;
          rawCanvas.height = 0;
        }
      } else {
        canvas = rawCanvas;
      }
    }

    const isLikelyBackground =
      /^(background|bg|背景)$/i.test(name.trim()) ||
      (canvas !== null && isFullOpaqueCanvas(canvas, docWidth, docHeight));

    result.push({
      id,
      name,
      visible,
      initialVisible: visible,
      opacity,
      blendMode: effectiveBlend,
      left,
      top,
      canvas,
      isLikelyBackground,
    });
  });

  return result;
}

/**
 * Composites PSD layers in bottom-to-top order (ag-psd stores layers bottom-to-top).
 */
export function compositePsdLayers(
  width: number,
  height: number,
  layers: PsdLayerItem[],
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return canvas;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  for (const layer of layers) {
    if (!layer.visible || !layer.canvas || layer.opacity <= 0) continue;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, layer.opacity));
    ctx.globalCompositeOperation = layer.blendMode ?? 'source-over';
    ctx.drawImage(layer.canvas, layer.left, layer.top);
    ctx.restore();
  }

  return canvas;
}

export async function loadPsdBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  baseName: string,
): Promise<LoadedMedia> {
  const { readPsd } = await import('ag-psd');
  const options = { skipThumbnail: true, skipLinkedFilesData: true };
  assertPsdDecodeBudget(readPsd(buffer, {
    ...options,
    skipLayerImageData: true,
    skipCompositeImageData: true,
  }));
  const psd = readPsd(buffer, options);
  const { width, height, scale } = computeNormalizedPsdBounds(
    psd.width,
    psd.height,
  );

  const psdLayers = flattenPsdLayers(
    psd.children,
    width,
    height,
    scale,
    psd.canvas,
  );

  let normalizedComposite: HTMLCanvasElement | undefined;
  if (psd.canvas && psd.canvas.width > 0 && psd.canvas.height > 0) {
    if (scale < 1) {
      normalizedComposite = downscaleCanvas(psd.canvas, width, height);
      psd.canvas.width = 0;
      psd.canvas.height = 0;
    } else {
      normalizedComposite = psd.canvas;
    }
  }

  const composite =
    normalizedComposite ??
    (psdLayers.length > 0
      ? compositePsdLayers(width, height, psdLayers)
      : (() => {
          const empty = document.createElement('canvas');
          empty.width = width;
          empty.height = height;
          return empty;
        })());

  return {
    fileName,
    baseName,
    format: 'psd',
    width,
    height,
    canvas: composite,
    psdLayers,
    psdCompositeCanvas: normalizedComposite,
  };
}

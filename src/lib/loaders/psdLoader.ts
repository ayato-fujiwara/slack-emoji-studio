import { readPsd, type Layer } from 'ag-psd';
import type { LoadedMedia, PsdLayerItem } from '../../types/emoji';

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
  prefix = '',
): PsdLayerItem[] {
  if (!layers || layers.length === 0) return [];
  const result: PsdLayerItem[] = [];

  layers.forEach((layer, idx) => {
    const id = `${prefix}${idx}`;
    const name = layer.name || `レイヤー ${idx + 1}`;
    const visible = !layer.hidden;
    const opacity = layer.opacity ?? 1;

    if (layer.children && layer.children.length > 0) {
      const nested = flattenPsdLayers(layer.children, docWidth, docHeight, `${id}-`);
      for (const child of nested) {
        result.push({
          ...child,
          visible: visible && child.visible,
          opacity: opacity * child.opacity,
        });
      }
      return;
    }

    const canvas = layer.canvas ?? null;
    const isLikelyBackground =
      /^(background|bg|背景)$/i.test(name.trim()) ||
      (canvas !== null && isFullOpaqueCanvas(canvas, docWidth, docHeight));

    result.push({
      id,
      name,
      visible,
      opacity,
      left: layer.left ?? 0,
      top: layer.top ?? 0,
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
    ctx.drawImage(layer.canvas, layer.left, layer.top);
    ctx.restore();
  }

  return canvas;
}

export function loadPsdBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  baseName: string,
): LoadedMedia {
  const psd = readPsd(buffer);
  const width = Math.max(1, psd.width);
  const height = Math.max(1, psd.height);

  const psdLayers = flattenPsdLayers(psd.children, width, height);
  const composite =
    psd.canvas ??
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
    psdCompositeCanvas: psd.canvas ?? undefined,
  };
}

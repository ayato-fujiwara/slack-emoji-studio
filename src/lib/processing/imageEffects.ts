/**
 * Snaps semi-transparent alpha pixels to 1-bit transparency (0 or 255)
 * to eliminate white/gray edge halos on both Slack Light and Dark backgrounds.
 * Note: Browser Canvas 2D getImageData returns straight (un-premultiplied) RGBA.
 */
export function binarizeAlphaForGif(
  rgba: Uint8ClampedArray,
  alphaThreshold: number,
  quantizeStep = 1,
): void {
  const thresh = Math.max(1, Math.min(254, alphaThreshold));
  const step = Math.max(1, quantizeStep);

  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3];
    if (a < thresh) {
      rgba[i] = 0;
      rgba[i + 1] = 0;
      rgba[i + 2] = 0;
      rgba[i + 3] = 0;
    } else {
      if (step > 1) {
        rgba[i] = Math.min(255, Math.round(rgba[i] / step) * step);
        rgba[i + 1] = Math.min(255, Math.round(rgba[i + 1] / step) * step);
        rgba[i + 2] = Math.min(255, Math.round(rgba[i + 2] / step) * step);
      }
      rgba[i + 3] = 255;
    }
  }
}

/**
 * Direct RGB hue rotation (in degrees) preserving alpha channel,
 * consistent across all browsers regardless of CanvasRenderingContext2D.filter support.
 */
export function applyHueShiftRgba(rgba: Uint8ClampedArray, hueDeg: number): void {
  const shift = ((hueDeg % 360) + 360) % 360;
  if (shift === 0) return;

  const rad = (shift * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);

  // Standard luminance-preserving 3x3 hue rotation matrix
  const m00 = 0.213 + cosA * 0.787 - sinA * 0.213;
  const m01 = 0.715 - cosA * 0.715 - sinA * 0.715;
  const m02 = 0.072 - cosA * 0.072 + sinA * 0.928;

  const m10 = 0.213 - cosA * 0.213 + sinA * 0.143;
  const m11 = 0.715 + cosA * 0.285 + sinA * 0.14;
  const m12 = 0.072 - cosA * 0.072 - sinA * 0.283;

  const m20 = 0.213 - cosA * 0.213 - sinA * 0.787;
  const m21 = 0.715 - cosA * 0.715 + sinA * 0.715;
  const m22 = 0.072 + cosA * 0.928 + sinA * 0.072;

  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] === 0) continue;
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    rgba[i] = Math.max(0, Math.min(255, Math.round(r * m00 + g * m01 + b * m02)));
    rgba[i + 1] = Math.max(0, Math.min(255, Math.round(r * m10 + g * m11 + b * m12)));
    rgba[i + 2] = Math.max(0, Math.min(255, Math.round(r * m20 + g * m21 + b * m22)));
  }
}

export function applyColorAdjustmentsCanvas(
  source: HTMLCanvasElement,
  options: {
    brightness: number;
    contrast: number;
    saturation: number;
    hueShift: number;
  },
): HTMLCanvasElement {
  const { brightness, contrast, saturation, hueShift } = options;
  if (
    brightness === 100 &&
    contrast === 100 &&
    saturation === 100 &&
    hueShift === 0
  ) {
    return source;
  }

  const out = document.createElement('canvas');
  out.width = source.width;
  out.height = source.height;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) return source;

  ctx.drawImage(source, 0, 0);
  const imgData = ctx.getImageData(0, 0, out.width, out.height);
  const d = imgData.data;

  const bFactor = brightness / 100;
  const cFactor = contrast / 100;
  const sFactor = saturation / 100;

  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    let r = d[i] * bFactor;
    let g = d[i + 1] * bFactor;
    let b = d[i + 2] * bFactor;

    if (cFactor !== 1) {
      r = (r - 128) * cFactor + 128;
      g = (g - 128) * cFactor + 128;
      b = (b - 128) * cFactor + 128;
    }

    if (sFactor !== 1) {
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = lum + (r - lum) * sFactor;
      g = lum + (g - lum) * sFactor;
      b = lum + (b - lum) * sFactor;
    }

    d[i] = Math.max(0, Math.min(255, Math.round(r)));
    d[i + 1] = Math.max(0, Math.min(255, Math.round(g)));
    d[i + 2] = Math.max(0, Math.min(255, Math.round(b)));
  }

  if (hueShift !== 0) {
    applyHueShiftRgba(d, hueShift);
  }

  ctx.putImageData(imgData, 0, 0);
  return out;
}

/**
 * Adds a sticker-style dilated outline around non-transparent artwork,
 * improving contrast on Slack Dark Mode (#1A1D21) or Light Mode (#FFFFFF).
 */
export function applyStickerOutlineCanvas(
  source: HTMLCanvasElement,
  colorHex: string,
  outlineWidth128Px: number,
  contentSpan: number,
): HTMLCanvasElement {
  if (outlineWidth128Px <= 0) return source;

  // Scale outline width from 128px target space into source canvas pixel space
  const scaledRadius = Math.max(
    1,
    Math.round((outlineWidth128Px * Math.max(contentSpan, 64)) / 112),
  );
  const pad = scaledRadius + 2;

  const tintCanvas = document.createElement('canvas');
  tintCanvas.width = source.width;
  tintCanvas.height = source.height;
  const tCtx = tintCanvas.getContext('2d', { willReadFrequently: true });
  if (!tCtx) return source;

  tCtx.drawImage(source, 0, 0);
  tCtx.globalCompositeOperation = 'source-in';
  tCtx.fillStyle = colorHex;
  tCtx.fillRect(0, 0, source.width, source.height);

  const out = document.createElement('canvas');
  out.width = source.width + pad * 2;
  out.height = source.height + pad * 2;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) return source;

  const steps = Math.max(16, Math.min(36, scaledRadius * 2));
  for (let s = 0; s < steps; s++) {
    const angle = (2 * Math.PI * s) / steps;
    const dx = Math.cos(angle) * scaledRadius;
    const dy = Math.sin(angle) * scaledRadius;
    ctx.drawImage(tintCanvas, pad + dx, pad + dy);
  }
  ctx.drawImage(source, pad, pad);
  return out;
}

import type { CropAspectMode, CropRect } from '../../types/emoji';

export type ResizeHandle =
  | 'n'
  | 's'
  | 'e'
  | 'w'
  | 'nw'
  | 'ne'
  | 'sw'
  | 'se';

const MIN_CROP_SIZE = 16;
export const AUTO_CROP_ASPECT_THRESHOLD = 1.25;

export function shouldAutoOpenInitialCrop(
  imgWidth: number,
  imgHeight: number,
  hasOpaqueBg: boolean,
  isAnimatedMultiFrame = false,
): boolean {
  if (!hasOpaqueBg || isAnimatedMultiFrame) return false;
  if (imgWidth < 32 || imgHeight < 32) return false;
  const aspect = Math.max(imgWidth / imgHeight, imgHeight / imgWidth);
  return aspect >= AUTO_CROP_ASPECT_THRESHOLD;
}

/**
 * Creates a centered 1:1 inset square crop suggestion (~88% of the shorter edge)
 * so all 4 dark outside matte regions and all 8 handles are immediately visible.
 */
export function createSuggestedInitialCropRect(
  imgWidth: number,
  imgHeight: number,
  insetScale = 0.88,
): CropRect {
  const maxW = Math.max(1, Math.round(imgWidth));
  const maxH = Math.max(1, Math.round(imgHeight));
  const minDim = Math.min(maxW, maxH);
  const effMin = Math.min(MIN_CROP_SIZE, minDim);
  const clampedScale = Math.max(0.2, Math.min(1, insetScale));
  const side = Math.max(effMin, Math.min(minDim, Math.round(minDim * clampedScale)));

  return clampCropRect(
    {
      x: Math.round((maxW - side) * 0.5),
      y: Math.round((maxH - side) * 0.5),
      width: side,
      height: side,
    },
    maxW,
    maxH,
    effMin,
  );
}

export function createFullCropRect(imgWidth: number, imgHeight: number): CropRect {
  return {
    x: 0,
    y: 0,
    width: Math.max(1, Math.round(imgWidth)),
    height: Math.max(1, Math.round(imgHeight)),
  };
}

export function isFullImageCrop(
  rect: CropRect | null,
  imgWidth: number,
  imgHeight: number,
): boolean {
  if (!rect) return true;
  return (
    rect.x <= 0 &&
    rect.y <= 0 &&
    rect.width >= imgWidth &&
    rect.height >= imgHeight
  );
}

export function clampCropRect(
  rect: CropRect,
  imgWidth: number,
  imgHeight: number,
  minSize = MIN_CROP_SIZE,
): CropRect {
  const maxW = Math.max(1, Math.round(imgWidth));
  const maxH = Math.max(1, Math.round(imgHeight));
  const effMinW = Math.min(minSize, maxW);
  const effMinH = Math.min(minSize, maxH);

  const width = Math.max(effMinW, Math.min(maxW, Math.round(rect.width)));
  const height = Math.max(effMinH, Math.min(maxH, Math.round(rect.height)));
  const x = Math.max(0, Math.min(maxW - width, Math.round(rect.x)));
  const y = Math.max(0, Math.min(maxH - height, Math.round(rect.y)));

  return { x, y, width, height };
}

/**
 * Converts any rectangle into a centered 1:1 square inside `[0..imgWidth, 0..imgHeight]`.
 */
export function fitSquareCropRect(
  rect: CropRect,
  imgWidth: number,
  imgHeight: number,
  minSize = MIN_CROP_SIZE,
): CropRect {
  const maxSide = Math.min(imgWidth, imgHeight);
  const effMin = Math.min(minSize, maxSide);
  const side = Math.max(
    effMin,
    Math.min(maxSide, Math.round(Math.min(rect.width, rect.height))),
  );
  const cx = rect.x + rect.width * 0.5;
  const cy = rect.y + rect.height * 0.5;

  return clampCropRect(
    {
      x: Math.round(cx - side * 0.5),
      y: Math.round(cy - side * 0.5),
      width: side,
      height: side,
    },
    imgWidth,
    imgHeight,
    effMin,
  );
}

export function moveCropRect(
  startRect: CropRect,
  dx: number,
  dy: number,
  imgWidth: number,
  imgHeight: number,
): CropRect {
  return clampCropRect(
    {
      x: startRect.x + dx,
      y: startRect.y + dy,
      width: startRect.width,
      height: startRect.height,
    },
    imgWidth,
    imgHeight,
  );
}

/**
 * Computes a resized CropRect from a starting rect, handle identifier, and pointer delta in image pixels.
 */
export function resizeCropRect(
  startRect: CropRect,
  handle: ResizeHandle,
  dx: number,
  dy: number,
  imgWidth: number,
  imgHeight: number,
  aspect: CropAspectMode,
): CropRect {
  const minW = Math.min(MIN_CROP_SIZE, imgWidth);
  const minH = Math.min(MIN_CROP_SIZE, imgHeight);

  let left = startRect.x;
  let top = startRect.y;
  let right = startRect.x + startRect.width;
  let bottom = startRect.y + startRect.height;

  if (handle.includes('w')) {
    left = Math.max(0, Math.min(right - minW, left + dx));
  }
  if (handle.includes('e')) {
    right = Math.min(imgWidth, Math.max(left + minW, right + dx));
  }
  if (handle.includes('n')) {
    top = Math.max(0, Math.min(bottom - minH, top + dy));
  }
  if (handle.includes('s')) {
    bottom = Math.min(imgHeight, Math.max(top + minH, bottom + dy));
  }

  if (aspect === '1:1') {
    const rawW = right - left;
    const rawH = bottom - top;
    let side =
      handle === 'n' || handle === 's'
        ? rawH
        : handle === 'e' || handle === 'w'
          ? rawW
          : Math.max(rawW, rawH);

    // Clamp side by available room from anchored corner/center
    const anchorRight = handle.includes('w');
    const anchorBottom = handle.includes('n');
    const isHorizontalOnly = handle === 'e' || handle === 'w';
    const isVerticalOnly = handle === 'n' || handle === 's';

    if (isHorizontalOnly) {
      const cy = (top + bottom) * 0.5;
      const maxFromCy = Math.min(cy, imgHeight - cy) * 2;
      const maxFromX = anchorRight ? right : imgWidth - left;
      side = Math.max(minW, Math.min(side, maxFromCy, maxFromX));
      if (anchorRight) left = right - side;
      else right = left + side;
      top = cy - side * 0.5;
      bottom = cy + side * 0.5;
    } else if (isVerticalOnly) {
      const cx = (left + right) * 0.5;
      const maxFromCx = Math.min(cx, imgWidth - cx) * 2;
      const maxFromY = anchorBottom ? bottom : imgHeight - top;
      side = Math.max(minH, Math.min(side, maxFromCx, maxFromY));
      if (anchorBottom) top = bottom - side;
      else bottom = top + side;
      left = cx - side * 0.5;
      right = cx + side * 0.5;
    } else {
      const maxX = anchorRight ? right : imgWidth - left;
      const maxY = anchorBottom ? bottom : imgHeight - top;
      side = Math.max(Math.min(minW, minH), Math.min(side, maxX, maxY));
      if (anchorRight) left = right - side;
      else right = left + side;
      if (anchorBottom) top = bottom - side;
      else bottom = top + side;
    }
  }

  return clampCropRect(
    {
      x: Math.round(left),
      y: Math.round(top),
      width: Math.round(right - left),
      height: Math.round(bottom - top),
    },
    imgWidth,
    imgHeight,
  );
}

/**
 * Builds a marquee crop rectangle dragged from anchor `(x0, y0)` to `(x1, y1)`.
 */
export function marqueeCropRect(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  imgWidth: number,
  imgHeight: number,
  aspect: CropAspectMode,
): CropRect {
  const clampedX1 = Math.max(0, Math.min(imgWidth, x1));
  const clampedY1 = Math.max(0, Math.min(imgHeight, y1));
  let dx = clampedX1 - x0;
  let dy = clampedY1 - y0;

  if (aspect === '1:1') {
    const signX = dx >= 0 ? 1 : -1;
    const signY = dy >= 0 ? 1 : -1;
    const maxX = signX > 0 ? imgWidth - x0 : x0;
    const maxY = signY > 0 ? imgHeight - y0 : y0;
    const side = Math.min(Math.max(Math.abs(dx), Math.abs(dy)), maxX, maxY);
    dx = signX * side;
    dy = signY * side;
  }

  const left = Math.min(x0, x0 + dx);
  const top = Math.min(y0, y0 + dy);
  const width = Math.abs(dx);
  const height = Math.abs(dy);

  return clampCropRect({ x: left, y: top, width, height }, imgWidth, imgHeight);
}

export function applySourceCropCanvas(
  source: HTMLCanvasElement,
  cropRect: CropRect | null,
): HTMLCanvasElement {
  if (!cropRect || isFullImageCrop(cropRect, source.width, source.height)) {
    return source;
  }
  const safe = clampCropRect(cropRect, source.width, source.height, 1);
  const out = document.createElement('canvas');
  out.width = safe.width;
  out.height = safe.height;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) return source;
  ctx.clearRect(0, 0, safe.width, safe.height);
  ctx.drawImage(
    source,
    safe.x,
    safe.y,
    safe.width,
    safe.height,
    0,
    0,
    safe.width,
    safe.height,
  );
  return out;
}

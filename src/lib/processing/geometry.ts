export interface Point2D {
  x: number;
  y: number;
}

export interface AlphaBBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
  cx: number;
  cy: number;
  isEmpty: boolean;
}

export interface EnclosingCircle {
  cx: number;
  cy: number;
  radius: number;
}

export function computeAlphaBBox(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  alphaThreshold = 8,
): AlphaBBox {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x++) {
      const a = rgba[rowOffset + x * 4 + 3];
      if (a > alphaThreshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return {
      minX: 0,
      minY: 0,
      maxX: width - 1,
      maxY: height - 1,
      width,
      height,
      cx: width * 0.5,
      cy: height * 0.5,
      isEmpty: true,
    };
  }

  const bboxW = maxX - minX + 1;
  const bboxH = maxY - minY + 1;
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: bboxW,
    height: bboxH,
    cx: (minX + maxX + 1) * 0.5,
    cy: (minY + maxY + 1) * 0.5,
    isEmpty: false,
  };
}

/**
 * Extracts 4-connected alpha boundary pixel centers for fast minimum enclosing circle computation.
 */
export function extractBoundaryPoints(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  alphaThreshold = 8,
): Point2D[] {
  const points: Point2D[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = rgba[(y * width + x) * 4 + 3];
      if (a <= alphaThreshold) continue;

      const isEdge =
        x === 0 ||
        x === width - 1 ||
        y === 0 ||
        y === height - 1 ||
        rgba[((y - 1) * width + x) * 4 + 3] <= alphaThreshold ||
        rgba[((y + 1) * width + x) * 4 + 3] <= alphaThreshold ||
        rgba[(y * width + (x - 1)) * 4 + 3] <= alphaThreshold ||
        rgba[(y * width + (x + 1)) * 4 + 3] <= alphaThreshold;

      if (isEdge) {
        points.push({ x: x + 0.5, y: y + 0.5 });
      }
    }
  }
  return points;
}

/**
 * Computes the approximate Minimum Enclosing Circle using 300 iterations of
 * farthest-point gradient stepping (identical to the proven Swift reference algorithm).
 */
export function computeMinEnclosingCircle(
  points: Point2D[],
  initialCenter: Point2D,
  initialSpan: number,
): EnclosingCircle {
  if (points.length === 0) {
    return {
      cx: initialCenter.x,
      cy: initialCenter.y,
      radius: Math.max(1, initialSpan * 0.5),
    };
  }

  let cx = initialCenter.x;
  let cy = initialCenter.y;
  let step = Math.max(1, initialSpan) * 0.25;

  for (let iter = 0; iter < 300; iter++) {
    let maxDistSq = -1;
    let farX = cx;
    let farY = cy;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const dx = p.x - cx;
      const dy = p.y - cy;
      const d2 = dx * dx + dy * dy;
      if (d2 > maxDistSq) {
        maxDistSq = d2;
        farX = p.x;
        farY = p.y;
      }
    }
    const dist = Math.sqrt(maxDistSq);
    if (dist > 1e-9) {
      cx += ((farX - cx) / dist) * step;
      cy += ((farY - cy) / dist) * step;
    }
    step *= 0.96;
  }

  let radius = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const d = Math.hypot(p.x - cx, p.y - cy);
    if (d > radius) radius = d;
  }

  return {
    cx,
    cy,
    radius: Math.max(1, radius),
  };
}

/**
 * Counts opaque/semi-opaque pixels touching the 1px outer border of the canvas.
 */
export function countBorderClipPixels(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  alphaThreshold = 1,
): number {
  let hits = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x === 0 || x === width - 1 || y === 0 || y === height - 1) {
        if (rgba[(y * width + x) * 4 + 3] >= alphaThreshold) {
          hits++;
        }
      }
    }
  }
  return hits;
}

/**
 * Returns true if at least one pixel in the RGBA buffer meets the alpha threshold.
 */
export function hasVisiblePixels(
  rgba: Uint8ClampedArray | Uint8Array,
  alphaThreshold = 1,
): boolean {
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i] >= alphaThreshold) return true;
  }
  return false;
}

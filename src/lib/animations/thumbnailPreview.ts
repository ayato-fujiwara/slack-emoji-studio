import type { AnimationId, EditorSettings } from '../../types/emoji';
import type { AlphaBBox, EnclosingCircle } from '../processing/geometry';
import type { PreparedSource } from '../processing/preprocess';
import { getAnimationMeta } from './registry';
import { computeAnimationFrameState } from './renderer';

export interface ThumbnailSprite {
  canvas: HTMLCanvasElement;
  bbox: AlphaBBox;
  mec: EnclosingCircle;
  frames?: ThumbnailSprite[];
}

function downscaleCanvas(
  src: HTMLCanvasElement,
  maxDim: number,
): { canvas: HTMLCanvasElement; ratio: number } {
  const maxSide = Math.max(src.width, src.height, 1);
  const ratio = maxSide > maxDim ? maxDim / maxSide : 1;
  const w = Math.max(1, Math.round(src.width * ratio));
  const h = Math.max(1, Math.round(src.height * ratio));

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, w, h);
  }
  return { canvas: out, ratio };
}

function scalePreparedToSprite(
  src: PreparedSource,
  maxDim: number,
): ThumbnailSprite {
  const { canvas, ratio } = downscaleCanvas(src.canvas, maxDim);
  return {
    canvas,
    bbox: {
      minX: src.bbox.minX * ratio,
      minY: src.bbox.minY * ratio,
      maxX: src.bbox.maxX * ratio,
      maxY: src.bbox.maxY * ratio,
      width: Math.max(1, src.bbox.width * ratio),
      height: Math.max(1, src.bbox.height * ratio),
      cx: src.bbox.cx * ratio,
      cy: src.bbox.cy * ratio,
      isEmpty: src.bbox.isEmpty,
    },
    mec: {
      cx: src.mec.cx * ratio,
      cy: src.mec.cy * ratio,
      radius: Math.max(1, src.mec.radius * ratio),
    },
  };
}

/**
 * Downscales PreparedSource once into a compact sprite for fast, zero-allocation
 * simultaneous rendering across all live motion preset tiles.
 */
export function prepareThumbnailSprite(
  prepared: PreparedSource,
  maxDim = 112,
): ThumbnailSprite {
  const base = scalePreparedToSprite(prepared, maxDim);
  if (prepared.frames && prepared.frames.length > 0) {
    base.frames = prepared.frames.map((f) => scalePreparedToSprite(f, maxDim));
  }
  return base;
}

function drawStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  color: string,
  alpha: number,
) {
  if (outerR <= 0.4 || alpha <= 0.05) return;
  const innerR = outerR * 0.3;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = (i * Math.PI) / 4;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * Renders one animation frame directly onto an existing tile canvas context
 * with zero temporary offscreen canvas allocations.
 */
export function drawMotionTileFrame(
  ctx: CanvasRenderingContext2D,
  pixelSize: number,
  sprite: ThumbnailSprite,
  animationId: AnimationId,
  progress01: number,
  settings: EditorSettings,
): void {
  const meta = getAnimationMeta(animationId);

  let active = sprite;
  if (animationId === 'original' && sprite.frames && sprite.frames.length > 0) {
    const idx =
      Math.floor((((progress01 % 1) + 1) % 1) * sprite.frames.length) %
      sprite.frames.length;
    active = sprite.frames[idx];
  }

  ctx.clearRect(0, 0, pixelSize, pixelSize);

  const animState = computeAnimationFrameState(animationId, progress01, settings);
  const paddingInTile = settings.paddingPx * (pixelSize / 128);
  const availDiameter = Math.max(12, pixelSize - paddingInTile * 2);

  let pivotX = active.bbox.cx;
  let pivotY = active.bbox.cy;
  let baseScale = 1;

  if (settings.fitMode === 'auto-mec' && meta.usesEnclosingCircle) {
    pivotX = active.mec.cx;
    pivotY = active.mec.cy;
    baseScale =
      (availDiameter * 0.5 * meta.headroomScale) / Math.max(1, active.mec.radius);
  } else if (settings.fitMode === 'auto-mec') {
    const span = Math.max(1, active.bbox.width, active.bbox.height);
    baseScale = (availDiameter * meta.headroomScale) / span;
  } else {
    const span = Math.max(1, active.bbox.width, active.bbox.height);
    baseScale = availDiameter / span;
  }

  const finalScale = baseScale * settings.scale;
  const userOffsetX = settings.offsetX * (pixelSize / 128);
  const userOffsetY = settings.offsetY * (pixelSize / 128);
  const baseRotRad = (settings.baseRotationDeg * Math.PI) / 180;

  const paintPass = (extraTx = 0, alpha = 1, filterStr = 'none') => {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.filter = filterStr;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(
      pixelSize * 0.5 + userOffsetX + animState.txNorm * pixelSize + extraTx,
      pixelSize * 0.5 + userOffsetY + animState.tyNorm * pixelSize,
    );
    ctx.rotate(animState.rotationRad + baseRotRad);
    ctx.scale(
      animState.scaleX * (settings.flipH ? -1 : 1),
      animState.scaleY * (settings.flipV ? -1 : 1),
    );
    ctx.scale(finalScale, finalScale);
    ctx.translate(-pivotX, -pivotY);
    ctx.drawImage(active.canvas, 0, 0);
    ctx.restore();
  };

  const hueFilter =
    animState.hueDeg !== 0
      ? `hue-rotate(${Math.round(animState.hueDeg)}deg)`
      : 'none';

  if (animState.glitchOffsetNorm !== 0) {
    const dx = animState.glitchOffsetNorm * pixelSize;
    paintPass(-dx, 0.55, 'hue-rotate(170deg) saturate(180%)');
    paintPass(dx, 0.55, 'hue-rotate(300deg) saturate(180%)');
    paintPass(0, 1, hueFilter);
  } else {
    paintPass(0, 1, hueFilter);
  }

  if (animState.sparkles.length > 0) {
    for (const star of animState.sparkles) {
      drawStar(
        ctx,
        pixelSize * 0.5 + star.xNorm * pixelSize,
        pixelSize * 0.5 + star.yNorm * pixelSize,
        star.sizeNorm * pixelSize,
        star.color,
        star.alpha,
      );
    }
  }
}

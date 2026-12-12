import type { AnimationId, EditorSettings } from '../../types/emoji';
import { findFrameIndexAtTimeMs } from '../export/gifDecoder';
import { applyHueShiftRgba, binarizeAlphaForGif } from '../processing/imageEffects';
import type { PreparedSource } from '../processing/preprocess';
import { getAnimationMeta } from './registry';

export type RenderSource = Omit<PreparedSource, 'canvas'> & {
  canvas: HTMLCanvasElement | ImageBitmap;
};
export type RenderCanvas = HTMLCanvasElement | OffscreenCanvas;
type RenderContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface SparkleStar {
  xNorm: number; // -0.5..0.5 relative to outputSize
  yNorm: number;
  sizeNorm: number;
  alpha: number;
  color: string;
}

export interface AnimationFrameState {
  txNorm: number; // fraction of outputSize
  tyNorm: number;
  scaleX: number;
  scaleY: number;
  rotationRad: number;
  hueDeg: number;
  glitchOffsetNorm: number;
  sparkles: SparkleStar[];
}

function applyEasing(t: number, mode: EditorSettings['easing']): number {
  const clamped = ((t % 1) + 1) % 1;
  if (mode === 'linear') return clamped;
  return 0.5 - 0.5 * Math.cos(Math.PI * 2 * (clamped * 0.5));
}

function easeInOutSine01(t: number): number {
  return -(Math.cos(Math.PI * t) - 1) / 2;
}

/**
 * Computes frame transform & visual effect parameters for normalized loop progress t in [0, 1).
 * In Canvas 2D (y points down):
 * - Counter-clockwise (ccw) rotation uses NEGATIVE radians.
 * - Clockwise (cw) rotation uses POSITIVE radians.
 */
export function computeAnimationFrameState(
  animationId: AnimationId,
  progress01: number,
  settings: Pick<EditorSettings, 'direction' | 'intensity' | 'easing'>,
): AnimationFrameState {
  const rawT = ((progress01 % 1) + 1) % 1;
  const dirSign = settings.direction === 'ccw' ? -1 : 1;
  const amp = Math.max(0.1, Math.min(2.0, settings.intensity / 100));

  const state: AnimationFrameState = {
    txNorm: 0,
    tyNorm: 0,
    scaleX: 1,
    scaleY: 1,
    rotationRad: 0,
    hueDeg: 0,
    glitchOffsetNorm: 0,
    sparkles: [],
  };

  switch (animationId) {
    case 'static':
    case 'original':
      return state;

    case 'spin': {
      const eased =
        settings.easing === 'ease-in-out'
          ? easeInOutSine01(rawT)
          : applyEasing(rawT, 'linear');
      state.rotationRad = dirSign * 2 * Math.PI * eased;
      return state;
    }

    case 'wobble': {
      const wave = Math.sin(2 * Math.PI * rawT);
      state.rotationRad = dirSign * wave * (0.28 * amp);
      state.txNorm = dirSign * wave * (0.025 * amp);
      return state;
    }

    case 'flip3d': {
      const c = Math.cos(2 * Math.PI * rawT);
      const signed = dirSign * c;
      state.scaleX = Math.abs(signed) < 0.08 ? (signed >= 0 ? 0.08 : -0.08) : signed;
      state.scaleY = 1 + 0.04 * (1 - Math.abs(c));
      return state;
    }

    case 'orbit': {
      const theta = dirSign * 2 * Math.PI * rawT;
      const r = 0.075 * amp;
      state.txNorm = Math.cos(theta) * r;
      state.tyNorm = Math.sin(theta) * r;
      state.rotationRad = Math.sin(theta) * 0.08 * amp;
      return state;
    }

    case 'float': {
      const phase = 2 * Math.PI * rawT;
      state.tyNorm = -Math.sin(phase) * (0.055 * amp);
      state.rotationRad = Math.cos(phase) * (0.07 * amp);
      return state;
    }

    case 'bounce': {
      // 0..0.18: squash on ground, 0.18..0.82: parabolic jump, 0.82..1.0: landing squash
      if (rawT < 0.18) {
        const k = Math.sin((rawT / 0.18) * Math.PI);
        state.scaleX = 1 + 0.12 * amp * k;
        state.scaleY = 1 - 0.12 * amp * k;
        state.tyNorm = 0.055 * amp * k;
      } else if (rawT < 0.82) {
        const u = (rawT - 0.18) / 0.64; // 0..1
        const jump = Math.sin(u * Math.PI);
        state.tyNorm = -jump * (0.14 * amp) + 0.03 * amp;
        const stretch = Math.sin(u * Math.PI) * 0.06 * amp;
        state.scaleX = 1 - stretch * 0.6;
        state.scaleY = 1 + stretch;
      } else {
        const k = Math.sin(((rawT - 0.82) / 0.18) * Math.PI);
        state.scaleX = 1 + 0.1 * amp * k;
        state.scaleY = 1 - 0.1 * amp * k;
        state.tyNorm = 0.045 * amp * k;
      }
      return state;
    }

    case 'nod': {
      // Double quick nod per loop
      const doublePhase = (rawT * 2) % 1;
      const nodWave = Math.pow(Math.sin(doublePhase * Math.PI), 2);
      state.tyNorm = nodWave * 0.055 * amp;
      state.rotationRad = -nodWave * 0.16 * amp;
      return state;
    }

    case 'heartbeat': {
      // Lub-dub double pulse
      const p1 = Math.exp(-Math.pow((rawT - 0.18) / 0.08, 2));
      const p2 = Math.exp(-Math.pow((rawT - 0.38) / 0.09, 2)) * 0.72;
      const pulse = (p1 + p2) * 0.16 * amp;
      state.scaleX = 1 + pulse;
      state.scaleY = 1 + pulse;
      return state;
    }

    case 'shake': {
      const fastX = Math.sin(2 * Math.PI * rawT * 4);
      const fastY = Math.cos(2 * Math.PI * rawT * 3);
      state.txNorm = fastX * 0.055 * amp;
      state.tyNorm = fastY * 0.03 * amp;
      state.rotationRad = fastX * 0.07 * amp;
      return state;
    }

    case 'zoom': {
      // Smooth back-and-forth dramatic zoom
      const z = 0.5 - 0.5 * Math.cos(2 * Math.PI * rawT);
      const s = 0.62 + z * 0.58 * Math.min(1.3, amp);
      state.scaleX = s;
      state.scaleY = s;
      return state;
    }

    case 'glitch': {
      // Pseudo-random deterministic bursts at specific loop slices
      const burst =
        (rawT > 0.12 && rawT < 0.24) ||
        (rawT > 0.52 && rawT < 0.64) ||
        (rawT > 0.82 && rawT < 0.9);
      if (burst) {
        const s = Math.sin(rawT * 120);
        state.txNorm = s * 0.045 * amp;
        state.tyNorm = Math.cos(rawT * 90) * 0.02 * amp;
        state.glitchOffsetNorm = (s >= 0 ? 1 : -1) * 0.045 * amp;
      }
      return state;
    }

    case 'peek': {
      // Slide up from bottom, pause, slide down
      let reveal = 0;
      if (rawT < 0.25) {
        reveal = easeInOutSine01(rawT / 0.25);
      } else if (rawT < 0.65) {
        reveal = 1;
      } else if (rawT < 0.9) {
        reveal = 1 - easeInOutSine01((rawT - 0.65) / 0.25);
      } else {
        reveal = 0;
      }
      const hiddenOffset = 0.68;
      state.tyNorm = (1 - reveal) * hiddenOffset;
      state.rotationRad = reveal > 0.8 ? Math.sin(rawT * Math.PI * 6) * 0.05 * amp : 0;
      return state;
    }

    case 'party': {
      const phase = 2 * Math.PI * rawT;
      state.txNorm = Math.sin(phase) * (0.075 * amp) * dirSign;
      state.tyNorm = Math.abs(Math.cos(phase)) * (-0.065 * amp) + 0.02 * amp;
      state.rotationRad = Math.sin(phase) * (0.14 * amp) * dirSign;
      state.hueDeg = rawT * 360;
      return state;
    }

    case 'rainbow': {
      state.hueDeg = rawT * 360;
      return state;
    }

    case 'sparkle': {
      const gentleBob = Math.sin(2 * Math.PI * rawT);
      state.tyNorm = gentleBob * 0.025 * amp;
      const starSpecs = [
        { x: -0.34, y: -0.32, phase: 0.0, color: '#FACC15' },
        { x: 0.35, y: -0.26, phase: 0.33, color: '#38BDF8' },
        { x: -0.32, y: 0.31, phase: 0.66, color: '#F472B6' },
        { x: 0.33, y: 0.32, phase: 0.18, color: '#FDE047' },
      ];
      state.sparkles = starSpecs.map((sp) => {
        const local = (rawT + sp.phase) % 1;
        const pulse = Math.sin(local * Math.PI);
        return {
          xNorm: sp.x,
          yNorm: sp.y,
          sizeNorm: (0.045 + 0.055 * pulse) * Math.min(1.4, amp),
          alpha: 0.25 + 0.75 * pulse,
          color: sp.color,
        };
      });
      return state;
    }
  }
}

function drawFourPointStar(
  ctx: RenderContext,
  cx: number,
  cy: number,
  outerR: number,
  color: string,
  alpha: number,
) {
  if (outerR <= 0.5 || alpha <= 0.05) return;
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

function makeCanvas(width: number, height: number): RenderCanvas {
  if (typeof document === 'undefined') return new OffscreenCanvas(width, height);
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return c;
}

/**
 * Renders a single emoji frame at `outputSize x outputSize` (default 128x128),
 * using 4x supersampling (`512x512` -> `128x128`) when enabled and optional
 * 1-bit alpha binarization when preparing frames for GIF89a export.
 */
export function renderEmojiFrame(
  prepared: RenderSource,
  settings: EditorSettings,
  progress01: number,
  options: {
    outputSize?: number;
    forGif?: boolean;
    quantizeStep?: number;
    originalFrameIndex?: number;
  } = {},
): RenderCanvas {
  const outputSize = options.outputSize ?? 128;
  const forGif = options.forGif ?? false;
  const quantizeStep = options.quantizeStep ?? 1;
  const meta = getAnimationMeta(settings.animation);

  // Choose active frame if preserving original GIF frames
  let activePrepared = prepared;
  if (
    settings.animation === 'original' &&
    prepared.frames &&
    prepared.frames.length > 0
  ) {
    let idx: number;
    if (options.originalFrameIndex !== undefined) {
      idx = options.originalFrameIndex % prepared.frames.length;
    } else if (
      prepared.frameDelaysMs &&
      prepared.frameDelaysMs.length === prepared.frames.length
    ) {
      const totalMs = prepared.frameDelaysMs.reduce(
        (acc, d) => acc + Math.max(20, d),
        0,
      );
      const wrappedProgress = ((progress01 % 1) + 1) % 1;
      idx = findFrameIndexAtTimeMs(
        prepared.frameDelaysMs,
        wrappedProgress * totalMs,
      );
    } else {
      idx =
        Math.floor((((progress01 % 1) + 1) % 1) * prepared.frames.length) %
        prepared.frames.length;
    }
    activePrepared = prepared.frames[idx];
  }

  const ssFactor = settings.supersample ? 4 : 1;
  const renderSize = outputSize * ssFactor;
  const hiCanvas = makeCanvas(renderSize, renderSize);
  const hiCtx = hiCanvas.getContext('2d', { willReadFrequently: true });
  if (!hiCtx) throw new Error('描画用のメモリを確保できませんでした。');

  const animState = computeAnimationFrameState(
    settings.animation,
    progress01,
    settings,
  );

  // Determine pivot and base scale for clean fit without border clipping
  const paddingInRender = settings.paddingPx * (renderSize / 128);
  const availDiameter = Math.max(16, renderSize - paddingInRender * 2);

  let pivotX = activePrepared.bbox.cx;
  let pivotY = activePrepared.bbox.cy;
  let baseScale = 1;

  if (settings.fitMode === 'auto-mec') {
    if (meta.usesEnclosingCircle) {
      pivotX = activePrepared.mec.cx;
      pivotY = activePrepared.mec.cy;
      baseScale =
        (availDiameter * 0.5 * meta.headroomScale) /
        Math.max(1, activePrepared.mec.radius);
    } else {
      const span = Math.max(1, activePrepared.bbox.width, activePrepared.bbox.height);
      baseScale = (availDiameter * meta.headroomScale) / span;
    }
  } else if (settings.fitMode === 'bbox') {
    const span = Math.max(1, activePrepared.bbox.width, activePrepared.bbox.height);
    baseScale = availDiameter / span;
  } else {
    const span = Math.max(1, activePrepared.bbox.width, activePrepared.bbox.height);
    baseScale = availDiameter / span;
  }

  const finalBaseScale = baseScale * settings.scale;
  const userOffsetX = settings.offsetX * (renderSize / 128);
  const userOffsetY = settings.offsetY * (renderSize / 128);
  const baseRotRad = (settings.baseRotationDeg * Math.PI) / 180;

  const drawSubject = (
    ctx: RenderContext,
    srcCanvas: CanvasImageSource,
    extraTx = 0,
    alpha = 1,
  ) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(
      renderSize * 0.5 + userOffsetX + animState.txNorm * renderSize + extraTx,
      renderSize * 0.5 + userOffsetY + animState.tyNorm * renderSize,
    );
    ctx.rotate(animState.rotationRad + baseRotRad);
    ctx.scale(
      animState.scaleX * (settings.flipH ? -1 : 1),
      animState.scaleY * (settings.flipV ? -1 : 1),
    );
    ctx.scale(finalBaseScale, finalBaseScale);
    ctx.translate(-pivotX, -pivotY);
    ctx.drawImage(srcCanvas, 0, 0);
    ctx.restore();
  };

  if (animState.glitchOffsetNorm !== 0) {
    const offsetPx = animState.glitchOffsetNorm * renderSize;
    // Draw tinted cyan/magenta ghost slices for glitch aesthetic
    const tintGhost = (color: string, dx: number) => {
      const gCanvas = makeCanvas(renderSize, renderSize);
      const gCtx = gCanvas.getContext('2d');
      if (!gCtx) return;
      drawSubject(gCtx, activePrepared.canvas, dx, 0.75);
      gCtx.globalCompositeOperation = 'source-in';
      gCtx.fillStyle = color;
      gCtx.fillRect(0, 0, renderSize, renderSize);
      hiCtx.drawImage(gCanvas, 0, 0);
    };
    tintGhost('#06B6D4', -offsetPx);
    tintGhost('#EC4899', offsetPx);
    drawSubject(hiCtx, activePrepared.canvas, 0, 1);

    // Slice shift strip across middle
    const sliceY = Math.round(renderSize * 0.38);
    const sliceH = Math.round(renderSize * 0.16);
    const sliceData = hiCtx.getImageData(0, sliceY, renderSize, sliceH);
    hiCtx.clearRect(0, sliceY, renderSize, sliceH);
    hiCtx.putImageData(sliceData, Math.round(offsetPx * 0.9), sliceY);
  } else {
    drawSubject(hiCtx, activePrepared.canvas);
  }

  // Apply pixel-accurate hue shift if animated (party / rainbow)
  if (animState.hueDeg !== 0) {
    const imgData = hiCtx.getImageData(0, 0, renderSize, renderSize);
    applyHueShiftRgba(imgData.data, animState.hueDeg);
    hiCtx.putImageData(imgData, 0, 0);
  }

  // Draw sparkle stars on top
  if (animState.sparkles.length > 0) {
    for (const star of animState.sparkles) {
      drawFourPointStar(
        hiCtx,
        renderSize * 0.5 + star.xNorm * renderSize,
        renderSize * 0.5 + star.yNorm * renderSize,
        star.sizeNorm * renderSize,
        star.color,
        star.alpha,
      );
    }
  }

  // Downsample to outputSize x outputSize
  let outCanvas: RenderCanvas;
  if (ssFactor > 1) {
    outCanvas = makeCanvas(outputSize, outputSize);
    const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
    if (outCtx) {
      outCtx.imageSmoothingEnabled = true;
      outCtx.imageSmoothingQuality = 'high';
      outCtx.drawImage(hiCanvas, 0, 0, outputSize, outputSize);
    }
  } else {
    outCanvas = hiCanvas;
  }

  if (forGif) {
    const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
    if (outCtx) {
      const imgData = outCtx.getImageData(0, 0, outputSize, outputSize);
      binarizeAlphaForGif(imgData.data, settings.alphaThreshold, quantizeStep);
      outCtx.putImageData(imgData, 0, 0);
    }
  }

  return outCanvas;
}

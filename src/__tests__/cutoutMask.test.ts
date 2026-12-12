import { describe, expect, it } from 'vitest';
import { removeBackgroundRgba } from '../lib/processing/backgroundRemove';
import {
  applyMagicWandToMask,
  applyPolygonSelectionToMask,
  applyShapeSelectionToMask,
  buildMagneticEdgeMap,
  composeFinalAlphaMaskFromBase,
  computeBaseAlphaMask,
  computeBrushRadiusBounds,
  computeFinalAlphaMask,
  computeFinalAlphaSubRegion,
  computeMagneticLiveWire,
  createCutoutMask,
  extractSubMaskFromMaster,
  hasOpaqueBackgroundRgba,
  invertCutoutMask,
  matchBrushSizeShortcut,
  paintBrushStrokeOnMask,
  resolveEffectiveCropRect,
  restoreMaskSnapshot,
  snapPointToMagneticEdge,
  snapshotManualLayers,
  stepBrushRadiusPx,
  writeSubMaskToMaster,
} from '../lib/processing/cutoutMask';
import { binarizeAlphaForGif } from '../lib/processing/imageEffects';
import {
  applyCutoutAndBgRemovalRgba,
  computeAnchoredCutoutFraming,
} from '../lib/processing/preprocess';

describe('non-destructive cutout mask & brush fine-tuning', () => {
  it('detects opaque backgrounds vs transparent images', () => {
    const opaque = new Uint8ClampedArray(16 * 16 * 4).fill(255);
    expect(hasOpaqueBackgroundRgba(opaque, 16, 16)).toBe(true);

    const transparent = new Uint8ClampedArray(16 * 16 * 4);
    expect(hasOpaqueBackgroundRgba(transparent, 16, 16)).toBe(false);
  });

  it('applies threshold, erode/dilate edge shift, and feather cleanly', () => {
    const w = 20;
    const h = 20;
    const aiAlpha = new Uint8Array(w * h);
    // Solid square in center (6..13, 6..13)
    for (let y = 6; y <= 13; y++) {
      for (let x = 6; x <= 13; x++) {
        aiAlpha[y * w + x] = 200;
      }
    }

    const mask = createCutoutMask(w, h, aiAlpha);

    // Base threshold 50 keeps alpha=200 pixels
    const base = computeFinalAlphaMask(mask, {
      threshold: 50,
      expandPx: 0,
      featherPx: 0,
    });
    expect(base[10 * w + 10]).toBe(255);
    expect(base[5 * w + 10]).toBe(0);

    // High threshold 90 removes alpha=200 pixels (since 200 < 0.9*255 - 24 = 205.5)
    const tight = computeFinalAlphaMask(mask, {
      threshold: 90,
      expandPx: 0,
      featherPx: 0,
    });
    expect(tight[10 * w + 10]).toBe(0);

    // Dilate +2 expands into y=4..5
    const dilated = computeFinalAlphaMask(mask, {
      threshold: 50,
      expandPx: 2,
      featherPx: 0,
    });
    expect(dilated[4 * w + 10]).toBe(255);

    // Erode -2 shrinks inward from y=6
    const eroded = computeFinalAlphaMask(mask, {
      threshold: 50,
      expandPx: -2,
      featherPx: 0,
    });
    expect(eroded[6 * w + 10]).toBe(0);
    expect(eroded[10 * w + 10]).toBe(255);

    // Feather produces smooth intermediate values at border
    const feathered = computeFinalAlphaMask(mask, {
      threshold: 50,
      expandPx: 0,
      featherPx: 2,
    });
    expect(feathered[6 * w + 10]).toBeGreaterThan(0);
    expect(feathered[6 * w + 10]).toBeLessThan(255);
  });

  it('supports manual keep/erase brush strokes and undo snapshots', () => {
    const w = 24;
    const h = 24;
    const aiAlpha = new Uint8Array(w * h); // AI erased everything
    const mask = createCutoutMask(w, h, aiAlpha);

    const snapBefore = snapshotManualLayers(mask);

    // Paint a keep stroke across y=12 from x=4 to x=20
    paintBrushStrokeOnMask(mask, 4, 12, 20, 12, {
      mode: 'keep',
      radiusPx: 3,
      hardness: 0.95,
    });

    const afterKeep = computeFinalAlphaMask(mask, {
      threshold: 50,
      expandPx: 0,
      featherPx: 0,
    });
    expect(afterKeep[12 * w + 4]).toBe(255);
    expect(afterKeep[12 * w + 12]).toBe(255);
    expect(afterKeep[12 * w + 20]).toBe(255);

    // Erase the middle around (12, 12)
    paintBrushStrokeOnMask(mask, 12, 12, 12, 12, {
      mode: 'erase',
      radiusPx: 3,
      hardness: 0.95,
    });

    const afterErase = computeFinalAlphaMask(mask, {
      threshold: 50,
      expandPx: 0,
      featherPx: 0,
    });
    expect(afterErase[12 * w + 12]).toBe(0);
    expect(afterErase[12 * w + 4]).toBe(255);

    // Undo snapshot remains untouched
    expect(snapBefore.manualKeep[12 * w + 4]).toBe(0);
  });

  it('evaluates dirty-rect sub-regions bit-identically to full-frame computeFinalAlphaMask', () => {
    const w = 32;
    const h = 32;
    const aiAlpha = new Uint8Array(w * h);
    for (let y = 8; y < 24; y++) {
      for (let x = 8; x < 24; x++) {
        aiAlpha[y * w + x] = 220;
      }
    }
    const mask = createCutoutMask(w, h, aiAlpha);

    const dirty = paintBrushStrokeOnMask(mask, 2, 3, 8, 9, {
      mode: 'keep',
      radiusPx: 3,
      hardness: 0.85,
    });
    expect(dirty).not.toBeNull();
    expect(dirty!.minX).toBe(0);
    expect(dirty!.maxX).toBeLessThanOrEqual(12);

    // Base composition matches full mask when expand=0, feather=0
    const zeroOpts = { threshold: 50, expandPx: 0, featherPx: 0 };
    expect(
      composeFinalAlphaMaskFromBase(
        computeBaseAlphaMask(mask, zeroOpts),
        mask.manualKeep,
        mask.manualErase,
      ),
    ).toEqual(computeFinalAlphaMask(mask, zeroOpts));

    // Sub-region with non-zero morph shift & box feather matches full-frame bit-for-bit (including image border)
    const opts = { threshold: 50, expandPx: 2, featherPx: 2 };
    const full = computeFinalAlphaMask(mask, opts);
    const sub = computeFinalAlphaSubRegion(mask, opts, dirty!);

    for (let y = sub.rect.minY; y <= sub.rect.maxY; y++) {
      for (let x = sub.rect.minX; x <= sub.rect.maxX; x++) {
        const subVal =
          sub.alpha[(y - sub.rect.minY) * sub.width + (x - sub.rect.minX)];
        expect(subVal).toBe(full[y * w + x]);
      }
    }
  });

  it('decontaminates anti-aliased fringe RGB on white background so GIF binarization leaves no white halo', () => {
    const w = 7;
    const h = 7;
    const rgba = new Uint8ClampedArray(w * h * 4);

    // Fill 7x7 white background (#FFFFFF), dark navy subject (#141E30) in center 3x3,
    // and an anti-aliased bright fringe at (2, 1) blended ~60% foreground + 40% white.
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const inCenter = x >= 2 && x <= 4 && y >= 2 && y <= 4;
        if (inCenter) {
          rgba[i] = 20;
          rgba[i + 1] = 30;
          rgba[i + 2] = 48;
          rgba[i + 3] = 255;
        } else {
          rgba[i] = 255;
          rgba[i + 1] = 255;
          rgba[i + 2] = 255;
          rgba[i + 3] = 255;
        }
      }
    }

    // Anti-aliased fringe pixel at (3, 1) adjacent to center (3, 2) and background (3, 0):
    // 70% dark navy + 30% white -> RGB ~= (90, 98, 110), distance to white ~ 274 > maxDist(80)
    const fringeIdx = (1 * w + 3) * 4;
    rgba[fringeIdx] = 175;
    rgba[fringeIdx + 1] = 180;
    rgba[fringeIdx + 2] = 186;
    rgba[fringeIdx + 3] = 255;

    removeBackgroundRgba(rgba, w, h, {
      mode: 'flood-corners',
      targetRgb: { r: 255, g: 255, b: 255 },
      tolerance: 18,
      edgeCleanup: true,
    });

    // Background corner removed
    expect(rgba[3]).toBe(0);

    // If fringe pixel survives GIF alpha threshold (or even before binarization), its RGB is decontaminated toward interior dark navy
    binarizeAlphaForGif(rgba, 110);
    if (rgba[fringeIdx + 3] === 255) {
      expect(rgba[fringeIdx]).toBeLessThan(80);
      expect(rgba[fringeIdx + 1]).toBeLessThan(80);
      expect(rgba[fringeIdx + 2]).toBeLessThan(90);
    } else {
      expect(rgba[fringeIdx + 3]).toBe(0);
    }
  });

  it('supports Magic Wand contiguous vs non-contiguous selection and isolate mode', () => {
    const w = 16;
    const h = 16;
    const rgba = new Uint8ClampedArray(w * h * 4);
    // White outer background, blue frame at 3..12, and an isolated white hole inside at 6..9
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const inFrame = x >= 3 && x <= 12 && y >= 3 && y <= 12;
        const inHole = x >= 6 && x <= 9 && y >= 6 && y <= 9;
        if (inFrame && !inHole) {
          rgba[idx] = 30;
          rgba[idx + 1] = 100;
          rgba[idx + 2] = 220;
          rgba[idx + 3] = 255;
        } else {
          rgba[idx] = 255;
          rgba[idx + 1] = 255;
          rgba[idx + 2] = 255;
          rgba[idx + 3] = 255;
        }
      }
    }

    // Contiguous erase at (0, 0) removes outer white but preserves interior white hole at (7, 7)
    const contiguousMask = createCutoutMask(w, h, null);
    applyMagicWandToMask(contiguousMask, rgba, 0, 0, {
      action: 'erase',
      tolerance: 15,
      contiguous: true,
      antiAlias: false,
    });
    const contigAlpha = computeFinalAlphaMask(contiguousMask, {
      threshold: 50,
      expandPx: 0,
      featherPx: 0,
    });
    expect(contigAlpha[0]).toBe(0);
    expect(contigAlpha[4 * w + 4]).toBe(255); // blue frame kept
    expect(contigAlpha[7 * w + 7]).toBe(255); // enclosed white hole preserved

    // Non-contiguous erase at (0, 0) removes BOTH outer white and enclosed white hole
    const globalMask = createCutoutMask(w, h, null);
    applyMagicWandToMask(globalMask, rgba, 0, 0, {
      action: 'erase',
      tolerance: 15,
      contiguous: false,
      antiAlias: false,
    });
    const globalAlpha = computeFinalAlphaMask(globalMask, {
      threshold: 50,
      expandPx: 0,
      featherPx: 0,
    });
    expect(globalAlpha[0]).toBe(0);
    expect(globalAlpha[4 * w + 4]).toBe(255);
    expect(globalAlpha[7 * w + 7]).toBe(0); // enclosed white hole also erased

    // Isolate clicking on blue frame (4, 4) keeps ONLY blue frame and erases everything else
    const isolateMask = createCutoutMask(w, h, null);
    applyMagicWandToMask(isolateMask, rgba, 4, 4, {
      action: 'isolate',
      tolerance: 15,
      contiguous: true,
      antiAlias: false,
    });
    const isoAlpha = computeFinalAlphaMask(isolateMask, {
      threshold: 50,
      expandPx: 0,
      featherPx: 0,
    });
    expect(isoAlpha[4 * w + 4]).toBe(255);
    expect(isoAlpha[0]).toBe(0);
    expect(isoAlpha[7 * w + 7]).toBe(0);
  });

  it('supports Lasso polygon, Rectangle, Ellipse selections and applies expand/feather to manual cutouts', () => {
    const w = 24;
    const h = 24;

    // Isolate a rectangle [6..18, 6..18) on a manual-only mask (aiAlpha = null)
    const rectMask = createCutoutMask(w, h, null);
    applyShapeSelectionToMask(
      rectMask,
      { x: 6, y: 6, width: 12, height: 12 },
      { shape: 'rect', action: 'isolate' },
    );
    const crisp = computeFinalAlphaMask(rectMask, {
      threshold: 50,
      expandPx: 0,
      featherPx: 0,
    });
    expect(crisp[12 * w + 12]).toBe(255);
    expect(crisp[4 * w + 12]).toBe(0);

    // Dilate +2 and feather 1 MUST work on manual cutouts even without AI alpha
    const expanded = computeFinalAlphaMask(rectMask, {
      threshold: 50,
      expandPx: 2,
      featherPx: 0,
    });
    expect(expanded[4 * w + 12]).toBe(255);

    const feathered = computeFinalAlphaMask(rectMask, {
      threshold: 50,
      expandPx: 0,
      featherPx: 2,
    });
    expect(feathered[6 * w + 12]).toBeGreaterThan(0);
    expect(feathered[6 * w + 12]).toBeLessThan(255);

    // Polygon lasso erase inside center diamond
    applyPolygonSelectionToMask(
      rectMask,
      [
        { x: 12, y: 8 },
        { x: 16, y: 12 },
        { x: 12, y: 16 },
        { x: 8, y: 12 },
      ],
      { action: 'erase', antiAlias: false },
    );
    const withHole = computeFinalAlphaMask(rectMask, {
      threshold: 50,
      expandPx: 0,
      featherPx: 0,
    });
    expect(withHole[12 * w + 12]).toBe(0);
    expect(withHole[7 * w + 7]).toBe(255);

    // Ellipse isolate
    const ellipseMask = createCutoutMask(w, h, null);
    applyShapeSelectionToMask(
      ellipseMask,
      { x: 4, y: 4, width: 16, height: 16 },
      { shape: 'ellipse', action: 'isolate', antiAlias: true },
    );
    const ellAlpha = computeFinalAlphaMask(ellipseMask, {
      threshold: 50,
      expandPx: 0,
      featherPx: 0,
    });
    expect(ellAlpha[12 * w + 12]).toBe(255);
    expect(ellAlpha[0]).toBe(0);
  });

  it('inverts both AI and manual masks accurately and restores cleanly on Undo', () => {
    const w = 12;
    const h = 12;
    const ai = new Uint8Array(w * h);
    ai[5 * w + 5] = 240; // kept by AI
    ai[1 * w + 1] = 10; // erased by AI
    const mask = createCutoutMask(w, h, ai);

    // Add manual keep at (2, 2)
    paintBrushStrokeOnMask(mask, 2.5, 2.5, 2.5, 2.5, {
      mode: 'keep',
      radiusPx: 1,
      hardness: 0.99,
    });

    const opts = { threshold: 50, expandPx: 0, featherPx: 0 };
    const before = computeFinalAlphaMask(mask, opts);
    expect(before[5 * w + 5]).toBe(255);
    expect(before[1 * w + 1]).toBe(0);
    expect(before[2 * w + 2]).toBe(255);

    const snap = snapshotManualLayers(mask, true);
    invertCutoutMask(mask, 50);

    const inverted = computeFinalAlphaMask(mask, opts);
    expect(inverted[5 * w + 5]).toBe(0);
    expect(inverted[1 * w + 1]).toBe(255);
    expect(inverted[2 * w + 2]).toBe(0);

    // Undo restores exact pre-invert mask
    restoreMaskSnapshot(mask, snap);
    expect(computeFinalAlphaMask(mask, opts)).toEqual(before);
  });

  it('locks subject framing coordinates across varying trim offsets so refine sliders never shift the image', () => {
    const anchorBBox = {
      minX: 120,
      minY: 80,
      maxX: 319,
      maxY: 279,
      width: 200,
      height: 200,
      cx: 220,
      cy: 180,
      isEmpty: false,
    };
    const anchorMec = { cx: 215, cy: 185, radius: 130 };

    // Simulate tight trim vs expanded+feathered trim (+16px top/left, +20px bottom/right)
    const fTight = computeAnchoredCutoutFraming({
      anchorBBox,
      anchorMec,
      trimOffsetX: 120,
      trimOffsetY: 80,
      outlinePad: 8,
      outlineRadius: 6,
    });
    const fExpanded = computeAnchoredCutoutFraming({
      anchorBBox,
      anchorMec,
      trimOffsetX: 98,
      trimOffsetY: 64,
      outlinePad: 8,
      outlineRadius: 6,
    });

    // Any source image point (X, Y) projects to (X - trimOffset + outlinePad) - pivot
    const subjectX = 250;
    const subjectY = 190;
    const relMecTightX = subjectX - 120 + 8 - fTight.mec.cx;
    const relMecExpX = subjectX - 98 + 8 - fExpanded.mec.cx;
    const relMecTightY = subjectY - 80 + 8 - fTight.mec.cy;
    const relMecExpY = subjectY - 64 + 8 - fExpanded.mec.cy;

    expect(relMecTightX).toBeCloseTo(relMecExpX, 9);
    expect(relMecTightY).toBeCloseTo(relMecExpY, 9);
    expect(fTight.mec.radius).toBe(fExpanded.mec.radius);
    expect(fTight.bbox.width).toBe(fExpanded.bbox.width);
    expect(fTight.bbox.height).toBe(fExpanded.bbox.height);
  });

  it('keeps earlier brush snapshots intact across new AI results and undo/redo', () => {
    const master = createCutoutMask(40, 40, new Uint8Array(1600).fill(80));
    const crop = { x: 8, y: 8, width: 20, height: 20 };
    const before = snapshotManualLayers(master);
    const sub = extractSubMaskFromMaster(master, crop);
    sub.aiAlpha!.fill(220);
    writeSubMaskToMaster(master, sub, crop);
    const after = snapshotManualLayers(master);
    const changed = 40 * crop.y + crop.x;
    expect(before.aiAlpha![changed]).toBe(80);
    expect(after.aiAlpha![changed]).toBe(220);
    expect(after.aiAlpha![0]).toBe(80);
    restoreMaskSnapshot(master, before);
    expect(master.aiAlpha![changed]).toBe(80);
    restoreMaskSnapshot(master, after);
    expect(master.aiAlpha![changed]).toBe(220);
    expect(before.aiAlpha![changed]).toBe(80);
  });

  it('preserves manual brush strokes and undo snapshots across re-cropping via master mask projection', () => {
    const fullW = 40;
    const fullH = 40;
    const master = createCutoutMask(fullW, fullH, null);
    const cropA = resolveEffectiveCropRect({ x: 10, y: 10, width: 20, height: 20 }, fullW, fullH);
    const subA = extractSubMaskFromMaster(master, cropA);

    const snapBefore = snapshotManualLayers(master);
    paintBrushStrokeOnMask(subA, 5, 5, 15, 5, {
      mode: 'erase',
      radiusPx: 2,
      hardness: 0.95,
    });
    writeSubMaskToMaster(master, subA, cropA);

    // Reset crop to full image -> erased stroke remains at full coordinates (15..25, 15)
    const fullRect = resolveEffectiveCropRect(null, fullW, fullH);
    const subFull = extractSubMaskFromMaster(master, fullRect);
    const alphaFull = computeFinalAlphaMask(subFull, {
      threshold: 50,
      expandPx: 0,
      featherPx: 0,
    });
    expect(alphaFull[15 * fullW + 20]).toBe(0);
    expect(alphaFull[2 * fullW + 2]).toBe(255);

    // Undo on master restores erased pixel back to opaque
    restoreMaskSnapshot(master, snapBefore);
    const afterUndo = extractSubMaskFromMaster(master, cropA);
    const alphaUndo = computeFinalAlphaMask(afterUndo, {
      threshold: 50,
      expandPx: 0,
      featherPx: 0,
    });
    expect(alphaUndo[5 * cropA.width + 10]).toBe(255);
  });

  it('lets manual keep brush strokes override flat-color background removal cleanly', () => {
    const w = 10;
    const h = 10;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        // Yellow background (#FFCC44) everywhere except a blue center (3..6, 3..6)
        const inBlue = x >= 3 && x <= 6 && y >= 3 && y <= 6;
        rgba[i] = inBlue ? 30 : 255;
        rgba[i + 1] = inBlue ? 100 : 204;
        rgba[i + 2] = inBlue ? 220 : 68;
        rgba[i + 3] = 255;
      }
    }

    const mask = createCutoutMask(w, h, null);
    // Keep brush restores yellow pixel at (1, 1)
    mask.manualKeep[1 * w + 1] = 255;

    const out = applyCutoutAndBgRemovalRgba(
      rgba,
      w,
      h,
      {
        cutoutEnabled: true,
        cutoutThreshold: 50,
        cutoutExpandPx: 0,
        cutoutFeatherPx: 0,
        bgRemoveMode: 'flood-corners',
        bgColorHex: '#FFCC44',
        bgTolerance: 18,
        bgEdgeCleanup: false,
      },
      mask,
    );

    expect(out[3]).toBe(0); // corner (0, 0) stays transparent
    expect(out[(1 * w + 1) * 4 + 3]).toBe(255); // kept pixel restored
    expect(out[(5 * w + 5) * 4 + 3]).toBe(255); // blue subject kept
  });

  it('snaps cursor coordinates to nearby edges and stays put in flat regions', () => {
    const w = 32;
    const h = 32;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const rightHalf = x >= 16;
        rgba[i] = rightHalf ? 40 : 230;
        rgba[i + 1] = rightHalf ? 50 : 230;
        rgba[i + 2] = rightHalf ? 60 : 230;
        rgba[i + 3] = 255;
      }
    }

    const edgeMap = buildMagneticEdgeMap(rgba, w, h);

    // Off-edge cursor at x=12.2 (4px away from x=16 boundary) snaps onto boundary (~15..17)
    const snapped = snapPointToMagneticEdge(edgeMap, 12.2, 16, 10, 70);
    expect(snapped.snapped).toBe(true);
    expect(snapped.x).toBeGreaterThanOrEqual(14.5);
    expect(snapped.x).toBeLessThanOrEqual(17.5);

    // Cursor deep inside flat region (x=4, y=4) with small radius stays un-snapped
    const flat = snapPointToMagneticEdge(edgeMap, 4, 4, 4, 70);
    expect(flat.snapped).toBe(false);
    expect(flat.x).toBe(4);
    expect(flat.y).toBe(4);
  });

  it('traces curved contour rim via Live-Wire and isolates subject sharing exact background RGB', () => {
    const w = 48;
    const h = 48;
    const rgba = new Uint8ClampedArray(w * h * 4);
    const cx = 24;
    const cy = 24;
    const radius = 14;

    // Both outer background AND subject interior share identical #DCE0E6 RGB,
    // separated only by a dark circular rim at |r - 14| <= 1.2.
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
        const onRim = Math.abs(d - radius) <= 1.2;
        rgba[i] = onRim ? 70 : 220;
        rgba[i + 1] = onRim ? 80 : 224;
        rgba[i + 2] = onRim ? 95 : 230;
        rgba[i + 3] = 255;
      }
    }

    const edgeMap = buildMagneticEdgeMap(rgba, w, h);
    // Trace top semicircle from left rim (10, 24) to right rim (38, 24)
    const topArc = computeMagneticLiveWire(
      edgeMap,
      { x: 10.5, y: 24.5 },
      { x: 38.5, y: 24.5 },
      { searchRadiusPx: 18, edgeSensitivity: 75 },
    );

    expect(topArc.length).toBeGreaterThan(12);
    // Midpoint along top arc should curve near top/bottom rim (|y - 24| >= 8), NOT cut straight through y=24
    const maxOffsetFromCenterLine = topArc.reduce(
      (best, pt) => Math.max(best, Math.abs(pt.y - 24.5)),
      0,
    );
    expect(maxOffsetFromCenterLine).toBeGreaterThan(8);

    // Explicitly trace top and bottom halves around the circle and isolate
    const q1 = computeMagneticLiveWire(
      edgeMap,
      { x: 10.5, y: 24.5 },
      { x: 24.5, y: 10.5 },
      { searchRadiusPx: 12, edgeSensitivity: 75 },
    );
    const q2 = computeMagneticLiveWire(
      edgeMap,
      { x: 24.5, y: 10.5 },
      { x: 38.5, y: 24.5 },
      { searchRadiusPx: 12, edgeSensitivity: 75 },
    );
    const q3 = computeMagneticLiveWire(
      edgeMap,
      { x: 38.5, y: 24.5 },
      { x: 24.5, y: 38.5 },
      { searchRadiusPx: 12, edgeSensitivity: 75 },
    );
    const q4 = computeMagneticLiveWire(
      edgeMap,
      { x: 24.5, y: 38.5 },
      { x: 10.5, y: 24.5 },
      { searchRadiusPx: 12, edgeSensitivity: 75 },
    );

    const contour = [...q1, ...q2.slice(1), ...q3.slice(1), ...q4.slice(1)];
    const mask = createCutoutMask(w, h, null);
    applyPolygonSelectionToMask(mask, contour, {
      action: 'isolate',
      antiAlias: false,
    });
    const alpha = computeFinalAlphaMask(mask, {
      threshold: 50,
      expandPx: 0,
      featherPx: 0,
    });

    // Center interior pixel (same RGB as background!) is preserved, while outer corner is erased
    expect(alpha[24 * w + 24]).toBe(255);
    expect(alpha[2 * w + 2]).toBe(0);
  });

  it('reuses O(1) stamp buffers deterministically and handles long-span stride fallback', () => {
    const w = 420;
    const h = 48;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const darkBottom = y >= 24;
        rgba[i] = darkBottom ? 35 : 235;
        rgba[i + 1] = darkBottom ? 45 : 235;
        rgba[i + 2] = darkBottom ? 55 : 235;
        rgba[i + 3] = 255;
      }
    }

    const edgeMap = buildMagneticEdgeMap(rgba, w, h);
    const firstRun = computeMagneticLiveWire(
      edgeMap,
      { x: 8.5, y: 24.5 },
      { x: 405.5, y: 24.5 }, // span > 320 triggers stride=2
      { searchRadiusPx: 16, edgeSensitivity: 70 },
    );
    const secondRun = computeMagneticLiveWire(
      edgeMap,
      { x: 8.5, y: 24.5 },
      { x: 405.5, y: 24.5 },
      { searchRadiusPx: 16, edgeSensitivity: 70 },
    );

    expect(firstRun.length).toBeGreaterThan(20);
    expect(firstRun[0]).toEqual({ x: 8.5, y: 24.5 });
    expect(firstRun[firstRun.length - 1]).toEqual({ x: 405.5, y: 24.5 });
    expect(secondRun).toEqual(firstRun);
    for (const pt of firstRun) {
      expect(Math.abs(pt.y - 24.5)).toBeLessThanOrEqual(2);
    }
  });

  it('computes adaptive brush bounds, symmetric pixel stepping, and US/JIS bracket shortcuts', () => {
    expect(computeBrushRadiusBounds(128, 128)).toEqual({
      min: 1,
      max: 26,
      initial: 5,
    });
    expect(computeBrushRadiusBounds(507, 507)).toEqual({
      min: 1,
      max: 101,
      initial: 20,
    });
    expect(computeBrushRadiusBounds(1024, 576)).toEqual({
      min: 1,
      max: 200,
      initial: 41,
    });

    // Symmetric forward & backward steps across all band boundaries (10, 30, 80)
    for (const start of [1, 5, 9, 10, 12, 28, 30, 35, 75, 80, 90]) {
      const up = stepBrushRadiusPx(start, 1, false, 1, 200);
      expect(up).toBeGreaterThan(start);
      expect(stepBrushRadiusPx(up, -1, false, 1, 200)).toBe(start);

      const coarseUp = stepBrushRadiusPx(start, 1, true, 1, 200);
      expect(coarseUp).toBeGreaterThan(up);
      const coarseDown = stepBrushRadiusPx(coarseUp, -1, true, 1, 200);
      expect(coarseDown).toBeLessThan(coarseUp);
      expect(coarseDown).toBeGreaterThanOrEqual(1);
    }
    expect(stepBrushRadiusPx(1, -1, false, 1, 200)).toBe(1);
    expect(stepBrushRadiusPx(200, 1, false, 1, 200)).toBe(200);

    // US ANSI & Japanese JIS bracket shortcuts
    expect(matchBrushSizeShortcut('[', false)).toEqual({ direction: -1, coarse: false });
    expect(matchBrushSizeShortcut(']', false)).toEqual({ direction: 1, coarse: false });
    expect(matchBrushSizeShortcut('{', true)).toEqual({ direction: -1, coarse: true });
    expect(matchBrushSizeShortcut('}', true)).toEqual({ direction: 1, coarse: true });
    expect(matchBrushSizeShortcut('「', false)).toEqual({ direction: -1, coarse: false });
    expect(matchBrushSizeShortcut('」', true)).toEqual({ direction: 1, coarse: true });
    expect(matchBrushSizeShortcut('［', false)).toEqual({ direction: -1, coarse: false });
    expect(matchBrushSizeShortcut('］', false)).toEqual({ direction: 1, coarse: false });
    expect(matchBrushSizeShortcut('b', false)).toBeNull();
  });
});

import {
  Check,
  Circle,
  Contrast,
  Eraser,
  Lasso,
  Maximize2,
  Paintbrush,
  Pentagon,
  Redo2,
  RotateCcw,
  Scan,
  Square,
  Undo2,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  applyMagicWandToMask,
  applyPolygonSelectionToMask,
  applyShapeSelectionToMask,
  computeFinalAlphaSubRegion,
  paintBrushStrokeOnMask,
  type CutoutToolId,
  type DirtyRect,
  type MaskActionMode,
} from '../lib/processing/cutoutMask';
import type { CutoutMaskData, EditorSettings } from '../types/emoji';

interface MaskEditorCanvasProps {
  rawBaseCanvas: HTMLCanvasElement;
  cutoutMask: CutoutMaskData;
  maskRevision: number;
  settings: EditorSettings;
  canUndo: boolean;
  canRedo: boolean;
  onPushUndoSnapshot: () => void;
  onMaskMutated: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onInvertMask: () => void;
  onResetManualBrush: () => void;
  onUpdateSettings: (patch: Partial<EditorSettings>) => void;
  onExit: () => void;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 6;

interface MarqueeDraft {
  startX: number;
  startY: number;
  curX: number;
  curY: number;
  shift: boolean;
}

function computeMarqueeBounds(draft: MarqueeDraft) {
  const dx = draft.curX - draft.startX;
  const dy = draft.curY - draft.startY;
  let endX = draft.curX;
  let endY = draft.curY;
  if (draft.shift) {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    endX = draft.startX + (dx >= 0 ? side : -side);
    endY = draft.startY + (dy >= 0 ? side : -side);
  }
  const x = Math.min(draft.startX, endX);
  const y = Math.min(draft.startY, endY);
  const width = Math.abs(endX - draft.startX);
  const height = Math.abs(endY - draft.startY);
  return { x, y, width, height };
}

export function MaskEditorCanvas({
  rawBaseCanvas,
  cutoutMask,
  maskRevision,
  settings,
  canUndo,
  canRedo,
  onPushUndoSnapshot,
  onMaskMutated,
  onUndo,
  onRedo,
  onInvertMask,
  onResetManualBrush,
  onUpdateSettings,
  onExit,
}: MaskEditorCanvasProps) {
  const [activeTool, setActiveTool] = useState<CutoutToolId>(() =>
    cutoutMask.aiAlpha ? 'brush' : 'wand',
  );
  const [actionMode, setActionMode] = useState<MaskActionMode>('erase');
  const [altPressed, setAltPressed] = useState(false);

  // Brush options
  const [brushRadiusPct, setBrushRadiusPct] = useState(5);
  const [brushHardness, setBrushHardness] = useState<'hard' | 'soft'>('soft');

  // Magic Wand & Selection options
  const [wandTolerance, setWandTolerance] = useState(24);
  const [wandContiguous, setWandContiguous] = useState(true);
  const [antiAlias, setAntiAlias] = useState(true);

  // Active draft geometry overlays (in image pixel coordinates)
  const [freeLassoPoints, setFreeLassoPoints] = useState<
    Array<{ x: number; y: number }>
  >([]);
  const [polyPoints, setPolyPoints] = useState<Array<{ x: number; y: number }>>(
    [],
  );
  const [hoverImgPt, setHoverImgPt] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [marqueeDraft, setMarqueeDraft] = useState<MarqueeDraft | null>(null);

  // View / Zoom / Pan
  const [viewMode, setViewMode] = useState<'overlay' | 'transparent'>('overlay');
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [spacePressed, setSpacePressed] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [stageSize, setStageSize] = useState({ width: 820, height: 560 });
  const [cursorPos, setCursorPos] = useState<{
    x: number;
    y: number;
    displayRadius: number;
  } | null>(null);

  const stageAreaRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageDataRef = useRef<ImageData | null>(null);
  const paintingRef = useRef(false);
  const freeLassoActiveRef = useRef(false);
  const freeLassoRef = useRef<Array<{ x: number; y: number }>>([]);
  const lastImgPtRef = useRef<{ x: number; y: number } | null>(null);
  const pendingDirtyRef = useRef<DirtyRect | null>(null);
  const rafPaintRef = useRef<number | null>(null);
  const lastSyncedRevisionRef = useRef<number>(-1);
  const panDragRef = useRef<{
    startClientX: number;
    startClientY: number;
    startPanX: number;
    startPanY: number;
  } | null>(null);

  const effectiveAction: MaskActionMode = useMemo(() => {
    if (activeTool === 'brush') {
      const base = actionMode === 'isolate' ? 'erase' : actionMode;
      if (!altPressed) return base;
      return base === 'erase' ? 'keep' : 'erase';
    }
    if (!altPressed || actionMode === 'isolate') return actionMode;
    return actionMode === 'erase' ? 'keep' : 'erase';
  }, [activeTool, actionMode, altPressed]);

  const selectTool = useCallback((tool: CutoutToolId) => {
    setActiveTool(tool);
    if (tool === 'brush') {
      setActionMode((prev) => (prev === 'isolate' ? 'erase' : prev));
    }
    setFreeLassoPoints([]);
    freeLassoRef.current = [];
    freeLassoActiveRef.current = false;
    setPolyPoints([]);
    setMarqueeDraft(null);
  }, []);

  const clearActiveDraft = useCallback((): boolean => {
    let hadDraft = false;
    if (polyPoints.length > 0) {
      setPolyPoints([]);
      hadDraft = true;
    }
    if (freeLassoActiveRef.current || freeLassoPoints.length > 0) {
      freeLassoActiveRef.current = false;
      freeLassoRef.current = [];
      setFreeLassoPoints([]);
      hadDraft = true;
    }
    if (marqueeDraft !== null) {
      setMarqueeDraft(null);
      hadDraft = true;
    }
    return hadDraft;
  }, [polyPoints.length, freeLassoPoints.length, marqueeDraft]);

  // Cache raw RGBA pixels of the source photo once
  const sourceRgba = useMemo(() => {
    const ctx = rawBaseCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    return ctx.getImageData(0, 0, rawBaseCanvas.width, rawBaseCanvas.height).data;
  }, [rawBaseCanvas]);

  const brushRadiusPx = useMemo(() => {
    const maxDim = Math.max(cutoutMask.width, cutoutMask.height, 64);
    return Math.max(2, Math.round((brushRadiusPct / 100) * maxDim));
  }, [brushRadiusPct, cutoutMask.width, cutoutMask.height]);

  // Measure available full-workspace stage area
  useEffect(() => {
    const el = stageAreaRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize({ width: rect.width, height: rect.height });
      }
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const { fitW, fitH } = useMemo(() => {
    const availW = Math.max(160, stageSize.width - 48);
    const availH = Math.max(160, stageSize.height - 64);
    const imgW = Math.max(1, cutoutMask.width);
    const imgH = Math.max(1, cutoutMask.height);
    const fitScale = Math.min(3, availW / imgW, availH / imgH);
    return {
      fitW: Math.max(48, Math.round(imgW * fitScale)),
      fitH: Math.max(48, Math.round(imgH * fitScale)),
    };
  }, [stageSize.width, stageSize.height, cutoutMask.width, cutoutMask.height]);

  const clampPan = useCallback(
    (nx: number, ny: number, targetZoom: number) => {
      if (targetZoom <= 1) return { x: 0, y: 0 };
      const maxX = Math.max(
        0,
        (fitW * targetZoom - (stageSize.width - 48)) / 2 + 120,
      );
      const maxY = Math.max(
        0,
        (fitH * targetZoom - (stageSize.height - 64)) / 2 + 120,
      );
      return {
        x: Math.max(-maxX, Math.min(maxX, nx)),
        y: Math.max(-maxY, Math.min(maxY, ny)),
      };
    },
    [fitW, fitH, stageSize.width, stageSize.height],
  );

  const applyZoom = useCallback(
    (nextZoomRaw: number) => {
      const nextZoom = Number(
        Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoomRaw)).toFixed(2),
      );
      setZoom(nextZoom);
      setPan((prev) => clampPan(prev.x, prev.y, nextZoom));
    },
    [clampPan],
  );

  // Native non-passive wheel listener for reliable pinch/Cmd+wheel zoom & 2-finger pan
  useEffect(() => {
    const el = stageAreaRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
        setZoom((prevZoom) => {
          const nextZoom = Number(
            Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, prevZoom * factor)).toFixed(2),
          );
          setPan((prevPan) => clampPan(prevPan.x, prevPan.y, nextZoom));
          return nextZoom;
        });
      } else if (zoom > 1) {
        e.preventDefault();
        setPan((prevPan) =>
          clampPan(prevPan.x - e.deltaX, prevPan.y - e.deltaY, zoom),
        );
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoom, clampPan]);

  const paintDirtyRegion = useCallback(
    (minX: number, minY: number, maxX: number, maxY: number) => {
      const canvas = canvasRef.current;
      if (!canvas || !sourceRgba) return;
      const w = cutoutMask.width;
      const h = cutoutMask.height;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        imageDataRef.current = null;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      if (
        !imageDataRef.current ||
        imageDataRef.current.width !== w ||
        imageDataRef.current.height !== h
      ) {
        imageDataRef.current = ctx.createImageData(w, h);
      }

      const x0 = Math.max(0, minX);
      const y0 = Math.max(0, minY);
      const x1 = Math.min(w - 1, maxX);
      const y1 = Math.min(h - 1, maxY);
      if (x1 < x0 || y1 < y0) return;

      const sub = computeFinalAlphaSubRegion(
        cutoutMask,
        {
          threshold: settings.cutoutThreshold,
          expandPx: settings.cutoutExpandPx,
          featherPx: settings.cutoutFeatherPx,
        },
        { minX: x0, minY: y0, maxX: x1, maxY: y1 },
      );

      const out = imageDataRef.current;
      const dst = out.data;
      const { rect: r, alpha: subAlpha, width: subW } = sub;

      if (viewMode === 'overlay') {
        for (let y = r.minY; y <= r.maxY; y++) {
          const gRow = y * w;
          const sRow = (y - r.minY) * subW;
          for (let x = r.minX; x <= r.maxX; x++) {
            const gIdx = gRow + x;
            const idx = gIdx * 4;
            const cr = sourceRgba[idx];
            const cg = sourceRgba[idx + 1];
            const cb = sourceRgba[idx + 2];
            const origA = sourceRgba[idx + 3];
            const finalA = subAlpha[sRow + (x - r.minX)];
            const removeRatio = 1 - finalA / 255;

            if (removeRatio <= 0.004) {
              dst[idx] = cr;
              dst[idx + 1] = cg;
              dst[idx + 2] = cb;
              dst[idx + 3] = origA;
            } else {
              const tintStrength = removeRatio * 0.62;
              dst[idx] = Math.round(cr * (1 - tintStrength) + 239 * tintStrength);
              dst[idx + 1] = Math.round(
                cg * (1 - tintStrength) + 38 * tintStrength,
              );
              dst[idx + 2] = Math.round(
                cb * (1 - tintStrength) + 68 * tintStrength,
              );
              dst[idx + 3] = Math.max(origA, Math.round(140 * removeRatio));
            }
          }
        }
      } else {
        for (let y = r.minY; y <= r.maxY; y++) {
          const gRow = y * w;
          const sRow = (y - r.minY) * subW;
          for (let x = r.minX; x <= r.maxX; x++) {
            const gIdx = gRow + x;
            const idx = gIdx * 4;
            const finalA = subAlpha[sRow + (x - r.minX)];
            dst[idx] = sourceRgba[idx];
            dst[idx + 1] = sourceRgba[idx + 1];
            dst[idx + 2] = sourceRgba[idx + 2];
            dst[idx + 3] = Math.round((sourceRgba[idx + 3] * finalA) / 255);
          }
        }
      }

      ctx.putImageData(
        out,
        0,
        0,
        r.minX,
        r.minY,
        r.maxX - r.minX + 1,
        r.maxY - r.minY + 1,
      );
    },
    [
      sourceRgba,
      cutoutMask,
      settings.cutoutThreshold,
      settings.cutoutExpandPx,
      settings.cutoutFeatherPx,
      viewMode,
    ],
  );

  const flushPendingDirty = useCallback(() => {
    if (rafPaintRef.current !== null) {
      cancelAnimationFrame(rafPaintRef.current);
      rafPaintRef.current = null;
    }
    const dirty = pendingDirtyRef.current;
    if (!dirty) return;
    pendingDirtyRef.current = null;
    paintDirtyRegion(dirty.minX, dirty.minY, dirty.maxX, dirty.maxY);
  }, [paintDirtyRegion]);

  const scheduleDirtyPaint = useCallback(
    (dirty: DirtyRect | null) => {
      if (!dirty) return;
      const cur = pendingDirtyRef.current;
      if (cur) {
        cur.minX = Math.min(cur.minX, dirty.minX);
        cur.minY = Math.min(cur.minY, dirty.minY);
        cur.maxX = Math.max(cur.maxX, dirty.maxX);
        cur.maxY = Math.max(cur.maxY, dirty.maxY);
      } else {
        pendingDirtyRef.current = { ...dirty };
      }

      if (rafPaintRef.current === null) {
        rafPaintRef.current = requestAnimationFrame(() => {
          rafPaintRef.current = null;
          const next = pendingDirtyRef.current;
          if (!next) return;
          pendingDirtyRef.current = null;
          paintDirtyRegion(next.minX, next.minY, next.maxX, next.maxY);
        });
      }
    },
    [paintDirtyRegion],
  );

  const applyImmediateDirtyAndNotify = useCallback(
    (dirty: DirtyRect | null) => {
      if (!dirty) return;
      paintDirtyRegion(dirty.minX, dirty.minY, dirty.maxX, dirty.maxY);
      lastSyncedRevisionRef.current = maskRevision + 1;
      onMaskMutated();
    },
    [paintDirtyRegion, maskRevision, onMaskMutated],
  );

  const commitPolyLasso = useCallback(() => {
    if (polyPoints.length < 3) return;
    onPushUndoSnapshot();
    const dirty = applyPolygonSelectionToMask(cutoutMask, polyPoints, {
      action: effectiveAction,
      antiAlias,
    });
    setPolyPoints([]);
    applyImmediateDirtyAndNotify(dirty);
  }, [
    polyPoints,
    onPushUndoSnapshot,
    cutoutMask,
    effectiveAction,
    antiAlias,
    applyImmediateDirtyAndNotify,
  ]);

  // Full redraw when refine options, source image, or view mode changes
  useEffect(() => {
    paintDirtyRegion(0, 0, cutoutMask.width - 1, cutoutMask.height - 1);
  }, [paintDirtyRegion, cutoutMask.width, cutoutMask.height]);

  // Full redraw when external maskRevision changes (Undo / Redo / Invert / Reset)
  useEffect(() => {
    if (lastSyncedRevisionRef.current === maskRevision) return;
    lastSyncedRevisionRef.current = maskRevision;
    paintDirtyRegion(0, 0, cutoutMask.width - 1, cutoutMask.height - 1);
  }, [maskRevision, paintDirtyRegion, cutoutMask.width, cutoutMask.height]);

  useEffect(() => {
    return () => {
      if (rafPaintRef.current !== null) {
        cancelAnimationFrame(rafPaintRef.current);
      }
    };
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.key === 'Alt') {
        setAltPressed(true);
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) onRedo();
        else onUndo();
        return;
      }

      if (!e.metaKey && !e.ctrlKey && !e.altKey) {
        const lower = e.key.toLowerCase();
        if (lower === 'b') {
          selectTool('brush');
          return;
        }
        if (lower === 'w') {
          selectTool('wand');
          return;
        }
        if (lower === 'l') {
          selectTool('lasso');
          return;
        }
        if (lower === 'p') {
          selectTool('poly-lasso');
          return;
        }
        if (lower === 'm') {
          selectTool('rect');
          return;
        }
        if (lower === 'e') {
          selectTool('ellipse');
          return;
        }
      }

      if (e.key === '[') {
        setBrushRadiusPct((v) => Math.max(1, v - 1));
      } else if (e.key === ']') {
        setBrushRadiusPct((v) => Math.min(18, v + 1));
      } else if (e.key === ' ' && !e.repeat) {
        e.preventDefault();
        setSpacePressed(true);
      } else if (e.key === '=' || e.key === '+') {
        e.preventDefault();
        applyZoom(zoom * 1.25);
      } else if (e.key === '-') {
        e.preventDefault();
        applyZoom(zoom / 1.25);
      } else if (e.key === '0') {
        e.preventDefault();
        applyZoom(1);
      } else if (
        e.key === 'Enter' &&
        activeTool === 'poly-lasso' &&
        polyPoints.length >= 3
      ) {
        e.preventDefault();
        commitPolyLasso();
      } else if (
        (e.key === 'Backspace' || e.key === 'Delete') &&
        activeTool === 'poly-lasso' &&
        polyPoints.length > 0
      ) {
        e.preventDefault();
        setPolyPoints((prev) => prev.slice(0, -1));
      } else if (e.key === 'Escape') {
        e.preventDefault();
        const cancelled = clearActiveDraft();
        if (!cancelled) {
          onExit();
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === ' ') {
        setSpacePressed(false);
      }
      if (e.key === 'Alt') {
        setAltPressed(false);
      }
    };

    const onBlur = () => {
      setSpacePressed(false);
      setAltPressed(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [
    onUndo,
    onRedo,
    onExit,
    applyZoom,
    zoom,
    selectTool,
    activeTool,
    polyPoints.length,
    commitPolyLasso,
    clearActiveDraft,
  ]);

  const toImageCoords = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const scaleX = cutoutMask.width / Math.max(1, rect.width);
    const scaleY = cutoutMask.height / Math.max(1, rect.height);
    const rawImgX = (clientX - rect.left) * scaleX;
    const rawImgY = (clientY - rect.top) * scaleY;
    const clampedImgX = Math.max(0, Math.min(cutoutMask.width, rawImgX));
    const clampedImgY = Math.max(0, Math.min(cutoutMask.height, rawImgY));
    const displayRadius = brushRadiusPx / scaleX;
    return {
      imgX: rawImgX,
      imgY: rawImgY,
      clampedImgX,
      clampedImgY,
      localX: clientX - rect.left,
      localY: clientY - rect.top,
      scaleX,
      displayRadius,
    };
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.button === 1 || (e.button === 0 && spacePressed)) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      setIsPanning(true);
      panDragRef.current = {
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: pan.x,
        startPanY: pan.y,
      };
      return;
    }

    if (e.button !== 0) return;
    const pt = toImageCoords(e.clientX, e.clientY);
    if (!pt) return;

    if (activeTool === 'brush') {
      e.currentTarget.setPointerCapture(e.pointerId);
      onPushUndoSnapshot();
      paintingRef.current = true;
      lastImgPtRef.current = { x: pt.imgX, y: pt.imgY };
      const brushAction = effectiveAction === 'keep' ? 'keep' : 'erase';
      const dirty = paintBrushStrokeOnMask(
        cutoutMask,
        pt.imgX,
        pt.imgY,
        pt.imgX,
        pt.imgY,
        {
          mode: brushAction,
          radiusPx: brushRadiusPx,
          hardness: brushHardness === 'hard' ? 0.92 : 0.35,
        },
      );
      scheduleDirtyPaint(dirty);
      return;
    }

    if (activeTool === 'wand') {
      if (!sourceRgba) return;
      if (
        pt.imgX < 0 ||
        pt.imgY < 0 ||
        pt.imgX >= cutoutMask.width ||
        pt.imgY >= cutoutMask.height
      ) {
        return;
      }
      onPushUndoSnapshot();
      const dirty = applyMagicWandToMask(
        cutoutMask,
        sourceRgba,
        pt.imgX,
        pt.imgY,
        {
          action: effectiveAction,
          tolerance: wandTolerance,
          contiguous: wandContiguous,
          antiAlias,
        },
      );
      applyImmediateDirtyAndNotify(dirty);
      return;
    }

    if (activeTool === 'lasso') {
      e.currentTarget.setPointerCapture(e.pointerId);
      freeLassoActiveRef.current = true;
      const startPt = { x: pt.clampedImgX, y: pt.clampedImgY };
      freeLassoRef.current = [startPt];
      setFreeLassoPoints([startPt]);
      return;
    }

    if (activeTool === 'poly-lasso') {
      const clickPt = { x: pt.clampedImgX, y: pt.clampedImgY };
      if (polyPoints.length >= 3) {
        const first = polyPoints[0];
        const screenDist =
          Math.hypot(clickPt.x - first.x, clickPt.y - first.y) /
          Math.max(1e-4, pt.scaleX);
        if (screenDist <= 12) {
          commitPolyLasso();
          return;
        }
      }
      setPolyPoints((prev) => [...prev, clickPt]);
      setHoverImgPt(clickPt);
      return;
    }

    if (activeTool === 'rect' || activeTool === 'ellipse') {
      e.currentTarget.setPointerCapture(e.pointerId);
      setMarqueeDraft({
        startX: pt.clampedImgX,
        startY: pt.clampedImgY,
        curX: pt.clampedImgX,
        curY: pt.clampedImgY,
        shift: e.shiftKey,
      });
    }
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const panDrag = panDragRef.current;
    if (panDrag) {
      const dx = e.clientX - panDrag.startClientX;
      const dy = e.clientY - panDrag.startClientY;
      setPan(clampPan(panDrag.startPanX + dx, panDrag.startPanY + dy, zoom));
      return;
    }

    const pt = toImageCoords(e.clientX, e.clientY);
    if (!pt) return;

    if (activeTool === 'brush') {
      setCursorPos({
        x: pt.localX,
        y: pt.localY,
        displayRadius: pt.displayRadius,
      });

      if (!paintingRef.current || !lastImgPtRef.current) return;
      const brushAction = effectiveAction === 'keep' ? 'keep' : 'erase';
      const dirty = paintBrushStrokeOnMask(
        cutoutMask,
        lastImgPtRef.current.x,
        lastImgPtRef.current.y,
        pt.imgX,
        pt.imgY,
        {
          mode: brushAction,
          radiusPx: brushRadiusPx,
          hardness: brushHardness === 'hard' ? 0.92 : 0.35,
        },
      );
      lastImgPtRef.current = { x: pt.imgX, y: pt.imgY };
      scheduleDirtyPaint(dirty);
      return;
    }

    if (activeTool === 'lasso' && freeLassoActiveRef.current) {
      const pts = freeLassoRef.current;
      const last = pts[pts.length - 1];
      const nextPt = { x: pt.clampedImgX, y: pt.clampedImgY };
      const screenStep =
        Math.hypot(nextPt.x - last.x, nextPt.y - last.y) /
        Math.max(1e-4, pt.scaleX);
      if (screenStep >= 2) {
        pts.push(nextPt);
        setFreeLassoPoints([...pts]);
      }
      return;
    }

    if (activeTool === 'poly-lasso') {
      setHoverImgPt({ x: pt.clampedImgX, y: pt.clampedImgY });
      return;
    }

    if ((activeTool === 'rect' || activeTool === 'ellipse') && marqueeDraft) {
      setMarqueeDraft((prev) =>
        prev
          ? {
              ...prev,
              curX: pt.clampedImgX,
              curY: pt.clampedImgY,
              shift: e.shiftKey,
            }
          : null,
      );
    }
  };

  const handlePointerUp = () => {
    if (panDragRef.current) {
      panDragRef.current = null;
      setIsPanning(false);
    }

    if (paintingRef.current) {
      paintingRef.current = false;
      lastImgPtRef.current = null;
      flushPendingDirty();
      lastSyncedRevisionRef.current = maskRevision + 1;
      onMaskMutated();
      return;
    }

    if (freeLassoActiveRef.current) {
      freeLassoActiveRef.current = false;
      const pts = freeLassoRef.current;
      freeLassoRef.current = [];
      setFreeLassoPoints([]);
      if (pts.length >= 3) {
        onPushUndoSnapshot();
        const dirty = applyPolygonSelectionToMask(cutoutMask, pts, {
          action: effectiveAction,
          antiAlias,
        });
        applyImmediateDirtyAndNotify(dirty);
      }
      return;
    }

    if (marqueeDraft) {
      const rect = computeMarqueeBounds(marqueeDraft);
      setMarqueeDraft(null);
      if (rect.width >= 1.5 && rect.height >= 1.5) {
        onPushUndoSnapshot();
        const dirty = applyShapeSelectionToMask(cutoutMask, rect, {
          shape: activeTool === 'ellipse' ? 'ellipse' : 'rect',
          action: effectiveAction,
          antiAlias: activeTool === 'ellipse' ? antiAlias : false,
        });
        applyImmediateDirtyAndNotify(dirty);
      }
    }
  };

  const handleDoubleClick = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    if (activeTool === 'poly-lasso' && polyPoints.length >= 3) {
      e.preventDefault();
      commitPolyLasso();
    }
  };

  const displayW = Math.round(fitW * zoom);
  const displayH = Math.round(fitH * zoom);
  const strokeUnit = cutoutMask.width / Math.max(1, displayW);

  const actionAccent =
    effectiveAction === 'keep'
      ? {
          stroke: '#10B981',
          fill: 'rgba(16, 185, 129, 0.16)',
        }
      : effectiveAction === 'isolate'
        ? {
            stroke: '#3B82F6',
            fill: 'rgba(59, 130, 246, 0.16)',
          }
        : {
            stroke: '#EF4444',
            fill: 'rgba(239, 68, 68, 0.16)',
          };

  const activeMarqueeBox = marqueeDraft
    ? computeMarqueeBounds(marqueeDraft)
    : null;

  const isNearPolyStart = useMemo(() => {
    if (activeTool !== 'poly-lasso' || polyPoints.length < 3 || !hoverImgPt) {
      return false;
    }
    const first = polyPoints[0];
    const distScreen =
      Math.hypot(hoverImgPt.x - first.x, hoverImgPt.y - first.y) /
      Math.max(1e-4, strokeUnit);
    return distScreen <= 12;
  }, [activeTool, polyPoints, hoverImgPt, strokeUnit]);

  const canvasCursorClass = isPanning
    ? 'cursor-grabbing'
    : spacePressed
      ? 'cursor-grab'
      : activeTool === 'brush'
        ? 'cursor-none'
        : 'cursor-crosshair';

  const statusGuidance =
    activeTool === 'brush'
      ? effectiveAction === 'keep'
        ? '残すブラシ: 消えてしまった部分をなぞって復元'
        : '消すブラシ: 残った背景部分をなぞって削除'
      : activeTool === 'wand'
        ? '自動選択: クリックした色と近い領域を一括で透過 / 復元（Alt押下で消す↔残す切替）'
        : activeTool === 'lasso'
          ? 'なげなわ: 自由曲線でドラッグして囲んだ範囲を即時反映'
          : activeTool === 'poly-lasso'
            ? '多角形なげなわ: クリックで頂点追加 · 始点クリック / ダブルクリック / Enterで確定 · Backspaceで1つ戻す'
            : activeTool === 'rect'
              ? '矩形選択: ドラッグで四角形に囲んで即時反映（Shiftで正方形）'
              : '楕円選択: ドラッグで円・楕円に囲んで即時反映（Shiftで正円）';

  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col bg-[#0D0E10]">
      {/* Row 1: Primary Cutout Tool Palette & Action Bar */}
      <div className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#26292E] bg-[#141619] px-3 py-1.5 text-[11px]">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* 6-Tool Selector */}
          <div className="flex flex-wrap rounded-[2px] border border-[#26292E] bg-[#0D0E10] p-0.5">
            {(
              [
                { id: 'brush', label: 'ブラシ', key: 'B', Icon: Paintbrush },
                { id: 'wand', label: '自動選択', key: 'W', Icon: Wand2 },
                { id: 'lasso', label: 'なげなわ', key: 'L', Icon: Lasso },
                { id: 'poly-lasso', label: '多角形', key: 'P', Icon: Pentagon },
                { id: 'rect', label: '矩形', key: 'M', Icon: Square },
                { id: 'ellipse', label: '楕円', key: 'E', Icon: Circle },
              ] as const
            ).map(({ id, label, key, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => selectTool(id)}
                title={`${label}ツール (${key})`}
                className={`inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-[2px] px-2 text-[10.5px] font-medium transition ${
                  activeTool === id
                    ? 'bg-[#2563EB] text-white'
                    : 'text-[#9CA3AF] hover:bg-[#1A1D24] hover:text-white'
                }`}
              >
                <Icon className="h-3 w-3 shrink-0" />
                {label}
              </button>
            ))}
          </div>

          {/* Action Mode: Erase / Keep / Isolate */}
          <div className="flex rounded-[2px] border border-[#26292E] bg-[#0D0E10] p-0.5">
            <button
              type="button"
              onClick={() => setActionMode('erase')}
              title="選択・塗った部分を透過します（Alt押下で一時切替）"
              className={`inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-[2px] px-2 text-[10.5px] font-medium transition ${
                effectiveAction === 'erase'
                  ? 'bg-[#DC2626] text-white'
                  : 'text-[#9CA3AF] hover:text-white'
              }`}
            >
              <Eraser className="h-3 w-3 shrink-0" />
              消す
            </button>
            <button
              type="button"
              onClick={() => setActionMode('keep')}
              title="選択・塗った部分を復元して残します（Alt押下で一時切替）"
              className={`inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-[2px] px-2 text-[10.5px] font-medium transition ${
                effectiveAction === 'keep'
                  ? 'bg-[#059669] text-white'
                  : 'text-[#9CA3AF] hover:text-white'
              }`}
            >
              <Paintbrush className="h-3 w-3 shrink-0" />
              残す
            </button>
            {activeTool !== 'brush' && (
              <button
                type="button"
                onClick={() => setActionMode('isolate')}
                title="囲った範囲だけを残し、外側をすべて一括消去します"
                className={`inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-[2px] px-2 text-[10.5px] font-medium transition ${
                  effectiveAction === 'isolate'
                    ? 'bg-[#2563EB] text-white'
                    : 'text-[#9CA3AF] hover:text-white'
                }`}
              >
                <Scan className="h-3 w-3 shrink-0" />
                外側を消す
              </button>
            )}
          </div>
        </div>

        {/* Global Mask Actions: Invert / Undo / Redo / Reset / Done */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onInvertMask}
            title="残す領域と消す領域を反転します"
            className="inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-[2px] border border-[#2D313A] bg-[#1C1F24] px-2 text-[10px] font-medium text-[#D1D5DB] hover:bg-[#23272E] hover:text-white"
          >
            <Contrast className="h-3 w-3 shrink-0 text-[#9CA3AF]" />
            マスク反転
          </button>
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            title="元に戻す (⌘Z)"
            aria-label="元に戻す"
            className="inline-flex h-6 items-center gap-1 rounded-[2px] border border-[#2D313A] bg-[#1C1F24] px-2 text-[10px] text-[#D1D5DB] hover:bg-[#23272E] disabled:opacity-35"
          >
            <Undo2 className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            title="やり直す (⌘⇧Z)"
            aria-label="やり直す"
            className="inline-flex h-6 items-center gap-1 rounded-[2px] border border-[#2D313A] bg-[#1C1F24] px-2 text-[10px] text-[#D1D5DB] hover:bg-[#23272E] disabled:opacity-35"
          >
            <Redo2 className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={onResetManualBrush}
            title="手動編集をすべてリセット"
            className="inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-[2px] border border-[#2D313A] bg-[#1C1F24] px-2 text-[10px] text-[#D1D5DB] hover:bg-[#23272E]"
          >
            <RotateCcw className="h-3 w-3" />
            初期化
          </button>
          <button
            type="button"
            onClick={onExit}
            className="ml-1 inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-[2px] bg-[#2563EB] px-2.5 text-[11px] font-semibold text-white hover:bg-[#3B82F6]"
          >
            <Check className="h-3.5 w-3.5" />
            完了
          </button>
        </div>
      </div>

      {/* Row 2: Context-Sensitive Tool Options + Edge Refinement + View/Zoom */}
      <div className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#26292E] bg-[#111317] px-3 py-1 text-[10.5px]">
        {/* Left: Active Tool Parameters */}
        <div className="flex flex-wrap items-center gap-2">
          {activeTool === 'brush' && (
            <>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-[#9CA3AF]">サイズ</span>
                <input
                  type="range"
                  min={1}
                  max={18}
                  step={1}
                  value={brushRadiusPct}
                  onChange={(e) =>
                    setBrushRadiusPct(parseInt(e.target.value, 10))
                  }
                  aria-label="ブラシサイズ"
                  className="studio-slider w-20"
                />
                <span className="w-9 font-mono text-[10px] tabular-nums text-[#D1D5DB]">
                  {brushRadiusPx}px
                </span>
              </div>

              <div className="flex rounded-[2px] border border-[#26292E] bg-[#0D0E10] p-0.5">
                <button
                  type="button"
                  onClick={() => setBrushHardness('soft')}
                  className={`h-5 rounded-[2px] px-1.5 text-[10px] ${
                    brushHardness === 'soft'
                      ? 'bg-[#23272F] text-white'
                      : 'text-[#9CA3AF]'
                  }`}
                >
                  ソフト
                </button>
                <button
                  type="button"
                  onClick={() => setBrushHardness('hard')}
                  className={`h-5 rounded-[2px] px-1.5 text-[10px] ${
                    brushHardness === 'hard'
                      ? 'bg-[#23272F] text-white'
                      : 'text-[#9CA3AF]'
                  }`}
                >
                  ハード
                </button>
              </div>
            </>
          )}

          {activeTool === 'wand' && (
            <>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-[#9CA3AF]">許容値</span>
                <input
                  type="range"
                  min={1}
                  max={100}
                  step={1}
                  value={wandTolerance}
                  onChange={(e) =>
                    setWandTolerance(parseInt(e.target.value, 10))
                  }
                  aria-label="自動選択の許容値"
                  className="studio-slider w-24"
                />
                <span className="w-7 font-mono text-[10px] tabular-nums text-[#D1D5DB]">
                  {wandTolerance}
                </span>
              </div>

              <label className="flex cursor-pointer items-center gap-1.5 text-[10px] text-[#D1D5DB]">
                <input
                  type="checkbox"
                  checked={wandContiguous}
                  onChange={(e) => setWandContiguous(e.target.checked)}
                  className="accent-[#2563EB]"
                />
                <span>隣接のみ</span>
              </label>

              <label className="flex cursor-pointer items-center gap-1.5 text-[10px] text-[#D1D5DB]">
                <input
                  type="checkbox"
                  checked={antiAlias}
                  onChange={(e) => setAntiAlias(e.target.checked)}
                  className="accent-[#2563EB]"
                />
                <span>境界なめらか</span>
              </label>
            </>
          )}

          {(activeTool === 'lasso' ||
            activeTool === 'poly-lasso' ||
            activeTool === 'ellipse') && (
            <label className="flex cursor-pointer items-center gap-1.5 text-[10px] text-[#D1D5DB]">
              <input
                type="checkbox"
                checked={antiAlias}
                onChange={(e) => setAntiAlias(e.target.checked)}
                className="accent-[#2563EB]"
              />
              <span>境界なめらか</span>
            </label>
          )}

          {activeTool === 'poly-lasso' && polyPoints.length > 0 && (
            <div className="flex items-center gap-1 border-l border-[#26292E] pl-2">
              <span className="font-mono text-[10px] tabular-nums text-[#93C5FD]">
                頂点 {polyPoints.length}
              </span>
              <button
                type="button"
                disabled={polyPoints.length < 3}
                onClick={commitPolyLasso}
                className="inline-flex h-5 items-center gap-0.5 rounded-[2px] bg-[#2563EB] px-1.5 text-[10px] font-semibold text-white hover:bg-[#3B82F6] disabled:opacity-40"
              >
                <Check className="h-2.5 w-2.5" />
                確定
              </button>
              <button
                type="button"
                onClick={() => setPolyPoints([])}
                className="inline-flex h-5 items-center gap-0.5 rounded-[2px] border border-[#2D313A] bg-[#1C1F24] px-1.5 text-[10px] text-[#D1D5DB] hover:bg-[#23272E]"
              >
                <X className="h-2.5 w-2.5" />
                取消
              </button>
            </div>
          )}

          {(activeTool === 'rect' || activeTool === 'ellipse') && (
            <span className="text-[10px] text-[#9CA3AF]">
              ドラッグで範囲作成（Shift押下で1:1固定）
            </span>
          )}
        </div>

        {/* Center/Right: Live Edge Refinement + View Mode + Zoom */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-2 sm:border-r sm:border-[#26292E] sm:pr-2">
            {cutoutMask.aiAlpha && (
              <div className="flex items-center gap-1">
                <span className="text-[10px] text-[#9CA3AF]">強度</span>
                <input
                  type="range"
                  min={5}
                  max={95}
                  step={1}
                  value={settings.cutoutThreshold}
                  onChange={(e) =>
                    onUpdateSettings({
                      cutoutThreshold: parseInt(e.target.value, 10),
                    })
                  }
                  aria-label="切り抜き強度"
                  className="studio-slider w-14"
                />
                <span className="w-7 font-mono text-[10px] tabular-nums text-[#D1D5DB]">
                  {settings.cutoutThreshold}%
                </span>
              </div>
            )}

            <div className="flex items-center gap-1">
              <span className="text-[10px] text-[#9CA3AF]">シフト</span>
              <input
                type="range"
                min={-10}
                max={10}
                step={1}
                value={settings.cutoutExpandPx}
                onChange={(e) =>
                  onUpdateSettings({
                    cutoutExpandPx: parseInt(e.target.value, 10),
                  })
                }
                aria-label="境界シフト"
                className="studio-slider w-14"
              />
              <span className="w-8 font-mono text-[10px] tabular-nums text-[#D1D5DB]">
                {settings.cutoutExpandPx > 0
                  ? `+${settings.cutoutExpandPx}`
                  : settings.cutoutExpandPx}
                px
              </span>
            </div>

            <div className="flex items-center gap-1">
              <span className="text-[10px] text-[#9CA3AF]">ぼかし</span>
              <input
                type="range"
                min={0}
                max={6}
                step={1}
                value={settings.cutoutFeatherPx}
                onChange={(e) =>
                  onUpdateSettings({
                    cutoutFeatherPx: parseInt(e.target.value, 10),
                  })
                }
                aria-label="境界ぼかし"
                className="studio-slider w-12"
              />
              <span className="w-6 font-mono text-[10px] tabular-nums text-[#D1D5DB]">
                {settings.cutoutFeatherPx}px
              </span>
            </div>
          </div>

          <div className="flex rounded-[2px] border border-[#26292E] bg-[#0D0E10] p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('overlay')}
              className={`h-5 whitespace-nowrap rounded-[2px] px-1.5 text-[10px] ${
                viewMode === 'overlay'
                  ? 'bg-[#23272F] text-white'
                  : 'text-[#9CA3AF]'
              }`}
            >
              赤マスク重ね
            </button>
            <button
              type="button"
              onClick={() => setViewMode('transparent')}
              className={`h-5 whitespace-nowrap rounded-[2px] px-1.5 text-[10px] ${
                viewMode === 'transparent'
                  ? 'bg-[#23272F] text-white'
                  : 'text-[#9CA3AF]'
              }`}
            >
              透過表示
            </button>
          </div>

          <div className="flex items-center gap-0.5 rounded-[2px] border border-[#26292E] bg-[#0D0E10] p-0.5">
            <button
              type="button"
              onClick={() => applyZoom(zoom / 1.25)}
              disabled={zoom <= MIN_ZOOM}
              title="縮小 (-)"
              aria-label="縮小"
              className="flex h-5 w-5 items-center justify-center rounded-[2px] text-[#9CA3AF] hover:text-white disabled:opacity-35"
            >
              <ZoomOut className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => applyZoom(1)}
              title="画面に合わせる (0)"
              className={`h-5 rounded-[2px] px-1.5 font-mono text-[10px] tabular-nums ${
                zoom === 1
                  ? 'bg-[#23272F] text-white'
                  : 'text-[#9CA3AF] hover:text-white'
              }`}
            >
              <span className="inline-flex items-center gap-1">
                <Maximize2 className="h-2.5 w-2.5" />
                フィット
              </span>
            </button>
            <button
              type="button"
              onClick={() => applyZoom(2)}
              className={`h-5 rounded-[2px] px-1.5 font-mono text-[10px] tabular-nums ${
                Math.abs(zoom - 2) < 0.05
                  ? 'bg-[#23272F] text-white'
                  : 'text-[#9CA3AF] hover:text-white'
              }`}
            >
              200%
            </button>
            <button
              type="button"
              onClick={() => applyZoom(4)}
              className={`h-5 rounded-[2px] px-1.5 font-mono text-[10px] tabular-nums ${
                Math.abs(zoom - 4) < 0.05
                  ? 'bg-[#23272F] text-white'
                  : 'text-[#9CA3AF] hover:text-white'
              }`}
            >
              400%
            </button>
            <button
              type="button"
              onClick={() => applyZoom(zoom * 1.25)}
              disabled={zoom >= MAX_ZOOM}
              title="拡大 (+)"
              aria-label="拡大"
              className="flex h-5 w-5 items-center justify-center rounded-[2px] text-[#9CA3AF] hover:text-white disabled:opacity-35"
            >
              <ZoomIn className="h-3 w-3" />
            </button>
            <span className="px-1 font-mono text-[10px] tabular-nums text-[#60A5FA]">
              {Math.round(zoom * 100)}%
            </span>
          </div>
        </div>
      </div>

      {/* Full-Workspace Zoomable Cutout Stage */}
      <div
        ref={stageAreaRef}
        className="relative flex min-h-[280px] flex-1 flex-col items-center justify-center overflow-hidden bg-[#0D0E10] p-4"
      >
        <div
          className="checker-dark relative shrink-0 border border-[#2E323C]"
          style={{
            width: displayW,
            height: displayH,
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0)`,
          }}
        >
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onDoubleClick={handleDoubleClick}
            onPointerLeave={() => {
              setCursorPos(null);
              if (activeTool !== 'poly-lasso') setHoverImgPt(null);
            }}
            className={`block h-full w-full touch-none ${canvasCursorClass} ${
              zoom >= 2.5 ? '[image-rendering:pixelated]' : ''
            }`}
          />

          {/* Live Vector Overlay for Freehand Lasso, Polygonal Lasso, Rect & Ellipse Marquee */}
          {(freeLassoPoints.length > 1 ||
            polyPoints.length > 0 ||
            activeMarqueeBox !== null) && (
            <svg
              viewBox={`0 0 ${cutoutMask.width} ${cutoutMask.height}`}
              className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
            >
              {/* Freehand Lasso Live Path */}
              {freeLassoPoints.length > 1 && (
                <polygon
                  points={freeLassoPoints
                    .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
                    .join(' ')}
                  fill={actionAccent.fill}
                  stroke="#FFFFFF"
                  strokeWidth={strokeUnit * 1.6}
                  strokeDasharray={`${strokeUnit * 5} ${strokeUnit * 3}`}
                />
              )}
              {freeLassoPoints.length > 1 && (
                <polygon
                  points={freeLassoPoints
                    .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
                    .join(' ')}
                  fill="none"
                  stroke={actionAccent.stroke}
                  strokeWidth={strokeUnit * 1.4}
                  strokeDasharray={`${strokeUnit * 5} ${strokeUnit * 3}`}
                  strokeDashoffset={strokeUnit * 4}
                />
              )}

              {/* Polygonal Lasso Vertices & Rubber-Band */}
              {polyPoints.length > 0 && (
                <>
                  {polyPoints.length >= 2 && (
                    <polygon
                      points={[
                        ...polyPoints,
                        ...(hoverImgPt ? [hoverImgPt] : []),
                      ]
                        .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
                        .join(' ')}
                      fill={actionAccent.fill}
                      stroke="none"
                    />
                  )}
                  <polyline
                    points={[
                      ...polyPoints,
                      ...(hoverImgPt ? [hoverImgPt] : []),
                    ]
                      .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
                      .join(' ')}
                    fill="none"
                    stroke="#FFFFFF"
                    strokeWidth={strokeUnit * 1.6}
                  />
                  <polyline
                    points={[
                      ...polyPoints,
                      ...(hoverImgPt ? [hoverImgPt] : []),
                    ]
                      .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
                      .join(' ')}
                    fill="none"
                    stroke={actionAccent.stroke}
                    strokeWidth={strokeUnit * 1.4}
                    strokeDasharray={`${strokeUnit * 4} ${strokeUnit * 3}`}
                  />
                  {polyPoints.map((p, idx) => (
                    <circle
                      key={idx}
                      cx={p.x}
                      cy={p.y}
                      r={
                        idx === 0 && isNearPolyStart
                          ? strokeUnit * 6
                          : strokeUnit * 3.2
                      }
                      fill={
                        idx === 0
                          ? isNearPolyStart
                            ? '#3B82F6'
                            : '#FFFFFF'
                          : actionAccent.stroke
                      }
                      stroke="#0D0E10"
                      strokeWidth={strokeUnit * 1.2}
                    />
                  ))}
                </>
              )}

              {/* Rectangular Marquee */}
              {activeMarqueeBox && activeTool === 'rect' && (
                <>
                  <rect
                    x={activeMarqueeBox.x}
                    y={activeMarqueeBox.y}
                    width={activeMarqueeBox.width}
                    height={activeMarqueeBox.height}
                    fill={actionAccent.fill}
                    stroke="#FFFFFF"
                    strokeWidth={strokeUnit * 1.5}
                  />
                  <rect
                    x={activeMarqueeBox.x}
                    y={activeMarqueeBox.y}
                    width={activeMarqueeBox.width}
                    height={activeMarqueeBox.height}
                    fill="none"
                    stroke={actionAccent.stroke}
                    strokeWidth={strokeUnit * 1.5}
                    strokeDasharray={`${strokeUnit * 5} ${strokeUnit * 3}`}
                  />
                </>
              )}

              {/* Elliptical Marquee */}
              {activeMarqueeBox && activeTool === 'ellipse' && (
                <>
                  <ellipse
                    cx={activeMarqueeBox.x + activeMarqueeBox.width * 0.5}
                    cy={activeMarqueeBox.y + activeMarqueeBox.height * 0.5}
                    rx={activeMarqueeBox.width * 0.5}
                    ry={activeMarqueeBox.height * 0.5}
                    fill={actionAccent.fill}
                    stroke="#FFFFFF"
                    strokeWidth={strokeUnit * 1.5}
                  />
                  <ellipse
                    cx={activeMarqueeBox.x + activeMarqueeBox.width * 0.5}
                    cy={activeMarqueeBox.y + activeMarqueeBox.height * 0.5}
                    rx={activeMarqueeBox.width * 0.5}
                    ry={activeMarqueeBox.height * 0.5}
                    fill="none"
                    stroke={actionAccent.stroke}
                    strokeWidth={strokeUnit * 1.5}
                    strokeDasharray={`${strokeUnit * 5} ${strokeUnit * 3}`}
                  />
                </>
              )}
            </svg>
          )}

          {/* Brush Cursor Ring */}
          {activeTool === 'brush' && cursorPos && !spacePressed && !isPanning && (
            <div
              className="pointer-events-none absolute rounded-full border"
              style={{
                left: cursorPos.x - cursorPos.displayRadius,
                top: cursorPos.y - cursorPos.displayRadius,
                width: cursorPos.displayRadius * 2,
                height: cursorPos.displayRadius * 2,
                borderColor: actionAccent.stroke,
                backgroundColor: actionAccent.fill,
              }}
            />
          )}
        </div>

        <div className="pointer-events-none absolute right-4 bottom-2 left-4 flex items-center justify-between gap-3 font-mono text-[10px] text-[#6B7280]">
          <span className="truncate">{statusGuidance}</span>
          <span className="hidden shrink-0 lg:inline">
            B/W/L/P/M/E ツール切替 · Alt 消す↔残す · ⌘+ホイール 拡大 · Space+ドラッグ 移動 · ⌘Z 戻る · Esc 完了
          </span>
        </div>
      </div>
    </main>
  );
}

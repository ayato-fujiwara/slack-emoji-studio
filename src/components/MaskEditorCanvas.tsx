import {
  Check,
  Eraser,
  Paintbrush,
  Redo2,
  RotateCcw,
  Undo2,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  computeFinalAlphaMask,
  paintBrushStrokeOnMask,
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
  onResetManualBrush: () => void;
  onExit: () => void;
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
  onResetManualBrush,
  onExit,
}: MaskEditorCanvasProps) {
  const [brushMode, setBrushMode] = useState<'keep' | 'erase'>('erase');
  const [brushRadiusPct, setBrushRadiusPct] = useState(5); // % of max image dim (1..15)
  const [brushHardness, setBrushHardness] = useState<'hard' | 'soft'>('soft');
  const [viewMode, setViewMode] = useState<'overlay' | 'transparent'>('overlay');
  const [cursorPos, setCursorPos] = useState<{
    x: number;
    y: number;
    displayRadius: number;
  } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const paintingRef = useRef(false);
  const lastImgPtRef = useRef<{ x: number; y: number } | null>(null);

  // Cache raw RGBA pixels of the source photo once for blazing-fast 60fps overlay redraws
  const sourceRgba = useMemo(() => {
    const ctx = rawBaseCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    return ctx.getImageData(0, 0, rawBaseCanvas.width, rawBaseCanvas.height).data;
  }, [rawBaseCanvas]);

  const brushRadiusPx = useMemo(() => {
    const maxDim = Math.max(cutoutMask.width, cutoutMask.height, 64);
    return Math.max(2, Math.round((brushRadiusPct / 100) * maxDim));
  }, [brushRadiusPct, cutoutMask.width, cutoutMask.height]);

  const redrawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !sourceRgba) return;
    const w = cutoutMask.width;
    const h = cutoutMask.height;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const finalAlpha = computeFinalAlphaMask(cutoutMask, {
      threshold: settings.cutoutThreshold,
      expandPx: settings.cutoutExpandPx,
      featherPx: settings.cutoutFeatherPx,
    });

    const out = ctx.createImageData(w, h);
    const dst = out.data;

    if (viewMode === 'overlay') {
      // Photoshop Quick Mask style: removed areas tinted translucent crimson over original photo
      for (let i = 0; i < finalAlpha.length; i++) {
        const idx = i * 4;
        const r = sourceRgba[idx];
        const g = sourceRgba[idx + 1];
        const b = sourceRgba[idx + 2];
        const origA = sourceRgba[idx + 3];
        const keepRatio = finalAlpha[i] / 255;
        const removeRatio = 1 - keepRatio;

        if (removeRatio <= 0.004) {
          dst[idx] = r;
          dst[idx + 1] = g;
          dst[idx + 2] = b;
          dst[idx + 3] = origA;
        } else {
          const tintStrength = removeRatio * 0.62;
          dst[idx] = Math.round(r * (1 - tintStrength) + 239 * tintStrength);
          dst[idx + 1] = Math.round(g * (1 - tintStrength) + 38 * tintStrength);
          dst[idx + 2] = Math.round(b * (1 - tintStrength) + 68 * tintStrength);
          dst[idx + 3] = Math.max(origA, Math.round(140 * removeRatio));
        }
      }
    } else {
      for (let i = 0; i < finalAlpha.length; i++) {
        const idx = i * 4;
        dst[idx] = sourceRgba[idx];
        dst[idx + 1] = sourceRgba[idx + 1];
        dst[idx + 2] = sourceRgba[idx + 2];
        dst[idx + 3] = Math.round((sourceRgba[idx + 3] * finalAlpha[i]) / 255);
      }
    }

    ctx.putImageData(out, 0, 0);
  }, [
    sourceRgba,
    cutoutMask,
    settings.cutoutThreshold,
    settings.cutoutExpandPx,
    settings.cutoutFeatherPx,
    viewMode,
  ]);

  useEffect(() => {
    void maskRevision;
    redrawCanvas();
  }, [redrawCanvas, maskRevision]);

  // Keyboard shortcuts: Cmd/Ctrl+Z undo, Cmd/Ctrl+Shift+Z redo, [ / ] brush size, Esc exit
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) onRedo();
        else onUndo();
      } else if (e.key === '[') {
        setBrushRadiusPct((v) => Math.max(1, v - 1));
      } else if (e.key === ']') {
        setBrushRadiusPct((v) => Math.min(18, v + 1));
      } else if (e.key === 'Escape') {
        onExit();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onUndo, onRedo, onExit]);

  const toImageCoords = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const scaleX = cutoutMask.width / Math.max(1, rect.width);
    const scaleY = cutoutMask.height / Math.max(1, rect.height);
    const imgX = (e.clientX - rect.left) * scaleX;
    const imgY = (e.clientY - rect.top) * scaleY;
    const displayRadius = brushRadiusPx / scaleX;
    return {
      imgX,
      imgY,
      localX: e.clientX - rect.left,
      localY: e.clientY - rect.top,
      displayRadius,
    };
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const pt = toImageCoords(e);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    onPushUndoSnapshot();
    paintingRef.current = true;
    lastImgPtRef.current = { x: pt.imgX, y: pt.imgY };
    paintBrushStrokeOnMask(cutoutMask, pt.imgX, pt.imgY, pt.imgX, pt.imgY, {
      mode: brushMode,
      radiusPx: brushRadiusPx,
      hardness: brushHardness === 'hard' ? 0.92 : 0.35,
    });
    redrawCanvas();
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const pt = toImageCoords(e);
    if (!pt) return;
    setCursorPos({
      x: pt.localX,
      y: pt.localY,
      displayRadius: pt.displayRadius,
    });

    if (!paintingRef.current || !lastImgPtRef.current) return;
    paintBrushStrokeOnMask(
      cutoutMask,
      lastImgPtRef.current.x,
      lastImgPtRef.current.y,
      pt.imgX,
      pt.imgY,
      {
        mode: brushMode,
        radiusPx: brushRadiusPx,
        hardness: brushHardness === 'hard' ? 0.92 : 0.35,
      },
    );
    lastImgPtRef.current = { x: pt.imgX, y: pt.imgY };
    redrawCanvas();
  };

  const handlePointerUp = () => {
    if (!paintingRef.current) return;
    paintingRef.current = false;
    lastImgPtRef.current = null;
    onMaskMutated();
  };

  return (
    <main className="flex min-w-0 flex-1 flex-col bg-[#0D0E10]">
      {/* Mask Editor Toolbar */}
      <div className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#26292E] bg-[#141619] px-3 py-1.5 text-[11px]">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex rounded-[2px] border border-[#26292E] bg-[#0D0E10] p-0.5">
            <button
              type="button"
              onClick={() => setBrushMode('keep')}
              className={`inline-flex h-6 items-center gap-1 rounded-[2px] px-2 font-medium transition ${
                brushMode === 'keep'
                  ? 'bg-[#059669] text-white'
                  : 'text-[#9CA3AF] hover:text-white'
              }`}
            >
              <Paintbrush className="h-3 w-3" />
              残す
            </button>
            <button
              type="button"
              onClick={() => setBrushMode('erase')}
              className={`inline-flex h-6 items-center gap-1 rounded-[2px] px-2 font-medium transition ${
                brushMode === 'erase'
                  ? 'bg-[#DC2626] text-white'
                  : 'text-[#9CA3AF] hover:text-white'
              }`}
            >
              <Eraser className="h-3 w-3" />
              消す
            </button>
          </div>

          <div className="flex items-center gap-1.5 border-l border-[#26292E] pl-2">
            <span className="text-[10px] text-[#9CA3AF]">サイズ</span>
            <input
              type="range"
              min={1}
              max={18}
              step={1}
              value={brushRadiusPct}
              onChange={(e) => setBrushRadiusPct(parseInt(e.target.value, 10))}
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

          <div className="flex rounded-[2px] border border-[#26292E] bg-[#0D0E10] p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('overlay')}
              className={`h-5 rounded-[2px] px-2 text-[10px] ${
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
              className={`h-5 rounded-[2px] px-2 text-[10px] ${
                viewMode === 'transparent'
                  ? 'bg-[#23272F] text-white'
                  : 'text-[#9CA3AF]'
              }`}
            >
              透過表示
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            title="元に戻す (⌘Z)"
            className="inline-flex h-6 items-center gap-1 rounded-[2px] border border-[#2D313A] bg-[#1C1F24] px-2 text-[10px] text-[#D1D5DB] hover:bg-[#23272E] disabled:opacity-35"
          >
            <Undo2 className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            title="やり直す (⌘⇧Z)"
            className="inline-flex h-6 items-center gap-1 rounded-[2px] border border-[#2D313A] bg-[#1C1F24] px-2 text-[10px] text-[#D1D5DB] hover:bg-[#23272E] disabled:opacity-35"
          >
            <Redo2 className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={onResetManualBrush}
            title="手動ブラシをすべてリセット"
            className="inline-flex h-6 items-center gap-1 rounded-[2px] border border-[#2D313A] bg-[#1C1F24] px-2 text-[10px] text-[#D1D5DB] hover:bg-[#23272E]"
          >
            <RotateCcw className="h-3 w-3" />
            初期化
          </button>
          <button
            type="button"
            onClick={onExit}
            className="ml-1 inline-flex h-6 items-center gap-1 rounded-[2px] bg-[#2563EB] px-2.5 text-[11px] font-semibold text-white hover:bg-[#3B82F6]"
          >
            <Check className="h-3.5 w-3.5" />
            完了
          </button>
        </div>
      </div>

      {/* Full-Resolution Painting Stage */}
      <div className="relative flex flex-1 flex-col items-center justify-center overflow-hidden bg-[#0D0E10] p-4">
        <div className="checker-dark relative inline-flex max-h-[calc(100vh-200px)] max-w-full items-center justify-center border border-[#2E323C]">
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onPointerLeave={() => setCursorPos(null)}
            className="block max-h-[calc(100vh-210px)] max-w-full cursor-none touch-none object-contain"
          />

          {cursorPos && (
            <div
              className="pointer-events-none absolute rounded-full border"
              style={{
                left: cursorPos.x - cursorPos.displayRadius,
                top: cursorPos.y - cursorPos.displayRadius,
                width: cursorPos.displayRadius * 2,
                height: cursorPos.displayRadius * 2,
                borderColor: brushMode === 'keep' ? '#10B981' : '#EF4444',
                backgroundColor:
                  brushMode === 'keep'
                    ? 'rgba(16, 185, 129, 0.14)'
                    : 'rgba(239, 68, 68, 0.14)',
              }}
            />
          )}
        </div>

        <div className="mt-2.5 flex w-full max-w-xl items-center justify-between font-mono text-[10px] text-[#6B7280]">
          <span>
            {brushMode === 'keep'
              ? '残すブラシ: 消えてしまった部分をなぞって復元'
              : '消すブラシ: 残った背景部分をなぞって削除'}
          </span>
          <span className="hidden sm:inline">[ / ] サイズ変更 · ⌘Z 戻る · Esc 完了</span>
        </div>
      </div>
    </main>
  );
}

import {
  ChevronLeft,
  ChevronRight,
  Crop,
  FolderOpen,
  Move,
  Pause,
  Pipette,
  Play,
  Scissors,
  X,
} from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { getAnimationMeta } from '../lib/animations/registry';
import { renderEmojiFrame } from '../lib/animations/renderer';
import {
  decodeGifForPlayback,
  findFrameIndexAtTimeMs,
  getFrameStartProgress,
} from '../lib/export/gifDecoder';
import { computeFrameSchedule } from '../lib/export/gifEncoder';
import { SAMPLE_PRESETS, type SampleId } from '../lib/loaders/sampleLoader';
import { clampOffset, nudgePreview } from '../lib/previewPosition';
import { rgbToHex } from '../lib/processing/backgroundRemove';
import { AUTO_CROP_ASPECT_THRESHOLD } from '../lib/processing/crop';
import { prepareMediaSource, type PreparedSource } from '../lib/processing/preprocess';
import type { AiCutoutStatus } from '../hooks/useEmojiStudio';
import type {
  EditorSettings,
  GifExportResult,
  LoadedMedia,
  PngExportResult,
  PreviewTheme,
} from '../types/emoji';

interface CanvasViewportProps {
  media: LoadedMedia | null;
  prepared: PreparedSource | null;
  settings: EditorSettings;
  previewTheme: PreviewTheme;
  sourceView: 'live' | 'encoded';
  eyedropperActive: boolean;
  hasOpaqueBg: boolean;
  aiCutoutStatus: AiCutoutStatus;
  loadingFile: boolean;
  gifResult: GifExportResult | null;
  pngResult: PngExportResult | null;
  onChangeTheme: (theme: PreviewTheme) => void;
  onChangeSourceView: (view: 'live' | 'encoded') => void;
  onOpenCropEditor: () => void;
  onToggleEyedropper: (active: boolean) => void;
  onPickBgColor: (hex: string) => void;
  onRunAutoCutout: () => void;
  onOpenMaskBrush: () => void;
  onUpdateSettings: (patch: Partial<EditorSettings>) => void;
  onFileSelected: (file: File) => void;
  onPickNewFile: () => void;
  onLoadSample: (id: SampleId) => void;
}

export function CanvasViewport({
  media,
  prepared,
  settings,
  previewTheme,
  sourceView,
  eyedropperActive,
  hasOpaqueBg,
  aiCutoutStatus,
  loadingFile,
  gifResult,
  pngResult,
  onChangeTheme,
  onChangeSourceView,
  onOpenCropEditor,
  onToggleEyedropper,
  onPickBgColor,
  onRunAutoCutout,
  onOpenMaskBrush,
  onUpdateSettings,
  onFileSelected,
  onPickNewFile,
  onLoadSample,
}: CanvasViewportProps) {
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isPlaying, setIsPlaying] = useState(true);
  const [zoomPct, setZoomPct] = useState<100 | 200 | 300>(200);
  const [progress, setProgress] = useState(0);
  const [isDraggingOffset, setIsDraggingOffset] = useState(false);
  const [wellSize, setWellSize] = useState({ width: 640, height: 480 });
  const [dismissedHintMedia, setDismissedHintMedia] =
    useState<LoadedMedia | null>(null);

  const artboardWellRef = useRef<HTMLDivElement | null>(null);
  const scratchDecodedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const scaleRef = useRef(settings.scale);
  scaleRef.current = settings.scale;

  const dragOriginRef = useRef<{
    clientX: number;
    clientY: number;
    startOffsetX: number;
    startOffsetY: number;
  } | null>(null);

  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const splitDarkRef = useRef<HTMLCanvasElement | null>(null);
  const splitLightRef = useRef<HTMLCanvasElement | null>(null);
  const dark32Ref = useRef<HTMLCanvasElement | null>(null);
  const dark22Ref = useRef<HTMLCanvasElement | null>(null);
  const dark16Ref = useRef<HTMLCanvasElement | null>(null);
  const light32Ref = useRef<HTMLCanvasElement | null>(null);
  const light22Ref = useRef<HTMLCanvasElement | null>(null);
  const light16Ref = useRef<HTMLCanvasElement | null>(null);

  // Raw un-removed source for accurate eyedropper sampling
  const rawPreparedForEyedropper = useMemo(() => {
    if (!media || !eyedropperActive) return null;
    return prepareMediaSource(media, {
      animation: 'spin',
      cropRect: settings.cropRect,
      selectedGifFrameIndex: settings.selectedGifFrameIndex,
      cutoutEnabled: settings.cutoutEnabled,
      cutoutThreshold: settings.cutoutThreshold,
      cutoutExpandPx: settings.cutoutExpandPx,
      cutoutFeatherPx: settings.cutoutFeatherPx,
      bgRemoveMode: 'none',
      bgColorHex: settings.bgColorHex,
      bgTolerance: settings.bgTolerance,
      bgEdgeCleanup: settings.bgEdgeCleanup,
      brightness: settings.brightness,
      contrast: settings.contrast,
      saturation: settings.saturation,
      hueShift: settings.hueShift,
      autoTrim: settings.autoTrim,
      outlineMode: settings.outlineMode,
      outlineColor: settings.outlineColor,
      outlineWidth: settings.outlineWidth,
    });
  }, [
    media,
    eyedropperActive,
    settings.cropRect,
    settings.selectedGifFrameIndex,
    settings.cutoutEnabled,
    settings.cutoutThreshold,
    settings.cutoutExpandPx,
    settings.cutoutFeatherPx,
    settings.bgColorHex,
    settings.bgTolerance,
    settings.bgEdgeCleanup,
    settings.brightness,
    settings.contrast,
    settings.saturation,
    settings.hueShift,
    settings.autoTrim,
    settings.outlineMode,
    settings.outlineColor,
    settings.outlineWidth,
  ]);

  // Native non-passive wheel listener to prevent browser page zoom on Cmd/Ctrl+Wheel
  useEffect(() => {
    const el = artboardWellRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.04 : -0.04;
      const nextScale = Number(
        Math.max(0.4, Math.min(2.0, scaleRef.current + delta)).toFixed(2),
      );
      onUpdateSettings({ scale: nextScale });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [media, onUpdateSettings]);

  // Measure stage well so Split mode scales cleanly inside 1024x768 without vertical clipping
  const hasLoadedEditor = Boolean(media && prepared);
  useEffect(() => {
    const el = artboardWellRef.current;
    if (!el || !hasLoadedEditor) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setWellSize({ width: rect.width, height: rect.height });
      }
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasLoadedEditor]);

  const decodedGif = useMemo(() => {
    if (!gifResult) return null;
    try {
      return decodeGifForPlayback(gifResult.bytes);
    } catch {
      return null;
    }
  }, [gifResult]);

  const isEncodedGifView =
    sourceView === 'encoded' &&
    settings.animation !== 'static' &&
    Boolean(decodedGif && decodedGif.frames.length > 0) &&
    !eyedropperActive;

  const meta = getAnimationMeta(settings.animation);
  const schedule = computeFrameSchedule(
    settings.durationSec,
    settings.frameCountMode,
    settings.manualFrames,
  );

  const activeDelaysMs = useMemo<readonly number[] | null>(() => {
    if (isEncodedGifView && decodedGif && decodedGif.frames.length > 0) {
      return decodedGif.frames.map((f) => f.delayMs);
    }
    if (
      settings.animation === 'original' &&
      prepared?.frames &&
      prepared.frames.length > 1
    ) {
      return prepared.frameDelaysMs ?? prepared.frames.map(() => 50);
    }
    return null;
  }, [isEncodedGifView, decodedGif, settings.animation, prepared]);

  const totalFrames = activeDelaysMs ? activeDelaysMs.length : schedule.frameCount;
  const activeDurationMs = useMemo(() => {
    if (activeDelaysMs && activeDelaysMs.length > 0) {
      return Math.max(
        20,
        activeDelaysMs.reduce((acc, d) => acc + Math.max(20, d), 0),
      );
    }
    return Math.max(160, settings.durationSec * 1000);
  }, [activeDelaysMs, settings.durationSec]);

  const currentFrameIdx = activeDelaysMs
    ? findFrameIndexAtTimeMs(activeDelaysMs, progress * activeDurationMs)
    : Math.min(totalFrames - 1, Math.floor(progress * totalFrames));

  // Live animation clock
  useEffect(() => {
    if (!prepared || !meta.isAnimated || !isPlaying || eyedropperActive) return;
    let rafId = 0;
    const start = performance.now() - progress * activeDurationMs;

    const tick = (now: number) => {
      setProgress(((now - start) % activeDurationMs) / activeDurationMs);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prepared, meta.isAnimated, isPlaying, activeDurationMs, eyedropperActive]);

  useEffect(() => {
    if (!meta.isAnimated) setProgress(0);
  }, [meta.isAnimated]);

  // Paint active frame (either decoded output GIF or live rendered frame) onto stage & Slack swatches
  useEffect(() => {
    if (!prepared) return;

    let frameCanvas: CanvasImageSource;
    if (isEncodedGifView && decodedGif && decodedGif.frames.length > 0) {
      const fIdx = Math.min(currentFrameIdx, decodedGif.frames.length - 1);
      const frame = decodedGif.frames[fIdx];
      let scratch = scratchDecodedCanvasRef.current;
      if (
        !scratch ||
        scratch.width !== decodedGif.width ||
        scratch.height !== decodedGif.height
      ) {
        scratch = document.createElement('canvas');
        scratch.width = decodedGif.width;
        scratch.height = decodedGif.height;
        scratchDecodedCanvasRef.current = scratch;
      }
      const sCtx = scratch.getContext('2d');
      if (sCtx) {
        sCtx.putImageData(
          new ImageData(
            new Uint8ClampedArray(frame.rgba),
            decodedGif.width,
            decodedGif.height,
          ),
          0,
          0,
        );
      }
      frameCanvas = scratch;
    } else {
      const activeSource =
        eyedropperActive && rawPreparedForEyedropper
          ? rawPreparedForEyedropper
          : prepared;
      const activeSettings = eyedropperActive
        ? { ...settings, animation: 'static' as const, bgRemoveMode: 'none' as const }
        : settings;

      frameCanvas = renderEmojiFrame(
        activeSource,
        activeSettings,
        eyedropperActive ? 0 : progress,
        { outputSize: 128, forGif: false },
      );
    }

    const paint = (target: HTMLCanvasElement | null, size: number) => {
      if (!target) return;
      if (target.width !== size || target.height !== size) {
        target.width = size;
        target.height = size;
      }
      const ctx = target.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, size, size);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(frameCanvas, 0, 0, size, size);
    };

    if (previewTheme === 'split' && !eyedropperActive) {
      paint(splitDarkRef.current, 128);
      paint(splitLightRef.current, 128);
    } else {
      paint(mainCanvasRef.current, 128);
    }

    paint(dark32Ref.current, 32);
    paint(dark22Ref.current, 22);
    paint(dark16Ref.current, 16);
    paint(light32Ref.current, 32);
    paint(light22Ref.current, 22);
    paint(light16Ref.current, 16);
  }, [
    prepared,
    rawPreparedForEyedropper,
    settings,
    progress,
    previewTheme,
    eyedropperActive,
    isEncodedGifView,
    decodedGif,
    currentFrameIdx,
  ]);

  // Empty Workspace Drop Frame
  if (!media || !prepared) {
    const handleDrop = (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setIsDraggingFile(false);
      const file = e.dataTransfer.files?.[0];
      if (file) onFileSelected(file);
    };

    return (
      <main
        className="flex flex-1 flex-col items-center justify-center bg-[#0D0E10] p-6"
        onDragOver={(e) => {
          e.preventDefault();
          setIsDraggingFile(true);
        }}
        onDragLeave={() => setIsDraggingFile(false)}
        onDrop={handleDrop}
      >
        <div className="w-full max-w-md space-y-4">
          <div
            className={`border border-dashed p-8 text-center transition rounded-[2px] ${
              isDraggingFile
                ? 'border-[#3B82F6] bg-[#131C2E]'
                : 'border-[#2E323B] bg-[#121417]'
            }`}
          >
            <div className="mx-auto mb-4 flex h-10 w-10 items-center justify-center border border-[#2B2F38] bg-[#181B20] text-[#9CA3AF]">
              {loadingFile ? (
                <div className="h-4 w-4 animate-spin border-2 border-[#3B82F6] border-t-transparent" />
              ) : (
                <FolderOpen className="h-4 w-4" />
              )}
            </div>

            <div className="text-sm font-semibold text-[#F3F4F6]">
              画像ファイルをドロップ または ⌘V で貼り付け
            </div>
            <div className="mt-2 font-mono text-[10px] tracking-[0.06em] text-[#9CA3AF]">
              AI · PSD · PNG · JPG · HEIC · GIF · SVG · WEBP · PDF
            </div>

            <div className="mt-6 flex flex-col items-center gap-3">
              <button
                type="button"
                onClick={onPickNewFile}
                disabled={loadingFile}
                className="h-8 rounded-[2px] bg-[#2563EB] px-5 text-xs font-semibold text-white transition hover:bg-[#3B82F6] disabled:opacity-40"
              >
                ファイルを開く…
              </button>

              <div className="flex w-full items-center gap-2 text-[10px] text-[#9CA3AF]">
                <div className="h-px flex-1 bg-[#22252B]" />
                <span>または</span>
                <div className="h-px flex-1 bg-[#22252B]" />
              </div>

              <div className="grid w-full grid-cols-1 gap-2 sm:grid-cols-2">
                {SAMPLE_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => onLoadSample(preset.id)}
                    disabled={loadingFile}
                    className="group flex items-center gap-2.5 rounded-[2px] border border-[#2D313A] bg-[#171A1F] p-2 text-left transition hover:border-[#3B82F6] hover:bg-[#1C2027] disabled:opacity-40"
                  >
                    <div
                      className={`h-10 w-10 shrink-0 border border-[#26292E] ${
                        preset.isTransparent
                          ? 'checker-dark flex items-center justify-center p-1'
                          : 'overflow-hidden bg-[#0D0E10]'
                      }`}
                    >
                      <img
                        src={preset.thumbUrl}
                        alt={preset.title}
                        className={`h-full w-full ${
                          preset.isTransparent ? 'object-contain' : 'object-cover'
                        }`}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold text-[#F3F4F6] group-hover:text-white">
                        {preset.title}
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[10px] text-[#9CA3AF]">
                        {preset.subtitle}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </main>
    );
  }

  const encodedStaticSrc =
    settings.animation === 'static' ? pngResult?.url : undefined;
  const showEncodedStaticImg =
    sourceView === 'encoded' &&
    settings.animation === 'static' &&
    Boolean(encodedStaticSrc) &&
    !eyedropperActive;

  const isAllPsdLayersHidden =
    media.format === 'psd' &&
    Boolean(media.psdLayers?.length) &&
    media.psdLayers!.every((l) => !l.visible);
  const isOutputEmpty =
    Boolean(prepared.bbox.isEmpty) ||
    (settings.animation === 'static'
      ? pngResult !== null && !pngResult.hasVisibleContent
      : gifResult !== null && !gifResult.hasVisibleContent);

  const displayPx = Math.round(128 * (zoomPct / 100));
  const rawSplitPx = zoomPct === 100 ? 128 : zoomPct === 200 ? 192 : 288;
  const maxSideBySidePx = Math.max(
    128,
    Math.floor(Math.min((wellSize.width - 56) / 2, wellSize.height - 96)),
  );
  const splitDisplayPx = Math.min(rawSplitPx, maxSideBySidePx);

  const stageBgClass =
    previewTheme === 'light'
      ? 'bg-[#FFFFFF]'
      : previewTheme === 'checker'
        ? 'checker-dark'
        : 'bg-[#1A1D21]';

  const clipCount =
    settings.animation === 'static'
      ? (pngResult?.borderClipPixels ?? 0)
      : (gifResult?.borderClipPixels ?? 0);

  const fps = Math.round((totalFrames * 1000) / Math.max(20, activeDurationMs));

  const stepFrame = (delta: number) => {
    setIsPlaying(false);
    const nextIdx = (currentFrameIdx + delta + totalFrames) % totalFrames;
    setProgress(
      activeDelaysMs
        ? getFrameStartProgress(activeDelaysMs, nextIdx)
        : nextIdx / totalFrames,
    );
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (eyedropperActive || e.button !== 0) return;
    e.currentTarget.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDraggingOffset(true);
    dragOriginRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      startOffsetX: settings.offsetX,
      startOffsetY: settings.offsetY,
    };
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    if (!origin) return;
    const activeDisplayPx =
      previewTheme === 'split' && !eyedropperActive ? splitDisplayPx : displayPx;
    const scaleDiv = activeDisplayPx / 128;
    let nextX = Math.round(
      origin.startOffsetX + (e.clientX - origin.clientX) / scaleDiv,
    );
    let nextY = Math.round(
      origin.startOffsetY + (e.clientY - origin.clientY) / scaleDiv,
    );
    // Magnetic snap to 0 within ±2px
    if (Math.abs(nextX) <= 2) nextX = 0;
    if (Math.abs(nextY) <= 2) nextY = 0;
    onUpdateSettings({ offsetX: clampOffset(nextX), offsetY: clampOffset(nextY) });
  };

  const handlePointerUp = () => {
    dragOriginRef.current = null;
    setIsDraggingOffset(false);
  };

  const handlePositionKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || e.target !== e.currentTarget || dragOriginRef.current) return;
    const next = nudgePreview(settings, e.nativeEvent);
    if (!next) return;
    e.preventDefault();
    if (next.offsetX !== settings.offsetX || next.offsetY !== settings.offsetY) {
      onUpdateSettings(next);
    }
  };

  const positionControls = (label: string) => {
    if (eyedropperActive) return {};
    return {
      tabIndex: 0,
      role: 'group',
      'aria-label': `${label}。位置 X ${settings.offsetX} Y ${settings.offsetY}。矢印キーで1px、Shift＋矢印キーで10px移動`,
      onKeyDown: handlePositionKeyDown,
      onPointerDown: handlePointerDown,
      onPointerMove: handlePointerMove,
      onPointerUp: handlePointerUp,
      onLostPointerCapture: handlePointerUp,
      onDoubleClick: () => onUpdateSettings({ offsetX: 0, offsetY: 0 }),
    };
  };

  const handleEyedropperClick = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    if (!eyedropperActive) return;
    const canvas = mainCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const px = Math.max(
      0,
      Math.min(127, Math.floor(((e.clientX - rect.left) / rect.width) * 128)),
    );
    const py = Math.max(
      0,
      Math.min(127, Math.floor(((e.clientY - rect.top) / rect.height) * 128)),
    );
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    const data = ctx.getImageData(px, py, 1, 1).data;
    if (data[3] < 10) return; // clicked transparent area
    onPickBgColor(rgbToHex(data[0], data[1], data[2]));
  };

  return (
    <main className="flex min-w-0 flex-1 flex-col bg-[#0D0E10]">
      {/* Viewport Toolbar */}
      <div
        data-tour="canvas-tools"
        className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-[#26292E] bg-[#141619] px-2 py-1.5 text-[10.5px] xl:px-3"
      >
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => onToggleEyedropper(false)}
            title="プレビューをクリックまたはTabで選択。矢印キーで1px、Shift＋矢印キーで10px移動。ドラッグで移動、⌘＋ホイールで拡大縮小"
            className={`inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-[2px] px-1.5 font-medium transition ${
              !eyedropperActive
                ? 'bg-[#23272F] text-white'
                : 'text-[#9CA3AF] hover:text-white'
            }`}
          >
            <Move className="h-3 w-3 shrink-0" />
            配置
          </button>
          <button
            type="button"
            onClick={onOpenCropEditor}
            data-editor-trigger="crop"
            title="元画像の使いたい範囲だけを切り出します"
            className="inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-[2px] px-1.5 font-medium text-[#9CA3AF] transition hover:bg-[#1E2128] hover:text-white"
          >
            <Crop className="h-3 w-3 shrink-0" />
            トリミング
            {settings.cropRect && (
              <span
                title={`トリミング適用中 (${settings.cropRect.width}×${settings.cropRect.height} px)`}
                className="ml-0.5 h-1.5 w-1.5 rounded-[1px] bg-[#3B82F6]"
              />
            )}
          </button>
          <button
            type="button"
            onClick={() => onToggleEyedropper(!eyedropperActive)}
            title="背景色をクリックして、その単色背景を透明にします"
            className={`inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-[2px] px-1.5 font-medium transition ${
              eyedropperActive
                ? 'bg-[#2563EB] text-white'
                : 'text-[#9CA3AF] hover:bg-[#1E2128] hover:text-white'
            }`}
          >
            <Pipette className="h-3 w-3 shrink-0" />
            <span className="2xl:hidden">スポイト</span>
            <span className="hidden 2xl:inline">背景スポイト</span>
          </button>
          <button
            type="button"
            onClick={onOpenMaskBrush}
            data-editor-trigger="mask"
            title="切り抜きエディタ（自動選択・なげなわ・矩形・ブラシ）"
            className="inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-[2px] px-1.5 font-medium text-[#9CA3AF] transition hover:bg-[#1E2128] hover:text-white"
          >
            <Scissors className="h-3 w-3 shrink-0" />
            <span className="2xl:hidden">切り抜き</span>
            <span className="hidden 2xl:inline">切り抜き編集</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="flex rounded-[2px] border border-[#26292E] bg-[#0D0E10] p-0.5">
            {(
              [
                {
                  id: 'dark',
                  label: 'Dark',
                  title: 'Slackのダークモード背景 (#1A1D21) で確認',
                },
                {
                  id: 'light',
                  label: 'Light',
                  title: 'Slackのライトモード背景 (#FFFFFF) で確認',
                },
                {
                  id: 'split',
                  label: 'Split',
                  title: 'ダーク背景とライト背景を並べて同時確認',
                },
                {
                  id: 'checker',
                  label: 'Grid',
                  title: '市松模様で透過状態を確認',
                },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                title={t.title}
                onClick={() => onChangeTheme(t.id)}
                className={`h-5 whitespace-nowrap rounded-[2px] px-1.5 text-[10px] font-medium ${
                  previewTheme === t.id
                    ? 'bg-[#23272F] text-white'
                    : 'text-[#9CA3AF] hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex rounded-[2px] border border-[#26292E] bg-[#0D0E10] p-0.5">
            <button
              type="button"
              onClick={() => onChangeSourceView('live')}
              title="編集中のリアルタイム表示"
              className={`h-5 whitespace-nowrap rounded-[2px] px-1.5 text-[10px] font-medium ${
                sourceView === 'live'
                  ? 'bg-[#23272F] text-white'
                  : 'text-[#9CA3AF] hover:text-white'
              }`}
            >
              Live
            </button>
            <button
              type="button"
              onClick={() => onChangeSourceView('encoded')}
              title="実際に保存されるGIF/PNGの見た目を確認"
              className={`h-5 whitespace-nowrap rounded-[2px] px-1.5 text-[10px] font-medium ${
                sourceView === 'encoded'
                  ? 'bg-[#2563EB] text-white'
                  : 'text-[#9CA3AF] hover:text-white'
              }`}
            >
              出力GIF
            </button>
          </div>
        </div>

        <div className="hidden items-center gap-0.5 rounded-[2px] border border-[#26292E] bg-[#0D0E10] p-0.5 sm:flex">
          {([100, 200, 300] as const).map((z) => (
            <button
              key={z}
              type="button"
              onClick={() => setZoomPct(z)}
              className={`h-5 whitespace-nowrap rounded-[2px] px-1.5 font-mono text-[10px] tabular-nums ${
                zoomPct === z
                  ? 'bg-[#23272F] text-white'
                  : 'text-[#9CA3AF] hover:text-white'
              }`}
            >
              {z}%
            </button>
          ))}
        </div>
      </div>

      {/* Main Interactive Artboard Well */}
      <div
        ref={artboardWellRef}
        className="relative flex flex-1 flex-col overflow-auto bg-[#0D0E10] p-4"
      >
        <div className="m-auto flex w-full flex-col items-center">
        {aiCutoutStatus.running && (
          <div className="mb-3 flex w-full max-w-sm flex-col gap-1.5 border border-[#3B82F6] bg-[#131E33] px-3 py-2 text-[11px] text-[#BFDBFE]">
            <div className="flex items-center justify-between font-mono text-[10px]">
              <span>{aiCutoutStatus.label}</span>
              <span className="tabular-nums">{aiCutoutStatus.pct}%</span>
            </div>
            <div className="h-1 w-full bg-[#1E293B]">
              <div
                className="h-full bg-[#3B82F6] transition-all duration-150"
                style={{ width: `${Math.max(5, aiCutoutStatus.pct)}%` }}
              />
            </div>
          </div>
        )}

        {isOutputEmpty && !eyedropperActive && (
          <div
            role="alert"
            className="mb-3 flex w-full max-w-lg flex-col gap-1 border border-[#92400E] bg-[#271B0C] px-3 py-2 text-[11px] text-[#FDE68A]"
          >
            <div className="font-semibold text-[#FBBF24]">
              表示できるピクセルがありません（全透明のため保存できません）
            </div>
            <div className="text-[10.5px] leading-relaxed text-[#FCD34D]">
              {isAllPsdLayersHidden
                ? 'すべてのPSDレイヤーが非表示になっています。右パネルの目のアイコンから表示したいレイヤーをオンにしてください。'
                : prepared.bbox.isEmpty
                  ? '元画像が透明のみ、または背景透過・切り抜きで被写体がすべて消えています。許容値・切り抜き強度を下げるか、「切り抜き編集」の残すブラシで復元してください。'
                  : '128px縮小やGIF透過閾値によって描画が消えました。対象範囲をトリミング拡大するか、透過閾値を下げて（またはスケール／フチドリを増やして）ください。'}
            </div>
          </div>
        )}

        {(() => {
          const needsBgCutoutHint =
            hasOpaqueBg &&
            !settings.cutoutEnabled &&
            settings.bgRemoveMode === 'none';
          const aspectRatio = Math.max(
            media.width / Math.max(1, media.height),
            media.height / Math.max(1, media.width),
          );
          const showCropOnlyHint =
            !needsBgCutoutHint &&
            !settings.cropRect &&
            aspectRatio >= AUTO_CROP_ASPECT_THRESHOLD;

          if (
            aiCutoutStatus.running ||
            eyedropperActive ||
            isOutputEmpty ||
            dismissedHintMedia === media ||
            (!needsBgCutoutHint && !showCropOnlyHint)
          ) {
            return null;
          }

          return (
            <div className="mb-3 flex flex-wrap items-center justify-center gap-2 border border-[#2D313A] bg-[#141619] px-3 py-1.5 text-[11px] text-[#D1D5DB]">
              <span>
                {needsBgCutoutHint
                  ? '写真・不透明背景を検出'
                  : '縦横比のある画像'}
              </span>
              {needsBgCutoutHint && (
                <>
                  <button
                    type="button"
                    onClick={onRunAutoCutout}
                    className="inline-flex h-6 items-center gap-1 rounded-[2px] bg-[#2563EB] px-2.5 text-[11px] font-semibold text-white hover:bg-[#3B82F6]"
                  >
                    <Scissors className="h-3 w-3" />
                    AIで背景を自動切り抜き
                  </button>
                  <button
                    type="button"
                    onClick={onOpenMaskBrush}
                    className="inline-flex h-6 items-center rounded-[2px] border border-[#2D313A] bg-[#1C1F24] px-2 text-[10px] font-medium text-[#D1D5DB] hover:bg-[#23272E]"
                  >
                    手動で切り抜く
                  </button>
                </>
              )}
              {!settings.cropRect && (
                <button
                  type="button"
                  onClick={onOpenCropEditor}
                  className="inline-flex h-6 items-center gap-1 rounded-[2px] border border-[#2D313A] bg-[#1C1F24] px-2 text-[10px] font-medium text-[#D1D5DB] hover:bg-[#23272E]"
                >
                  <Crop className="h-3 w-3" />
                  トリミング
                </button>
              )}
              <button
                type="button"
                onClick={() => setDismissedHintMedia(media)}
                aria-label="ヒントを閉じる"
                className="inline-flex h-5 w-5 items-center justify-center rounded-[2px] text-[#9CA3AF] hover:bg-[#1E2128] hover:text-[#D1D5DB]"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          );
        })()}

        {eyedropperActive && (
          <div className="mb-3 border border-[#3B82F6] bg-[#131E33] px-3 py-1 text-[11px] font-medium text-[#BFDBFE]">
            透過したい背景部分をキャンバス上でクリックしてください（元画像表示中）
          </div>
        )}

        {previewTheme === 'split' && !eyedropperActive ? (
          <div className="flex flex-wrap items-center justify-center gap-4 sm:flex-nowrap">
            <div className="flex flex-col items-center gap-1.5">
              <div
                className="position-preview relative border border-[#2D313A] bg-[#1A1D21]"
                style={{ width: splitDisplayPx, height: splitDisplayPx }}
                {...positionControls('ダーク背景のプレビュー')}
              >
                {showEncodedStaticImg && encodedStaticSrc ? (
                  <img
                    src={encodedStaticSrc}
                    alt="Dark Preview"
                    className="h-full w-full select-none object-contain"
                    draggable={false}
                  />
                ) : (
                  <canvas
                    ref={splitDarkRef}
                    className="h-full w-full cursor-grab active:cursor-grabbing"
                  />
                )}
              </div>
              <span className="font-mono text-[10px] text-[#9CA3AF]">
                SLACK DARK #1A1D21
              </span>
            </div>

            <div className="flex flex-col items-center gap-1.5">
              <div
                className="position-preview relative border border-[#374151] bg-[#FFFFFF]"
                style={{ width: splitDisplayPx, height: splitDisplayPx }}
                {...positionControls('ライト背景のプレビュー')}
              >
                {showEncodedStaticImg && encodedStaticSrc ? (
                  <img
                    src={encodedStaticSrc}
                    alt="Light Preview"
                    className="h-full w-full select-none object-contain"
                    draggable={false}
                  />
                ) : (
                  <canvas
                    ref={splitLightRef}
                    className="h-full w-full cursor-grab active:cursor-grabbing"
                  />
                )}
              </div>
              <span className="font-mono text-[10px] text-[#9CA3AF]">
                SLACK LIGHT #FFFFFF
              </span>
            </div>
          </div>
        ) : (
          <div
            className={`position-preview relative select-none border border-[#2E323C] ${stageBgClass} ${
              eyedropperActive
                ? 'cursor-crosshair'
                : isDraggingOffset
                  ? 'cursor-grabbing'
                  : 'cursor-grab'
            }`}
            style={{ width: displayPx, height: displayPx }}
            {...positionControls('メインプレビュー')}
          >
            {/* Technical center guides while dragging */}
            {isDraggingOffset && settings.offsetX === 0 && (
              <div className="pointer-events-none absolute top-0 bottom-0 left-1/2 w-px bg-[#3B82F6]/80" />
            )}
            {isDraggingOffset && settings.offsetY === 0 && (
              <div className="pointer-events-none absolute right-0 left-0 top-1/2 h-px bg-[#3B82F6]/80" />
            )}

            {showEncodedStaticImg && encodedStaticSrc ? (
              <img
                src={encodedStaticSrc}
                alt="Slack Emoji Preview"
                className="h-full w-full select-none object-contain"
                draggable={false}
              />
            ) : (
              <canvas
                ref={mainCanvasRef}
                onClick={handleEyedropperClick}
                className="h-full w-full"
              />
            )}
          </div>
        )}

        {/* Canvas HUD */}
        <div className="mt-3 flex w-full max-w-xl flex-wrap items-center justify-between gap-x-2 gap-y-1 font-mono text-[10px] text-[#9CA3AF]">
          <span className="tabular-nums">
            128×128 PX · SCALE {Math.round(settings.scale * 100)}% · X:{settings.offsetX}{' '}
            Y:{settings.offsetY}
          </span>
          <span className="hidden sm:inline">
            {eyedropperActive
              ? 'クリックで背景色を抽出'
              : 'ドラッグで移動 / 矢印 1px・Shift＋矢印 10px / ⌘＋ホイールで拡縮 / ダブルクリックで中央'}
          </span>
        </div>
        </div>
      </div>

      {/* Dual-Theme Actual Slack Size Verification Strip */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[#26292E] bg-[#111316] px-3 py-2">
        <div className="flex items-center gap-3">
          {/* Slack Dark Swatches */}
          <div className="flex items-center gap-2 border border-[#26292E] bg-[#1A1D21] px-2.5 py-1.5">
            <span className="font-mono text-[10px] font-semibold tracking-wider text-[#9CA3AF] uppercase">
              Dark
            </span>
            <canvas
              ref={dark32Ref}
              className={showEncodedStaticImg ? 'hidden' : 'h-8 w-8'}
              title="32×32 リアクション"
            />
            {showEncodedStaticImg && encodedStaticSrc && (
              <img
                src={encodedStaticSrc}
                alt=""
                className="h-8 w-8 select-none object-contain"
                title="32×32 リアクション (出力)"
                draggable={false}
              />
            )}
            <canvas
              ref={dark22Ref}
              className={showEncodedStaticImg ? 'hidden' : 'h-[22px] w-[22px]'}
              title="22×22 本文"
            />
            {showEncodedStaticImg && encodedStaticSrc && (
              <img
                src={encodedStaticSrc}
                alt=""
                className="h-[22px] w-[22px] select-none object-contain"
                title="22×22 本文 (出力)"
                draggable={false}
              />
            )}
            <span className="inline-flex items-center gap-1 rounded-[2px] border border-[#1D9BD1]/40 bg-[#1164A3]/25 px-1.5 py-0.5 text-[11px] font-medium text-[#E5E7EB]">
              <canvas
                ref={dark16Ref}
                className={showEncodedStaticImg ? 'hidden' : 'h-4 w-4'}
              />
              {showEncodedStaticImg && encodedStaticSrc && (
                <img
                  src={encodedStaticSrc}
                  alt=""
                  className="h-4 w-4 object-contain"
                />
              )}
              <span className="tabular-nums">3</span>
            </span>
          </div>

          {/* Slack Light Swatches */}
          <div className="flex items-center gap-2 border border-[#D1D5DB] bg-[#FFFFFF] px-2.5 py-1.5">
            <span className="font-mono text-[10px] font-semibold tracking-wider text-[#4B5563] uppercase">
              Light
            </span>
            <canvas
              ref={light32Ref}
              className={showEncodedStaticImg ? 'hidden' : 'h-8 w-8'}
              title="32×32 リアクション"
            />
            {showEncodedStaticImg && encodedStaticSrc && (
              <img
                src={encodedStaticSrc}
                alt=""
                className="h-8 w-8 select-none object-contain"
                title="32×32 リアクション (出力)"
                draggable={false}
              />
            )}
            <canvas
              ref={light22Ref}
              className={showEncodedStaticImg ? 'hidden' : 'h-[22px] w-[22px]'}
              title="22×22 本文"
            />
            {showEncodedStaticImg && encodedStaticSrc && (
              <img
                src={encodedStaticSrc}
                alt=""
                className="h-[22px] w-[22px] select-none object-contain"
                title="22×22 本文 (出力)"
                draggable={false}
              />
            )}
            <span className="inline-flex items-center gap-1 rounded-[2px] border border-[#CBD5E1] bg-[#F1F5F9] px-1.5 py-0.5 text-[11px] font-medium text-[#0F172A]">
              <canvas
                ref={light16Ref}
                className={showEncodedStaticImg ? 'hidden' : 'h-4 w-4'}
              />
              {showEncodedStaticImg && encodedStaticSrc && (
                <img
                  src={encodedStaticSrc}
                  alt=""
                  className="h-4 w-4 object-contain"
                />
              )}
              <span className="tabular-nums">3</span>
            </span>
          </div>
        </div>

        <div className="hidden items-center gap-2 font-mono text-[10px] text-[#9CA3AF] xl:flex">
          <span className="text-[#9CA3AF]">:{settings.emojiName}:</span>
          <span>·</span>
          <span>
            {isEncodedGifView || showEncodedStaticImg
              ? 'ENCODED OUTPUT'
              : 'REALTIME CANVAS'}
          </span>
        </div>
      </div>

      {/* Transport & Timeline Bar */}
      <div className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-t border-[#26292E] bg-[#141619] px-3 py-1.5 sm:h-9 sm:flex-nowrap sm:py-0">
        {meta.isAnimated ? (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => stepFrame(-1)}
                title="1フレーム戻る"
                className="flex h-6 w-6 items-center justify-center rounded-[2px] border border-[#2B2F38] bg-[#1C1F24] text-[#D1D5DB] hover:bg-[#23272E]"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setIsPlaying((p) => !p)}
                title={isPlaying ? '一時停止' : '再生'}
                className="flex h-6 w-7 items-center justify-center rounded-[2px] border border-[#2B2F38] bg-[#1C1F24] text-[#F3F4F6] hover:bg-[#23272E]"
              >
                {isPlaying ? (
                  <Pause className="h-3 w-3" />
                ) : (
                  <Play className="h-3 w-3" />
                )}
              </button>
              <button
                type="button"
                onClick={() => stepFrame(1)}
                title="1フレーム進む"
                className="flex h-6 w-6 items-center justify-center rounded-[2px] border border-[#2B2F38] bg-[#1C1F24] text-[#D1D5DB] hover:bg-[#23272E]"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <input
              type="range"
              min={0}
              max={0.999}
              step={0.01}
              value={progress}
              onChange={(e) => {
                setIsPlaying(false);
                setProgress(parseFloat(e.target.value));
              }}
              aria-label="タイムライン"
              className="studio-slider min-w-[60px] flex-1"
            />

            <span className="shrink-0 whitespace-nowrap font-mono text-[10px] tabular-nums text-[#9CA3AF]">
              F{String(currentFrameIdx + 1).padStart(2, '0')}/
              {String(totalFrames).padStart(2, '0')} · {fps}fps ·{' '}
              {(activeDurationMs / 1000).toFixed(2)}s
            </span>
          </div>
        ) : (
          <span className="font-mono text-[10px] text-[#9CA3AF]">
            STATIC PNG · 8-BIT ALPHA
          </span>
        )}

        <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap font-mono text-[10px] tabular-nums">
          <span
            className={`h-1.5 w-1.5 rounded-[1px] ${
              isOutputEmpty
                ? 'bg-[#EF4444]'
                : clipCount === 0
                  ? 'bg-[#10B981]'
                  : 'bg-[#F59E0B]'
            }`}
          />
          <span
            className={
              isOutputEmpty
                ? 'text-[#FCA5A5]'
                : clipCount === 0
                  ? 'text-[#9CA3AF]'
                  : 'text-[#FCD34D]'
            }
          >
            {isOutputEmpty
              ? '出力が空（全透明）'
              : clipCount === 0
                ? '見切れなし'
                : `端接触 ${clipCount}px`}
          </span>
        </div>
      </div>
    </main>
  );
}

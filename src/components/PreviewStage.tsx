import {
  CheckCircle2,
  Eye,
  Maximize2,
  Pause,
  Play,
  AlertTriangle,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { getAnimationMeta } from '../lib/animations/registry';
import { renderEmojiFrame } from '../lib/animations/renderer';
import { computeFrameSchedule } from '../lib/export/gifEncoder';
import type { PreparedSource } from '../lib/processing/preprocess';
import type {
  EditorSettings,
  GifExportResult,
  LoadedMedia,
  PngExportResult,
  PreviewTheme,
} from '../types/emoji';

interface PreviewStageProps {
  media: LoadedMedia;
  prepared: PreparedSource;
  settings: EditorSettings;
  previewTheme: PreviewTheme;
  onChangeTheme: (theme: PreviewTheme) => void;
  gifResult: GifExportResult | null;
  pngResult: PngExportResult | null;
}

export function PreviewStage({
  media,
  prepared,
  settings,
  previewTheme,
  onChangeTheme,
  gifResult,
  pngResult,
}: PreviewStageProps) {
  const [isPlaying, setIsPlaying] = useState(true);
  const [previewMode, setPreviewMode] = useState<'live' | 'encoded'>('live');
  const [zoom2x, setZoom2x] = useState(false);
  const [progress, setProgress] = useState(0);

  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const splitLightRef = useRef<HTMLCanvasElement | null>(null);
  const splitDarkRef = useRef<HTMLCanvasElement | null>(null);
  const slack32Ref = useRef<HTMLCanvasElement | null>(null);
  const slack22Ref = useRef<HTMLCanvasElement | null>(null);

  const meta = getAnimationMeta(settings.animation);
  const schedule = computeFrameSchedule(
    settings.durationSec,
    settings.frameCountMode,
    settings.manualFrames,
  );
  const totalFrames =
    settings.animation === 'original' && prepared.frames
      ? prepared.frames.length
      : schedule.frameCount;

  // Animation loop for live 60fps canvas preview
  useEffect(() => {
    if (!meta.isAnimated || !isPlaying) return;
    let rafId = 0;
    const start = performance.now() - progress * settings.durationSec * 1000;

    const tick = (now: number) => {
      const durMs = Math.max(160, settings.durationSec * 1000);
      const nextP = ((now - start) % durMs) / durMs;
      setProgress(nextP);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta.isAnimated, isPlaying, settings.durationSec]);

  useEffect(() => {
    if (!meta.isAnimated) setProgress(0);
  }, [meta.isAnimated]);

  // Draw current frame onto live preview canvases
  useEffect(() => {
    if (previewMode === 'encoded' && (gifResult || pngResult)) return;

    const frameCanvas = renderEmojiFrame(prepared, settings, progress, {
      outputSize: 128,
      forGif: false,
    });

    const paintTo = (target: HTMLCanvasElement | null, size: number) => {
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

    if (previewTheme === 'split') {
      paintTo(splitLightRef.current, 128);
      paintTo(splitDarkRef.current, 128);
    } else {
      paintTo(mainCanvasRef.current, 128);
    }
    paintTo(slack32Ref.current, 64);
    paintTo(slack22Ref.current, 44);
  }, [prepared, settings, progress, previewTheme, previewMode, gifResult, pngResult]);

  const encodedSrc =
    settings.animation === 'static' ? pngResult?.url : gifResult?.url;
  const showEncodedImg = previewMode === 'encoded' && Boolean(encodedSrc);

  const stageBgClass =
    previewTheme === 'dark'
      ? 'bg-[#1A1D21] border-slate-700'
      : previewTheme === 'checker'
        ? 'checker-bg border-slate-300'
        : 'bg-white border-slate-200';

  const clipCount =
    settings.animation === 'static'
      ? (pngResult?.borderClipPixels ?? 0)
      : (gifResult?.borderClipPixels ?? 0);

  const isDarkMockup = previewTheme === 'dark';

  const currentFrameIdx = Math.min(
    totalFrames - 1,
    Math.floor(progress * totalFrames),
  );

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
        {/* Top toolbar: Background theme & preview source */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1">
            {(
              [
                { id: 'light', label: 'ライト' },
                { id: 'dark', label: 'ダーク' },
                { id: 'split', label: '両方比較' },
                { id: 'checker', label: '透過' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onChangeTheme(t.id)}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                  previewTheme === t.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <div className="flex rounded-lg bg-slate-100 p-0.5">
              <button
                type="button"
                onClick={() => setPreviewMode('live')}
                className={`rounded-md px-2 py-1 text-[11px] font-semibold transition ${
                  previewMode === 'live'
                    ? 'bg-white text-indigo-700 shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                ライブ
              </button>
              <button
                type="button"
                onClick={() => setPreviewMode('encoded')}
                className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition ${
                  previewMode === 'encoded'
                    ? 'bg-white text-indigo-700 shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                <Eye className="h-3 w-3" />
                出力GIF確認
              </button>
            </div>

            <button
              type="button"
              onClick={() => setZoom2x((v) => !v)}
              title="プレビュー拡大表示"
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${
                zoom2x
                  ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Maximize2 className="h-3 w-3" />
              2×
            </button>
          </div>
        </div>

        {/* Main stage */}
        {previewTheme === 'split' ? (
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col items-center rounded-xl border border-slate-200 bg-white p-5">
              <span className="mb-2 text-[11px] font-semibold text-slate-500">
                Slack ライト (#FFFFFF)
              </span>
              {showEncodedImg && encodedSrc ? (
                <img
                  src={encodedSrc}
                  alt="Slack Light Preview"
                  className="h-32 w-32 object-contain"
                />
              ) : (
                <canvas ref={splitLightRef} className="h-32 w-32" />
              )}
            </div>
            <div className="flex flex-col items-center rounded-xl border border-slate-700 bg-[#1A1D21] p-5">
              <span className="mb-2 text-[11px] font-semibold text-slate-300">
                Slack ダーク (#1A1D21)
              </span>
              {showEncodedImg && encodedSrc ? (
                <img
                  src={encodedSrc}
                  alt="Slack Dark Preview"
                  className="h-32 w-32 object-contain"
                />
              ) : (
                <canvas ref={splitDarkRef} className="h-32 w-32" />
              )}
            </div>
          </div>
        ) : (
          <div
            className={`flex flex-col items-center justify-center rounded-xl border p-6 transition ${stageBgClass}`}
          >
            {showEncodedImg && encodedSrc ? (
              <img
                src={encodedSrc}
                alt="Encoded Emoji Preview"
                style={{
                  width: zoom2x ? 224 : 128,
                  height: zoom2x ? 224 : 128,
                }}
                className="object-contain"
              />
            ) : (
              <canvas
                ref={mainCanvasRef}
                style={{
                  width: zoom2x ? 224 : 128,
                  height: zoom2x ? 224 : 128,
                }}
              />
            )}
            <span
              className={`mt-3 text-[11px] font-medium ${
                previewTheme === 'dark' ? 'text-slate-400' : 'text-slate-500'
              }`}
            >
              出力サイズ 128×128 px
              {showEncodedImg ? '（エンコード済み実ファイル）' : '（リアルタイムプレビュー）'}
            </span>
          </div>
        )}

        {/* Playback bar & diagnostics */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          {meta.isAnimated ? (
            <div className="flex flex-1 items-center gap-2.5">
              <button
                type="button"
                onClick={() => setIsPlaying((p) => !p)}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                title={isPlaying ? '一時停止' : '再生'}
              >
                {isPlaying ? (
                  <Pause className="h-3.5 w-3.5" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
              </button>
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
                aria-label="フレーム位置"
                className="h-1.5 flex-1 accent-indigo-600"
              />
              <span className="w-16 text-right font-mono text-[11px] text-slate-500">
                F{currentFrameIdx + 1}/{totalFrames}
              </span>
            </div>
          ) : (
            <span className="text-xs font-medium text-slate-500">
              静止画 PNG モード（滑らかな8bit透過）
            </span>
          )}

          {clipCount === 0 ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5" />
              見切れなし
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-700">
              <AlertTriangle className="h-3.5 w-3.5" />
              端が触れています ({clipCount}px)
            </span>
          )}
        </div>

        {/* Real Slack sizes strip + File info */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <div
                className={`flex h-10 w-10 items-center justify-center rounded-lg border ${
                  isDarkMockup
                    ? 'border-slate-700 bg-[#1A1D21]'
                    : 'border-slate-200 bg-slate-50'
                }`}
              >
                {showEncodedImg && encodedSrc ? (
                  <img src={encodedSrc} alt="32px" className="h-8 w-8 object-contain" />
                ) : (
                  <canvas ref={slack32Ref} className="h-8 w-8" />
                )}
              </div>
              <div className="text-[11px] leading-tight text-slate-500">
                <div className="font-semibold text-slate-700">32×32 px</div>
                <div>リアクション</div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div
                className={`flex h-9 w-9 items-center justify-center rounded-lg border ${
                  isDarkMockup
                    ? 'border-slate-700 bg-[#1A1D21]'
                    : 'border-slate-200 bg-slate-50'
                }`}
              >
                {showEncodedImg && encodedSrc ? (
                  <img
                    src={encodedSrc}
                    alt="22px"
                    className="h-[22px] w-[22px] object-contain"
                  />
                ) : (
                  <canvas ref={slack22Ref} className="h-[22px] w-[22px]" />
                )}
              </div>
              <div className="text-[11px] leading-tight text-slate-500">
                <div className="font-semibold text-slate-700">22×22 px</div>
                <div>本文インライン</div>
              </div>
            </div>
          </div>

          <div className="text-right text-[11px] text-slate-500">
            <div className="font-semibold text-slate-700">{media.fileName}</div>
            <div>
              元サイズ {media.width}×{media.height} px ({media.format.toUpperCase()})
            </div>
          </div>
        </div>
      </div>

      {/* Slack Chat Mockup */}
      <div
        className={`rounded-2xl border p-4 transition ${
          isDarkMockup
            ? 'border-slate-800 bg-[#1A1D21] text-[#D1D2D3]'
            : 'border-slate-200 bg-white text-[#1D1C1D]'
        }`}
      >
        <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider opacity-60">
          Slack 表示イメージ
        </div>
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-xs font-bold text-white">
            SU
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2">
              <span className="text-sm font-bold">Slack User</span>
              <span className="text-[11px] opacity-60">14:48</span>
            </div>
            <p className="mt-0.5 flex flex-wrap items-center gap-1 text-sm">
              <span>新しい絵文字を作りました！</span>
              {encodedSrc && (
                <img
                  src={encodedSrc}
                  alt={settings.emojiName}
                  className="inline-block h-[22px] w-[22px] object-contain align-text-bottom"
                />
              )}
              <span className="font-mono text-xs opacity-70">
                :{settings.emojiName}:
              </span>
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium ${
                  isDarkMockup
                    ? 'border-[#1D9BD1]/50 bg-[#1164A3]/25 text-[#E8E8E8]'
                    : 'border-sky-300 bg-sky-50 text-sky-900'
                }`}
              >
                {encodedSrc && (
                  <img
                    src={encodedSrc}
                    alt={settings.emojiName}
                    className="h-4 w-4 object-contain"
                  />
                )}
                <span>3</span>
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${
                  isDarkMockup
                    ? 'border-slate-700 bg-slate-800/70 text-slate-300'
                    : 'border-slate-200 bg-slate-100 text-slate-700'
                }`}
              >
                🎉 <span>2</span>
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

import { AlertCircle, Check, Download, Package, Sliders, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  getAnimationMeta,
  normalizeSlackShortcode,
  SPEED_PRESETS,
  suggestEmojiName,
} from '../lib/animations/registry';
import {
  drawMotionTileFrame,
  prepareThumbnailSprite,
} from '../lib/animations/thumbnailPreview';
import { exportAnimatedGif } from '../lib/export/gifEncoder';
import { createZipBlob, triggerDownload } from '../lib/export/zipExporter';
import type { PreparedSource } from '../lib/processing/preprocess';
import type {
  AnimationId,
  EditorSettings,
  ExportCompleteInfo,
  LoadedMedia,
  PreviewTheme,
} from '../types/emoji';

interface SpeedMatrixViewProps {
  media: LoadedMedia;
  prepared: PreparedSource;
  settings: EditorSettings;
  previewTheme: PreviewTheme;
  onChangeTheme: (theme: PreviewTheme) => void;
  onPickSpeed: (durationSec: number) => void;
  onExportComplete?: (info: ExportCompleteInfo) => void;
}

function yieldToUiFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => window.setTimeout(resolve, 0));
    } else {
      window.setTimeout(resolve, 0);
    }
  });
}

export function SpeedMatrixView({
  media,
  prepared,
  settings,
  previewTheme,
  onChangeTheme,
  onPickSpeed,
  onExportComplete,
}: SpeedMatrixViewProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    SPEED_PRESETS.map((s) => s.id),
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [zipBusy, setZipBusy] = useState(false);
  const [zipProgress, setZipProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const busyLockRef = useRef(false);
  const cancelZipRef = useRef(false);
  const canvas128Ref = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const canvas32Ref = useRef<Map<string, HTMLCanvasElement>>(new Map());

  const isSourceEmpty = Boolean(prepared.bbox.isEmpty);

  const targetAnim: AnimationId =
    settings.animation === 'static' || settings.animation === 'original'
      ? 'spin'
      : settings.animation;
  const meta = getAnimationMeta(targetAnim);
  const sprite = useMemo(() => prepareThumbnailSprite(prepared, 128), [prepared]);

  useEffect(() => {
    let rafId = 0;
    const start = performance.now();
    let lastPaint = 0;

    const tick = (now: number) => {
      if (now - lastPaint >= 30) {
        lastPaint = now;
        for (const sp of SPEED_PRESETS) {
          const durMs = sp.durationSec * 1000;
          const p = ((now - start) % durMs) / durMs;

          const c128 = canvas128Ref.current.get(sp.id);
          if (c128) {
            const ctx = c128.getContext('2d');
            if (ctx) drawMotionTileFrame(ctx, 128, sprite, targetAnim, p, settings);
          }

          const c32 = canvas32Ref.current.get(sp.id);
          if (c32) {
            const ctx = c32.getContext('2d');
            if (ctx) drawMotionTileFrame(ctx, 32, sprite, targetAnim, p, settings);
          }
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    tick(performance.now() + 50);
    return () => cancelAnimationFrame(rafId);
  }, [sprite, targetAnim, settings]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const buildPresetName = (durationSec: number) =>
    suggestEmojiName(
      media.baseName || 'custom_emoji',
      {
        ...settings,
        animation: targetAnim,
        durationSec,
      },
      media,
    );

  const downloadOne = async (durationSec: number, id: string) => {
    if (busyLockRef.current || isSourceEmpty) return;
    busyLockRef.current = true;
    setBusyId(id);
    setExportError(null);
    try {
      await yieldToUiFrame();
      const shortcode = normalizeSlackShortcode(buildPresetName(durationSec));
      const res = exportAnimatedGif(prepared, {
        ...settings,
        animation: targetAnim,
        durationSec,
        emojiName: shortcode,
      });
      if (!res.hasVisibleContent) {
        URL.revokeObjectURL(res.url);
        setExportError('可視ピクセルが空のためGIFを書き出せませんでした。');
        return;
      }
      if (!res.verification.underSlackLimit) {
        URL.revokeObjectURL(res.url);
        setExportError(
          `Slack上限（128KB以下・50フレーム以下）を満たせませんでした（${Math.round(res.bytes.length / 1024)}KB / ${res.frameCount}f）。`,
        );
        return;
      }
      triggerDownload(res.url, res.fileName);
      setTimeout(() => URL.revokeObjectURL(res.url), 1000);
      onExportComplete?.({
        kind: 'gif',
        fileName: res.fileName,
        shortcode,
      });
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'GIFの書き出しに失敗しました。',
      );
    } finally {
      busyLockRef.current = false;
      setBusyId(null);
    }
  };

  const downloadZip = async () => {
    const chosen = SPEED_PRESETS.filter((s) => selectedIds.includes(s.id));
    if (chosen.length === 0 || busyLockRef.current || isSourceEmpty) return;
    busyLockRef.current = true;
    cancelZipRef.current = false;
    setZipBusy(true);
    setExportError(null);
    setZipProgress({ current: 0, total: chosen.length });
    try {
      const base = media.baseName || 'custom_emoji';
      const entries: { fileName: string; bytes: Uint8Array }[] = [];
      for (let i = 0; i < chosen.length; i++) {
        await yieldToUiFrame();
        if (cancelZipRef.current) {
          return;
        }
        const sp = chosen[i];
        const res = exportAnimatedGif(prepared, {
          ...settings,
          animation: targetAnim,
          durationSec: sp.durationSec,
          emojiName: buildPresetName(sp.durationSec),
        });
        URL.revokeObjectURL(res.url);
        if (!res.hasVisibleContent || !res.verification.underSlackLimit) {
          setExportError(
            `${sp.label} (${sp.tag}) の出力がSlack基準を満たせなかったためZIP書き出しを中止しました。`,
          );
          return;
        }
        entries.push({ fileName: res.fileName, bytes: res.bytes });
        setZipProgress({ current: i + 1, total: chosen.length });
      }
      if (cancelZipRef.current) return;
      const zipFileName = `${base}_${targetAnim}_speeds.zip`;
      const blob = createZipBlob(entries);
      triggerDownload(blob, zipFileName);
      onExportComplete?.({
        kind: 'zip',
        fileName: zipFileName,
        shortcode: normalizeSlackShortcode(buildPresetName(chosen[0].durationSec)),
      });
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'ZIPの書き出しに失敗しました。',
      );
    } finally {
      busyLockRef.current = false;
      cancelZipRef.current = false;
      setZipBusy(false);
      setZipProgress(null);
    }
  };

  const stageBgClass =
    previewTheme === 'light'
      ? 'bg-[#FFFFFF] border-[#D1D5DB]'
      : previewTheme === 'checker'
        ? 'checker-dark border-[#2D313A]'
        : 'bg-[#1A1D21] border-[#2D313A]';

  return (
    <div className="flex-1 overflow-y-auto bg-[#0D0E10] p-4">
      <div className="mx-auto max-w-6xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border border-[#26292E] bg-[#141619] px-4 py-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-[#F3F4F6]">
                速度比較マトリクス（6段階）
              </span>
              <span className="rounded-[2px] bg-[#1E2532] px-1.5 py-0.5 font-mono text-[10px] text-[#93C5FD]">
                {meta.label}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-[#9CA3AF]">
              3.00秒（超ゆったり）〜 0.24秒（超高速）を 128×128 と Slack実寸 32×32 で同時比較
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-[2px] border border-[#26292E] bg-[#0D0E10] p-0.5">
              {(
                [
                  { id: 'dark', label: 'Dark' },
                  { id: 'light', label: 'Light' },
                  { id: 'checker', label: 'Grid' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onChangeTheme(t.id)}
                  className={`h-6 rounded-[2px] px-2.5 text-[11px] font-medium ${
                    previewTheme === t.id
                      ? 'bg-[#23272F] text-white'
                      : 'text-[#9CA3AF] hover:text-[#E5E7EB]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() =>
                setSelectedIds(
                  selectedIds.length === SPEED_PRESETS.length
                    ? []
                    : SPEED_PRESETS.map((s) => s.id),
                )
              }
              className="h-7 rounded-[2px] border border-[#2D313A] bg-[#1C1F24] px-2.5 text-[11px] font-medium text-[#D1D5DB] hover:bg-[#23272E]"
            >
              {selectedIds.length === SPEED_PRESETS.length ? '全解除' : '全選択'}
            </button>

            <button
              type="button"
              onClick={downloadZip}
              disabled={selectedIds.length === 0 || zipBusy || isSourceEmpty}
              className="inline-flex h-7 items-center gap-1.5 rounded-[2px] bg-[#2563EB] px-3 text-[11px] font-semibold text-white hover:bg-[#3B82F6] disabled:opacity-40"
            >
              <Package className="h-3.5 w-3.5" />
              {zipBusy && zipProgress
                ? `ZIP生成中 (${zipProgress.current}/${zipProgress.total})…`
                : zipBusy
                  ? 'ZIP生成中…'
                  : `選択 (${selectedIds.length}) をZIP書き出し`}
            </button>

            {zipBusy && (
              <button
                type="button"
                onClick={() => {
                  cancelZipRef.current = true;
                }}
                className="h-7 rounded-[2px] border border-[#7F1D1D] bg-[#2A1215] px-2.5 text-[11px] font-medium text-[#FCA5A5] hover:bg-[#451A1F]"
              >
                中止
              </button>
            )}
          </div>
        </div>

        {(exportError || isSourceEmpty) && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 border border-[#7F1D1D] bg-[#2A1215] px-3 py-2 text-xs text-[#FCA5A5]"
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-[#F87171]" />
              <span>
                {exportError ??
                  '可視ピクセルが空のため書き出しできません。エディタで透過設定やレイヤー表示を確認してください。'}
              </span>
            </div>
            {exportError && (
              <button
                type="button"
                onClick={() => setExportError(null)}
                aria-label="エラーを閉じる"
                className="inline-flex h-5 w-5 items-center justify-center rounded-[2px] text-[#FCA5A5] hover:bg-[#451A1F]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {SPEED_PRESETS.map((sp) => {
            const checked = selectedIds.includes(sp.id);
            const active = Math.abs(settings.durationSec - sp.durationSec) < 0.015;
            const presetShortcode = buildPresetName(sp.durationSec);
            return (
              <div
                key={sp.id}
                className={`border bg-[#141619] p-3.5 ${
                  active ? 'border-[#3B82F6]' : 'border-[#26292E]'
                }`}
              >
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-baseline gap-2">
                    <span className="text-xs font-bold text-[#F3F4F6]">
                      {sp.label}
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-[#60A5FA]">
                      {sp.tag}/周
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleSelect(sp.id)}
                    aria-label={`${sp.label} をZIP対象に選択`}
                    className={`flex h-5 w-5 items-center justify-center rounded-[2px] border ${
                      checked
                        ? 'border-[#3B82F6] bg-[#2563EB] text-white'
                        : 'border-[#323640] bg-[#0D0E10] text-transparent'
                    }`}
                  >
                    <Check className="h-3 w-3" />
                  </button>
                </div>

                <div className="flex items-end justify-center gap-4 py-2">
                  <div className="flex flex-col items-center gap-1">
                    <div
                      className={`flex h-[136px] w-[136px] items-center justify-center border ${stageBgClass}`}
                    >
                      <canvas
                        ref={(el) => {
                          if (el) canvas128Ref.current.set(sp.id, el);
                          else canvas128Ref.current.delete(sp.id);
                        }}
                        width={128}
                        height={128}
                        className="h-32 w-32"
                      />
                    </div>
                    <span className="font-mono text-[10px] text-[#6B7280]">
                      128×128
                    </span>
                  </div>

                  <div className="flex flex-col items-center gap-1">
                    <div
                      className={`flex h-10 w-10 items-center justify-center border ${stageBgClass}`}
                    >
                      <canvas
                        ref={(el) => {
                          if (el) canvas32Ref.current.set(sp.id, el);
                          else canvas32Ref.current.delete(sp.id);
                        }}
                        width={32}
                        height={32}
                        className="h-8 w-8"
                      />
                    </div>
                    <span className="font-mono text-[10px] text-[#6B7280]">
                      32px
                    </span>
                  </div>
                </div>

                <div className="mt-2 truncate border border-[#22252B] bg-[#0D0E10] px-2 py-1 font-mono text-[10px] text-[#9CA3AF]" title={`:${presetShortcode}:`}>
                  :{presetShortcode}:
                </div>

                <div className="mt-2.5 flex gap-2 border-t border-[#26292E] pt-2.5">
                  <button
                    type="button"
                    onClick={() => onPickSpeed(sp.durationSec)}
                    className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-[2px] border border-[#2D313A] bg-[#1C1F24] text-[11px] font-medium text-[#E5E7EB] hover:bg-[#23272E]"
                  >
                    <Sliders className="h-3 w-3 text-[#9CA3AF]" />
                    この速度を適用
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadOne(sp.durationSec, sp.id)}
                    disabled={busyId === sp.id || zipBusy || isSourceEmpty}
                    className="inline-flex h-7 items-center gap-1 rounded-[2px] bg-[#2563EB] px-3 text-[11px] font-semibold text-white hover:bg-[#3B82F6] disabled:opacity-40"
                  >
                    <Download className="h-3 w-3" />
                    GIF
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

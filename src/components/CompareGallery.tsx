import { Check, Download, Package, Sliders } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ANIMATION_PRESETS,
  getAnimationMeta,
  SPEED_PRESETS,
  suggestEmojiName,
} from '../lib/animations/registry';
import { renderEmojiFrame } from '../lib/animations/renderer';
import { exportAnimatedGif } from '../lib/export/gifEncoder';
import { exportStaticPng } from '../lib/export/pngExporter';
import { createZipBlob, triggerDownload } from '../lib/export/zipExporter';
import type { PreparedSource } from '../lib/processing/preprocess';
import type {
  AnimationId,
  EditorSettings,
  LoadedMedia,
  PreviewTheme,
} from '../types/emoji';

interface CompareGalleryProps {
  mode: 'speed-compare' | 'all-animations';
  media: LoadedMedia;
  prepared: PreparedSource;
  settings: EditorSettings;
  previewTheme: PreviewTheme;
  onChangeTheme: (theme: PreviewTheme) => void;
  onPickSpeed: (durationSec: number) => void;
  onPickAnimation: (animation: AnimationId) => void;
}

interface GalleryItem {
  key: string;
  title: string;
  subtitle: string;
  animation: AnimationId;
  durationSec: number;
  emojiName: string;
}

function LiveGalleryThumb({
  prepared,
  settings,
  animation,
  durationSec,
  theme,
  size,
}: {
  prepared: PreparedSource;
  settings: EditorSettings;
  animation: AnimationId;
  durationSec: number;
  theme: PreviewTheme;
  size: 128 | 32;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const meta = getAnimationMeta(animation);

  useEffect(() => {
    const paint = (progress: number) => {
      const target = canvasRef.current;
      if (!target) return;
      const itemSettings: EditorSettings = {
        ...settings,
        animation,
        durationSec,
        // Use fast 1x supersampling for simultaneous 16-card gallery thumbnails
        supersample: false,
      };
      const frame = renderEmojiFrame(prepared, itemSettings, progress, {
        outputSize: 128,
        forGif: false,
      });
      const ctx = target.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, size, size);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(frame, 0, 0, size, size);
    };

    if (!meta.isAnimated) {
      paint(0);
      return;
    }

    let rafId = 0;
    const start = performance.now();
    let lastDraw = 0;

    const tick = (now: number) => {
      // ~24fps per card keeps all 16 cards smooth and CPU-friendly
      if (now - lastDraw >= 42) {
        lastDraw = now;
        const durMs = Math.max(160, durationSec * 1000);
        const p = ((now - start) % durMs) / durMs;
        paint(p);
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [prepared, settings, animation, durationSec, meta.isAnimated, size]);

  const bgClass =
    theme === 'dark'
      ? 'bg-[#1A1D21] border-slate-700'
      : theme === 'checker'
        ? 'checker-bg-sm border-slate-300'
        : 'bg-white border-slate-200';

  return (
    <div
      className={`flex items-center justify-center rounded-xl border ${bgClass}`}
      style={{ width: size + 12, height: size + 12 }}
    >
      <canvas
        ref={canvasRef}
        width={size}
        height={size}
        style={{ width: size, height: size }}
      />
    </div>
  );
}

export function CompareGallery({
  mode,
  media,
  prepared,
  settings,
  previewTheme,
  onChangeTheme,
  onPickSpeed,
  onPickAnimation,
}: CompareGalleryProps) {
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [zipBusy, setZipBusy] = useState(false);

  const items: GalleryItem[] = useMemo(() => {
    const base = media.baseName || 'emoji';
    if (mode === 'speed-compare') {
      const targetAnim: AnimationId =
        settings.animation === 'static' || settings.animation === 'original'
          ? 'spin'
          : settings.animation;
      return SPEED_PRESETS.map((sp) => ({
        key: `speed-${sp.id}`,
        title: `${sp.label} (${sp.tag}/周)`,
        subtitle: getAnimationMeta(targetAnim).label,
        animation: targetAnim,
        durationSec: sp.durationSec,
        emojiName: `${base}_${targetAnim}_${sp.tag.replace('秒', 's')}`,
      }));
    }

    return ANIMATION_PRESETS.filter((p) => p.id !== 'original').map((p) => ({
      key: `anim-${p.id}`,
      title: p.label,
      subtitle: p.shortDesc,
      animation: p.id,
      durationSec: p.id === 'spin' ? settings.durationSec : p.defaultDurationSec,
      emojiName: suggestEmojiName(base, p.id, settings.direction),
    }));
  }, [mode, media.baseName, settings.animation, settings.durationSec, settings.direction]);

  useEffect(() => {
    setSelectedKeys(items.slice(0, 6).map((i) => i.key));
  }, [items]);

  const toggleKey = (key: string) => {
    setSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  };

  const downloadSingle = async (item: GalleryItem) => {
    setBusyKey(item.key);
    try {
      const itemSettings: EditorSettings = {
        ...settings,
        animation: item.animation,
        durationSec: item.durationSec,
        emojiName: item.emojiName,
      };
      if (item.animation === 'static') {
        const res = await exportStaticPng(prepared, itemSettings);
        triggerDownload(res.url, res.fileName);
        setTimeout(() => URL.revokeObjectURL(res.url), 1000);
      } else {
        const res = exportAnimatedGif(prepared, itemSettings);
        triggerDownload(res.url, res.fileName);
        setTimeout(() => URL.revokeObjectURL(res.url), 1000);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const downloadSelectedZip = async () => {
    const chosen = items.filter((i) => selectedKeys.includes(i.key));
    if (chosen.length === 0) return;
    setZipBusy(true);
    try {
      const entries: { fileName: string; bytes: Uint8Array }[] = [];
      for (const item of chosen) {
        const itemSettings: EditorSettings = {
          ...settings,
          animation: item.animation,
          durationSec: item.durationSec,
          emojiName: item.emojiName,
        };
        if (item.animation === 'static') {
          const res = await exportStaticPng(prepared, itemSettings);
          URL.revokeObjectURL(res.url);
          entries.push({ fileName: res.fileName, bytes: res.bytes });
        } else {
          const res = exportAnimatedGif(prepared, itemSettings);
          URL.revokeObjectURL(res.url);
          entries.push({ fileName: res.fileName, bytes: res.bytes });
        }
      }
      const zipBlob = createZipBlob(entries);
      triggerDownload(
        zipBlob,
        `${media.baseName || 'emoji'}_${
          mode === 'speed-compare' ? 'speeds' : 'animations'
        }.zip`,
      );
    } finally {
      setZipBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            {mode === 'speed-compare'
              ? '回転・アニメーション速度 6段階比較'
              : '全アニメーション一覧プレビュー'}
          </h2>
          <p className="text-xs text-slate-500">
            {mode === 'speed-compare'
              ? '3.00秒（超ゆったり）〜 0.24秒（超高速）まで、128×128 と Slack実寸 32×32 を並べて比較できます。'
              : 'アップロードした画像で全アニメーションを同時に確認できます。お気に入りを選んでZIPでまとめて保存も可能です。'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-xl bg-slate-100 p-1">
            {(
              [
                { id: 'light', label: 'ライト' },
                { id: 'dark', label: 'ダーク' },
                { id: 'checker', label: '透過' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onChangeTheme(t.id)}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                  previewTheme === t.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() =>
              setSelectedKeys(
                selectedKeys.length === items.length ? [] : items.map((i) => i.key),
              )
            }
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            {selectedKeys.length === items.length ? '全解除' : '全選択'}
          </button>

          <button
            type="button"
            onClick={downloadSelectedZip}
            disabled={selectedKeys.length === 0 || zipBusy}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-50"
          >
            <Package className="h-3.5 w-3.5" />
            {zipBusy
              ? 'ZIP生成中...'
              : `選択中 (${selectedKeys.length}) をZIP保存`}
          </button>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {items.map((item) => {
          const checked = selectedKeys.includes(item.key);
          const isCurrent =
            mode === 'speed-compare'
              ? Math.abs(settings.durationSec - item.durationSec) < 0.015
              : settings.animation === item.animation;

          return (
            <div
              key={item.key}
              className={`flex flex-col justify-between rounded-2xl border bg-white p-4 shadow-xs transition ${
                isCurrent ? 'border-indigo-500 ring-1 ring-indigo-500' : 'border-slate-200'
              }`}
            >
              <div>
                <div className="mb-3 flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-slate-900">
                      {item.title}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {item.subtitle}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleKey(item.key)}
                    aria-label={`${item.title} をZIP対象に選択`}
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border transition ${
                      checked
                        ? 'border-indigo-600 bg-indigo-600 text-white'
                        : 'border-slate-300 bg-white text-transparent'
                    }`}
                  >
                    <Check className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="flex items-end justify-center gap-3 py-2">
                  <div className="flex flex-col items-center gap-1">
                    <LiveGalleryThumb
                      prepared={prepared}
                      settings={settings}
                      animation={item.animation}
                      durationSec={item.durationSec}
                      theme={previewTheme === 'split' ? 'light' : previewTheme}
                      size={128}
                    />
                    <span className="text-[10px] text-slate-400">128×128</span>
                  </div>
                  <div className="flex flex-col items-center gap-1">
                    <LiveGalleryThumb
                      prepared={prepared}
                      settings={settings}
                      animation={item.animation}
                      durationSec={item.durationSec}
                      theme={previewTheme === 'split' ? 'light' : previewTheme}
                      size={32}
                    />
                    <span className="text-[10px] text-slate-400">32px</span>
                  </div>
                </div>
              </div>

              <div className="mt-3 flex gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={() =>
                    mode === 'speed-compare'
                      ? onPickSpeed(item.durationSec)
                      : onPickAnimation(item.animation)
                  }
                  className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  <Sliders className="h-3.5 w-3.5" />
                  {mode === 'speed-compare' ? 'この速度で編集' : '編集画面へ'}
                </button>
                <button
                  type="button"
                  onClick={() => downloadSingle(item)}
                  disabled={busyKey === item.key}
                  className="inline-flex items-center justify-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  {item.animation === 'static' ? 'PNG' : 'GIF'}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

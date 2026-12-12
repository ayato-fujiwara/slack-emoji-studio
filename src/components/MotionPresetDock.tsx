import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ANIMATION_CATEGORIES,
  ANIMATION_PRESETS,
} from '../lib/animations/registry';
import {
  drawMotionTileFrame,
  prepareThumbnailSprite,
} from '../lib/animations/thumbnailPreview';
import type { PreparedSource } from '../lib/processing/preprocess';
import type {
  AnimationCategory,
  AnimationId,
  EditorSettings,
  LoadedMedia,
  PreviewTheme,
} from '../types/emoji';

interface MotionPresetDockProps {
  media: LoadedMedia;
  prepared: PreparedSource;
  settings: EditorSettings;
  previewTheme: PreviewTheme;
  hasCustomDuration: boolean;
  onSelectAnimation: (id: AnimationId) => void;
}

const TILE_SIZE = 72;

export function MotionPresetDock({
  media,
  prepared,
  settings,
  previewTheme,
  hasCustomDuration,
  onSelectAnimation,
}: MotionPresetDockProps) {
  const [categoryFilter, setCategoryFilter] = useState<'all' | AnimationCategory>(
    'all',
  );
  const canvasMapRef = useRef<Map<AnimationId, HTMLCanvasElement>>(new Map());

  const sprite = useMemo(() => prepareThumbnailSprite(prepared, 112), [prepared]);

  const hasOriginalGif =
    media.format === 'gif' && Boolean(media.frames && media.frames.length > 1);

  const visiblePresets = useMemo(() => {
    const base = ANIMATION_PRESETS.filter((p) =>
      p.id === 'original' ? hasOriginalGif : true,
    );
    if (categoryFilter === 'all') return base;
    return base.filter((p) => p.category === categoryFilter);
  }, [categoryFilter, hasOriginalGif]);

  // Single shared rAF loop driving all visible live visual preset tiles
  useEffect(() => {
    let rafId = 0;
    const start = performance.now();
    let lastPaint = 0;

    const renderAll = (now: number) => {
      if (now - lastPaint >= 33) {
        lastPaint = now;
        for (const preset of visiblePresets) {
          const canvas = canvasMapRef.current.get(preset.id);
          if (!canvas) continue;
          const ctx = canvas.getContext('2d');
          if (!ctx) continue;

          const durSec =
            preset.id === settings.animation || hasCustomDuration
              ? settings.durationSec
              : preset.defaultDurationSec;
          const durMs = Math.max(180, durSec * 1000);
          const progress = preset.isAnimated ? ((now - start) % durMs) / durMs : 0;

          drawMotionTileFrame(ctx, TILE_SIZE, sprite, preset.id, progress, {
            ...settings,
            scale: Math.min(1, settings.scale),
            offsetX: 0,
            offsetY: 0,
          });
        }
      }
      rafId = requestAnimationFrame(renderAll);
    };

    // Draw initial frame immediately before rAF ticks
    renderAll(performance.now() + 50);
    return () => cancelAnimationFrame(rafId);
  }, [sprite, visiblePresets, settings, hasCustomDuration]);

  const tileStageClass =
    previewTheme === 'light'
      ? 'bg-[#FFFFFF]'
      : previewTheme === 'checker'
        ? 'checker-dark'
        : 'bg-[#1A1D21]';

  return (
    <aside
      data-tour="motion-dock"
      className="flex w-full shrink-0 flex-col border-b border-[#26292E] bg-[#141619] lg:w-[268px] xl:w-[272px] lg:border-r lg:border-b-0"
    >
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-[#26292E] px-2.5">
        <span className="text-[10px] font-bold tracking-[0.08em] text-[#9CA3AF] uppercase">
          モーション一覧
        </span>
        <span className="font-mono text-[10px] tabular-nums text-[#6B7280]">
          {visiblePresets.length}
        </span>
      </div>

      {/* Category Filter Strip */}
      <div className="flex flex-wrap gap-0.5 border-b border-[#26292E] px-1.5 py-1.5">
        <button
          type="button"
          onClick={() => setCategoryFilter('all')}
          className={`whitespace-nowrap rounded-[2px] px-1 py-0.5 text-[9.5px] font-medium tracking-[-0.02em] transition ${
            categoryFilter === 'all'
              ? 'bg-[#2563EB] text-white'
              : 'text-[#9CA3AF] hover:bg-[#1E2128] hover:text-[#E5E7EB]'
          }`}
        >
          すべて
        </button>
        {ANIMATION_CATEGORIES.filter((c) => c.id !== 'static').map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => setCategoryFilter(cat.id)}
            className={`whitespace-nowrap rounded-[2px] px-1 py-0.5 text-[9.5px] font-medium tracking-[-0.02em] transition ${
              categoryFilter === cat.id
                ? 'bg-[#2563EB] text-white'
                : 'text-[#9CA3AF] hover:bg-[#1E2128] hover:text-[#E5E7EB]'
            }`}
          >
            {cat.label}
          </button>
        ))}
      </div>

      {/* Live Visual Motion Tiles */}
      <div className="grid max-h-[230px] grid-cols-4 gap-1.5 overflow-y-auto p-2 sm:grid-cols-6 lg:max-h-none lg:flex-1 lg:grid-cols-3 lg:content-start">
        {visiblePresets.map((preset) => {
          const active = settings.animation === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => onSelectAnimation(preset.id)}
              title={preset.shortDesc}
              className={`group flex flex-col overflow-hidden rounded-[2px] border text-left transition ${
                active
                  ? 'border-[#3B82F6] bg-[#131E33] ring-1 ring-[#3B82F6]/40'
                  : 'border-[#26292E] bg-[#0D0E10] hover:border-[#3D424D]'
              }`}
            >
              <div
                className={`flex aspect-square w-full items-center justify-center p-1 ${tileStageClass}`}
              >
                <canvas
                  ref={(el) => {
                    if (el) canvasMapRef.current.set(preset.id, el);
                    else canvasMapRef.current.delete(preset.id);
                  }}
                  width={TILE_SIZE}
                  height={TILE_SIZE}
                  className="h-full w-full object-contain"
                />
              </div>
              <div
                className={`flex h-5 items-center justify-between border-t px-1.5 text-[10px] font-medium ${
                  active
                    ? 'border-[#3B82F6]/50 bg-[#1B2B47] text-white'
                    : 'border-[#22252B] bg-[#141619] text-[#D1D5DB] group-hover:text-white'
                }`}
              >
                <span className="truncate">{preset.label}</span>
              </div>
            </button>
          );
        })}
      </div>
    </aside>
  );
}

import {
  ANIMATION_CATEGORIES,
  ANIMATION_PRESETS,
} from '../lib/animations/registry';
import type { AnimationId, LoadedMedia } from '../types/emoji';

interface AnimationPickerProps {
  media: LoadedMedia;
  selected: AnimationId;
  onSelect: (id: AnimationId) => void;
}

export function AnimationPicker({
  media,
  selected,
  onSelect,
}: AnimationPickerProps) {
  const hasOriginalGif =
    media.format === 'gif' && media.frames && media.frames.length > 1;

  return (
    <div className="space-y-4">
      {hasOriginalGif && (
        <div>
          <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
            読み込み済みGIF
          </div>
          <button
            type="button"
            onClick={() => onSelect('original')}
            className={`w-full rounded-xl border px-3 py-2 text-left transition ${
              selected === 'original'
                ? 'border-indigo-600 bg-indigo-50 text-indigo-900 ring-1 ring-indigo-600'
                : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
            }`}
          >
            <div className="text-xs font-bold">
              元GIFアニメをそのまま最適化 ({media.frames?.length}f)
            </div>
            <div className="text-[11px] text-slate-500">
              128×128・128KB未満にリサイズ＆最適化します
            </div>
          </button>
        </div>
      )}

      {ANIMATION_CATEGORIES.map((cat) => {
        const items = ANIMATION_PRESETS.filter((p) => p.category === cat.id);
        return (
          <div key={cat.id}>
            <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
              {cat.label}
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {items.map((preset) => {
                const active = selected === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => onSelect(preset.id)}
                    className={`rounded-xl border px-2.5 py-2 text-left transition ${
                      active
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-950 ring-1 ring-indigo-600'
                        : 'border-slate-200 bg-white text-slate-800 hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <div className="text-xs font-bold leading-tight">
                      {preset.label}
                    </div>
                    <div className="mt-0.5 line-clamp-1 text-[10px] text-slate-500">
                      {preset.shortDesc}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

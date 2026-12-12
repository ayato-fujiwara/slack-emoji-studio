import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Crop,
  Eye,
  EyeOff,
  FlipHorizontal,
  FlipVertical,
  Paintbrush,
  Pipette,
  RotateCcw,
  Scissors,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AiCutoutStatus } from '../hooks/useEmojiStudio';
import {
  getAnimationMeta,
  normalizeSlackShortcode,
  SPEED_PRESETS,
} from '../lib/animations/registry';
import { MAX_OFFSET_PX } from '../lib/previewPosition';
import type {
  CutoutMaskData,
  EditorSettings,
  GifExportResult,
  LoadedMedia,
} from '../types/emoji';

interface InspectorDockProps {
  media: LoadedMedia;
  settings: EditorSettings;
  autoEmojiName: string;
  isCustomEmojiName: boolean;
  gifResult: GifExportResult | null;
  eyedropperActive: boolean;
  maskEditMode: boolean;
  cutoutMask: CutoutMaskData | null;
  aiCutoutStatus: AiCutoutStatus;
  onChangeEmojiName: (value: string) => void;
  onResetEmojiName: () => void;
  onOpenCropEditor: () => void;
  onClearCrop: () => void;
  onToggleEyedropper: (active: boolean) => void;
  onRunAutoCutout: () => void;
  onToggleMaskEdit: () => void;
  onClearCutoutMask: () => void;
  onUpdateSettings: (patch: Partial<EditorSettings>) => void;
  onTogglePsdLayer: (layerId: string) => void;
  onHideLikelyPsdBackground: () => void;
  onSelectPdfPage: (pageIndex: number) => void;
}

function NumberField({
  label,
  value,
  min,
  max,
  step = 1,
  decimals = 0,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  decimals?: number;
  onChange: (val: number) => void;
}) {
  // Keep intermediate input such as "-" and "0." intact while typing.
  const [draft, setDraft] = useState<string | null>(null);
  const apply = (next: number) => {
    if (!Number.isFinite(next)) return;
    const rounded = Number(next.toFixed(decimals));
    const bounded = Math.max(min, Math.min(max, rounded));
    if (bounded !== value) onChange(bounded);
  };
  return (
    <input
      type="number"
      aria-label={label}
      min={min}
      max={max}
      step={step}
      value={draft ?? Number(value.toFixed(decimals))}
      onChange={(e) => {
        const { value: text, valueAsNumber } = e.currentTarget;
        setDraft(text);
        if (valueAsNumber >= min && valueAsNumber <= max) apply(valueAsNumber);
      }}
      onBlur={(e) => {
        if (draft !== null) apply(e.currentTarget.valueAsNumber);
        setDraft(null);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur();
      }}
      className="w-full min-w-0 bg-transparent text-right text-[#E5E7EB] [appearance:textfield] focus-visible:outline-2 focus-visible:outline-[#60A5FA] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
    />
  );
}

function PropSlider({
  label,
  min,
  max,
  step,
  value,
  unit = '',
  decimals = 0,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  unit?: string;
  decimals?: number;
  onChange: (val: number) => void;
}) {
  return (
    <div className="grid grid-cols-[78px_1fr_56px] items-center gap-2">
      <span className="truncate text-[11px] text-[#9CA3AF]">{label}</span>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="studio-slider w-full"
      />
      <div className="flex h-6 items-center rounded-[2px] border border-[#2A2E37] bg-[#0D0E10] px-1.5 font-mono text-[10px] tabular-nums text-[#E5E7EB]">
        <NumberField
          label={`${label} 数値入力`}
          min={min}
          max={max}
          step={step}
          decimals={decimals}
          value={value}
          onChange={onChange}
        />
        {unit && <span className="ml-0.5 shrink-0 text-[#9CA3AF]">{unit}</span>}
      </div>
    </div>
  );
}

export function InspectorDock({
  media,
  settings,
  autoEmojiName,
  isCustomEmojiName,
  gifResult,
  eyedropperActive,
  maskEditMode,
  cutoutMask,
  aiCutoutStatus,
  onChangeEmojiName,
  onResetEmojiName,
  onOpenCropEditor,
  onClearCrop,
  onToggleEyedropper,
  onRunAutoCutout,
  onToggleMaskEdit,
  onClearCutoutMask,
  onUpdateSettings,
  onTogglePsdLayer,
  onHideLikelyPsdBackground,
  onSelectPdfPage,
}: InspectorDockProps) {
  const [colorOpen, setColorOpen] = useState(false);
  const [encodingOpen, setEncodingOpen] = useState(false);
  const [copiedName, setCopiedName] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyShortcode = async () => {
    const code = normalizeSlackShortcode(settings.emojiName || autoEmojiName);
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
        ok = true;
      }
    } catch {
      /* fallback below */
    }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = code;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopiedName(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => setCopiedName(false), 1800);
    }
  };

  const meta = getAnimationMeta(settings.animation);

  return (
    <aside
      data-tour="inspector-dock"
      className="flex w-full shrink-0 flex-col overflow-y-auto border-t border-[#26292E] bg-[#141619] text-[11px] lg:w-[288px] lg:border-t-0 lg:border-l 2xl:w-[304px]"
    >
      {/* Mobile-only Emoji Name Editor (TopBar hides shortcode field below sm) */}
      <section className="space-y-1.5 border-b border-[#26292E] p-3 sm:hidden">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-bold tracking-[0.08em] text-[#9CA3AF] uppercase">
            絵文字名 (ショートコード)
          </span>
          {isCustomEmojiName && (
            <button
              type="button"
              onClick={onResetEmojiName}
              className="inline-flex items-center gap-1 text-[10px] font-medium text-[#60A5FA]"
            >
              <RotateCcw className="h-3 w-3" />
              自動命名に戻す
            </button>
          )}
        </div>
        <div
          className={`flex h-7 items-center rounded-[2px] border bg-[#0D0E10] px-2 font-mono text-[11px] focus-within:ring-2 focus-within:ring-[#60A5FA] ${
            isCustomEmojiName ? 'border-[#3B82F6]/70' : 'border-[#2A2E37]'
          }`}
        >
          <span className="text-[#9CA3AF]">:</span>
          <input
            type="text"
            aria-label="Slack絵文字名 (モバイル)"
            value={settings.emojiName}
            placeholder={autoEmojiName}
            onChange={(e) => onChangeEmojiName(e.target.value)}
            onBlur={() => {
              if (!settings.emojiName.trim()) {
                onResetEmojiName();
              }
            }}
            className="w-full bg-transparent px-1 font-mono text-[11px] font-medium text-[#F3F4F6] placeholder-[#4B5563] focus:outline-none"
          />
          <span className="text-[#9CA3AF]">:</span>
          <button
            type="button"
            onClick={handleCopyShortcode}
            title="Slack登録用の絵文字名をコピー（:なし）"
            aria-label="絵文字名をコピー"
            className={`ml-1 inline-flex h-4 w-4 items-center justify-center rounded-[2px] transition ${
              copiedName
                ? 'text-[#10B981]'
                : 'text-[#9CA3AF] hover:bg-[#1E2532] hover:text-white'
            }`}
          >
            {copiedName ? (
              <Check className="h-3 w-3" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
          </button>
        </div>
      </section>

      {/* Format-specific Source Controls (.ai/.pdf pages, .psd layers, .gif frame) */}
      {media.pageCount && media.pageCount > 1 && (
        <section className="space-y-2 border-b border-[#26292E] p-3">
          <span className="text-[10px] font-bold tracking-[0.08em] text-[#9CA3AF] uppercase">
            アートボード ({media.pageCount})
          </span>
          <div className="flex flex-wrap gap-1">
            {Array.from({ length: media.pageCount }, (_, i) => (
              <button
                key={i}
                type="button"
                onClick={() => onSelectPdfPage(i)}
                aria-pressed={(media.currentPage ?? 0) === i}
                className={`h-6 rounded-[2px] border px-2 font-mono text-[10px] ${
                  (media.currentPage ?? 0) === i
                    ? 'border-[#3B82F6] bg-[#2563EB] text-white'
                    : 'border-[#2A2E37] bg-[#0D0E10] text-[#9CA3AF]'
                }`}
              >
                P.{i + 1}
              </button>
            ))}
          </div>
        </section>
      )}

      {media.format === 'psd' && media.psdLayers && media.psdLayers.length > 0 && (
        <section className="space-y-2 border-b border-[#26292E] p-3">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold tracking-[0.08em] text-[#9CA3AF] uppercase">
              PSDレイヤー ({media.psdLayers.length})
            </span>
            {media.psdLayers.some((l) => l.isLikelyBackground && l.visible) && (
              <button
                type="button"
                onClick={onHideLikelyPsdBackground}
                className="rounded-[2px] bg-[#2563EB] px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-[#3B82F6]"
              >
                背景を隠す
              </button>
            )}
          </div>
          <div className="max-h-28 space-y-1 overflow-y-auto">
            {[...media.psdLayers].reverse().map((layer) => (
              <button
                key={layer.id}
                type="button"
                onClick={() => onTogglePsdLayer(layer.id)}
                aria-pressed={layer.visible}
                className="flex h-6 w-full items-center justify-between rounded-[2px] border border-[#26292E] bg-[#0D0E10] px-2 text-left text-[11px] hover:border-[#3D424D]"
              >
                <span className="truncate text-[#D1D5DB]">{layer.name}</span>
                {layer.visible ? (
                  <Eye className="h-3 w-3 shrink-0 text-[#60A5FA]" />
                ) : (
                  <EyeOff className="h-3 w-3 shrink-0 text-[#9CA3AF]" />
                )}
              </button>
            ))}
          </div>
        </section>
      )}

      {media.format === 'gif' && media.frames && media.frames.length > 1 && (
        <section className="space-y-2 border-b border-[#26292E] p-3">
          <span className="text-[10px] font-bold tracking-[0.08em] text-[#9CA3AF] uppercase">
            切り出し元フレーム
          </span>
          <PropSlider
            label="フレーム"
            min={0}
            max={media.frames.length - 1}
            step={1}
            value={settings.selectedGifFrameIndex}
            onChange={(val) =>
              onUpdateSettings({ selectedGifFrameIndex: Math.round(val) })
            }
          />
        </section>
      )}

      {/* Section 1: MOTION */}
      {meta.isAnimated && settings.animation !== 'original' && (
        <section className="space-y-2.5 border-b border-[#26292E] p-3">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold tracking-[0.08em] text-[#9CA3AF] uppercase">
              モーション · {meta.label}
            </span>
            <span className="font-mono text-[10px] tabular-nums text-[#60A5FA]">
              {settings.durationSec.toFixed(2)}s/周
            </span>
          </div>

          <PropSlider
            label="周期 (秒)"
            min={0.2}
            max={4.0}
            step={0.02}
            value={settings.durationSec}
            unit="s"
            decimals={2}
            onChange={(val) => onUpdateSettings({ durationSec: val })}
          />

          <div className="grid grid-cols-6 gap-1">
            {SPEED_PRESETS.map((sp) => {
              const active = Math.abs(settings.durationSec - sp.durationSec) < 0.015;
              return (
                <button
                  key={sp.id}
                  type="button"
                  title={`${sp.label} (${sp.tag})`}
                  onClick={() => onUpdateSettings({ durationSec: sp.durationSec })}
                  aria-pressed={active}
                  className={`h-6 rounded-[2px] border font-mono text-[10px] tabular-nums transition ${
                    active
                      ? 'border-[#3B82F6] bg-[#2563EB] text-white'
                      : 'border-[#2A2E37] bg-[#0D0E10] text-[#9CA3AF] hover:border-[#3D424D] hover:text-white'
                  }`}
                >
                  {sp.durationSec.toFixed(sp.durationSec < 1 ? 2 : 1)}
                </button>
              );
            })}
          </div>

          {meta.supportsDirection && (
            <div className="grid grid-cols-[84px_1fr] items-center gap-2">
              <span className="text-[#9CA3AF]">回転方向</span>
              <div className="grid grid-cols-2 rounded-[2px] border border-[#26292E] bg-[#0D0E10] p-0.5">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ direction: 'ccw' })}
                  aria-pressed={settings.direction === 'ccw'}
                  className={`h-5 rounded-[2px] text-[10px] font-medium ${
                    settings.direction === 'ccw'
                      ? 'bg-[#2563EB] text-white'
                      : 'text-[#9CA3AF] hover:text-white'
                  }`}
                >
                  ↺ 反時計
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ direction: 'cw' })}
                  aria-pressed={settings.direction === 'cw'}
                  className={`h-5 rounded-[2px] text-[10px] font-medium ${
                    settings.direction === 'cw'
                      ? 'bg-[#2563EB] text-white'
                      : 'text-[#9CA3AF] hover:text-white'
                  }`}
                >
                  ↻ 時計
                </button>
              </div>
            </div>
          )}

          {meta.supportsIntensity && (
            <PropSlider
              label="動きの強さ"
              min={20}
              max={180}
              step={5}
              value={settings.intensity}
              unit="%"
              onChange={(val) => onUpdateSettings({ intensity: val })}
            />
          )}

          {settings.animation === 'spin' && (
            <div className="grid grid-cols-[84px_1fr] items-center gap-2">
              <span className="text-[#9CA3AF]">補間</span>
              <div className="grid grid-cols-2 rounded-[2px] border border-[#26292E] bg-[#0D0E10] p-0.5">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ easing: 'linear' })}
                  aria-pressed={settings.easing === 'linear'}
                  className={`h-5 rounded-[2px] text-[10px] font-medium ${
                    settings.easing === 'linear'
                      ? 'bg-[#23272F] text-white'
                      : 'text-[#9CA3AF]'
                  }`}
                >
                  一定速度
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ easing: 'ease-in-out' })}
                  aria-pressed={settings.easing === 'ease-in-out'}
                  className={`h-5 rounded-[2px] text-[10px] font-medium ${
                    settings.easing === 'ease-in-out'
                      ? 'bg-[#23272F] text-white'
                      : 'text-[#9CA3AF]'
                  }`}
                >
                  イーズ
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Section 2: AI SUBJECT CUTOUT & MATTE / STROKE */}
      <section className="space-y-2.5 border-b border-[#26292E] p-3">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-bold tracking-[0.08em] text-[#9CA3AF] uppercase">
            背景切り抜き・フチドリ
          </span>
          {cutoutMask && (
            <button
              type="button"
              onClick={onClearCutoutMask}
              className="inline-flex items-center gap-1 text-[10px] font-medium text-[#F87171] hover:text-[#FCA5A5]"
            >
              <Trash2 className="h-3 w-3" />
              解除
            </button>
          )}
        </div>

        {/* AI Auto Subject Cutout */}
        <div className="space-y-2 border border-[#26292E] bg-[#0D0E10] p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="whitespace-nowrap text-[10px] font-semibold text-[#D1D5DB]">
              AI被写体切り抜き（写真向け）
            </span>
            <div className="flex shrink-0 rounded-[2px] border border-[#26292E] bg-[#141619] p-0.5">
              <button
                type="button"
                onClick={() => onUpdateSettings({ cutoutModel: 'isnet_quint8' })}
                aria-pressed={settings.cutoutModel === 'isnet_quint8'}
                className={`h-6 whitespace-nowrap rounded-[2px] px-1.5 text-[10px] font-medium ${
                  settings.cutoutModel === 'isnet_quint8'
                    ? 'bg-[#23272F] text-white'
                    : 'text-[#9CA3AF]'
                }`}
              >
                高速
              </button>
              <button
                type="button"
                onClick={() => onUpdateSettings({ cutoutModel: 'isnet_fp16' })}
                aria-pressed={settings.cutoutModel === 'isnet_fp16'}
                className={`h-6 whitespace-nowrap rounded-[2px] px-1.5 text-[10px] font-medium ${
                  settings.cutoutModel === 'isnet_fp16'
                    ? 'bg-[#23272F] text-white'
                    : 'text-[#9CA3AF]'
                }`}
              >
                高精度
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={onRunAutoCutout}
            disabled={aiCutoutStatus.running}
            className="inline-flex h-7 w-full items-center justify-center gap-1.5 rounded-[2px] bg-[#2563EB] px-3 text-[11px] font-semibold text-white transition hover:bg-[#3B82F6] disabled:opacity-50"
          >
            <Scissors className="h-3.5 w-3.5" />
            {aiCutoutStatus.running
              ? aiCutoutStatus.label
              : cutoutMask?.aiAlpha
                ? 'AI切り抜きを再実行'
                : 'AIで背景を自動切り抜き'}
          </button>

          {aiCutoutStatus.running && (
            <div
              role="progressbar"
              aria-label="AI切り抜き"
              aria-valuenow={aiCutoutStatus.pct}
              aria-valuetext={aiCutoutStatus.label}
              className="h-1 w-full bg-[#1E2128]"
            >
              <div
                className="h-full bg-[#3B82F6] transition-all duration-150"
                style={{ width: `${Math.max(6, aiCutoutStatus.pct)}%` }}
              />
            </div>
          )}

          {aiCutoutStatus.error && (
            <div role="alert" className="break-words border border-[#7F1D1D] bg-[#2A1215] px-2 py-1.5 text-[11px] text-[#FCA5A5]">
              {aiCutoutStatus.error}
            </div>
          )}

          <button
            type="button"
            onClick={onToggleMaskEdit}
            className={`inline-flex h-7 w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-[2px] border px-2 text-[10px] font-medium transition ${
              maskEditMode
                ? 'border-[#3B82F6] bg-[#1B2B47] text-white'
                : 'border-[#2D313A] bg-[#1C1F24] text-[#E5E7EB] hover:bg-[#23272E]'
            }`}
          >
            <Paintbrush className="h-3.5 w-3.5 shrink-0" />
            {maskEditMode
              ? '切り抜き編集を終了'
              : '切り抜き編集（マグネット・ブラシ）'}
          </button>

          {cutoutMask && (
            <div className="space-y-2 border-t border-[#22252B] pt-2">
              <label className="flex cursor-pointer items-center gap-2 text-[#D1D5DB]">
                <input
                  type="checkbox"
                  checked={settings.cutoutEnabled}
                  onChange={(e) =>
                    onUpdateSettings({ cutoutEnabled: e.target.checked })
                  }
                  className="accent-[#2563EB]"
                />
                <span>切り抜きマスクを適用</span>
              </label>

              {cutoutMask.aiAlpha && (
                <PropSlider
                  label="切り抜き強度"
                  min={5}
                  max={95}
                  step={1}
                  value={settings.cutoutThreshold}
                  unit="%"
                  onChange={(val) => onUpdateSettings({ cutoutThreshold: val })}
                />
              )}

              <PropSlider
                label="境界シフト"
                min={-10}
                max={10}
                step={1}
                value={settings.cutoutExpandPx}
                unit="px"
                onChange={(val) => onUpdateSettings({ cutoutExpandPx: val })}
              />

              <PropSlider
                label="境界ぼかし"
                min={0}
                max={6}
                step={1}
                value={settings.cutoutFeatherPx}
                unit="px"
                onChange={(val) => onUpdateSettings({ cutoutFeatherPx: val })}
              />
            </div>
          )}
        </div>

        {/* Flat Color Background Removal */}
        <div className="grid grid-cols-[84px_1fr] items-center gap-2">
          <span className="text-[#9CA3AF]">単色透過</span>
          <div className="grid grid-cols-3 rounded-[2px] border border-[#26292E] bg-[#0D0E10] p-0.5">
            {(
              [
                { id: 'none', label: 'オフ', title: '単色透過オフ' },
                {
                  id: 'flood-corners',
                  label: '外周',
                  title: '四隅とつながる背景色のみ透過し被写体内部は残す',
                },
                {
                  id: 'color-key',
                  label: '色指定',
                  title: '画像全体から指定色に近い部分をすべて透過',
                },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                title={m.title}
                onClick={() => onUpdateSettings({ bgRemoveMode: m.id })}
                aria-pressed={settings.bgRemoveMode === m.id}
                className={`h-5 rounded-[2px] text-[10px] font-medium ${
                  settings.bgRemoveMode === m.id
                    ? 'bg-[#2563EB] text-white'
                    : 'text-[#9CA3AF] hover:text-white'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        {settings.bgRemoveMode !== 'none' && (
          <div className="space-y-2 pt-0.5">
            <div className="grid grid-cols-[84px_1fr] items-center gap-2">
              <span className="text-[#9CA3AF]">対象色</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="color"
                  aria-label="単色透過の対象色"
                  value={settings.bgColorHex}
                  onChange={(e) =>
                    onUpdateSettings({ bgColorHex: e.target.value })
                  }
                  className="h-6 w-8 cursor-pointer rounded-[2px] border border-[#2A2E37] bg-[#0D0E10]"
                />
                <span className="font-mono text-[10px] text-[#D1D5DB]">
                  {settings.bgColorHex.toUpperCase()}
                </span>
                <button
                  type="button"
                  onClick={() => onToggleEyedropper(!eyedropperActive)}
                  aria-pressed={eyedropperActive}
                  className={`ml-auto inline-flex h-6 items-center gap-1 rounded-[2px] border px-2 text-[10px] font-medium ${
                    eyedropperActive
                      ? 'border-[#3B82F6] bg-[#2563EB] text-white'
                      : 'border-[#2A2E37] bg-[#0D0E10] text-[#D1D5DB] hover:border-[#3D424D]'
                  }`}
                >
                  <Pipette className="h-3 w-3" />
                  抽出
                </button>
              </div>
            </div>

            <PropSlider
              label="許容値"
              min={1}
              max={60}
              step={1}
              value={settings.bgTolerance}
              unit="%"
              onChange={(val) => onUpdateSettings({ bgTolerance: val })}
            />

            <label className="flex cursor-pointer items-center gap-2 text-[#D1D5DB]">
              <input
                type="checkbox"
                checked={settings.bgEdgeCleanup}
                onChange={(e) =>
                  onUpdateSettings({ bgEdgeCleanup: e.target.checked })
                }
                className="accent-[#2563EB]"
              />
              <span>輪郭のフチ残りを軽減</span>
            </label>
          </div>
        )}

        <div className="grid grid-cols-[84px_1fr] items-center gap-2 pt-1">
          <span
            className="text-[#9CA3AF]"
            title="白や黒のフチを付けるとダーク/ライト背景のどちらでも見やすくなります"
          >
            フチドリ
          </span>
          <div className="grid grid-cols-4 rounded-[2px] border border-[#26292E] bg-[#0D0E10] p-0.5">
            {(
              [
                { id: 'none', label: 'なし' },
                { id: 'white', label: '白' },
                { id: 'black', label: '黒' },
                { id: 'custom', label: '自由' },
              ] as const
            ).map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() => onUpdateSettings({ outlineMode: o.id })}
                aria-pressed={settings.outlineMode === o.id}
                className={`h-5 rounded-[2px] text-[10px] font-medium ${
                  settings.outlineMode === o.id
                    ? 'bg-[#23272F] text-white'
                    : 'text-[#9CA3AF] hover:text-white'
                }`}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>

        {settings.outlineMode !== 'none' && (
          <div className="space-y-2">
            {settings.outlineMode === 'custom' && (
              <div className="grid grid-cols-[84px_1fr] items-center gap-2">
                <span className="text-[#9CA3AF]">フチ色</span>
                <input
                  type="color"
                  aria-label="フチ色"
                  value={settings.outlineColor}
                  onChange={(e) =>
                    onUpdateSettings({ outlineColor: e.target.value })
                  }
                  className="h-6 w-10 cursor-pointer rounded-[2px] border border-[#2A2E37] bg-[#0D0E10]"
                />
              </div>
            )}
            <PropSlider
              label="フチの太さ"
              min={1}
              max={8}
              step={0.5}
              value={settings.outlineWidth}
              unit="px"
              decimals={1}
              onChange={(val) => onUpdateSettings({ outlineWidth: val })}
            />
          </div>
        )}
      </section>

      {/* Section 3: TRANSFORM & FIT */}
      <section className="space-y-2.5 border-b border-[#26292E] p-3">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-bold tracking-[0.08em] text-[#9CA3AF] uppercase">
            配置・トリミング
          </span>
          <button
            type="button"
            onClick={() =>
              onUpdateSettings({
                fitMode: 'auto-mec',
                autoTrim: true,
                paddingPx: 4,
                scale: 1.0,
                offsetX: 0,
                offsetY: 0,
                baseRotationDeg: 0,
                flipH: false,
                flipV: false,
              })
            }
            className="inline-flex items-center gap-1 text-[10px] font-medium text-[#60A5FA] hover:text-[#93C5FD]"
          >
            <RotateCcw className="h-3 w-3" />
            リセット
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 border border-[#26292E] bg-[#0D0E10] px-2.5 py-2">
          <div className="min-w-0">
            <div className="text-[10px] font-medium text-[#D1D5DB]">
              元画像の切り出し範囲
            </div>
            <div className="truncate font-mono text-[10px] tabular-nums text-[#9CA3AF]">
              {settings.cropRect
                ? `${settings.cropRect.width}×${settings.cropRect.height} px (X:${settings.cropRect.x} Y:${settings.cropRect.y})`
                : `画像全体 (${media.width}×${media.height} px)`}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {settings.cropRect && (
              <button
                type="button"
                onClick={onClearCrop}
                className="h-6 rounded-[2px] border border-[#2D313A] bg-[#141619] px-2 text-[10px] font-medium text-[#9CA3AF] transition hover:text-white"
              >
                解除
              </button>
            )}
            <button
              type="button"
              onClick={onOpenCropEditor}
              className="inline-flex h-6 items-center gap-1 rounded-[2px] border border-[#3B82F6]/60 bg-[#17233A] px-2 text-[10px] font-semibold text-[#93C5FD] transition hover:bg-[#1E2F4D] hover:text-white"
            >
              <Crop className="h-3 w-3" />
              範囲変更
            </button>
          </div>
        </div>

        <div className="grid grid-cols-[84px_1fr] items-center gap-2">
          <span className="text-[#9CA3AF]">フィット</span>
          <div className="grid grid-cols-2 rounded-[2px] border border-[#26292E] bg-[#0D0E10] p-0.5">
            <button
              type="button"
              title="回転しても角が枠からはみ出ないサイズに自動調整"
              onClick={() => onUpdateSettings({ fitMode: 'auto-mec' })}
              aria-pressed={settings.fitMode === 'auto-mec'}
              className={`h-5 rounded-[2px] text-[10px] font-medium ${
                settings.fitMode === 'auto-mec'
                  ? 'bg-[#23272F] text-white'
                  : 'text-[#9CA3AF]'
              }`}
            >
              見切れ防止
            </button>
            <button
              type="button"
              title="枠いっぱいに大きく表示（回転時に角が切れる場合があります）"
              onClick={() => onUpdateSettings({ fitMode: 'bbox' })}
              aria-pressed={settings.fitMode === 'bbox'}
              className={`h-5 rounded-[2px] text-[10px] font-medium ${
                settings.fitMode === 'bbox'
                  ? 'bg-[#23272F] text-white'
                  : 'text-[#9CA3AF]'
              }`}
            >
              最大サイズ
            </button>
          </div>
        </div>

        <label className="flex cursor-pointer items-center gap-2 text-[#D1D5DB]">
          <input
            type="checkbox"
            checked={settings.autoTrim}
            onChange={(e) => onUpdateSettings({ autoTrim: e.target.checked })}
            className="accent-[#2563EB]"
          />
          <span>透明余白を自動トリミング</span>
        </label>

        <PropSlider
          label="スケール"
          min={40}
          max={200}
          step={2}
          value={Math.round(settings.scale * 100)}
          unit="%"
          onChange={(val) => onUpdateSettings({ scale: val / 100 })}
        />

        <PropSlider
          label="余白"
          min={0}
          max={24}
          step={1}
          value={settings.paddingPx}
          unit="px"
          onChange={(val) => onUpdateSettings({ paddingPx: val })}
        />

        <div className="grid grid-cols-[78px_1fr_1fr] items-center gap-2">
          <span className="text-[#9CA3AF]">位置 X / Y</span>
          <div className="flex h-6 items-center rounded-[2px] border border-[#2A2E37] bg-[#0D0E10] px-1.5 font-mono text-[10px] tabular-nums">
            <span className="mr-1 text-[#9CA3AF]">X</span>
            <NumberField
              label="位置 X"
              min={-MAX_OFFSET_PX}
              max={MAX_OFFSET_PX}
              value={settings.offsetX}
              onChange={(offsetX) => onUpdateSettings({ offsetX })}
            />
          </div>
          <div className="flex h-6 items-center rounded-[2px] border border-[#2A2E37] bg-[#0D0E10] px-1.5 font-mono text-[10px] tabular-nums">
            <span className="mr-1 text-[#9CA3AF]">Y</span>
            <NumberField
              label="位置 Y"
              min={-MAX_OFFSET_PX}
              max={MAX_OFFSET_PX}
              value={settings.offsetY}
              onChange={(offsetY) => onUpdateSettings({ offsetY })}
            />
          </div>
        </div>

        <PropSlider
          label="基準角度"
          min={-180}
          max={180}
          step={5}
          value={settings.baseRotationDeg}
          unit="°"
          onChange={(val) => onUpdateSettings({ baseRotationDeg: val })}
        />

        <div className="grid grid-cols-[84px_1fr_1fr] items-center gap-2">
          <span className="text-[#9CA3AF]">反転</span>
          <button
            type="button"
            onClick={() => onUpdateSettings({ flipH: !settings.flipH })}
            aria-pressed={settings.flipH}
            className={`inline-flex h-6 items-center justify-center gap-1 rounded-[2px] border text-[10px] font-medium ${
              settings.flipH
                ? 'border-[#3B82F6] bg-[#1B2B47] text-white'
                : 'border-[#2A2E37] bg-[#0D0E10] text-[#9CA3AF] hover:text-white'
            }`}
          >
            <FlipHorizontal className="h-3 w-3" />
            左右
          </button>
          <button
            type="button"
            onClick={() => onUpdateSettings({ flipV: !settings.flipV })}
            aria-pressed={settings.flipV}
            className={`inline-flex h-6 items-center justify-center gap-1 rounded-[2px] border text-[10px] font-medium ${
              settings.flipV
                ? 'border-[#3B82F6] bg-[#1B2B47] text-white'
                : 'border-[#2A2E37] bg-[#0D0E10] text-[#9CA3AF] hover:text-white'
            }`}
          >
            <FlipVertical className="h-3 w-3" />
            上下
          </button>
        </div>
      </section>

      {/* Section 4: COLOR ADJUSTMENTS (Collapsible) */}
      <section className="border-b border-[#26292E]">
        <button
          type="button"
          onClick={() => setColorOpen((v) => !v)}
          aria-expanded={colorOpen}
          className="flex h-8 w-full items-center justify-between px-3 text-left hover:bg-[#191C21]"
        >
          <span className="flex items-center gap-1 text-[10px] font-bold tracking-[0.08em] text-[#9CA3AF] uppercase">
            {colorOpen ? (
              <ChevronDown className="h-3 w-3" />
            ) : (
              <ChevronRight className="h-3 w-3" />
            )}
            色調補正
          </span>
          {(settings.brightness !== 100 ||
            settings.contrast !== 100 ||
            settings.saturation !== 100 ||
            settings.hueShift !== 0) && (
            <span className="font-mono text-[10px] text-[#60A5FA]">調整あり</span>
          )}
        </button>

        {colorOpen && (
          <div className="space-y-2 px-3 pb-3">
            <PropSlider
              label="明度"
              min={50}
              max={160}
              step={5}
              value={settings.brightness}
              unit="%"
              onChange={(val) => onUpdateSettings({ brightness: val })}
            />
            <PropSlider
              label="コントラスト"
              min={50}
              max={160}
              step={5}
              value={settings.contrast}
              unit="%"
              onChange={(val) => onUpdateSettings({ contrast: val })}
            />
            <PropSlider
              label="彩度"
              min={0}
              max={200}
              step={5}
              value={settings.saturation}
              unit="%"
              onChange={(val) => onUpdateSettings({ saturation: val })}
            />
            <PropSlider
              label="色相"
              min={-180}
              max={180}
              step={5}
              value={settings.hueShift}
              unit="°"
              onChange={(val) => onUpdateSettings({ hueShift: val })}
            />
            <button
              type="button"
              onClick={() =>
                onUpdateSettings({
                  brightness: 100,
                  contrast: 100,
                  saturation: 100,
                  hueShift: 0,
                })
              }
              className="text-[10px] font-medium text-[#60A5FA] hover:underline"
            >
              色調をリセット
            </button>
          </div>
        )}
      </section>

      {/* Section 5: ENCODING & SLACK DIAGNOSTICS (Collapsible) */}
      <section>
        <button
          type="button"
          onClick={() => setEncodingOpen((v) => !v)}
          aria-expanded={encodingOpen}
          className="flex h-8 w-full items-center justify-between px-3 text-left hover:bg-[#191C21]"
        >
          <span className="flex items-center gap-1 text-[10px] font-bold tracking-[0.08em] text-[#9CA3AF] uppercase">
            {encodingOpen ? (
              <ChevronDown className="h-3 w-3" />
            ) : (
              <ChevronRight className="h-3 w-3" />
            )}
            GIFエンコード設定
          </span>
          <span className="font-mono text-[10px] text-[#9CA3AF]">
            {settings.autoOptimize128KB ? '自動128KB' : '手動'} · {settings.maxColors}色
          </span>
        </button>

        {encodingOpen && (
          <div className="space-y-2.5 px-3 pb-4">
            <label className="flex cursor-pointer items-center gap-2 text-[#D1D5DB]">
              <input
                type="checkbox"
                checked={settings.autoOptimize128KB}
                onChange={(e) =>
                  onUpdateSettings({ autoOptimize128KB: e.target.checked })
                }
                className="accent-[#2563EB]"
              />
              <span>128KB未満に自動最適化</span>
            </label>

            <label className="flex cursor-pointer items-center gap-2 text-[#D1D5DB]">
              <input
                type="checkbox"
                checked={settings.supersample}
                onChange={(e) =>
                  onUpdateSettings({ supersample: e.target.checked })
                }
                className="accent-[#2563EB]"
              />
              <span>4×スーパーサンプリング</span>
            </label>

            <label className="flex cursor-pointer items-center gap-2 text-[#D1D5DB]">
              <input
                type="checkbox"
                checked={settings.dither}
                onChange={(e) => onUpdateSettings({ dither: e.target.checked })}
                className="accent-[#2563EB]"
              />
              <span>ディザリング</span>
            </label>

            <div className="grid grid-cols-[84px_1fr] items-center gap-2">
              <span className="text-[#9CA3AF]">フレーム数</span>
              <div className="grid grid-cols-2 rounded-[2px] border border-[#26292E] bg-[#0D0E10] p-0.5">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ frameCountMode: 'auto' })}
                  aria-pressed={settings.frameCountMode === 'auto'}
                  className={`h-5 rounded-[2px] text-[10px] ${
                    settings.frameCountMode === 'auto'
                      ? 'bg-[#23272F] text-white'
                      : 'text-[#9CA3AF]'
                  }`}
                >
                  自動
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ frameCountMode: 'manual' })}
                  aria-pressed={settings.frameCountMode === 'manual'}
                  className={`h-5 rounded-[2px] text-[10px] ${
                    settings.frameCountMode === 'manual'
                      ? 'bg-[#23272F] text-white'
                      : 'text-[#9CA3AF]'
                  }`}
                >
                  手動
                </button>
              </div>
            </div>

            {settings.frameCountMode === 'manual' && (
              <PropSlider
                label="枚数"
                min={6}
                max={50}
                step={1}
                value={Math.min(50, settings.manualFrames)}
                unit="f"
                onChange={(val) =>
                  onUpdateSettings({ manualFrames: Math.min(50, Math.round(val)) })
                }
              />
            )}

            <div className="grid grid-cols-[84px_1fr] items-center gap-2">
              <span className="text-[#9CA3AF]">最大色数</span>
              <div className="grid grid-cols-5 gap-1">
                {[16, 32, 64, 128, 256].map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => onUpdateSettings({ maxColors: c })}
                    aria-pressed={settings.maxColors === c}
                    className={`h-6 rounded-[2px] border font-mono text-[10px] ${
                      settings.maxColors === c
                        ? 'border-[#3B82F6] bg-[#2563EB] text-white'
                        : 'border-[#2A2E37] bg-[#0D0E10] text-[#9CA3AF]'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>

            <PropSlider
              label="透過閾値"
              min={20}
              max={235}
              step={5}
              value={settings.alphaThreshold}
              onChange={(val) => onUpdateSettings({ alphaThreshold: val })}
            />

            {gifResult && (
              <div className="border border-[#26292E] bg-[#0D0E10] p-2 font-mono text-[10px] text-[#9CA3AF]">
                <div>
                  {gifResult.verification.width}×{gifResult.verification.height} ·{' '}
                  {gifResult.frameCount}f · {gifResult.actualDurationSec.toFixed(2)}s ·{' '}
                  {gifResult.colorCount}色
                </div>
                <div>
                  disposal=
                  {gifResult.verification.disposals.every((d) => d === 2)
                    ? '2 (OK)'
                    : 'mixed'}{' '}
                  · loop={gifResult.verification.loopCount === 0 ? '∞' : 'finite'}
                </div>
                {gifResult.optimizationNote && (
                  <div className="mt-1 text-[#60A5FA]">
                    {gifResult.optimizationNote}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>
    </aside>
  );
}

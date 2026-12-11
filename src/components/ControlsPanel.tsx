import {
  Eye,
  EyeOff,
  FlipHorizontal,
  FlipVertical,
  Layers,
  RotateCcw,
  Sliders,
  Sparkles,
  Wand2,
} from 'lucide-react';
import { useState } from 'react';
import { getAnimationMeta, SPEED_PRESETS } from '../lib/animations/registry';
import type {
  AnimationId,
  EditorSettings,
  GifExportResult,
  LoadedMedia,
} from '../types/emoji';
import { AnimationPicker } from './AnimationPicker';

interface ControlsPanelProps {
  media: LoadedMedia;
  settings: EditorSettings;
  gifResult: GifExportResult | null;
  onUpdateSettings: (patch: Partial<EditorSettings>) => void;
  onSelectAnimation: (id: AnimationId) => void;
  onTogglePsdLayer: (layerId: string) => void;
  onHideLikelyPsdBackground: () => void;
  onSelectPdfPage: (pageIndex: number) => void;
}

type InspectorTab = 'motion' | 'image' | 'export';

function SliderRow({
  label,
  valueLabel,
  min,
  max,
  step,
  value,
  onChange,
}: {
  label: string;
  valueLabel: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (val: number) => void;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-slate-700">{label}</span>
        <span className="font-mono text-[11px] font-semibold text-slate-900">
          {valueLabel}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="h-1.5 w-full accent-indigo-600"
      />
    </div>
  );
}

export function ControlsPanel({
  media,
  settings,
  gifResult,
  onUpdateSettings,
  onSelectAnimation,
  onTogglePsdLayer,
  onHideLikelyPsdBackground,
  onSelectPdfPage,
}: ControlsPanelProps) {
  const [tab, setTab] = useState<InspectorTab>('motion');
  const meta = getAnimationMeta(settings.animation);

  return (
    <div className="rounded-2xl border border-slate-200 bg-white shadow-xs">
      {/* Inspector tabs */}
      <div className="grid grid-cols-3 border-b border-slate-200 p-1.5">
        <button
          type="button"
          onClick={() => setTab('motion')}
          className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition ${
            tab === 'motion'
              ? 'bg-indigo-50 text-indigo-700'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" />
          アニメ & 速度
        </button>
        <button
          type="button"
          onClick={() => setTab('image')}
          className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition ${
            tab === 'image'
              ? 'bg-indigo-50 text-indigo-700'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Wand2 className="h-3.5 w-3.5" />
          位置・透過・フチ
        </button>
        <button
          type="button"
          onClick={() => setTab('export')}
          className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition ${
            tab === 'export'
              ? 'bg-indigo-50 text-indigo-700'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Sliders className="h-3.5 w-3.5" />
          画質 & 128KB調整
        </button>
      </div>

      <div className="space-y-5 p-4 sm:p-5">
        {tab === 'motion' && (
          <>
            {meta.isAnimated && settings.animation !== 'original' && (
              <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-800">
                      速度プリセット（1周の時間）
                    </span>
                    <span className="font-mono text-xs font-bold text-indigo-700">
                      {settings.durationSec.toFixed(2)} 秒/周
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
                    {SPEED_PRESETS.map((sp) => {
                      const active =
                        Math.abs(settings.durationSec - sp.durationSec) < 0.015;
                      return (
                        <button
                          key={sp.id}
                          type="button"
                          onClick={() =>
                            onUpdateSettings({ durationSec: sp.durationSec })
                          }
                          className={`rounded-lg border px-1.5 py-1.5 text-center transition ${
                            active
                              ? 'border-indigo-600 bg-indigo-600 text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                          }`}
                        >
                          <div className="text-[10px] font-bold">{sp.label}</div>
                          <div
                            className={`font-mono text-[10px] ${
                              active ? 'text-indigo-100' : 'text-slate-500'
                            }`}
                          >
                            {sp.tag}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <SliderRow
                  label="1ループの時間（遅い ← → 速い）"
                  valueLabel={`${settings.durationSec.toFixed(2)}s`}
                  min={0.2}
                  max={4.0}
                  step={0.02}
                  value={settings.durationSec}
                  onChange={(val) => onUpdateSettings({ durationSec: val })}
                />

                {meta.supportsDirection && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-700">
                      回転 / 動きの向き
                    </span>
                    <div className="flex rounded-lg bg-white p-0.5 ring-1 ring-slate-200">
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ direction: 'ccw' })}
                        className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                          settings.direction === 'ccw'
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-600'
                        }`}
                      >
                        ↺ 反時計回り
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ direction: 'cw' })}
                        className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                          settings.direction === 'cw'
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-600'
                        }`}
                      >
                        ↻ 時計回り
                      </button>
                    </div>
                  </div>
                )}

                {meta.supportsIntensity && (
                  <SliderRow
                    label="動きの大きさ（強さ）"
                    valueLabel={`${settings.intensity}%`}
                    min={20}
                    max={180}
                    step={5}
                    value={settings.intensity}
                    onChange={(val) => onUpdateSettings({ intensity: val })}
                  />
                )}

                {settings.animation === 'spin' && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-700">
                      イージング
                    </span>
                    <div className="flex rounded-lg bg-white p-0.5 ring-1 ring-slate-200">
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ easing: 'linear' })}
                        className={`rounded-md px-2.5 py-1 text-xs font-semibold ${
                          settings.easing === 'linear'
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-600'
                        }`}
                      >
                        一定速度
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ easing: 'ease-in-out' })}
                        className={`rounded-md px-2.5 py-1 text-xs font-semibold ${
                          settings.easing === 'ease-in-out'
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-600'
                        }`}
                      >
                        緩急あり
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <AnimationPicker
              media={media}
              selected={settings.animation}
              onSelect={onSelectAnimation}
            />
          </>
        )}

        {tab === 'image' && (
          <>
            {/* Format-specific controls */}
            {media.pageCount && media.pageCount > 1 && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <div className="mb-2 text-xs font-bold text-slate-800">
                  アートボード / ページ選択 ({media.pageCount}ページ)
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {Array.from({ length: media.pageCount }, (_, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => onSelectPdfPage(i)}
                      className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                        (media.currentPage ?? 0) === i
                          ? 'bg-indigo-600 text-white'
                          : 'bg-white text-slate-700 ring-1 ring-slate-200'
                      }`}
                    >
                      P.{i + 1}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {media.format === 'psd' &&
              media.psdLayers &&
              media.psdLayers.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                  <div className="mb-2 flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                      <Layers className="h-3.5 w-3.5" />
                      PSDレイヤー ({media.psdLayers.length})
                    </div>
                    {media.psdLayers.some((l) => l.isLikelyBackground && l.visible) && (
                      <button
                        type="button"
                        onClick={onHideLikelyPsdBackground}
                        className="rounded-md bg-indigo-600 px-2 py-1 text-[10px] font-bold text-white hover:bg-indigo-700"
                      >
                        背景レイヤーを非表示
                      </button>
                    )}
                  </div>
                  <div className="max-h-36 space-y-1 overflow-y-auto">
                    {[...media.psdLayers].reverse().map((layer) => (
                      <button
                        key={layer.id}
                        type="button"
                        onClick={() => onTogglePsdLayer(layer.id)}
                        className="flex w-full items-center justify-between rounded-lg bg-white px-2.5 py-1.5 text-left text-xs ring-1 ring-slate-200 hover:bg-slate-50"
                      >
                        <span className="truncate font-medium text-slate-700">
                          {layer.name}
                          {layer.isLikelyBackground && (
                            <span className="ml-1.5 rounded bg-slate-100 px-1 py-0.5 text-[10px] text-slate-500">
                              背景候補
                            </span>
                          )}
                        </span>
                        {layer.visible ? (
                          <Eye className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
                        ) : (
                          <EyeOff className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}

            {media.format === 'gif' && media.frames && media.frames.length > 1 && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <SliderRow
                  label="切り出す元GIFフレーム（元アニメ以外を選択時）"
                  valueLabel={`#${settings.selectedGifFrameIndex + 1} / ${media.frames.length}`}
                  min={0}
                  max={media.frames.length - 1}
                  step={1}
                  value={settings.selectedGifFrameIndex}
                  onChange={(val) =>
                    onUpdateSettings({ selectedGifFrameIndex: Math.round(val) })
                  }
                />
              </div>
            )}

            {/* Geometry & Position */}
            <div className="space-y-3 rounded-xl border border-slate-200 p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">
                  サイズ・余白・位置の微調整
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
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 hover:text-indigo-800"
                >
                  <RotateCcw className="h-3 w-3" />
                  リセット
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex items-center gap-2 rounded-lg border border-slate-200 px-2.5 py-2 text-xs">
                  <input
                    type="checkbox"
                    checked={settings.autoTrim}
                    onChange={(e) =>
                      onUpdateSettings({ autoTrim: e.target.checked })
                    }
                    className="accent-indigo-600"
                  />
                  <span>透明余白を自動カット</span>
                </label>

                <select
                  value={settings.fitMode}
                  onChange={(e) =>
                    onUpdateSettings({
                      fitMode: e.target.value as EditorSettings['fitMode'],
                    })
                  }
                  aria-label="フィット方式"
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700"
                >
                  <option value="auto-mec">見切れ防止フィット (MEC)</option>
                  <option value="bbox">最大サイズフィット</option>
                </select>
              </div>

              <SliderRow
                label="余白 (パディング)"
                valueLabel={`${settings.paddingPx} px`}
                min={0}
                max={24}
                step={1}
                value={settings.paddingPx}
                onChange={(val) => onUpdateSettings({ paddingPx: val })}
              />

              <SliderRow
                label="ズーム倍率"
                valueLabel={`${Math.round(settings.scale * 100)}%`}
                min={0.4}
                max={1.8}
                step={0.02}
                value={settings.scale}
                onChange={(val) => onUpdateSettings({ scale: val })}
              />

              <div className="grid grid-cols-2 gap-3">
                <SliderRow
                  label="横位置 X"
                  valueLabel={`${settings.offsetX}px`}
                  min={-40}
                  max={40}
                  step={1}
                  value={settings.offsetX}
                  onChange={(val) => onUpdateSettings({ offsetX: val })}
                />
                <SliderRow
                  label="縦位置 Y"
                  valueLabel={`${settings.offsetY}px`}
                  min={-40}
                  max={40}
                  step={1}
                  value={settings.offsetY}
                  onChange={(val) => onUpdateSettings({ offsetY: val })}
                />
              </div>

              <SliderRow
                label="基準の傾き角度"
                valueLabel={`${settings.baseRotationDeg}°`}
                min={-180}
                max={180}
                step={5}
                value={settings.baseRotationDeg}
                onChange={(val) => onUpdateSettings({ baseRotationDeg: val })}
              />

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ flipH: !settings.flipH })}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg border py-1.5 text-xs font-semibold ${
                    settings.flipH
                      ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                      : 'border-slate-200 text-slate-700'
                  }`}
                >
                  <FlipHorizontal className="h-3.5 w-3.5" />
                  左右反転
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ flipV: !settings.flipV })}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg border py-1.5 text-xs font-semibold ${
                    settings.flipV
                      ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                      : 'border-slate-200 text-slate-700'
                  }`}
                >
                  <FlipVertical className="h-3.5 w-3.5" />
                  上下反転
                </button>
              </div>
            </div>

            {/* Background Removal */}
            <div className="space-y-3 rounded-xl border border-slate-200 p-4">
              <div className="text-xs font-bold text-slate-800">
                背景透過ツール（JPGや白背景画像向け）
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'none', label: 'そのまま' },
                    { id: 'flood-corners', label: '外側から透過' },
                    { id: 'color-key', label: '指定色を透過' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onUpdateSettings({ bgRemoveMode: m.id })}
                    className={`rounded-lg border py-1.5 text-xs font-semibold transition ${
                      settings.bgRemoveMode === m.id
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                        : 'border-slate-200 text-slate-700'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {settings.bgRemoveMode !== 'none' && (
                <div className="space-y-3 pt-1">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-700">
                      透過する背景色
                    </span>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={settings.bgColorHex}
                        onChange={(e) =>
                          onUpdateSettings({ bgColorHex: e.target.value })
                        }
                        className="h-7 w-10 cursor-pointer rounded border border-slate-200"
                      />
                      <span className="font-mono text-xs text-slate-600">
                        {settings.bgColorHex.toUpperCase()}
                      </span>
                    </div>
                  </div>

                  <SliderRow
                    label="色の許容範囲"
                    valueLabel={`${settings.bgTolerance}%`}
                    min={1}
                    max={60}
                    step={1}
                    value={settings.bgTolerance}
                    onChange={(val) => onUpdateSettings({ bgTolerance: val })}
                  />

                  <label className="flex items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={settings.bgEdgeCleanup}
                      onChange={(e) =>
                        onUpdateSettings({ bgEdgeCleanup: e.target.checked })
                      }
                      className="accent-indigo-600"
                    />
                    <span>輪郭のフチ残りを軽減する</span>
                  </label>
                </div>
              )}
            </div>

            {/* Sticker Outline & Color Adjustments */}
            <div className="space-y-3 rounded-xl border border-slate-200 p-4">
              <div className="text-xs font-bold text-slate-800">
                ステッカーフチドリ（ダークモード視認性UP）
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {(
                  [
                    { id: 'none', label: 'なし' },
                    { id: 'white', label: '白フチ' },
                    { id: 'black', label: '黒フチ' },
                    { id: 'custom', label: '自由色' },
                  ] as const
                ).map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => onUpdateSettings({ outlineMode: o.id })}
                    className={`rounded-lg border py-1.5 text-xs font-semibold ${
                      settings.outlineMode === o.id
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                        : 'border-slate-200 text-slate-700'
                    }`}
                  >
                    {o.label}
                  </button>
                ))}
              </div>

              {settings.outlineMode !== 'none' && (
                <div className="space-y-2.5 pt-1">
                  {settings.outlineMode === 'custom' && (
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-slate-700">フチの色</span>
                      <input
                        type="color"
                        value={settings.outlineColor}
                        onChange={(e) =>
                          onUpdateSettings({ outlineColor: e.target.value })
                        }
                        className="h-7 w-10 cursor-pointer rounded border border-slate-200"
                      />
                    </div>
                  )}
                  <SliderRow
                    label="フチの太さ"
                    valueLabel={`${settings.outlineWidth}px`}
                    min={1}
                    max={8}
                    step={0.5}
                    value={settings.outlineWidth}
                    onChange={(val) => onUpdateSettings({ outlineWidth: val })}
                  />
                </div>
              )}

              <div className="border-t border-slate-100 pt-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800">色調補正</span>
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
                    className="text-[11px] font-semibold text-indigo-600"
                  >
                    色調リセット
                  </button>
                </div>
                <SliderRow
                  label="明るさ"
                  valueLabel={`${settings.brightness}%`}
                  min={50}
                  max={160}
                  step={5}
                  value={settings.brightness}
                  onChange={(val) => onUpdateSettings({ brightness: val })}
                />
                <SliderRow
                  label="コントラスト"
                  valueLabel={`${settings.contrast}%`}
                  min={50}
                  max={160}
                  step={5}
                  value={settings.contrast}
                  onChange={(val) => onUpdateSettings({ contrast: val })}
                />
                <SliderRow
                  label="彩度"
                  valueLabel={`${settings.saturation}%`}
                  min={0}
                  max={200}
                  step={5}
                  value={settings.saturation}
                  onChange={(val) => onUpdateSettings({ saturation: val })}
                />
                <SliderRow
                  label="色相シフト"
                  valueLabel={`${settings.hueShift}°`}
                  min={-180}
                  max={180}
                  step={5}
                  value={settings.hueShift}
                  onChange={(val) => onUpdateSettings({ hueShift: val })}
                />
              </div>
            </div>
          </>
        )}

        {tab === 'export' && (
          <div className="space-y-4">
            <div className="space-y-3 rounded-xl border border-slate-200 p-4">
              <label className="flex items-start gap-2.5">
                <input
                  type="checkbox"
                  checked={settings.autoOptimize128KB}
                  onChange={(e) =>
                    onUpdateSettings({ autoOptimize128KB: e.target.checked })
                  }
                  className="mt-0.5 accent-indigo-600"
                />
                <div>
                  <div className="text-xs font-bold text-slate-800">
                    Slack 128KB未満に自動最適化（推奨）
                  </div>
                  <div className="text-[11px] text-slate-500">
                    上限を超えた場合、ループ速度を保ったまま色数・フレーム数を自動調整します。
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-2.5">
                <input
                  type="checkbox"
                  checked={settings.supersample}
                  onChange={(e) =>
                    onUpdateSettings({ supersample: e.target.checked })
                  }
                  className="mt-0.5 accent-indigo-600"
                />
                <div>
                  <div className="text-xs font-bold text-slate-800">
                    4×スーパーサンプリング (512px → 128px)
                  </div>
                  <div className="text-[11px] text-slate-500">
                    回転や縮小時のジャギーを防いで滑らかに描画します。
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-2.5">
                <input
                  type="checkbox"
                  checked={settings.dither}
                  onChange={(e) =>
                    onUpdateSettings({ dither: e.target.checked })
                  }
                  className="mt-0.5 accent-indigo-600"
                />
                <div>
                  <div className="text-xs font-bold text-slate-800">
                    ディザリングを有効にする
                  </div>
                  <div className="text-[11px] text-slate-500">
                    グラデーション写真などで色数を抑えた際の階調を自然にします（ファイルサイズは少し増えます）。
                  </div>
                </div>
              </label>
            </div>

            <div className="space-y-3 rounded-xl border border-slate-200 p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">
                  フレーム数設定
                </span>
                <div className="flex rounded-lg bg-slate-100 p-0.5">
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ frameCountMode: 'auto' })}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                      settings.frameCountMode === 'auto'
                        ? 'bg-white text-indigo-700 shadow-xs'
                        : 'text-slate-600'
                    }`}
                  >
                    自動
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ frameCountMode: 'manual' })}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                      settings.frameCountMode === 'manual'
                        ? 'bg-white text-indigo-700 shadow-xs'
                        : 'text-slate-600'
                    }`}
                  >
                    手動指定
                  </button>
                </div>
              </div>

              {settings.frameCountMode === 'manual' && (
                <SliderRow
                  label="フレーム数"
                  valueLabel={`${settings.manualFrames} frames`}
                  min={6}
                  max={60}
                  step={1}
                  value={settings.manualFrames}
                  onChange={(val) =>
                    onUpdateSettings({ manualFrames: Math.round(val) })
                  }
                />
              )}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700">最大色数</span>
                  <span className="font-mono text-[11px] font-semibold text-slate-900">
                    {settings.maxColors} 色
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1.5">
                  {[16, 32, 64, 128, 256].map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => onUpdateSettings({ maxColors: c })}
                      className={`rounded-lg border py-1.5 font-mono text-xs font-semibold ${
                        settings.maxColors === c
                          ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                          : 'border-slate-200 text-slate-700'
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>

              <SliderRow
                label="透過エッジのしきい値（白いフチ対策）"
                valueLabel={`${settings.alphaThreshold}`}
                min={20}
                max={235}
                step={5}
                value={settings.alphaThreshold}
                onChange={(val) => onUpdateSettings({ alphaThreshold: val })}
              />
            </div>

            {gifResult && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
                <div className="mb-1.5 font-bold text-slate-800">
                  GIF バイナリ検証レポート
                </div>
                <dl className="grid grid-cols-2 gap-y-1 text-[11px]">
                  <dt>解像度</dt>
                  <dd className="font-mono font-semibold text-slate-900">
                    {gifResult.verification.width}×{gifResult.verification.height} px
                  </dd>
                  <dt>実フレーム数 / 間隔</dt>
                  <dd className="font-mono font-semibold text-slate-900">
                    {gifResult.frameCount}f × {gifResult.delayMs}ms
                  </dd>
                  <dt>ループ設定</dt>
                  <dd className="font-mono font-semibold text-slate-900">
                    {gifResult.verification.loopCount === 0
                      ? '無限ループ (0)'
                      : `${gifResult.verification.loopCount}`}
                  </dd>
                  <dt>残像防止 (disposal)</dt>
                  <dd className="font-mono font-semibold text-slate-900">
                    {gifResult.verification.disposals.every((d) => d === 2)
                      ? 'OK (all disposal=2)'
                      : gifResult.verification.disposals.join(',')}
                  </dd>
                </dl>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

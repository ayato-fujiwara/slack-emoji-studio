import { CheckCircle2, Download, FileImage, Package, AlertTriangle } from 'lucide-react';
import { SLACK_EMOJI_MAX_BYTES } from '../lib/export/gifVerifier';
import type {
  EditorSettings,
  GifExportResult,
  PngExportResult,
} from '../types/emoji';

interface ExportBarProps {
  settings: EditorSettings;
  onUpdateSettings: (patch: Partial<EditorSettings>) => void;
  gifResult: GifExportResult | null;
  pngResult: PngExportResult | null;
  isEncoding: boolean;
  isExportingZip: boolean;
  onDownloadPrimary: () => void;
  onDownloadPng: () => void;
  onDownloadZipPack: () => void;
}

export function ExportBar({
  settings,
  onUpdateSettings,
  gifResult,
  pngResult,
  isEncoding,
  isExportingZip,
  onDownloadPrimary,
  onDownloadPng,
  onDownloadZipPack,
}: ExportBarProps) {
  const isStatic = settings.animation === 'static';
  const activeBytes = isStatic
    ? (pngResult?.bytes.length ?? 0)
    : (gifResult?.bytes.length ?? 0);
  const activeKB = (activeBytes / 1024).toFixed(1);
  const ratioPct = Math.min(100, Math.round((activeBytes / SLACK_EMOJI_MAX_BYTES) * 100));
  const underLimit = activeBytes <= SLACK_EMOJI_MAX_BYTES;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        {/* Left: Emoji Name + Size Meter */}
        <div className="flex-1 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <label
              htmlFor="emoji-name-input"
              className="text-xs font-semibold text-slate-600"
            >
              Slack絵文字名:
            </label>
            <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-xs text-slate-800">
              <span className="text-slate-400">:</span>
              <input
                id="emoji-name-input"
                type="text"
                value={settings.emojiName}
                onChange={(e) =>
                  onUpdateSettings({
                    emojiName: e.target.value.replace(/[^a-zA-Z0-9_-]/g, '_'),
                  })
                }
                className="w-44 bg-transparent px-1 font-mono text-xs font-semibold text-slate-900 focus:outline-none"
              />
              <span className="text-slate-400">:</span>
            </div>

            {isEncoding ? (
              <span className="text-xs font-medium text-indigo-600">
                最適化計算中...
              </span>
            ) : activeBytes > 0 ? (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                  underLimit
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-rose-50 text-rose-700'
                }`}
              >
                {underLimit ? (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5" />
                )}
                {activeKB} KB / 128 KB — {underLimit ? 'Slack OK' : '容量超過'}
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-3">
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
              <div
                className={`h-full rounded-full transition-all duration-200 ${
                  underLimit
                    ? ratioPct > 85
                      ? 'bg-amber-500'
                      : 'bg-emerald-500'
                    : 'bg-rose-500'
                }`}
                style={{ width: `${ratioPct}%` }}
              />
            </div>
            {!isStatic && gifResult && (
              <span className="shrink-0 text-[11px] text-slate-500">
                {gifResult.frameCount}f × {(gifResult.delayMs / 1000).toFixed(2)}s ={' '}
                {gifResult.actualDurationSec.toFixed(2)}s/周
                {gifResult.optimizationNote ? ` ・ ${gifResult.optimizationNote}` : ''}
              </span>
            )}
          </div>
        </div>

        {/* Right: Download Actions */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onDownloadPrimary}
            disabled={isEncoding || (isStatic ? !pngResult : !gifResult)}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            {isStatic ? '静止画 PNG を保存' : 'GIF をダウンロード'}
          </button>

          {!isStatic && (
            <button
              type="button"
              onClick={onDownloadPng}
              disabled={!pngResult}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
            >
              <FileImage className="h-4 w-4" />
              静止画PNGも保存
            </button>
          )}

          <button
            type="button"
            onClick={onDownloadZipPack}
            disabled={isExportingZip}
            title="静止画＋定番アニメ6種をZIPで一括ダウンロード"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 disabled:opacity-50"
          >
            <Package className="h-4 w-4" />
            {isExportingZip ? 'ZIP作成中...' : '定番パックZIP'}
          </button>
        </div>
      </div>
    </div>
  );
}

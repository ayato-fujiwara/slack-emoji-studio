import { Download, FolderOpen, Package } from 'lucide-react';
import { SLACK_EMOJI_MAX_BYTES } from '../lib/export/gifVerifier';
import type {
  EditorSettings,
  GifExportResult,
  LoadedMedia,
  PngExportResult,
  StudioTab,
} from '../types/emoji';

interface TopBarProps {
  media: LoadedMedia | null;
  settings: EditorSettings;
  activeTab: StudioTab;
  onChangeTab: (tab: StudioTab) => void;
  onPickNewFile: () => void;
  onLoadSample: () => void;
  onUpdateSettings: (patch: Partial<EditorSettings>) => void;
  gifResult: GifExportResult | null;
  pngResult: PngExportResult | null;
  isEncoding: boolean;
  isExportingZip: boolean;
  onDownloadPrimary: () => void;
  onDownloadPng: () => void;
  onDownloadZipPack: () => void;
}

export function TopBar({
  media,
  settings,
  activeTab,
  onChangeTab,
  onPickNewFile,
  onLoadSample,
  onUpdateSettings,
  gifResult,
  pngResult,
  isEncoding,
  isExportingZip,
  onDownloadPrimary,
  onDownloadPng,
  onDownloadZipPack,
}: TopBarProps) {
  const isStatic = settings.animation === 'static';
  const activeBytes = isStatic
    ? (pngResult?.bytes.length ?? 0)
    : (gifResult?.bytes.length ?? 0);
  const activeKB = (activeBytes / 1024).toFixed(1);
  const ratioPct = Math.min(
    100,
    Math.round((activeBytes / SLACK_EMOJI_MAX_BYTES) * 100),
  );
  const underLimit = activeBytes <= SLACK_EMOJI_MAX_BYTES;

  return (
    <header className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-[#26292E] bg-[#141619] px-3">
      {/* Left: Brand, File Actions & Active Source Info */}
      <div className="flex min-w-0 items-center gap-2.5">
        <div className="flex items-center gap-2">
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            className="shrink-0 text-[#3B82F6]"
            aria-hidden="true"
          >
            <rect
              x="1"
              y="1"
              width="14"
              height="14"
              stroke="currentColor"
              strokeWidth="1.4"
            />
            <path
              d="M8 3.5V5M8 11V12.5M3.5 8H5M11 8H12.5"
              stroke="currentColor"
              strokeWidth="1.2"
            />
            <rect x="6.5" y="6.5" width="3" height="3" fill="currentColor" />
          </svg>
          <span className="whitespace-nowrap text-[11px] font-bold tracking-[0.08em] text-[#F3F4F6] uppercase">
            Slack Emoji Studio
          </span>
        </div>

        <div className="h-4 w-px shrink-0 bg-[#26292E]" />

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onPickNewFile}
            className="inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[2px] border border-[#2D313A] bg-[#1C1F24] px-2.5 text-[11px] font-medium text-[#E5E7EB] transition hover:border-[#414754] hover:bg-[#23272E]"
          >
            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[#9CA3AF]" />
            開く…
          </button>
          <button
            type="button"
            onClick={onLoadSample}
            className="inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded-[2px] border border-[#2D313A] bg-[#1C1F24] px-2.5 text-[11px] font-medium text-[#D1D5DB] transition hover:border-[#414754] hover:bg-[#23272E]"
          >
            サンプル .ai
          </button>
        </div>

        {media && (
          <div className="hidden items-center gap-2 truncate font-mono text-[11px] text-[#9CA3AF] 2xl:flex">
            <span className="h-3.5 w-px bg-[#26292E]" />
            <span className="max-w-[180px] truncate text-[#D1D5DB]">
              {media.fileName}
            </span>
            <span className="whitespace-nowrap tabular-nums text-[#6B7280]">
              {media.width}×{media.height} · {media.format.toUpperCase()}
            </span>
          </div>
        )}
      </div>

      {/* Center: Studio View Switcher */}
      {media && (
        <div className="flex shrink-0 items-center rounded-[2px] border border-[#26292E] bg-[#0D0E10] p-0.5">
          <button
            type="button"
            onClick={() => onChangeTab('editor')}
            className={`h-6 whitespace-nowrap rounded-[2px] px-2.5 text-[11px] font-semibold transition ${
              activeTab === 'editor'
                ? 'bg-[#23272F] text-[#F9FAFB]'
                : 'text-[#9CA3AF] hover:text-[#E5E7EB]'
            }`}
          >
            エディタ
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('speed-compare')}
            className={`h-6 whitespace-nowrap rounded-[2px] px-2.5 text-[11px] font-semibold transition ${
              activeTab === 'speed-compare'
                ? 'bg-[#23272F] text-[#F9FAFB]'
                : 'text-[#9CA3AF] hover:text-[#E5E7EB]'
            }`}
          >
            速度比較 (6段階)
          </button>
        </div>
      )}

      {/* Right: Emoji Name, Telemetry & Export */}
      {media ? (
        <div className="flex shrink-0 items-center gap-2">
          <div className="hidden h-7 items-center rounded-[2px] border border-[#2A2E37] bg-[#0D0E10] px-2 font-mono text-[11px] lg:inline-flex">
            <span className="text-[#6B7280]">:</span>
            <input
              type="text"
              aria-label="Slack絵文字名"
              value={settings.emojiName}
              onChange={(e) =>
                onUpdateSettings({
                  emojiName: e.target.value.replace(/[^a-zA-Z0-9_-]/g, '_'),
                })
              }
              className="w-28 bg-transparent px-1 font-mono text-[11px] font-medium text-[#F3F4F6] focus:outline-none"
            />
            <span className="text-[#6B7280]">:</span>
          </div>

          <div className="hidden items-center gap-2 border-l border-[#26292E] pl-2.5 sm:flex">
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-[1px] ${
                isEncoding
                  ? 'bg-[#3B82F6]'
                  : underLimit
                    ? 'bg-[#10B981]'
                    : 'bg-[#EF4444]'
              }`}
            />
            <div className="flex flex-col gap-0.5">
              <div className="whitespace-nowrap font-mono text-[10px] leading-none tabular-nums text-[#D1D5DB]">
                {isEncoding ? '計算中…' : `${activeKB} / 128 KB`}
              </div>
              <div className="h-[3px] w-16 bg-[#26292E]">
                <div
                  className={`h-full transition-all duration-150 ${
                    underLimit
                      ? ratioPct > 85
                        ? 'bg-[#F59E0B]'
                        : 'bg-[#10B981]'
                      : 'bg-[#EF4444]'
                  }`}
                  style={{ width: `${ratioPct}%` }}
                />
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {!isStatic && (
              <button
                type="button"
                onClick={onDownloadPng}
                disabled={!pngResult}
                title="静止画PNGとして保存"
                className="inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded-[2px] border border-[#2D313A] bg-[#1C1F24] px-2.5 text-[11px] font-medium text-[#D1D5DB] transition hover:border-[#414754] hover:bg-[#23272E] disabled:opacity-40"
              >
                PNG
              </button>
            )}
            <button
              type="button"
              onClick={onDownloadZipPack}
              disabled={isExportingZip}
              title="静止画＋定番6種のGIFをZIPで一括保存"
              className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-[2px] border border-[#2D313A] bg-[#1C1F24] px-2.5 text-[11px] font-medium text-[#D1D5DB] transition hover:border-[#414754] hover:bg-[#23272E] disabled:opacity-40"
            >
              <Package className="h-3 w-3 shrink-0 text-[#9CA3AF]" />
              {isExportingZip ? 'ZIP…' : 'ZIP'}
            </button>
            <button
              type="button"
              onClick={onDownloadPrimary}
              disabled={isEncoding || (isStatic ? !pngResult : !gifResult)}
              className="inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[2px] bg-[#2563EB] px-3 text-[11px] font-semibold text-white transition hover:bg-[#3B82F6] disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5 shrink-0" />
              {isStatic ? 'PNG保存' : 'GIF保存'}
            </button>
          </div>
        </div>
      ) : (
        <div className="font-mono text-[10px] tracking-wide text-[#6B7280]">
          128×128 PX · &lt;128 KB · CLIENT-SIDE
        </div>
      )}
    </header>
  );
}

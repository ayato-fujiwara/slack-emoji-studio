import { Download, FolderOpen, Package, RotateCcw } from 'lucide-react';
import { SAMPLE_SHARK_THUMB_URL } from '../lib/loaders/sampleLoader';
import { SLACK_EMOJI_MAX_BYTES } from '../lib/export/gifVerifier';
import { APP_RELEASE_URL, APP_VERSION_TAG } from '../lib/version';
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
  autoEmojiName: string;
  isCustomEmojiName: boolean;
  activeTab: StudioTab;
  cropEditMode?: boolean;
  onChangeTab: (tab: StudioTab) => void;
  onPickNewFile: () => void;
  onLoadSample: () => void;
  onChangeEmojiName: (value: string) => void;
  onResetEmojiName: () => void;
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
  autoEmojiName,
  isCustomEmojiName,
  activeTab,
  cropEditMode = false,
  onChangeTab,
  onPickNewFile,
  onLoadSample,
  onChangeEmojiName,
  onResetEmojiName,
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
    <header className="flex shrink-0 flex-wrap items-center justify-between gap-x-2.5 gap-y-1.5 border-b border-[#26292E] bg-[#141619] px-3 py-1.5 xl:h-11 xl:flex-nowrap xl:py-0">
      {/* Group 1: Brand & File Controls */}
      <div className="order-1 flex shrink-0 items-center gap-2">
        <div className="flex shrink-0 items-center gap-1.5">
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
          <span className="hidden whitespace-nowrap text-[11px] font-bold tracking-[0.08em] text-[#F3F4F6] uppercase sm:inline">
            Slack Emoji Studio
          </span>
          <a
            href={APP_RELEASE_URL}
            target="_blank"
            rel="noopener noreferrer"
            title={`Slack Emoji Studio ${APP_VERSION_TAG} のリリースノートを開く`}
            aria-label={`バージョン ${APP_VERSION_TAG}`}
            className={`${
              media ? 'hidden sm:inline-flex' : 'inline-flex'
            } items-center whitespace-nowrap rounded-[2px] border border-[#2A2E37] bg-[#0D0E10] px-1.5 py-0.5 font-mono text-[10px] leading-none text-[#9CA3AF] transition hover:border-[#414754] hover:text-[#E5E7EB]`}
          >
            {APP_VERSION_TAG}
          </a>
        </div>

        <div className="hidden h-4 w-px shrink-0 bg-[#26292E] sm:block" />

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onPickNewFile}
            className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-[2px] border border-[#2D313A] bg-[#1C1F24] px-2 text-[11px] font-medium text-[#E5E7EB] transition hover:border-[#414754] hover:bg-[#23272E]"
          >
            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[#9CA3AF]" />
            開く…
          </button>
          <button
            type="button"
            onClick={onLoadSample}
            className="inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[2px] border border-[#2D313A] bg-[#1C1F24] px-2 text-[11px] font-medium text-[#D1D5DB] transition hover:border-[#414754] hover:bg-[#23272E]"
          >
            <img
              src={SAMPLE_SHARK_THUMB_URL}
              alt=""
              className="h-4 w-4 shrink-0 object-contain"
            />
            <span className="sm:hidden">サンプル</span>
            <span className="hidden sm:inline">サンプル .ai</span>
          </button>
        </div>

        {media && (
          <div className="hidden items-center gap-2 font-mono text-[11px] text-[#9CA3AF] 2xl:flex">
            <span className="h-3.5 w-px bg-[#26292E]" />
            <span className="max-w-[160px] truncate text-[#D1D5DB]">
              {media.fileName}
            </span>
            <span className="whitespace-nowrap tabular-nums text-[#6B7280]">
              {settings.cropRect
                ? `${settings.cropRect.width}×${settings.cropRect.height} (元 ${media.width}×${media.height})`
                : `${media.width}×${media.height}`}{' '}
              · {media.format.toUpperCase()}
            </span>
          </div>
        )}
      </div>

      {media ? (
        <>
          {/* Group 2 (Row 1 right on <xl, far right on xl+): Primary Export Actions */}
          <div className="order-2 flex shrink-0 items-center gap-1 xl:order-4">
            {!isStatic && (
              <button
                type="button"
                onClick={onDownloadPng}
                disabled={!pngResult}
                title="静止画PNGとして保存"
                className="inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded-[2px] border border-[#2D313A] bg-[#1C1F24] px-2 text-[11px] font-medium text-[#D1D5DB] transition hover:border-[#414754] hover:bg-[#23272E] disabled:opacity-40"
              >
                PNG
              </button>
            )}
            <button
              type="button"
              onClick={onDownloadZipPack}
              disabled={isExportingZip || cropEditMode || !pngResult}
              title="静止画＋定番6種のGIFをZIPで一括保存"
              className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-[2px] border border-[#2D313A] bg-[#1C1F24] px-2 text-[11px] font-medium text-[#D1D5DB] transition hover:border-[#414754] hover:bg-[#23272E] disabled:opacity-40"
            >
              <Package className="h-3 w-3 shrink-0 text-[#9CA3AF]" />
              {isExportingZip ? 'ZIP…' : 'ZIP'}
            </button>
            <button
              type="button"
              onClick={onDownloadPrimary}
              disabled={isEncoding || (isStatic ? !pngResult : !gifResult)}
              className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-[2px] bg-[#2563EB] px-2.5 text-[11px] font-semibold text-white transition hover:bg-[#3B82F6] disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5 shrink-0" />
              {isStatic ? 'PNG保存' : 'GIF保存'}
            </button>
          </div>

          {/* Explicit 2-row separator below xl so narrow viewports stay cleanly structured */}
          <div className="order-3 h-px w-full bg-[#22252B] xl:hidden" />

          {/* Group 3 (Row 2 left on <xl, center on xl+): View Switcher */}
          <div className="order-4 flex shrink-0 items-center rounded-[2px] border border-[#26292E] bg-[#0D0E10] p-0.5 xl:order-2 xl:mx-auto">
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

          {/* Group 4 (Row 2 right on <xl, right-center on xl+): Emoji Name & Size Telemetry */}
          <div className="order-5 flex shrink-0 items-center gap-2 xl:order-3">
            <div
              className={`hidden h-7 items-center rounded-[2px] border bg-[#0D0E10] px-2 font-mono text-[11px] sm:inline-flex ${
                isCustomEmojiName ? 'border-[#3B82F6]/70' : 'border-[#2A2E37]'
              }`}
            >
              <span className="text-[#6B7280]">:</span>
              <input
                type="text"
                aria-label="Slack絵文字名"
                value={settings.emojiName}
                placeholder={autoEmojiName}
                onChange={(e) => onChangeEmojiName(e.target.value)}
                onBlur={() => {
                  if (!settings.emojiName.trim()) {
                    onResetEmojiName();
                  }
                }}
                className="w-44 bg-transparent px-1 font-mono text-[11px] font-medium text-[#F3F4F6] placeholder-[#4B5563] focus:outline-none md:w-52 xl:w-48 2xl:w-56"
              />
              <span className="text-[#6B7280]">:</span>
              {isCustomEmojiName && (
                <button
                  type="button"
                  onClick={onResetEmojiName}
                  title={`パラメータ連動の自動命名に戻す (:${autoEmojiName}:)`}
                  aria-label="自動命名に戻す"
                  className="ml-1 inline-flex h-4 w-4 items-center justify-center rounded-[2px] text-[#60A5FA] transition hover:bg-[#1E2532] hover:text-white"
                >
                  <RotateCcw className="h-3 w-3" />
                </button>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5 sm:border-l sm:border-[#26292E] sm:pl-2">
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
                  {cropEditMode && !pngResult && !gifResult
                    ? 'トリミング中…'
                    : isEncoding
                      ? '計算中…'
                      : `${activeKB} / 128 KB`}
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
          </div>
        </>
      ) : (
        <div className="order-2 whitespace-nowrap font-mono text-[10px] tracking-wide text-[#6B7280]">
          128×128 PX · &lt;128 KB
        </div>
      )}
    </header>
  );
}

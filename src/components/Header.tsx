import {
  FolderOpen,
  Gauge,
  Grid2x2,
  Sliders,
  Sparkles,
} from 'lucide-react';
import type { LoadedMedia, StudioTab } from '../types/emoji';

interface HeaderProps {
  media: LoadedMedia | null;
  activeTab: StudioTab;
  onChangeTab: (tab: StudioTab) => void;
  onPickNewFile: () => void;
  onLoadDemo: () => void;
}

export function Header({
  media,
  activeTab,
  onChangeTab,
  onPickNewFile,
  onLoadDemo,
}: HeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-bold tracking-tight text-slate-900">
                Slack Emoji Studio
              </h1>
              <span className="hidden rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 sm:inline-block">
                128×128・128KB未満
              </span>
            </div>
            <p className="text-xs text-slate-500">
              .ai / .psd / .png / .jpg / .gif からブラウザ完結でSlack絵文字を作成
            </p>
          </div>
        </div>

        {media && (
          <nav className="flex items-center gap-1 rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => onChangeTab('editor')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === 'editor'
                  ? 'bg-white text-indigo-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sliders className="h-3.5 w-3.5" />
              スタジオ編集
            </button>
            <button
              type="button"
              onClick={() => onChangeTab('speed-compare')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === 'speed-compare'
                  ? 'bg-white text-indigo-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Gauge className="h-3.5 w-3.5" />
              速度比較 (6段階)
            </button>
            <button
              type="button"
              onClick={() => onChangeTab('all-animations')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === 'all-animations'
                  ? 'bg-white text-indigo-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Grid2x2 className="h-3.5 w-3.5" />
              全アニメ一覧
            </button>
          </nav>
        )}

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onPickNewFile}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            {media ? '画像を変更' : 'ファイルを選択'}
          </button>
          <button
            type="button"
            onClick={onLoadDemo}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-slate-800"
          >
            サンプルサメ
          </button>
        </div>
      </div>
    </header>
  );
}

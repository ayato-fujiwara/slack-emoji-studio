import { AlertCircle, FileImage, Sparkles, Upload } from 'lucide-react';
import { useState, type DragEvent } from 'react';

interface DropZoneProps {
  onFileSelected: (file: File) => void;
  onPickClick: () => void;
  onLoadDemo: () => void;
  loading: boolean;
  error: string | null;
}

const SUPPORTED_FORMATS = [
  { ext: '.ai', note: 'Illustrator (PDF互換)' },
  { ext: '.psd', note: 'Photoshop (レイヤー切替)' },
  { ext: '.png', note: '透過PNG' },
  { ext: '.jpg', note: '背景透過もワンクリック' },
  { ext: '.gif', note: '既存アニメ再編集' },
  { ext: '.svg', note: 'ベクター高精細' },
  { ext: '.webp', note: 'WebP画像' },
  { ext: '.pdf', note: '複数ページ対応' },
];

export function DropZone({
  onFileSelected,
  onPickClick,
  onLoadDemo,
  loading,
  error,
}: DropZoneProps) {
  const [isDragging, setIsDragging] = useState(false);

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onFileSelected(file);
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
      {error && (
        <div className="mb-6 flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
          <div>
            <p className="font-semibold">ファイルの読み込みエラー</p>
            <p className="mt-0.5 text-xs text-rose-700">{error}</p>
          </div>
        </div>
      )}

      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`relative flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-14 text-center transition ${
          isDragging
            ? 'border-indigo-500 bg-indigo-50/70'
            : 'border-slate-300 bg-white shadow-xs hover:border-indigo-400'
        }`}
      >
        <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
          {loading ? (
            <div className="h-7 w-7 animate-spin rounded-full border-3 border-indigo-600 border-t-transparent" />
          ) : (
            <Upload className="h-8 w-8" />
          )}
        </div>

        <h2 className="text-xl font-bold text-slate-900">
          ここに画像ファイルをドロップ
        </h2>
        <p className="mt-2 max-w-lg text-sm text-slate-600">
          クリックしてファイルを選択するか、クリップボードの画像を{' '}
          <kbd className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-700">
            ⌘V
          </kbd>{' '}
          で貼り付けられます。処理はすべてブラウザ内で完結し、サーバーに画像は送信されません。
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={onPickClick}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-50"
          >
            <FileImage className="h-4 w-4" />
            ファイルを選択する
          </button>

          <button
            type="button"
            onClick={onLoadDemo}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-5 py-2.5 text-sm font-semibold text-slate-800 transition hover:bg-slate-100 disabled:opacity-50"
          >
            <Sparkles className="h-4 w-4 text-amber-500" />
            サンプル（サメのぬいぐるみ）で試す
          </button>
        </div>

        <div className="mt-8 grid w-full max-w-2xl grid-cols-2 gap-2 sm:grid-cols-4">
          {SUPPORTED_FORMATS.map((fmt) => (
            <div
              key={fmt.ext}
              className="rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-2 text-left"
            >
              <div className="font-mono text-xs font-bold text-indigo-700">
                {fmt.ext}
              </div>
              <div className="text-[11px] text-slate-500">{fmt.note}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-8 grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h3 className="text-sm font-bold text-slate-900">見切れゼロの自動調整</h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">
            最小外接円（MEC）を自動計算して回転・揺れでも端が切れず、4×スーパーサンプリングでクッキリ描画します。
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h3 className="text-sm font-bold text-slate-900">15種類以上のアニメーション</h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">
            反時計/時計回りの回転、速度無段階調整、ぷかぷか浮遊、ぴょんぴょん、Partyモードなど多彩な動きを即プレビュー。
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h3 className="text-sm font-bold text-slate-900">Slack規格を自動クリア</h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">
            128×128 px・128 KB未満・残像なしの背景透過GIF（disposal=2）を自動最適化して出力します。
          </p>
        </div>
      </div>
    </div>
  );
}

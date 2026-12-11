import type { CutoutModel } from '../../types/emoji';

export interface AiCutoutProgress {
  label: string;
  pct: number;
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('画像の変換に失敗しました。'));
    }, 'image/png');
  });
}

function loadBlobImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('AI切り抜き結果のデコードに失敗しました。'));
    };
    img.src = url;
  });
}

/**
 * Runs client-side AI foreground segmentation using `@imgly/background-removal`
 * and extracts the raw soft alpha mask (0..255) matching `sourceCanvas` dimensions.
 */
export async function runAiSubjectCutout(
  sourceCanvas: HTMLCanvasElement,
  options: {
    model: CutoutModel;
    onProgress?: (progress: AiCutoutProgress) => void;
  },
): Promise<Uint8Array> {
  options.onProgress?.({ label: 'AIモジュールを準備中…', pct: 5 });

  const inputBlob = await canvasToPngBlob(sourceCanvas);
  const { removeBackground } = await import('@imgly/background-removal');

  const resultBlob = await removeBackground(inputBlob, {
    model: options.model,
    output: {
      format: 'image/png',
    },
    progress: (key: string, current: number, total: number) => {
      const ratio = total > 0 ? Math.min(1, Math.max(0, current / total)) : 0;
      const pct = Math.round(ratio * 100);
      const label = key.startsWith('fetch:')
        ? `AIモデルを取得中… (${pct}%)`
        : key.startsWith('compute:')
          ? '被写体を解析・切り抜き中…'
          : `処理中… (${pct}%)`;
      options.onProgress?.({ label, pct });
    },
  });

  options.onProgress?.({ label: 'マスクを生成中…', pct: 95 });
  const img = await loadBlobImage(resultBlob);

  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  const temp = document.createElement('canvas');
  temp.width = w;
  temp.height = h;
  const ctx = temp.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Canvas 2D コンテキストの初期化に失敗しました。');
  }

  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;

  const alpha = new Uint8Array(w * h);
  for (let i = 0; i < alpha.length; i++) {
    alpha[i] = data[i * 4 + 3];
  }

  options.onProgress?.({ label: '完了', pct: 100 });
  return alpha;
}

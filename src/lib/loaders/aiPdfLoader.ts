import type { LoadedMedia, SourceFormat } from '../../types/emoji';

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-

/**
 * Checks whether the first 1024 bytes of a buffer contain a `%PDF-` signature.
 * PDF-compatible Adobe Illustrator (.ai) files embed a PDF stream starting near byte 0.
 */
export function hasPdfHeader(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length, 1024);
  if (limit < PDF_MAGIC.length) return false;
  for (let i = 0; i <= limit - PDF_MAGIC.length; i++) {
    let match = true;
    for (let j = 0; j < PDF_MAGIC.length; j++) {
      if (bytes[i + j] !== PDF_MAGIC[j]) {
        match = false;
        break;
      }
    }
    if (match) return true;
  }
  return false;
}

let workerConfigured = false;

async function getPdfJs() {
  const pdfjsLib = await import('pdfjs-dist');
  if (!workerConfigured) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url,
    ).toString();
    workerConfigured = true;
  }
  return pdfjsLib;
}

export async function loadAiOrPdf(
  bytes: Uint8Array,
  fileName: string,
  baseName: string,
  format: Extract<SourceFormat, 'ai' | 'pdf'>,
): Promise<LoadedMedia> {
  if (!hasPdfHeader(bytes)) {
    if (format === 'pdf') {
      throw new Error(
        '有効なPDFデータが見つかりませんでした。ファイルが破損している可能性があるため、元データの再書き出しまたは別形式（.png / .svg）での読み込みをお試しください。',
      );
    }
    throw new Error(
      'この .ai ファイルにはPDF互換データが含まれていません。Illustratorで「PDF互換ファイルを作成」をオンにして再保存するか、.svg / .png 形式で書き出してください。',
    );
  }

  const pdfjsLib = await getPdfJs();
  let pdf: Awaited<ReturnType<typeof pdfjsLib.getDocument>['promise']>;
  try {
    const loadingTask = pdfjsLib.getDocument({
      data: bytes.slice(),
      isEvalSupported: false,
    });
    pdf = await loadingTask.promise;
  } catch {
    throw new Error(
      format === 'pdf'
        ? 'PDFファイルの解析に失敗しました。ファイルが破損しているかパスワード保護されている可能性があります。'
        : 'Illustrator (.ai) ファイルの解析に失敗しました。PDF互換データ破損の可能性があります。',
    );
  }

  const renderPage = async (pageIndex: number): Promise<HTMLCanvasElement> => {
    const pageNumber = Math.min(Math.max(1, pageIndex + 1), pdf.numPages);
    const page = await pdf.getPage(pageNumber);
    const baseViewport = page.getViewport({ scale: 1 });
    const maxDim = Math.max(baseViewport.width, baseViewport.height, 1);
    const scale = Math.min(1024 / maxDim, 12);
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Canvas 2D コンテキストの初期化に失敗しました。');
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    await page.render({
      canvasContext: ctx,
      viewport,
      background: 'rgba(0,0,0,0)',
    }).promise;

    return canvas;
  };

  let firstCanvas: HTMLCanvasElement;
  try {
    firstCanvas = await renderPage(0);
  } catch (err) {
    void pdf.destroy().catch(() => {});
    throw err;
  }

  return {
    fileName,
    baseName,
    format,
    width: firstCanvas.width,
    height: firstCanvas.height,
    canvas: firstCanvas,
    pageCount: pdf.numPages,
    currentPage: 0,
    renderPage,
    dispose: () => {
      void pdf.destroy().catch(() => {});
    },
  };
}

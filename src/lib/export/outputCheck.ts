import type { GifExportResult, PngExportResult } from '../../types/emoji';
import { isUnderSlackByteLimit } from './gifVerifier';

/** Inspect the actual output, including each file before adding it to a ZIP. */
export function outputProblem(
  result: Pick<PngExportResult, 'bytes' | 'hasVisibleContent'> &
    Partial<Pick<GifExportResult, 'verification'>>,
): string | null {
  if (!result.hasVisibleContent) {
    return '可視ピクセルがないため保存できません。透過設定やレイヤー表示を確認してください。';
  }
  if (!isUnderSlackByteLimit(result.bytes.length)) {
    return '容量を128KB未満にしてください。自動最適化を有効にするか、色数を減らしてください。';
  }
  if (result.verification && !result.verification.underSlackLimit) {
    return 'GIFが出力条件を満たしていません。フレーム数や再生時間を確認してください。';
  }
  return null;
}

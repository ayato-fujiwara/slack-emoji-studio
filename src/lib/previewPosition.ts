import type { EditorSettings } from '../types/emoji';

export const MAX_OFFSET_PX = 48;

export function clampOffset(value: number) {
  return Math.max(-MAX_OFFSET_PX, Math.min(MAX_OFFSET_PX, value));
}

// Work in output pixels, independent of preview zoom and the drag snap zone.
export function nudgePreview(
  { offsetX, offsetY }: Pick<EditorSettings, 'offsetX' | 'offsetY'>,
  event: KeyboardEventInit,
) {
  if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return null;
  const step = event.shiftKey ? 10 : 1;
  switch (event.key) {
    case 'ArrowLeft': return { offsetX: clampOffset(offsetX - step), offsetY };
    case 'ArrowRight': return { offsetX: clampOffset(offsetX + step), offsetY };
    case 'ArrowUp': return { offsetX, offsetY: clampOffset(offsetY - step) };
    case 'ArrowDown': return { offsetX, offsetY: clampOffset(offsetY + step) };
    default: return null;
  }
}

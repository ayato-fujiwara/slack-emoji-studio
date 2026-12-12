import { describe, expect, it } from 'vitest';
import { nudgePreview } from '../lib/previewPosition';

const center = { offsetX: 0, offsetY: 0 };

describe('preview position keys', () => {
  it.each([
    ['ArrowLeft', -1, 0],
    ['ArrowRight', 1, 0],
    ['ArrowUp', 0, -1],
    ['ArrowDown', 0, 1],
  ] as const)('moves one pixel with %s and ten with Shift', (key, dx, dy) => {
    expect(nudgePreview(center, { key })).toEqual({ offsetX: dx, offsetY: dy });
    expect(nudgePreview(center, { key, shiftKey: true })).toEqual({
      offsetX: dx * 10,
      offsetY: dy * 10,
    });
  });

  it('can repeat through the drag snap zone without affecting the other axis', () => {
    let pos = { offsetX: -2, offsetY: 1 };
    for (const x of [-1, 0, 1, 2]) {
      pos = nudgePreview(pos, { key: 'ArrowRight', repeat: true })!;
      expect(pos).toEqual({ offsetX: x, offsetY: 1 });
    }
  });

  it('stops at the same limits as the X and Y fields', () => {
    const pos = { offsetX: 44, offsetY: -47 };
    expect(nudgePreview(pos, { key: 'ArrowRight', shiftKey: true })?.offsetX).toBe(48);
    expect(nudgePreview(pos, { key: 'ArrowUp', shiftKey: true })?.offsetY).toBe(-48);
    expect(nudgePreview({ ...pos, offsetX: 48 }, { key: 'ArrowRight' })?.offsetX).toBe(48);
  });

  it('leaves shortcuts, IME composition, and other keys alone', () => {
    for (const modifier of ['metaKey', 'ctrlKey', 'altKey', 'isComposing']) {
      expect(nudgePreview(center, { key: 'ArrowLeft', [modifier]: true })).toBeNull();
    }
    for (const key of ['Tab', 'Enter', 'Escape', 'a', ' ']) {
      expect(nudgePreview(center, { key })).toBeNull();
    }
  });
});

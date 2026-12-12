import { describe, expect, it } from 'vitest';
import { decodeFaces, FACE_INPUT_SIZE, frameFaces } from '../lib/processing/faceCrop';

function predictions() {
  const output: Record<string, { data: Float32Array }> = {};
  for (const stride of [8, 16, 32]) {
    const count = (FACE_INPUT_SIZE / stride) ** 2;
    output[`cls_${stride}`] = { data: new Float32Array(count) };
    output[`obj_${stride}`] = { data: new Float32Array(count) };
    output[`bbox_${stride}`] = { data: new Float32Array(count * 4) };
  }
  function add(stride: number, x: number, y: number, size: number, score: number) {
    const i = y * (FACE_INPUT_SIZE / stride) + x;
    output[`cls_${stride}`].data[i] = score;
    output[`obj_${stride}`].data[i] = score;
    const logSize = Math.log(size / stride);
    output[`bbox_${stride}`].data.set([0.25, 0.5, logSize, logSize], i * 4);
  }
  return { output, add };
}

describe('portrait crop', () => {
  it('includes hair and shoulders above the arm in a tall portrait', () => {
    const rect = frameFaces([{ x: 295, y: 404, width: 90, height: 119 }], 683, 1024)!;
    expect(rect.width).toBe(rect.height);
    expect(rect.x).toBeLessThan(295);
    expect(rect.x + rect.width).toBeGreaterThan(440);
    expect(rect.y).toBeLessThan(368);
    expect(rect.y + rect.height).toBeGreaterThan(580);
    expect(rect.y + rect.height).toBeLessThan(649);
  });

  it('keeps the crown and shoulders of a small face in a wide shot', () => {
    // The detector locates the face at y=93..131, but the hair starts at y=62.
    for (const scale of [1, 4]) {
      const rect = frameFaces([{
        x: 226 * scale, y: 93 * scale, width: 31 * scale, height: 38 * scale,
      }], 548 * scale, 342 * scale)!;
      expect(rect.y).toBeLessThan(62 * scale);
      expect(rect.y + rect.height).toBeGreaterThan(158 * scale);
      expect(rect.width).toBe(rect.height);
      expect(rect.width).toBeLessThan(3 * 38 * scale);
    }
  });

  it('keeps the main group together without zooming out for distant faces', () => {
    const rect = frameFaces([
      { x: 10, y: 10, width: 18, height: 20 },
      { x: 340, y: 150, width: 80, height: 100 },
      { x: 730, y: 190, width: 70, height: 90 },
    ], 1000, 500)!;
    expect(rect.x).toBeGreaterThan(100);
    expect(rect.x).toBeLessThan(340);
    expect(rect.x + rect.width).toBeGreaterThan(800);
    expect(rect.y).toBeLessThan(150);
    expect(rect.y + rect.height).toBeGreaterThan(280);
  });

  it('shifts the crop in bounds at image edges and limits extreme close-ups', () => {
    const rect = frameFaces([{ x: 270, y: 0, width: 50, height: 60 }], 320, 500)!;
    expect(rect.x + rect.width).toBe(320);
    expect(rect.y).toBe(0);
    expect(rect.height).toBe(rect.width);
    expect(frameFaces([{ x: 0, y: 0, width: 280, height: 300 }], 320, 500))
      .toEqual({ x: 0, y: 0, width: 320, height: 500 });
  });

  it('maps the strongest overlapping prediction back to a non-square image', () => {
    const { output, add } = predictions();
    add(8, 11, 14, 38, 0.81);
    add(16, 5, 7, 40, 0.95);
    const faces = decodeFaces(output, 400, 800);
    expect(faces).toHaveLength(1);
    expect(faces[0].x).toBeCloseTo(160);
    expect(faces[0].y).toBeCloseTo(250);
    expect(faces[0].width).toBeCloseTo(100);
  });

  it('leaves the fallback alone for weak, tiny and padded-area detections', () => {
    const { output, add } = predictions();
    add(16, 10, 4, 32, 0.53);
    add(8, 7, 6, 4, 0.9);
    add(32, 7, 8, 42, 0.96);
    expect(frameFaces(decodeFaces(output, 800, 400), 800, 400)).toBeNull();
  });
});

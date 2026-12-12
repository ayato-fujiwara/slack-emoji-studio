import type { CropRect } from '../../types/emoji';
import { clampCropRect } from './crop';

export const FACE_INPUT_SIZE = 320;

interface Face extends CropRect {
  score: number;
}

// The model sees a square with the image fitted into its top left corner.
// Each feature level predicts centre offsets and log sizes in grid units.
export function decodeFaces(
  output: Record<string, { data: Float32Array }>,
  width: number,
  height: number,
): Face[] {
  const faces: Face[] = [];
  const scale = Math.max(width, height) / FACE_INPUT_SIZE;
  for (const stride of [8, 16, 32]) {
    const cls = output[`cls_${stride}`].data;
    const obj = output[`obj_${stride}`].data;
    const box = output[`bbox_${stride}`].data;
    const columns = FACE_INPUT_SIZE / stride;
    const unit = stride * scale;
    for (let i = 0; i < cls.length; i++) {
      const score = Math.sqrt(cls[i] * obj[i]);
      if (!(score >= 0.75)) continue;
      const cx = (i % columns + box[4 * i]) * unit;
      const cy = (Math.floor(i / columns) + box[4 * i + 1]) * unit;
      const w = Math.exp(box[4 * i + 2]) * unit;
      const h = Math.exp(box[4 * i + 3]) * unit;
      if (cx < 0 || cx >= width || cy < 0 || cy >= height) continue;
      if (Math.min(w, h) < Math.max(8, Math.min(width, height) * 0.05)) continue;
      faces.push({ x: cx - w / 2, y: cy - h / 2, width: w, height: h, score });
    }
  }
  // Keep the strongest prediction per face across scales.
  const selected: Face[] = [];
  for (const face of faces.sort((a, b) => b.score - a.score)) {
    if (!selected.some(other => overlaps(face, other))) selected.push(face);
  }
  return selected;
}

function overlaps(a: CropRect, b: CropRect) {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 && w * h > 0.3 * (a.width * a.height + b.width * b.height - w * h);
}

export function frameFaces(faces: CropRect[], width: number, height: number): CropRect | null {
  if (!faces.length) return null;
  const largest = Math.max(...faces.map(f => f.width * f.height));
  // Small detections can miss much of the forehead. Aim for 10% of the
  // longer edge above the face centre, bounded by the face's own size.
  const headroom = Math.max(width, height) * 0.1;
  let left = width, top = height, right = 0, bottom = 0;
  for (const face of faces) {
    // Frame similarly sized people together, ignoring faces in the distance.
    if (face.width * face.height < largest * 0.35) continue;
    const size = Math.max(face.width, face.height);
    const cx = face.x + face.width / 2;
    const cy = face.y + face.height / 2;
    const above = Math.min(1.45 * size, Math.max(1.05 * size, headroom));
    const below = 1.35 * size;
    const halfSide = (above + below) / 2;
    left = Math.min(left, cx - halfSide);
    right = Math.max(right, cx + halfSide);
    top = Math.min(top, cy - above);
    bottom = Math.max(bottom, cy + below);
  }
  return clampCropRect({ x: left, y: top, width: right - left, height: bottom - top }, width, height);
}

import { env, InferenceSession, Tensor, type TypedTensor } from 'onnxruntime-web/wasm';
import mjs from '../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?url';
import wasm from '../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url';
import { decodeFaces, FACE_INPUT_SIZE, frameFaces } from './faceCrop';

let session: Promise<InferenceSession> | undefined;

function getSession() {
  if (!session) {
    // Let Vite resolve both assets under the site's base path, including on Pages.
    env.wasm.wasmPaths = { mjs, wasm };
    env.wasm.numThreads = 1;
    session = InferenceSession.create(
      `${import.meta.env.BASE_URL}models/yunet_n_320_320.onnx`,
      { executionProviders: ['wasm'] },
    ).catch(error => {
      session = undefined;
      throw error;
    });
  }
  return session;
}

export async function detectFaceCrop(source: HTMLCanvasElement, signal: AbortSignal) {
  const model = await getSession();
  if (signal.aborted) return null;
  const { width, height } = source;
  const side = FACE_INPUT_SIZE;
  const scale = side / Math.max(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = side;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, width * scale, height * scale);
  const pixels = ctx.getImageData(0, 0, side, side).data;
  // YuNet expects unnormalised BGR planes, with black padding.
  const area = side * side;
  const input = new Float32Array(3 * area);
  for (let i = 0; i < area; i++) {
    input[i] = pixels[i * 4 + 2];
    input[i + area] = pixels[i * 4 + 1];
    input[i + 2 * area] = pixels[i * 4];
  }
  const output = await model.run({ input: new Tensor('float32', input, [1, 3, side, side]) });
  const faces = decodeFaces(output as Record<string, TypedTensor<'float32'>>, width, height);
  return frameFaces(faces, width, height);
}

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSettings } from '../lib/animations/registry';
import { encodeGifBatch, encodeGifPreview, type BatchReply } from '../lib/export/gifBatch';
import type { PreparedSource } from '../lib/processing/preprocess';

const prepared = { canvas: {}, bbox: {}, mec: {} } as PreparedSource;
const job = createDefaultSettings('shark');
const entry = {
  fileName: 'spin.gif', bytes: new Uint8Array([1]), hasVisibleContent: true,
  verification: { underSlackLimit: true },
} as BatchReply;

function simulateWorker() {
  const close = vi.fn();
  const terminate = vi.fn();
  let send: (reply: BatchReply) => void;
  const posted = new Promise<void>(resolve => {
    vi.stubGlobal('Worker', class {
      terminate = terminate;
      onmessage!: (event: { data: BatchReply }) => void;
      postMessage() {
        send = data => this.onmessage({ data });
        resolve();
      }
    });
  });
  vi.stubGlobal('OffscreenCanvas', class {});
  vi.stubGlobal('createImageBitmap', async () => ({ close }));
  return { posted, send: (data: BatchReply) => send(data), close, terminate };
}

afterEach(() => vi.unstubAllGlobals());

describe('GIF batch lifecycle', () => {
  it('keeps over-limit previews inspectable while rejecting the same result in a ZIP', async () => {
    const worker = simulateWorker();
    const output = encodeGifPreview(prepared, job, new AbortController().signal);
    await worker.posted;
    worker.send({ ...entry, bytes: new Uint8Array(131072) });
    const preview = await output;
    expect(preview.blob.size).toBe(131072);
    URL.revokeObjectURL(preview.url);
  });

  it('does not start a worker when the request has already expired', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(encodeGifPreview(prepared, job, controller.signal))
      .rejects.toMatchObject({ name: 'AbortError' });
  });

  it('delivers only a complete, ordered pack and cleans up its worker', async () => {
    const worker = simulateWorker();
    const progress = vi.fn();
    const output = encodeGifBatch(prepared, [job, job], new AbortController().signal, progress);
    await worker.posted;
    worker.send(entry);
    const next = { ...entry, fileName: 'other.gif' };
    worker.send(next);
    expect(await output).toEqual([entry, next]);
    expect(progress.mock.calls).toEqual([[1], [2]]);
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(worker.close).toHaveBeenCalledOnce();
  });

  it('cancels a partial batch when the source changes', async () => {
    const worker = simulateWorker();
    const controller = new AbortController();
    const output = encodeGifBatch(prepared, [job, job], controller.signal, vi.fn());
    await worker.posted;
    worker.send(entry);
    controller.abort();
    await expect(output).rejects.toMatchObject({ name: 'AbortError' });
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('shows a validation failure without exporting the partial pack', async () => {
    const worker = simulateWorker();
    const output = encodeGifBatch(prepared, [job], new AbortController().signal, vi.fn());
    await worker.posted;
    worker.send({ ...entry, bytes: new Uint8Array(131072) });
    await expect(output).rejects.toThrow('128KB未満');
    expect(worker.terminate).toHaveBeenCalledOnce();
  });
});

import type { BatchRequest, BatchReply } from './gifBatch';
import { encodeAnimatedGif } from './gifEncoder';

self.onmessage = ({ data }: MessageEvent<BatchRequest>) => {
  const { source, jobs } = data;
  try {
    for (const settings of jobs) {
      const result: BatchReply = encodeAnimatedGif(source, settings);
      self.postMessage(result);
    }
  } finally {
    source.canvas.close();
  }
};

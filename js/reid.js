// OSNet x0.25 Deep Person Re-ID (MIT, ~0.9 MB): extracts 512-D L2-normalized appearance embeddings
// so players stay uniquely locked across occlusions, same-shirt teammates, and court-end swaps.
import * as ort from 'onnxruntime-web';
import { fetchWithProgress } from './detector.js';
import { t } from './i18n.js';

const REID_W = 128;
const REID_H = 256;
const REID_BATCH = 16; // matches static model input [16, 3, 256, 128]
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

export class ReIdEmbedder {
  static async create(url = 'models/osnet_x0_25_msmt17.onnx', onProgress = null) {
    const bytes = await fetchWithProgress(url, onProgress, t('err.modelFetch'));
    const tries = 'gpu' in navigator ? ['webgpu', 'wasm'] : ['wasm'];
    for (const ep of tries) {
      try {
        const epCfg = ep === 'webgpu' ? { name: 'webgpu', powerPreference: 'high-performance' } : ep;
        const session = await ort.InferenceSession.create(bytes, { executionProviders: [epCfg], graphOptimizationLevel: 'all' });
        return new ReIdEmbedder(session, ep);
      } catch (_) {}
    }
    return null;
  }

  constructor(session, backend) {
    this.session = session;
    this.backend = backend;
    this.inputName = session.inputNames[0];
    this.outputName = session.outputNames[0];
    this.canvas = new OffscreenCanvas(REID_W, REID_H);
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.plane = REID_W * REID_H;
    this.input = new Float32Array(REID_BATCH * 3 * this.plane);
  }

  /**
   * Extract L2-normalized 512-D Re-ID embeddings for up to 16 bounding boxes in one batched ONNX call.
   * @param {HTMLCanvasElement|OffscreenCanvas} source
   * @param {Array<[number,number,number,number]>} boxes
   * @returns {Promise<Array<Float32Array|null>>}
   */
  async embedBatch(source, boxes) {
    if (!boxes?.length) return [];
    const n = Math.min(boxes.length, REID_BATCH);
    const P = this.plane;
    const swMax = source.width || 1, shMax = source.height || 1;
    this.input.fill(0);

    for (let b = 0; b < n; b++) {
      const [x1, y1, x2, y2] = boxes[b];
      const sx = Math.max(0, Math.floor(x1)), sy = Math.max(0, Math.floor(y1));
      const sw = Math.max(2, Math.min(swMax - sx, Math.ceil(x2 - sx)));
      const sh = Math.max(2, Math.min(shMax - sy, Math.ceil(y2 - sy)));
      this.ctx.drawImage(source, sx, sy, sw, sh, 0, 0, REID_W, REID_H);
      const rgba = this.ctx.getImageData(0, 0, REID_W, REID_H).data;
      const base = b * 3 * P;
      for (let p = 0, j = 0; p < P; p++, j += 4) {
        this.input[base + p] = (rgba[j] / 255 - MEAN[0]) / STD[0];
        this.input[base + P + p] = (rgba[j + 1] / 255 - MEAN[1]) / STD[1];
        this.input[base + 2 * P + p] = (rgba[j + 2] / 255 - MEAN[2]) / STD[2];
      }
    }

    const out = await this.session.run({
      [this.inputName]: new ort.Tensor('float32', this.input, [REID_BATCH, 3, REID_H, REID_W]),
    });
    const raw = out[this.outputName].data;
    const dim = out[this.outputName].dims?.[1] || 512;
    const embs = [];
    for (let b = 0; b < n; b++) {
      const off = b * dim;
      let norm = 0;
      for (let k = 0; k < dim; k++) norm += raw[off + k] * raw[off + k];
      norm = Math.sqrt(norm) || 1;
      const v = new Float32Array(dim);
      for (let k = 0; k < dim; k++) v[k] = raw[off + k] / norm;
      embs.push(v);
    }
    for (const tensor of Object.values(out)) tensor.dispose?.();
    return embs;
  }
}

/** Cosine similarity mapped to [0, 1] for unit-length Re-ID vectors. */
export function reidSimilarity(a, b) {
  if (!a || !b || a.length !== b.length) return null;
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return Math.max(0, Math.min(1, dot));
}

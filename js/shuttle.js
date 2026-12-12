// Shuttle tracking (Phase 3) with TrackNetV3 (MIT, github.com/qaz812345/TrackNetV3), gaps filled by WASB (see WasbTracker).
// Input: median background + 8 consecutive RGB frames at 512x288 → 8 heatmaps.
// analyzeShuttle(): cleans the trajectory, fills short gaps, detects hits, estimates shot speed, segments rallies.
import * as ort from 'onnxruntime-web';
import { fetchWithProgress } from './detector.js';
import { t } from './i18n.js';

export const TN_W = 512, TN_H = 288, TN_SEQ = 8;

// WebGPU's default NHWC layout gives wrong heatmaps for both shuttle models (onnxruntime-web 1.30.0): TrackNetV3's 8
// heatmaps all came out near the batch's first frame (the circle stood still, then jumped every 8 frames), WASB's
// were off too (max error 0.73 / 0.86 vs WASM). preferredLayout NCHW matches WASM exactly, ~40 % slower (~19 ms/frame
// each on this Mac). YOLO is fine with the default.
const provider = ep => (ep === 'webgpu' ? { name: 'webgpu', preferredLayout: 'NCHW' } : ep);

export class ShuttleTracker {
  static async create(url, onProgress) {
    const bytes = await fetchWithProgress(url, onProgress, t('err.shuttleFetch'));
    const errors = [];
    for (const ep of 'gpu' in navigator ? ['webgpu', 'wasm'] : ['wasm']) {
      try { return new ShuttleTracker(await ort.InferenceSession.create(bytes, { executionProviders: [provider(ep)] }), ep); }
      catch (e) { errors.push(`${ep}: ${e.message || e}`); }
    }
    throw new Error(t('err.shuttleOpen') + '\n' + errors.join('\n'));
  }

  constructor(session, backend) {
    this.session = session; this.backend = backend;
    this.canvas = new OffscreenCanvas(TN_W, TN_H);
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.plane = TN_W * TN_H;
    this.input = new Float32Array(3 * (TN_SEQ + 1) * this.plane);
    this.tiles = [{ crop: null, mask: null, input: this.input }];
    this.queue = [];          // frame indices waiting
    this.n = 0;
    this.crop = null;
  }

  /** Median background from sample frames (canvases), aligned to the zoomed court crop(s) when set. */
  setBackground(canvases, fullW = 0, fullH = 0) {
    const P = this.plane, n = canvases.length, vals = new Uint8Array(n);
    const tiles = this.tiles?.length ? this.tiles : [{ crop: this.crop, mask: this.mask, input: this.input }];
    for (const tile of tiles) {
      const crop = tile.crop;
      const datas = canvases.map(c => {
        if (crop && fullW > 0 && fullH > 0) {
          const sx = (crop[0] * c.width) / fullW, sy = (crop[1] * c.height) / fullH;
          const sw = (crop[2] * c.width) / fullW, sh = (crop[3] * c.height) / fullH;
          this.ctx.drawImage(c, sx, sy, sw, sh, 0, 0, TN_W, TN_H);
        } else {
          this.ctx.drawImage(c, 0, 0, TN_W, TN_H);
        }
        return this.ctx.getImageData(0, 0, TN_W, TN_H).data;
      });
      for (let p = 0; p < P; p++) for (let ch = 0; ch < 3; ch++) {
        for (let k = 0; k < n; k++) vals[k] = datas[k][p * 4 + ch];
        vals.sort();
        tile.input[ch * P + p] = vals[n >> 1] / 255;
      }
    }
  }

  /** Only accept shuttles inside this image polygon (full-res px), e.g. Court.airPolygon(); splits wide 1080p/4K courts into 2 overlapping zoomed tiles. */
  setRegion(poly, W, H) {
    this.crop = computeAirCrop(poly, W, H);
    this.mask = regionMask(poly, W, H, this.crop);
    const crops = computeAirTiles(poly, W, H);
    if (crops.length > 1) {
      this.tiles = crops.map((c, idx) => ({
        crop: c,
        mask: regionMask(poly, W, H, c),
        input: idx === 0 ? this.input : new Float32Array(3 * (TN_SEQ + 1) * this.plane),
      }));
    } else {
      this.tiles = [{ crop: this.crop, mask: this.mask, input: this.input }];
    }
  }

  /** Add a frame; returns [{frame, pos:[x,y]|null, cands:[[x,y,strength],…]}] (full-res px) when a batch of 8 is complete. */
  async push(source, frameIndex, W, H) {
    const P = this.plane, slot = this.queue.length, off = 3 * (slot + 1) * P;
    for (const tile of this.tiles) {
      const [rx, ry, rw, rh] = tile.crop || [0, 0, source.width || W, source.height || H];
      this.ctx.drawImage(source, rx, ry, rw, rh, 0, 0, TN_W, TN_H);
      const d = this.ctx.getImageData(0, 0, TN_W, TN_H).data, inp = tile.input;
      for (let p = 0, j = 0; p < P; p++, j += 4) { inp[off + p] = d[j] / 255; inp[off + P + p] = d[j + 1] / 255; inp[off + 2 * P + p] = d[j + 2] / 255; }
    }
    this.queue.push(frameIndex);
    return this.queue.length === TN_SEQ ? this.run(W, H) : [];
  }

  /** Flush a partial batch by repeating the last frame. */
  async flush(W, H) {
    const n = this.queue.length;
    if (!n) return [];
    const P = this.plane, last = 3 * n * P;
    for (const tile of this.tiles) {
      for (let s = n; s < TN_SEQ; s++) tile.input.copyWithin(3 * (s + 1) * P, last, last + 3 * P);
    }
    return (await this.run(W, H)).slice(0, n);
  }

  async run(W, H) {
    const frames = this.queue; this.queue = [];
    const perFrame = frames.map(() => []);
    for (const tile of this.tiles) {
      const out = await this.session.run({ [this.session.inputNames[0]]: new ort.Tensor('float32', tile.input, [1, 3 * (TN_SEQ + 1), TN_H, TN_W]) });
      const hm = out[this.session.outputNames[0]].data, P = this.plane;
      const crop = tile.crop || [0, 0, W, H];
      for (let k = 0; k < frames.length; k++) {
        const list = blobs(hm, k * P, crop, tile.mask);
        if (list.length) perFrame[k].push(...list);
      }
      for (const t of Object.values(out)) t.dispose?.();
    }
    const mergeDist = 18 * (W / 1280);
    return frames.map((f, k) => {
      const merged = mergeCands(perFrame[k], mergeDist).slice(0, MAX_CANDS);
      return { frame: f, pos: merged[0]?.slice(0, 2) ?? null, cands: merged };
    });
  }
}

/** Tight padded ROI box [x, y, w, h] over the playable airspace (zooms tiny 1080p/2160p shuttles into 512x288). */
function computeAirCrop(poly, W, H) {
  if (!poly?.length || !W || !H) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of poly) {
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  const padX = Math.round(W * 0.03), padY = Math.round(H * 0.03);
  const rx = Math.max(0, Math.floor(x0 - padX)), ry = Math.max(0, Math.floor(y0 - padY));
  const rx2 = Math.min(W, Math.ceil(x1 + padX)), ry2 = Math.min(H, Math.ceil(y1 + padY));
  const rw = rx2 - rx, rh = ry2 - ry;
  if (rw < 256 || rh < 144 || (rw * rh) >= W * H * 0.92) return null;
  return [rx, ry, rw, rh];
}

/** Split wide 1080p/4K court ROIs into 2 overlapping horizontal tiles so fast smashes stay >= 2x larger in 512x288. */
function computeAirTiles(poly, W, H) {
  const base = computeAirCrop(poly, W, H) || [0, 0, W, H];
  const [rx, ry, rw, rh] = base;
  if (W < 1920 || rw < W * 0.72) return [base];
  const tileW = Math.round(rw * 0.60);
  if (tileW < 512) return [base];
  return [
    [rx, ry, tileW, rh],
    [rx + rw - tileW, ry, tileW, rh],
  ];
}

function mergeCands(list, minDist) {
  const sorted = [...list].sort((a, b) => b[2] - a[2]);
  const kept = [];
  for (const c of sorted) {
    if (!kept.some(k => Math.hypot(k[0] - c[0], k[1] - c[1]) < minDist)) kept.push(c);
  }
  return kept;
}

/** polygon (full-res px) → 512x288 0/1 mask inside `crop`; null when no polygon */
function regionMask(poly, W, H, crop = null) {
  if (!poly?.length) return null;
  const [rx, ry, rw, rh] = crop || [0, 0, W, H];
  const c = new OffscreenCanvas(TN_W, TN_H), g = c.getContext('2d');
  g.beginPath();
  poly.forEach(([x, y], i) => g[i ? 'lineTo' : 'moveTo'](((x - rx) * TN_W) / rw, ((y - ry) * TN_H) / rh));
  g.fill();
  const a = g.getImageData(0, 0, TN_W, TN_H).data, mask = new Uint8Array(TN_W * TN_H);
  for (let p = 0; p < mask.length; p++) mask[p] = a[p * 4 + 3] > 127 ? 1 : 0;
  return mask;
}

// Assist model: WASB (MIT, github.com/nttcom/WASB-SBDT, BMVC 2023) — small HRNet, 3 RGB frames ImageNet-normalised
// @512x288 → 3 heatmaps; no background. Used only to fill frames where TrackNetV3 found nothing: compared by eye on
// "ต้า วา vs หมู ฟ้าช" 0–120 s it kept high lobs near the roof that TrackNetV3 lost (but hit legs / the net more often).
const WB_SEQ = 3, MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];
export class WasbTracker {
  static async create(url, onProgress) {
    const bytes = await fetchWithProgress(url, onProgress, t('err.shuttleFetch'));
    const errors = [];
    for (const ep of 'gpu' in navigator ? ['webgpu', 'wasm'] : ['wasm']) {
      try { return new WasbTracker(await ort.InferenceSession.create(bytes, { executionProviders: [provider(ep)] }), ep); }
      catch (e) { errors.push(`${ep}: ${e.message || e}`); }
    }
    throw new Error(t('err.shuttleOpen') + '\n' + errors.join('\n'));
  }

  constructor(session, backend) {
    this.session = session; this.backend = backend;
    this.canvas = new OffscreenCanvas(TN_W, TN_H);
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.plane = TN_W * TN_H;
    this.input = new Float32Array(3 * WB_SEQ * this.plane);
    this.reset();
  }
  reset() { this.queue = []; this.prev = null; }
  setRegion(poly, W, H) {
    this.crop = computeAirCrop(poly, W, H);
    this.mask = regionMask(poly, W, H, this.crop);
  }

  /** Add a frame; returns [{frame, pos:[x,y]|null, cands:[[x,y,heat],…]}] (full-res px) when a batch of 3 is complete. */
  async push(source, frameIndex, W, H) {
    const P = this.plane, off = 3 * this.queue.length * P;
    const [rx, ry, rw, rh] = this.crop || [0, 0, source.width || W, source.height || H];
    this.ctx.drawImage(source, rx, ry, rw, rh, 0, 0, TN_W, TN_H);
    const d = this.ctx.getImageData(0, 0, TN_W, TN_H).data, inp = this.input;
    for (let p = 0, j = 0; p < P; p++, j += 4) for (let ch = 0; ch < 3; ch++) inp[off + ch * P + p] = (d[j + ch] / 255 - MEAN[ch]) / STD[ch];
    this.queue.push(frameIndex);
    return this.queue.length === WB_SEQ ? this.run(W, H) : [];
  }

  async flush(W, H) {
    const n = this.queue.length;
    if (!n) return [];
    const P = this.plane, last = 3 * (n - 1) * P;
    for (let s = n; s < WB_SEQ; s++) this.input.copyWithin(3 * s * P, last, last + 3 * P);
    return (await this.run(W, H)).slice(0, n);
  }

  // WASB's online tracker: candidates within 300 px (at 1280 wide) of the previous pick, highest heat sum wins
  async run(W, H) {
    const frames = this.queue; this.queue = [];
    const out = await this.session.run({ [this.session.inputNames[0]]: new ort.Tensor('float32', this.input, [1, 3 * WB_SEQ, TN_H, TN_W]) });
    const hm = out[this.session.outputNames[0]].data, P = this.plane, gate = 340 * W / 1280;
    const crop = this.crop || [0, 0, W, H];
    const res = frames.map((f, k) => {
      const all = heatBlobs(hm, k * P, crop, this.mask);
      let c = all;
      if (this.prev) c = c.filter(b => Math.hypot(b.x - this.prev[0], b.y - this.prev[1]) < gate);
      const best = c.reduce((a, b) => (!a || b.score > a.score ? b : a), null);
      this.prev = best && [best.x, best.y];
      const cands = all.sort((a, b) => b.score - a.score).slice(0, MAX_CANDS).map(b => [b.x, b.y, b.score]);
      return { frame: f, pos: this.prev, cands };
    });
    for (const o of Object.values(out)) o.dispose?.();
    return res;
  }
}

// WASB postprocess: 8-connected regions of heatmap > 0.26 with shuttle morphology filter (drops wide smears & net-tape streaks)
function heatBlobs(hm, off, [rx, ry, rw, rh], mask, thr = 0.26) {
  const sx = rw / TN_W, sy = rh / TN_H;
  seen.fill(0);
  const res = [];
  for (let p = 0; p < TN_W * TN_H; p++) {
    if (hm[off + p] <= thr || seen[p]) continue;
    let sp = 0, a = 0, w = 0, wx = 0, wy = 0, peak = 0, x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
    stack[sp++] = p; seen[p] = 1;
    while (sp) {
      const q = stack[--sp], x = q % TN_W, y = (q / TN_W) | 0, v = hm[off + q];
      a++; w += v; wx += v * x; wy += v * y;
      if (v > peak) peak = v;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy, r = ny * TN_W + nx;
        if ((!dx && !dy) || nx < 0 || ny < 0 || nx >= TN_W || ny >= TN_H || seen[r] || hm[off + r] <= thr) continue;
        seen[r] = 1; stack[sp++] = r;
      }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (a > 180 || bw > 26 || bh > 26) continue;
    if (bw > 8 && bw / Math.max(1, bh) > 3.2) continue;
    const cx = wx / w, cy = wy / w;
    if (mask && !mask[Math.round(cy) * TN_W + Math.round(cx)]) continue;
    const score = peak * Math.sqrt(Math.min(a, 20));
    res.push({ x: rx + cx * sx, y: ry + cy * sy, score });
  }
  return res;
}

// connected regions of heatmap > 0.24 → weighted center with shuttle morphology filter (drops large clothes/net-tape blobs)
const MAX_CANDS = 10;
const seen = new Uint8Array(TN_W * TN_H), stack = new Int32Array(TN_W * TN_H);
function blobs(hm, off, [rx, ry, rw, rh], mask, thr = 0.24) {
  const sx = rw / TN_W, sy = rh / TN_H;
  seen.fill(0);
  const res = [];
  for (let p = 0; p < TN_W * TN_H; p++) {
    if (hm[off + p] <= thr || seen[p]) continue;
    let sp = 0, a = 0, heatSum = 0, peak = 0, x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
    stack[sp++] = p; seen[p] = 1;
    while (sp) {
      const q = stack[--sp], x = q % TN_W, y = (q / TN_W) | 0, v = hm[off + q];
      a++; heatSum += v;
      if (v > peak) peak = v;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const r of [q - 1, q + 1, q - TN_W, q + TN_W]) {
        if (r < 0 || r >= TN_W * TN_H || seen[r] || hm[off + r] <= thr) continue;
        if ((r === q - 1 && x === 0) || (r === q + 1 && x === TN_W - 1)) continue;
        seen[r] = 1; stack[sp++] = r;
      }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (a > 180 || bw > 26 || bh > 26) continue;
    if (bw > 8 && bw / Math.max(1, bh) > 3.2) continue;
    if (mask && !mask[((y0 + y1) >> 1) * TN_W + ((x0 + x1) >> 1)]) continue;
    // Score by peak sharpness instead of raw area so small fast shuttles beat dim wide shoe/shirt glares
    const score = peak * Math.sqrt(Math.min(a, 20));
    res.push([rx + ((x0 + x1 + 1) / 2) * sx, ry + ((y0 + y1 + 1) / 2) * sy, score]);
  }
  return res.sort((u, v) => v[2] - u[2]).slice(0, MAX_CANDS);
}

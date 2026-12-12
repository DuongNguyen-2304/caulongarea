// Map ByteTrack tracks to configured players: known IDs first (with jump check), then court-distance matching.
import { COURT_L, COURT_W, NET_Y } from './court.js';

const L_HIP = 11, R_HIP = 12;
const L_KNEE = 13, R_KNEE = 14;
const L_ANKLE = 15, R_ANKLE = 16;

function iou(a, b) {
  const x1 = Math.max(a[0], b[0]), y1 = Math.max(a[1], b[1]), x2 = Math.min(a[2], b[2]), y2 = Math.min(a[3], b[3]);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return inter / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter + 1e-9);
}

export const fpsAlpha = (a30, fps) => 1 - Math.pow(1 - a30, 30 / Math.max(fps, 1));
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const NET_SLACK = 0.6;           // m a player may reach past the net line (lunges / net kills)
const APP_W = 10;                // appearance weight: (1 - similarity) * APP_W metres
const APP_LEARN = 45;            // clean samples averaged into a shirt fingerprint, then frozen
const APP_VETO = 0.12;           // detection looks this much more like a same-side partner → not this player

/** 16-bin shirt colour histogram of the torso (uses Pose shoulders/hips polygon when available to exclude court background). */
export function torsoHist(ctx, box, kps = null) {
  const [x1, y1, x2, y2] = box, w = x2 - x1, h = y2 - y1;
  let X, Y, RW, RH;
  if (kps && kps[5 * 3 + 2] > 0.35 && kps[6 * 3 + 2] > 0.35 && kps[11 * 3 + 2] > 0.35 && kps[12 * 3 + 2] > 0.35) {
    const sx1 = Math.min(kps[5 * 3], kps[6 * 3], kps[11 * 3], kps[12 * 3]);
    const sx2 = Math.max(kps[5 * 3], kps[6 * 3], kps[11 * 3], kps[12 * 3]);
    const sy1 = Math.min(kps[5 * 3 + 1], kps[6 * 3 + 1]);
    const sy2 = Math.max(kps[11 * 3 + 1], kps[12 * 3 + 1]);
    const inset = (sx2 - sx1) * 0.14;
    X = Math.max(0, Math.round(sx1 + inset));
    Y = Math.max(0, Math.round(sy1));
    RW = Math.max(2, Math.round((sx2 - sx1) - 2 * inset));
    RH = Math.max(2, Math.round(sy2 - sy1));
  } else {
    X = Math.max(0, Math.round(x1 + 0.28 * w));
    Y = Math.max(0, Math.round(y1 + 0.20 * h));
    RW = Math.max(2, Math.round(0.44 * w));
    RH = Math.max(2, Math.round(0.28 * h));
  }
  let data;
  try { data = ctx.getImageData(X, Y, RW, RH).data; } catch { return null; }
  const hist = new Float32Array(16);
  let n = 0;
  for (let i = 0; i < data.length; i += 8) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), v = mx / 255, s = mx ? (mx - mn) / mx : 0;
    let bin;
    if (v < 0.2) bin = 0;
    else if (s < 0.22) bin = 1 + Math.min(2, Math.floor((v - 0.2) / 0.27));
    else {
      let hh = mx === r ? (g - b) / (mx - mn) : mx === g ? 2 + (b - r) / (mx - mn) : 4 + (r - g) / (mx - mn);
      hh = (hh * 60 + 360) % 360;
      bin = 4 + Math.min(11, Math.floor(hh / 30));
    }
    hist[bin]++; n++;
  }
  if (!n) return null;
  for (let k = 0; k < 16; k++) hist[k] /= n;
  return hist;
}
export const similarity = (a, b) => { let s = 0; for (let k = 0; k < 16; k++) s += Math.sqrt(a[k] * b[k]); return s; };
/** Chromatic-only Bhattacharyya similarity on HSV hue bins 4..15 (ignores black shorts/shadows/white glares). */
export function hueSimilarity(a, b) {
  if (!a || !b || a.length < 16 || b.length < 16) return null;
  let sa = 0, sb = 0;
  for (let k = 4; k < 16; k++) { sa += a[k]; sb += b[k]; }
  if (sa < 0.18 || sb < 0.18) return null;
  let s = 0;
  for (let k = 4; k < 16; k++) s += Math.sqrt((a[k] / sa) * (b[k] / sb));
  return s;
}
export const cosSim = (a, b) => {
  if (!a || !b || a.length !== b.length) return null;
  let dot = 0;
  for (let k = 0; k < a.length; k++) dot += a[k] * b[k];
  return Math.max(0, Math.min(1, dot));
};

export function footPoint(det) {
  const [x1, y1, x2, y2] = det.box;
  const boxH = Math.max(1, y2 - y1);
  const k = det.kps;
  if (!k) return [(x1 + x2) / 2, y2];

  // 1. Mắt cá chân (Ankles) với độ nhạy cao (> 0.20)
  const xs = [], ys = [];
  for (const j of [L_ANKLE, R_ANKLE]) {
    if (k[j * 3 + 2] > 0.20) {
      xs.push(k[j * 3]);
      ys.push(k[j * 3 + 1]);
    }
  }
  if (xs.length > 0) {
    const avgX = xs.reduce((a, b) => a + b, 0) / xs.length;
    // Điểm sàn dưới mắt cá chân ~2% chiều cao cơ thể
    const footY = Math.max(...ys) + 0.02 * boxH;
    return [avgX, Math.min(Math.max(footY, y1 + 0.5 * boxH), y2 + 0.04 * boxH)];
  }

  // 2. Suy luận sinh trắc học khi mắt cá chân bị mờ/che khuất: sử dụng khớp gối & hông
  const kneeXs = [], kneeYs = [];
  for (const j of [L_KNEE, R_KNEE]) {
    if (k[j * 3 + 2] > 0.20) {
      kneeXs.push(k[j * 3]);
      kneeYs.push(k[j * 3 + 1]);
    }
  }
  const hipYs = [];
  for (const j of [L_HIP, R_HIP]) {
    if (k[j * 3 + 2] > 0.20) hipYs.push(k[j * 3 + 1]);
  }

  if (kneeYs.length > 0 && hipYs.length > 0) {
    const avgKneeY = kneeYs.reduce((a, b) => a + b, 0) / kneeYs.length;
    const avgHipY = hipYs.reduce((a, b) => a + b, 0) / hipYs.length;
    const legH = avgKneeY - avgHipY;
    if (legH > 0.12 * boxH) {
      // Chiều dài từ gối xuống bàn chân xấp xỉ chiều dài từ hông xuống gối
      const estFootY = avgKneeY + legH * 0.95;
      const avgKneeX = kneeXs.reduce((a, b) => a + b, 0) / kneeXs.length;
      return [avgKneeX, Math.max(y2, estFootY)];
    }
  }

  // 3. Fallback: tâm đáy bounding box
  return [(x1 + x2) / 2, y2];
}

/**
 * Nhận diện khán giả/trọng tài ngồi ghế ngoài đường biên sân để loại bỏ khỏi tracking.
 * VĐV đang thi đấu luôn ở tư thế đứng/di chuyển có tỷ lệ thân h/w >= 1.5,
 * trong khi người ngồi ghế bị nén dọc (h/w < 1.38) và không có khớp chân đứng thẳng.
 */
export function isSeatedSpectator(det, court) {
  if (!det || !det.box) return false;
  const [x1, y1, x2, y2] = det.box;
  const w = Math.max(1, x2 - x1), h = Math.max(1, y2 - y1);
  const aspect = h / w;

  const courtPos = det.court || (court && court.toCourt(det.foot?.[0] ?? (x1 + x2) / 2, det.foot?.[1] ?? y2));
  if (!courtPos) return true;

  const cW = court?.W || COURT_W, cL = court?.L || COURT_L;
  const isOutside = courtPos[0] < -0.1 || courtPos[0] > cW + 0.1 || courtPos[1] < -0.1 || courtPos[1] > cL + 0.1;
  const nearEdge = courtPos[0] < 0.45 || courtPos[0] > cW - 0.45 || courtPos[1] < 0.65 || courtPos[1] > cL - 0.65;
  if (!isOutside && !nearEdge) return false; // Nằm sâu trong vạch sân không bao giờ là khán giả/trọng tài ngồi

  const isTennis = court?.sport === 'tennis';
  const k = det.kps;

  // Trọng tài biên ngồi sau biển quảng cáo sát biên: chân bị che khuất khiến đáy box rơi vào mép trong sân
  if (!isOutside && nearEdge) {
    if (k) {
      const ankleMax = Math.max(k[L_ANKLE * 3 + 2] || 0, k[R_ANKLE * 3 + 2] || 0);
      const kneeMax = Math.max(k[L_KNEE * 3 + 2] || 0, k[R_KNEE * 3 + 2] || 0);
      if (ankleMax < 0.20 && kneeMax < 0.25 && aspect < 1.42) return true;
    }
    return false;
  }

  // 1. Tỷ lệ thân người ngồi ghế (hình vuông hoặc bè ngang)
  if (aspect < (isTennis ? 1.25 : 1.38)) return true;

  // 2. Kiểm tra pose: nếu có keypoints ngoài sân mà không có cả đầu gối lẫn mắt cá chân (bị che bởi ghế/biển quảng cáo) -> khán giả/trọng tài ngồi
  if (k) {
    const ankleMax = Math.max(k[L_ANKLE * 3 + 2] || 0, k[R_ANKLE * 3 + 2] || 0);
    const kneeMax = Math.max(k[L_KNEE * 3 + 2] || 0, k[R_KNEE * 3 + 2] || 0);
    if (ankleMax < 0.22 && kneeMax < 0.30) return true;
    if (ankleMax < 0.25 && kneeMax < 0.35 && aspect < 1.60) return true;
  }

  return false;
}

export function defaultAnchors(players, court = null) {
  const cW = court?.W || COURT_W, cL = court?.L || COURT_L;
  const teams = [...new Set(players.map((p, i) => p.team || String(i)))];
  const groups = {};
  players.forEach((p, i) => {
    const side = p.side || (teams.indexOf(p.team || String(i)) % 2 === 0 ? 'far' : 'near');
    (groups[side] ||= []).push(i);
  });
  const anchors = [];
  for (const [side, idxs] of Object.entries(groups)) {
    const y = cL * (side === 'far' ? 0.25 : 0.75);
    idxs.forEach((i, k) => { anchors[i] = [cW * (k + 1) / (idxs.length + 1), y]; });
  }
  return anchors;
}

export class PlayerTracker {
  constructor(cfg, court, fps, seeds = {}) {
    this.court = court;
    this.fps = fps || 30;
    const netY = court?.netY || NET_Y;
    const t = cfg.tracking, s = cfg.smoothing;
    this.maxSpeed = t.maxSpeed; this.maxJump = t.maxJump; this.lostTtl = t.lostTtl;
    this.aPos = fpsAlpha(s.posAlpha, fps);
    this.aTag = fpsAlpha(s.tagAlpha, fps);
    this.aKps = fpsAlpha(0.62, fps);
    const anchors = defaultAnchors(cfg.players, court);
    this.players = cfg.players.map((p, i) => ({
      idx: i, name: p.name, color: p.color, team: p.team,
      half: (p.side || (anchors[i][1] < netY ? 'far' : 'near')) === 'far' ? 0 : 1,
      // shirt fingerprint + optional OSNet 512-D Re-ID embedding
      app: p.hist?.length === 16 ? Float32Array.from(p.hist) : null, appN: p.hist?.length === 16 ? APP_LEARN : 0, appSum: null,
      reid: p.reid?.length === 512 ? Float32Array.from(p.reid) : null, reidN: p.reid?.length === 512 ? APP_LEARN : 0, reidSum: null,
      anchor: seeds[i] || anchors[i],
      pos: null, head: null, box: null, kps: null, trackId: null,
      vel: [0, 0],
      visible: false, everSeen: false, lastSeen: -1e9,
    }));
    this.owner = new Map();       // track id -> player idx
    this.lastDets = [];
    this._swapVotes = 0;
    this.swaps = [];              // recorded automatic court-end swaps [{ t }]
  }

  refPos(p) { return p.everSeen ? p.pos : p.anchor; }
  predPos(p, t) {
    if (!p.everSeen) return p.anchor;
    const dt = Math.max(0, Math.min(t - p.lastSeen, 0.45));
    return [
      p.pos[0] + (p.vel?.[0] || 0) * dt,
      p.pos[1] + (p.vel?.[1] || 0) * dt
    ];
  }
  gate(p, t) {
    if (!p.everSeen) {
      // Frame đầu: nếu đã có dấu vân tay màu áo từ bước chọn VĐV, mở rộng bán kính tìm trên đúng nửa sân
      // (giúp tìm lại VĐV chuẩn ngay giây đầu ngay cả khi user chấm VĐV ở giây thứ 5-10!)
      if (p.app) return this.court?.sport === 'tennis' ? 9.0 : 6.0;
      return this.court?.sport === 'tennis' ? 3.8 : 2.5;
    }
    return Math.min(this.maxJump + this.maxSpeed * Math.max(t - p.lastSeen, 0), this.court?.sport === 'tennis' ? 6.5 : 4.5);
  }
  /** hard rule: players never change court half (end changes are not handled) */
  onSide(p, d) {
    const netY = this.court?.netY || NET_Y;
    return p.half === 0 ? d.court[1] < netY + NET_SLACK : d.court[1] > netY - NET_SLACK;
  }
  getApp(p) {
    if (p.app) return p.app;
    if (p.appN >= 10 && p.appSum) return p.appSum.map(v => v / p.appN);
    return null;
  }

  getReid(p) {
    if (p.reid) return p.reid;
    if (p.reidN >= 6 && p.reidSum) {
      let n = 0;
      for (let k = 0; k < p.reidSum.length; k++) n += p.reidSum[k] * p.reidSum[k];
      n = Math.sqrt(n) || 1;
      return p.reidSum.map(v => v / n);
    }
    return null;
  }

  sim(p, d) {
    const app = this.getApp(p);
    const shirtS = app && d.hist ? similarity(app, d.hist) : null;
    const pReid = this.getReid(p);
    const reidS = pReid && d.reid ? cosSim(pReid, d.reid) : null;
    if (shirtS !== null && reidS !== null) return 0.40 * shirtS + 0.60 * reidS;
    return reidS ?? shirtS;
  }

  /** Chỉ dựa vào màu áo nếu 2 người chơi cùng sân mặc đồ khác màu rõ rệt */
  hasDistinctShirts(p) {
    const appP = this.getApp(p);
    if (!appP) return false;
    const partner = this.players.find(o => o.idx !== p.idx && o.half === p.half && this.getApp(o));
    if (!partner) return false;
    return similarity(appP, this.getApp(partner)) < 0.78;
  }

  /** true when d clearly does not match p: either looks much more like partner or totally unlike p's shirt */
  vetoed(p, d) {
    const app = this.getApp(p);
    const shirtS = app && d.hist ? similarity(app, d.hist) : null;
    // Khóa cứng màu áo: nếu khác hẳn màu áo VĐV (vd trọng tài biên áo xanh lá vs VĐV áo xanh dương),
    // loại bỏ ngay bất kể điểm OSNet Re-ID hay quần đen/bóng đổ có tương đồng
    if ((p.app || p.appN >= 12) && shirtS !== null && shirtS < 0.34) {
      return true;
    }
    const hueS = app && d.hist ? hueSimilarity(app, d.hist) : null;
    if ((p.app || p.appN >= 12) && hueS !== null && hueS < 0.25) {
      return true;
    }

    const mine = this.sim(p, d);
    if (mine === null) return false;

    // 1. Phạt nếu ứng viên khác biệt hoàn toàn với VĐV (đã xác định từ đầu hoặc đã học)
    if ((p.app || p.appN >= 15) && mine < 0.28) {
      return true;
    }

    // 2. Đánh đôi: nếu đồng đội cùng sân mặc đồ khác màu rõ rệt và ứng viên d giống đồng đội hơn
    if (this.hasDistinctShirts(p)) {
      const partner = this.players.find(q => q !== p && q.half === p.half && this.getApp(q));
      if (partner) {
        const partSim = this.sim(partner, d);
        if (partSim !== null && partSim > mine + APP_VETO) return true;
      }
    }
    return false;
  }

  cost(p, d, t) {
    const pred = this.predPos(p, t);
    let c = dist(d.court, pred);
    // Khóa người chơi: ưu tiên cao nếu trackId trùng khớp với frame trước
    if (p.trackId === d.tid) c *= 0.35;
    // Tính tương đồng tỷ lệ chiều cao bounding box
    if (p.box) {
      const h0 = p.box[3] - p.box[1], h1 = d.box[3] - d.box[1];
      const hRatio = Math.max(h0, h1) / Math.max(1, Math.min(h0, h1));
      if (hRatio > 2.0) c += 1.8;
    }
    // So khớp màu áo (cả đánh đơn và đánh đôi có phân biệt áo)
    const s = this.sim(p, d);
    if (s !== null) {
      if (s < 0.40) c += 5.0 * (1 - s); // Phạt nặng nếu màu áo khác biệt
      else if (s > 0.75) c *= 0.85; // Ưu tiên ứng viên có màu áo trùng khớp cao
    }
    return c;
  }

  /** Automatic Court-End Swap detector: compares cross-half vs same-half shirt similarity on clean frames. */
  _checkCourtSwap(dets, t, isCut = false) {
    const netY = this.court?.netY || NET_Y;
    const pFar = this.players.filter(p => p.half === 0 && this.getApp(p));
    const pNear = this.players.filter(p => p.half === 1 && this.getApp(p));
    if (!pFar.length || !pNear.length) return false;

    const dFar = dets.filter(d => d.hist && d.court[1] < netY - 0.5);
    const dNear = dets.filter(d => d.hist && d.court[1] > netY + 0.5);
    if (!dFar.length || !dNear.length) return false;

    const bestMatchMean = (ps, ds) => {
      if (ps.length === 1) return Math.max(...ds.map(d => this.sim(ps[0], d) ?? 0));
      let best = 0;
      for (let i = 0; i < ds.length; i++) {
        for (let j = 0; j < ds.length; j++) {
          if (ds.length > 1 && i === j) continue;
          const s = ((this.sim(ps[0], ds[i]) ?? 0) + (this.sim(ps[1], ds[j]) ?? 0)) / 2;
          if (s > best) best = s;
        }
      }
      return best;
    };

    const sameScore = (bestMatchMean(pFar, dFar) + bestMatchMean(pNear, dNear)) / 2;
    const swapScore = (bestMatchMean(pFar, dNear) + bestMatchMean(pNear, dFar)) / 2;
    const needVotes = isCut ? 1 : 8;

    if (swapScore - sameScore > 0.14 && swapScore > 0.52) {
      this._swapVotes = isCut ? needVotes : this._swapVotes + 1;
      if (this._swapVotes >= needVotes) {
        this._swapVotes = 0;
        const cW = this.court?.W || COURT_W, cL = this.court?.L || COURT_L;
        for (const p of this.players) {
          p.half = p.half === 0 ? 1 : 0;
          p.trackId = null;
          p.vel = [0, 0];
          p.everSeen = false;
          p.anchor = p.pos ? [cW - p.pos[0], cL - p.pos[1]] : [cW / 2, cL * (p.half === 0 ? 0.25 : 0.75)];
        }
        this.owner.clear();
        this.swaps.push({ t });
        return true;
      }
    } else {
      this._swapVotes = Math.max(0, this._swapVotes - 1);
    }
    return false;
  }

  /** tracks: ByteTrack output; frameCtx: 2D context of the current frame (for shirt colours) */
  update(tracks, t, frameCtx = null, isCut = false) {
    const dets = [];
    for (const d of tracks) {
      const foot = footPoint(d), court = this.court.toCourt(foot[0], foot[1]);
      if (court && this.court.inPlay(court)) {
        const hist = d.hist || (frameCtx ? torsoHist(frameCtx, d.box, d.kps) : null);
        const cand = { ...d, foot, court, hist };
        if (!isSeatedSpectator(cand, this.court)) {
          dets.push(cand);
        }
      }
    }
    this.lastDets = dets;
    if (isCut) {
      this.owner.clear();
      for (const p of this.players) { p.trackId = null; p.vel = [0, 0]; }
    }
    this._checkCourtSwap(dets, t, isCut);
    const assigned = new Map(), used = new Set();

    // 1) Giữ khóa track ID đang theo dõi — nếu cùng nửa sân và trong phạm vi chuyển động hợp lý
    const cands = new Map();
    dets.forEach((d, di) => {
      const pi = this.owner.get(d.tid);
      if (pi === undefined) return;
      const p = this.players[pi];
      const dd = p.everSeen ? dist(d.court, this.predPos(p, t)) : 0;
      const s = this.sim(p, d);
      const shirtMismatch = s !== null && s < 0.25;
      const ok = this.onSide(p, d) && (!p.everSeen || dd <= this.gate(p, t)) && !this.vetoed(p, d) && !shirtMismatch;
      if (!ok) { this.owner.delete(d.tid); return; }
      if (!cands.has(pi) || dd < cands.get(pi)[0]) cands.set(pi, [dd, di]);
    });
    for (const [pi, [, di]] of cands) { assigned.set(pi, di); used.add(di); }

    // 2) Ghép cặp tối ưu cho từng nửa sân (Bipartite matching) tránh hoán đổi người chơi khi giao cắt
    for (const half of [0, 1]) {
      const unassignedPlayers = this.players.filter(p => p.half === half && !assigned.has(p.idx));
      const availDets = [];
      dets.forEach((d, di) => {
        if (!used.has(di) && this.onSide({ half }, d)) availDets.push(di);
      });
      if (unassignedPlayers.length === 1 && availDets.length >= 1) {
        const p = unassignedPlayers[0];
        let bestDi = -1, minCost = Infinity;
        for (const di of availDets) {
          if (this.vetoed(p, dets[di])) continue;
          const c = this.cost(p, dets[di], t);
          if (c < minCost && dist(dets[di].court, this.predPos(p, t)) <= this.gate(p, t)) {
            minCost = c; bestDi = di;
          }
        }
        if (bestDi >= 0) {
          assigned.set(p.idx, bestDi); used.add(bestDi);
          if (!this.owner.has(dets[bestDi].tid)) this.owner.set(dets[bestDi].tid, p.idx);
        }
      } else if (unassignedPlayers.length >= 2 && availDets.length >= 2) {
        // Đánh đôi: giải bài toán ghép cặp tối thiểu hóa tổng khoảng cách Cost A-1 + B-2 vs Cost A-2 + B-1
        const [pA, pB] = unassignedPlayers;
        let bestPair = null, minTotalCost = Infinity;
        for (let i = 0; i < availDets.length; i++) {
          for (let j = 0; j < availDets.length; j++) {
            if (i === j) continue;
            const diA = availDets[i], diB = availDets[j];
            if (this.vetoed(pA, dets[diA]) || this.vetoed(pB, dets[diB])) continue;
            const costA = this.cost(pA, dets[diA], t);
            const costB = this.cost(pB, dets[diB], t);
            const total = costA + costB;
            if (total < minTotalCost &&
                dist(dets[diA].court, this.predPos(pA, t)) <= this.gate(pA, t) &&
                dist(dets[diB].court, this.predPos(pB, t)) <= this.gate(pB, t)) {
              minTotalCost = total; bestPair = [diA, diB];
            }
          }
        }
        if (bestPair) {
          assigned.set(pA.idx, bestPair[0]); used.add(bestPair[0]);
          assigned.set(pB.idx, bestPair[1]); used.add(bestPair[1]);
          if (!this.owner.has(dets[bestPair[0]].tid)) this.owner.set(dets[bestPair[0]].tid, pA.idx);
          if (!this.owner.has(dets[bestPair[1]].tid)) this.owner.set(dets[bestPair[1]].tid, pB.idx);
        }
      }
    }

    // 3) Greedy fallback cho các trường hợp còn lại
    const pairs = [];
    for (const p of this.players) {
      if (assigned.has(p.idx)) continue;
      dets.forEach((d, di) => { if (!used.has(di) && this.onSide(p, d) && !this.vetoed(p, d)) pairs.push([this.cost(p, d, t), p.idx, di]); });
    }
    pairs.sort((a, b) => a[0] - b[0]);
    for (const [c, pi, di] of pairs) {
      const p = this.players[pi];
      if (assigned.has(pi) || used.has(di) || dist(dets[di].court, this.predPos(p, t)) > this.gate(p, t)) continue;
      assigned.set(pi, di); used.add(di);
      if (!this.owner.has(dets[di].tid)) this.owner.set(dets[di].tid, pi);
    }

    for (const p of this.players) {
      if (assigned.has(p.idx)) this.apply(p, dets[assigned.get(p.idx)], t);
      else p.visible = false;
    }
    // learn a shirt fingerprint & OSNet Re-ID embedding once (clean, non-overlapping frames only), then freeze
    for (const [pi, di] of assigned) {
      const p = this.players[pi], d = dets[di];
      const isolated = !dets.some((o, oi) => oi !== di && iou(o.box, d.box) > 0.02);
      if (!isolated) continue;
      if (p.appN < APP_LEARN && d.hist) {
        p.appSum ||= new Float32Array(16);
        for (let k = 0; k < 16; k++) p.appSum[k] += d.hist[k];
        if (++p.appN === APP_LEARN) p.app = p.appSum.map(v => v / APP_LEARN);
      }
      if (p.reidN < APP_LEARN && d.reid) {
        p.reidSum ||= new Float32Array(d.reid.length);
        for (let k = 0; k < d.reid.length; k++) p.reidSum[k] += d.reid[k];
        if (++p.reidN === APP_LEARN) {
          let norm = 0;
          for (let k = 0; k < p.reidSum.length; k++) norm += p.reidSum[k] * p.reidSum[k];
          norm = Math.sqrt(norm) || 1;
          p.reid = p.reidSum.map(v => v / norm);
        }
      }
    }
    return this.players;
  }

  apply(p, d, t) {
    const head = [(d.box[0] + d.box[2]) / 2, d.box[1]];
    if (!p.everSeen || t - p.lastSeen > this.lostTtl * 2) {
      p.pos = [...d.court]; p.head = head;
      p.vel = [0, 0];
    } else {
      const dt = t - p.lastSeen;
      if (dt > 1e-3 && dt < 0.5) {
        const rawVx = (d.court[0] - p.pos[0]) / dt;
        const rawVy = (d.court[1] - p.pos[1]) / dt;
        const vMag = Math.hypot(rawVx, rawVy);
        if (vMag <= this.maxSpeed * 1.5) {
          p.vel = [
            (p.vel ? p.vel[0] : 0) * 0.5 + rawVx * 0.5,
            (p.vel ? p.vel[1] : 0) * 0.5 + rawVy * 0.5
          ];
        }
      }
      const boxH = Math.max(1, d.box[3] - d.box[1]), boxW = Math.max(1, d.box[2] - d.box[0]);
      const posAlpha = (boxH / boxW < 1.15) ? this.aPos * 0.45 : this.aPos; // damp diving/falling floor homography spikes
      p.pos = [p.pos[0] + posAlpha * (d.court[0] - p.pos[0]), p.pos[1] + posAlpha * (d.court[1] - p.pos[1])];
      p.head = [p.head[0] + this.aTag * (head[0] - p.head[0]), p.head[1] + this.aTag * (head[1] - p.head[1])];
    }
    let smoothKps = d.kps;
    if (d.kps && p.kps && p.everSeen && t - p.lastSeen <= 0.35) {
      const headDist = p.head ? Math.hypot(head[0] - p.head[0], head[1] - p.head[1]) : 999;
      const boxH = Math.max(20, d.box[3] - d.box[1]);
      if (headDist <= boxH * 0.55) {
        smoothKps = new Float32Array(d.kps.length);
        for (let j = 0; j < 17; j++) {
          const i3 = j * 3;
          const nc = d.kps[i3 + 2], oc = p.kps[i3 + 2];
          if (nc > 0.25 && oc > 0.25) {
            smoothKps[i3] = p.kps[i3] + this.aKps * (d.kps[i3] - p.kps[i3]);
            smoothKps[i3 + 1] = p.kps[i3 + 1] + this.aKps * (d.kps[i3 + 1] - p.kps[i3 + 1]);
            smoothKps[i3 + 2] = nc;
          } else {
            smoothKps[i3] = d.kps[i3];
            smoothKps[i3 + 1] = d.kps[i3 + 1];
            smoothKps[i3 + 2] = nc;
          }
        }
      }
    }
    p.box = d.box; p.kps = smoothKps; p.trackId = d.tid;
    p.visible = true; p.everSeen = true; p.lastSeen = t;
  }

  drawable(p, t) { return p.everSeen && (p.visible || t - p.lastSeen <= this.lostTtl); }

  bindings() {
    const out = {};
    for (const [tid, pi] of [...this.owner].sort((a, b) => a[0] - b[0])) (out[this.players[pi].name] ||= []).push(tid);
    return out;
  }
}

/**
 * Detection every `stride` frames leaves players' positions held in between (rings step, racket zones lag up to
 * stride - 1 frames). After pass 1, interpolate linearly between two detected frames where the player was seen in both:
 * snapshot pos/head/kps and the analysis boxes [x1, y1, x2, y2, idx, courtX, courtY]. Frames after the last detection hold.
 */
export function interpolateBetween(snaps, boxes, stride, sceneCuts = null) {
  if (stride <= 1) return;
  const cutSet = sceneCuts ? new Set(sceneCuts) : null;
  const lerp = (a, b, f) => a.map((v, k) => v + (b[k] - v) * f);
  for (let a = 0; a + stride < snaps.length; a += stride) {
    const b = a + stride;
    if (cutSet) {
      let crossesCut = false;
      for (let i = a + 1; i <= b; i++) if (cutSet.has(i)) { crossesCut = true; break; }
      if (crossesCut) continue;
    }
    snaps[a].players.forEach((pa, pi) => {
      const pb = snaps[b].players[pi];
      for (let i = a + 1; i < b; i++) {
        const p = snaps[i].players[pi], f = (i - a) / stride;
        if (pa.pos && pb?.pos) {
          p.pos = lerp(pa.pos, pb.pos, f);
          p.show = pa.show || pb.show;
          p.seen = pa.seen || pb.seen;
        }
        if (pa.head && pb?.head) p.head = lerp(pa.head, pb.head, f);
        if (pa.kps && pb?.kps) {
          const courtJump = pa.pos && pb?.pos ? Math.hypot(pa.pos[0] - pb.pos[0], pa.pos[1] - pb.pos[1]) : 0;
          const headJump = pa.head && pb?.head ? Math.hypot(pa.head[0] - pb.head[0], pa.head[1] - pb.head[1]) : 0;
          if (courtJump <= 2.2 && headJump <= 120) {
            p.kps = Array.from(pa.kps, (v, k) => v + (pb.kps[k] - v) * f);
          } else {
            p.kps = f < 0.5 ? pa.kps : pb.kps;
          }
        }
        if (snaps[a].dist && snaps[b].dist) {
          snaps[i].dist[pi] = snaps[a].dist[pi] + (snaps[b].dist[pi] - snaps[a].dist[pi]) * f;
        }
        if (snaps[a].sta && snaps[b].sta) {
          snaps[i].sta[pi] = snaps[a].sta[pi] + (snaps[b].sta[pi] - snaps[a].sta[pi]) * f;
        }
        if (snaps[a].staFrac && snaps[b].staFrac) {
          snaps[i].staFrac[pi] = snaps[a].staFrac[pi] + (snaps[b].staFrac[pi] - snaps[a].staFrac[pi]) * f;
        }
      }
    });
    for (const ba of boxes[a]) {
      const bb = boxes[b].find(x => x[4] === ba[4]);
      if (!bb) continue;
      for (let i = a + 1; i < b; i++) {
        const f = (i - a) / stride, v = [...lerp(ba.slice(0, 4), bb.slice(0, 4), f), ba[4], ...lerp(ba.slice(5), bb.slice(5), f)];
        const j = boxes[i].findIndex(x => x[4] === ba[4]);
        if (j >= 0) boxes[i][j] = v; else boxes[i].push(v);
      }
    }
  }
}

// Multi-Sport Court geometry: Badminton, Pickleball, Tennis.
// Court coords (m): x = width, y = length, net at length / 2.

export const SPORT_CONFIGS = {
  badminton: {
    name: 'Cầu lông (Badminton)',
    W: 6.1,
    L: 13.4,
    marginM: 1.1,
    marginSides: 1.0,
    marginEnds: 1.2,
    shortService: 1.98,
    longServiceD: 0.76,
    singlesIn: 0.46,
    postHeight: 1.55, // BWF net post height (m)
    lines: (W, L) => {
      const netY = L / 2, s1 = netY - 1.98, s2 = netY + 1.98, sIn = 0.46, lsd = 0.76;
      return [
        [[0, 0], [W, 0]], [[0, L], [W, L]],
        [[0, 0], [0, L]], [[W, 0], [W, L]],
        [[sIn, 0], [sIn, L]], [[W - sIn, 0], [W - sIn, L]],
        [[0, lsd], [W, lsd]], [[0, L - lsd], [W, L - lsd]],
        [[0, s1], [W, s1]], [[0, s2], [W, s2]],
        [[W / 2, 0], [W / 2, s1]], [[W / 2, s2], [W / 2, L]],
      ];
    },
    speedRanks: [
      { rank: 'SSS', name: 'SIÊU CÚ ĐẬP (GODLIKE)', color: '#D96BFF', min: 400 },
      { rank: 'SS', name: 'ĐẬP SẤM SÉT (MONSTER)', color: '#FF3D7F', min: 320 },
      { rank: 'S', name: 'CÚ ĐẬP MẠNH (SMASH)', color: '#FF9100', min: 250 },
      { rank: 'A', name: 'ĐÁNH UY LỰC (POWER)', color: '#FFC400', min: 180 },
      { rank: 'B', name: 'TẠT CẦU (DRIVE)', color: '#7CFF4F', min: 100 },
      { rank: 'C', name: 'GÀI CẦU / CHẠM (TOUCH)', color: '#9FB4D0', min: 0 },
    ]
  },
  pickleball: {
    name: 'Pickleball',
    W: 6.10, // 20 feet
    L: 13.41, // 44 feet
    marginM: 1.2,
    marginSides: 1.0,
    marginEnds: 1.3,
    kitchen: 2.13, // 7 feet Non-Volley Zone
    postHeight: 0.914, // USAPA 36 inches net post height (m)
    lines: (W, L) => {
      const netY = L / 2, k1 = netY - 2.13, k2 = netY + 2.13;
      return [
        [[0, 0], [W, 0]], [[0, L], [W, L]], // 2 Đường biên ngang (baseline)
        [[0, 0], [0, L]], [[W, 0], [W, L]], // 2 Đường biên dọc (sidelines)
        [[0, k1], [W, k1]], [[0, k2], [W, k2]], // Vạch bếp (Kitchen / Non-Volley Zone)
        [[W / 2, 0], [W / 2, k1]], [[W / 2, k2], [W / 2, L]], // Đường trung tâm chia ô giao bóng
        [[0, netY], [W, netY]], // Đường lưới
      ];
    },
    speedRanks: [
      { rank: 'SSS', name: 'SPEEDUP ĐỈNH CAO', color: '#D96BFF', min: 100 },
      { rank: 'SS', name: 'ĐẬP CẦU LỬA (FIRE SMASH)', color: '#FF3D7F', min: 85 },
      { rank: 'S', name: 'TĂNG TỐC (SPEEDUP)', color: '#FF9100', min: 70 },
      { rank: 'A', name: 'BẮN DRIVE MẠNH', color: '#FFC400', min: 55 },
      { rank: 'B', name: 'THẢ BÓNG (DROP)', color: '#7CFF4F', min: 35 },
      { rank: 'C', name: 'GÀI BẾP (DINK)', color: '#9FB4D0', min: 0 },
    ]
  },
  tennis: {
    name: 'Quần vợt (Tennis)',
    W: 10.97, // 36 feet doubles
    L: 23.77, // 78 feet
    marginM: 5.5,
    marginSides: 3.5, // 3.5m rộng ngoài biên dọc cho các pha cứu bóng góc hẹp
    marginEnds: 6.5,  // 6.5m sâu sau vạch đáy baseline cho các pha đánh cuối sân
    singlesIn: 1.37, // 4.5 feet each side
    serviceDist: 6.40, // 21 feet from net
    postHeight: 1.07, // ITF 3ft 6in net post height (m)
    lines: (W, L) => {
      const netY = L / 2, sDist = 6.40, sIn = 1.37;
      const s1 = netY - sDist, s2 = netY + sDist;
      return [
        [[0, 0], [W, 0]], [[0, L], [W, L]], // Baselines
        [[0, 0], [0, L]], [[W, 0], [W, L]], // Doubles sidelines
        [[sIn, 0], [sIn, L]], [[W - sIn, 0], [W - sIn, L]], // Singles sidelines
        [[sIn, s1], [W - sIn, s1]], [[sIn, s2], [W - sIn, s2]], // Service lines
        [[W / 2, s1], [W / 2, s2]], // Center service line
        [[0, netY], [W, netY]], // Net line
      ];
    },
    speedRanks: [
      { rank: 'SSS', name: 'GIAO BÓNG TIA CHỚP (ACE)', color: '#D96BFF', min: 190 },
      { rank: 'SS', name: 'CÚ ĐẬP SẤM SÉT (SMASH)', color: '#FF3D7F', min: 160 },
      { rank: 'S', name: 'CÚ WINNER UY LỰC', color: '#FF9100', min: 130 },
      { rank: 'A', name: 'BÓNG BỀN MẠNH (DRIVE)', color: '#FFC400', min: 100 },
      { rank: 'B', name: 'CẮT BÓNG (SLICE)', color: '#7CFF4F', min: 70 },
      { rank: 'C', name: 'BỎ NHỎ (DROP SHOT)', color: '#9FB4D0', min: 0 },
    ]
  }
};

export let CURRENT_SPORT = 'badminton';
export const setSport = (s) => { if (SPORT_CONFIGS[s]) CURRENT_SPORT = s; };
export const getSportConfig = (s = CURRENT_SPORT) => SPORT_CONFIGS[s] || SPORT_CONFIGS.badminton;

export const COURT_W = 6.1;
export const COURT_L = 13.4;
export const NET_Y = COURT_L / 2;

export function courtLines(sport = CURRENT_SPORT) {
  const cfg = getSportConfig(sport);
  return cfg.lines(cfg.W, cfg.L);
}

/**
 * 4 image corners in any click order → TL, TR, BR, BL: clockwise on screen from the left end of the top edge.
 */
export function orderCorners(pts) {
  if (pts.length !== 4) return pts;
  const cx = pts.reduce((s, p) => s + p[0], 0) / 4, cy = pts.reduce((s, p) => s + p[1], 0) / 4;
  const cw = [...pts].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx)); // clockwise on screen
  let top = 0; // edge top → (top + 1) % 4 with the smallest mean y
  for (let i = 1; i < 4; i++) {
    if (cw[i][1] + cw[(i + 1) % 4][1] < cw[top][1] + cw[(top + 1) % 4][1]) top = i;
  }
  return [0, 1, 2, 3].map(k => cw[(top + k) % 4]);
}

/** Court-meter targets for image corners TL, TR, BR, BL. */
function courtTargets(orientation, W, L) {
  return orientation === 'side'
    ? [[0, 0], [0, L], [W, L], [W, 0]]
    : [[0, 0], [W, 0], [W, L], [0, L]];
}

function solve(A, b) { // Gaussian elimination, partial pivot
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    if (Math.abs(A[p][i]) < 1e-12) return null;
    [A[i], A[p]] = [A[p], A[i]];
    [b[i], b[p]] = [b[p], b[i]];
    for (let r = i + 1; r < n; r++) {
      const f = A[r][i] / A[i][i];
      for (let c = i; c < n; c++) A[r][c] -= f * A[i][c];
      b[r] -= f * b[i];
    }
  }
  const x = new Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c];
    x[i] = s / A[i][i];
  }
  return x;
}

export function homography(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const h = solve(A, b);
  if (!h) return null;
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

function invert3(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) return null;
  return [
    A, -(b * i - c * h), b * f - c * e,
    B, a * i - c * g, -(a * f - c * d),
    C, -(a * h - b * g), a * e - b * d
  ].map(v => v / det);
}

/**
 * Solve the vertical 3rd column p3 = [p13, p23, p33]^T of the full 3D camera projection P = [h1 | h2 | p3 | h3]
 * given ground Homography Hinv and the 2 net post tops at world (0, netY, postH) and (W, netY, postH).
 * Pairs each clicked top point automatically to the nearest ground post base so user click order doesn't matter.
 */
export function solveCamera3D(Hinv, W, netY, postH, netPosts) {
  if (!Hinv || !Array.isArray(netPosts) || netPosts.length !== 2 || !postH) return null;
  const h1 = [Hinv[0], Hinv[3], Hinv[6]];
  const h2 = [Hinv[1], Hinv[4], Hinv[7]];
  const h3 = [Hinv[2], Hinv[5], Hinv[8]];
  const projBase = (x, y) => {
    const w = h1[2] * x + h2[2] * y + h3[2];
    if (Math.abs(w) < 1e-9) return null;
    return [(h1[0] * x + h2[0] * y + h3[0]) / w, (h1[1] * x + h2[1] * y + h3[1]) / w];
  };
  const bL = projBase(0, netY), bR = projBase(W, netY);
  if (!bL || !bR) return null;

  // Match the 2 user clicks to Left post (0, netY) and Right post (W, netY) by horizontal proximity to their bases
  const [c0, c1] = netPosts;
  const dDirect = Math.hypot(c0[0] - bL[0], c0[1] - bL[1]) + Math.hypot(c1[0] - bR[0], c1[1] - bR[1]);
  const dSwap = Math.hypot(c1[0] - bL[0], c1[1] - bL[1]) + Math.hypot(c0[0] - bR[0], c0[1] - bR[1]);
  const pairs = dDirect <= dSwap
    ? [{ x: 0, y: netY, u: c0[0], v: c0[1] }, { x: W, y: netY, u: c1[0], v: c1[1] }]
    : [{ x: 0, y: netY, u: c1[0], v: c1[1] }, { x: W, y: netY, u: c0[0], v: c0[1] }];

  // Scale image coordinates by typical frame scale (~1000px) during DLT normal equations for rock-solid conditioning
  const scale = Math.max(100, Math.hypot(bR[0] - bL[0], bR[1] - bL[1]));
  const ATA = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const ATb = [0, 0, 0];
  const addEq = (row, rhs, weight = 1) => {
    for (let r = 0; r < 3; r++) {
      ATb[r] += weight * row[r] * rhs;
      for (let c = 0; c < 3; c++) ATA[r][c] += weight * row[r] * row[c];
    }
  };

  for (const pt of pairs) {
    const g0 = h1[0] * pt.x + h2[0] * pt.y + h3[0];
    const g1 = h1[1] * pt.x + h2[1] * pt.y + h3[1];
    const g2 = h1[2] * pt.x + h2[2] * pt.y + h3[2];
    const u = pt.u / scale, v = pt.v / scale;
    const g0s = g0 / scale, g1s = g1 / scale;
    addEq([postH / scale, 0, -u * postH], u * g2 - g0s);
    addEq([0, postH / scale, -v * postH], v * g2 - g1s);
  }
  // Tiny ridge regularization stabilizes straight-on cameras where posts are nearly parallel in image
  for (let i = 0; i < 3; i++) ATA[i][i] += 1e-11;

  const p3 = solve(ATA, ATb);
  if (!p3 || !p3.every(Number.isFinite)) return null;
  // Sanity check: top points must project within ~25px of clicked tops (else invalid/twisted pair)
  for (const pt of pairs) {
    const ix = h1[0] * pt.x + h2[0] * pt.y + p3[0] * postH + h3[0];
    const iy = h1[1] * pt.x + h2[1] * pt.y + p3[1] * postH + h3[1];
    const iw = h1[2] * pt.x + h2[2] * pt.y + p3[2] * postH + h3[2];
    if (Math.abs(iw) < 1e-9 || Math.hypot(ix / iw - pt.u, iy / iw - pt.v) > scale * 0.15) return null;
  }
  return { h1, h2, p3, h3 };
}

/**
 * Automatically estimate the vertical 3rd column p3 of the 3D camera projection P = [h1 | h2 | p3 | h3]
 * directly from the 4-corner ground homography Hinv using Zhang's planar orthogonality constraints
 * (zero skew, square pixels, principal point near image center). Enables 3D hit elevation Z and 3D ballistic
 * smash speed even when the user does not manually mark the 2 net post tops.
 */
export function solveAutoCamera3D(Hinv, W, L, imgW = 0, imgH = 0) {
  if (!Hinv) return null;
  const h1 = [Hinv[0], Hinv[3], Hinv[6]];
  const h2 = [Hinv[1], Hinv[4], Hinv[7]];
  const h3 = [Hinv[2], Hinv[5], Hinv[8]];
  // Infer image center from projected corners when dimensions aren't passed explicitly
  const proj = (x, y) => {
    const w = h1[2] * x + h2[2] * y + h3[2];
    return Math.abs(w) > 1e-9 ? [(h1[0] * x + h2[0] * y + h3[0]) / w, (h1[1] * x + h2[1] * y + h3[1]) / w] : null;
  };
  const cPts = [[0, 0], [W, 0], [W, L], [0, L]].map(([x, y]) => proj(x, y));
  if (!cPts.every(Boolean)) return null;
  const spanX = Math.max(...cPts.map(p => p[0])) - Math.min(...cPts.map(p => p[0]));
  const spanY = Math.max(...cPts.map(p => p[1])) - Math.min(...cPts.map(p => p[1]));
  const estW = imgW > 0 ? imgW : Math.max(spanX * 1.35, 640);
  const estH = imgH > 0 ? imgH : Math.max(spanY * 1.85, 360);
  const cx = imgW > 0 ? imgW * 0.5 : (Math.min(...cPts.map(p => p[0])) + Math.max(...cPts.map(p => p[0]))) * 0.5;
  const cy = imgH > 0 ? imgH * 0.5 : (Math.min(...cPts.map(p => p[1])) + Math.max(...cPts.map(p => p[1]))) * 0.5;

  // Shift h1, h2 to principal point (cx, cy)
  const a1 = h1[0] - cx * h1[2], b1 = h1[1] - cy * h1[2], c1 = h1[2];
  const a2 = h2[0] - cx * h2[2], b2 = h2[1] - cy * h2[2], c2 = h2[2];

  // Solve focal length f from orthogonality r1 · r2 = 0 and equal norm ||r1|| = ||r2||
  let f2 = null;
  if (Math.abs(c1 * c2) > 1e-12) {
    const cand = -(a1 * a2 + b1 * b2) / (c1 * c2);
    if (Number.isFinite(cand) && cand > (0.4 * estW) ** 2 && cand < (4.0 * estW) ** 2) f2 = cand;
  }
  if (f2 == null && Math.abs(c1 * c1 - c2 * c2) > 1e-12) {
    const cand = -((a1 * a1 + b1 * b1) - (a2 * a2 + b2 * b2)) / (c1 * c1 - c2 * c2);
    if (Number.isFinite(cand) && cand > (0.4 * estW) ** 2 && cand < (4.0 * estW) ** 2) f2 = cand;
  }
  const f = f2 != null ? Math.sqrt(f2) : Math.max(estW, estH) * 0.95;

  const r1u = [a1 / f, b1 / f, c1];
  const r2u = [a2 / f, b2 / f, c2];
  const n1 = Math.hypot(r1u[0], r1u[1], r1u[2]);
  const n2 = Math.hypot(r2u[0], r2u[1], r2u[2]);
  if (n1 < 1e-12 || n2 < 1e-12) return null;
  const lam = (n1 + n2) * 0.5;
  const r1 = r1u.map(v => v / lam);
  const r2 = r2u.map(v => v / lam);
  // r3 = r1 × r2 (perpendicular to the court floor)
  let r3 = [
    r1[1] * r2[2] - r1[2] * r2[1],
    r1[2] * r2[0] - r1[0] * r2[2],
    r1[0] * r2[1] - r1[1] * r2[0],
  ];
  const n3 = Math.hypot(r3[0], r3[1], r3[2]);
  if (n3 < 1e-9) return null;
  r3 = r3.map(v => v / n3);

  // Project back to image coords: p3 = lam * K * r3
  let p3 = [
    lam * (f * r3[0] + cx * r3[2]),
    lam * (f * r3[1] + cy * r3[2]),
    lam * r3[2],
  ];

  // Ensure +Z points UP in the image (smaller y coordinate) above court center
  const baseMid = proj(W * 0.5, L * 0.5);
  const projZ = (sign) => {
    const mx = W * 0.5, my = L * 0.5;
    const w = h1[2] * mx + h2[2] * my + sign * p3[2] + h3[2];
    if (Math.abs(w) < 1e-9) return null;
    return (h1[1] * mx + h2[1] * my + sign * p3[1] + h3[1]) / w;
  };
  const yUp = projZ(1);
  if (yUp == null || !baseMid || yUp > baseMid[1]) p3 = p3.map(v => -v);
  // Final sanity: 1.55m net height at net center must rise reasonably (15..450% of court width)
  const yNetBase = proj(W * 0.5, L * 0.5);
  const wNetTop = h1[2] * (W * 0.5) + h2[2] * (L * 0.5) + p3[2] * 1.55 + h3[2];
  if (Math.abs(wNetTop) < 1e-9 || !yNetBase) return null;
  const xNetTop = (h1[0] * (W * 0.5) + h2[0] * (L * 0.5) + p3[0] * 1.55 + h3[0]) / wNetTop;
  const yNetTop = (h1[1] * (W * 0.5) + h2[1] * (L * 0.5) + p3[1] * 1.55 + h3[1]) / wNetTop;
  const postPx = Math.hypot(xNetTop - yNetBase[0], yNetTop - yNetBase[1]);
  if (!Number.isFinite(postPx) || yNetTop >= yNetBase[1] || postPx < 4 || postPx > spanY * 2.5) return null;
  return { h1, h2, p3, h3 };
}

export function applyH(H, x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const w = H[6] * x + H[7] * y + H[8];
  if (Math.abs(w) < 1e-9) return null;
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
}

export class Court {
  constructor(corners, orientation = 'behind', marginM = null, sport = CURRENT_SPORT, netPosts = null) {
    this.sport = sport;
    const cfg = getSportConfig(sport);
    this.W = cfg.W;
    this.L = cfg.L;
    this.netY = cfg.L / 2;
    this.postH = cfg.postHeight ?? 1.55;
    this.corners = orderCorners(corners);
    this.orientation = orientation;

    // Khoảng đệm riêng biệt theo từng môn (môn Tennis VĐV đánh lùi sâu sau vạch đáy và rộng 2 bên)
    this.marginSides = cfg.marginSides ?? (marginM ?? cfg.marginM ?? 1.2);
    this.marginEnds = cfg.marginEnds ?? (marginM ?? cfg.marginM ?? 1.2);
    this.marginM = marginM ?? cfg.marginM ?? 1.2;
    this.margin = this.marginM;

    this.H = homography(this.corners, courtTargets(orientation, this.W, this.L)); // image -> court
    if (!this.H) throw new Error('Invalid court homography matrix');
    this.Hinv = invert3(this.H); // court -> image
    if (!this.Hinv) throw new Error('Cannot invert court homography matrix');

    // Optional Full 3D Camera Projection P = [h1 | h2 | p3 | h3]:
    // prefer explicit 2-net-post calibration when provided, else auto-calibrate from the 4 court corners.
    this.netPosts = Array.isArray(netPosts) && netPosts.length === 2 ? netPosts.map(p => [...p]) : null;
    this.P = this.netPosts ? solveCamera3D(this.Hinv, this.W, this.netY, this.postH, this.netPosts) : null;
    this.isAuto3D = false;
    if (!this.P) {
      this.P = solveAutoCamera3D(this.Hinv, this.W, this.L);
      this.isAuto3D = !!this.P;
    }
    this.has3D = !!this.P;
  }

  toCourt(x, y) { return applyH(this.H, x, y); }
  toImg(x, y) { return applyH(this.Hinv, x, y) || [NaN, NaN]; }
  toImage(x, y) { return this.toImg(x, y); }

  /** Project 3D court point (X, Y, Z metres, Z upward from court floor) into image px. */
  toImg3D(x, y, z = 0) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return [NaN, NaN];
    if (!this.P || z === 0) return this.toImg(x, y);
    const { h1, h2, p3, h3 } = this.P;
    const ix = h1[0] * x + h2[0] * y + p3[0] * z + h3[0];
    const iy = h1[1] * x + h2[1] * y + p3[1] * z + h3[1];
    const iw = h1[2] * x + h2[2] * y + p3[2] * z + h3[2];
    if (Math.abs(iw) < 1e-9) return [NaN, NaN];
    return [ix / iw, iy / iw];
  }

  /** Given a ground court coordinate (X, Y) and an image pixel (u, v) above it, solve metric elevation Z (m). */
  heightAtCourtXY(u, v, x, y) {
    if (!this.P || !Number.isFinite(u) || !Number.isFinite(v) || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    const { h1, h2, p3, h3 } = this.P;
    const g0 = h1[0] * x + h2[0] * y + h3[0];
    const g1 = h1[1] * x + h2[1] * y + h3[1];
    const g2 = h1[2] * x + h2[2] * y + h3[2];
    const au = p3[0] - u * p3[2], bu = u * g2 - g0;
    const av = p3[1] - v * p3[2], bv = v * g2 - g1;
    const den = au * au + av * av;
    if (den < 1e-12) return null;
    const z = (au * bu + av * bv) / den;
    return Number.isFinite(z) ? z : null;
  }

  /** Map an image pixel (u, v) to court (X, Y) on the horizontal plane at elevation Z (m). */
  toCourtAtZ(u, v, z = 0) {
    if (!this.P || z === 0) return this.toCourt(u, v);
    const { h1, h2, p3, h3 } = this.P;
    const mImg = [
      h1[0], h2[0], h3[0] + p3[0] * z,
      h1[1], h2[1], h3[1] + p3[1] * z,
      h1[2], h2[2], h3[2] + p3[2] * z,
    ];
    const HinvZ = invert3(mImg);
    return HinvZ ? applyH(HinvZ, u, v) : null;
  }

  /** Net-post ground anchor points [left, right] in court coordinates (m). */
  postBases() {
    return [[0, this.netY], [this.W, this.netY]];
  }

  /** Draw the 3D net posts and top tape over the court image when netPosts are calibrated. */
  drawNet3D(ctx, color = '#00E5FF', lw = 2.5) {
    if (!this.has3D) return;
    const [bL, bR] = this.postBases();
    const gL = this.toImg3D(bL[0], bL[1], 0), tL = this.toImg3D(bL[0], bL[1], this.postH);
    const gR = this.toImg3D(bR[0], bR[1], 0), tR = this.toImg3D(bR[0], bR[1], this.postH);
    const allOk = [gL, tL, gR, tR].every(p => Number.isFinite(p[0]) && Number.isFinite(p[1]));
    if (!allOk) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(...gL); ctx.lineTo(...tL);
    ctx.moveTo(...gR); ctx.lineTo(...tR);
    ctx.lineTo(...tL);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.38)';
    ctx.lineWidth = Math.max(1, lw * 0.55);
    ctx.setLineDash([6, 4]);
    const midL = this.toImg3D(bL[0], bL[1], this.postH * 0.52);
    const midR = this.toImg3D(bR[0], bR[1], this.postH * 0.52);
    ctx.beginPath();
    ctx.moveTo(...midL); ctx.lineTo(...midR);
    ctx.stroke();
    ctx.restore();
  }

  inPlay(pt) {
    if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) return false;
    const [x, y] = pt;
    const ms = this.marginSides ?? this.marginM;
    const me = this.marginEnds ?? this.marginM;
    return x >= -ms && x <= this.W + ms && y >= -me && y <= this.L + me;
  }

  isFar(pt) {
    if (!pt || !Number.isFinite(pt[1])) return false;
    return pt[1] < this.netY;
  }

  drawLines(ctx, color = '#39ff88', width = 2) {
    ctx.save();
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineJoin = 'round';
    for (const [a, b] of courtLines(this.sport)) {
      ctx.beginPath();
      for (let k = 0; k <= 24; k++) { // sampled: stays geometrically correct even with extreme perspective
        const t = k / 24;
        const [x, y] = this.toImg(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
        k ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Đường dóng mô phỏng mở rộng ra ngoài mép sân để dễ canh chỉnh khi góc bị che khuất hoặc quay thiếu sân */
  drawExtendedGuidelines(ctx, lw = 2) {
    const W = this.W, L = this.L, netY = this.netY;
    const extraY = Math.max(4, L * (this.sport === 'tennis' ? 0.35 : 0.4));
    const extraX = Math.max(3, W * (this.sport === 'tennis' ? 0.35 : 0.45));

    ctx.save();
    // 1. Tia dóng kéo dài vô tận qua biên sân
    const lExt = [this.toImg(0, -extraY), this.toImg(0, L + extraY)];
    const rExt = [this.toImg(W, -extraY), this.toImg(W, L + extraY)];
    const fExt = [this.toImg(-extraX, 0), this.toImg(W + extraX, 0)];
    const nExt = [this.toImg(-extraX, L), this.toImg(W + extraX, L)];
    const netExt = [this.toImg(-extraX, netY), this.toImg(W + extraX, netY)];

    ctx.strokeStyle = 'rgba(0, 229, 255, 0.75)';
    ctx.lineWidth = lw;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    for (const [p1, p2] of [lExt, rExt, fExt, nExt, netExt]) {
      if (Number.isFinite(p1[0]) && Number.isFinite(p1[1]) && Number.isFinite(p2[0]) && Number.isFinite(p2[1])) {
        ctx.moveTo(p1[0], p1[1]);
        ctx.lineTo(p2[0], p2[1]);
      }
    }
    ctx.stroke();

    // 2. Tia dóng đường chéo góc sân hỗ trợ khớp góc khuất
    ctx.strokeStyle = 'rgba(255, 196, 0, 0.65)';
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    const cTL = this.toImg(0, 0), cTR = this.toImg(W, 0), cBR = this.toImg(W, L), cBL = this.toImg(0, L);
    const rays = [
      [cTL, this.toImg(-extraX * 0.5, -extraY * 0.5)],
      [cTR, this.toImg(W + extraX * 0.5, -extraY * 0.5)],
      [cBR, this.toImg(W + extraX * 0.5, L + extraY * 0.5)],
      [cBL, this.toImg(-extraX * 0.5, L + extraY * 0.5)],
    ];
    for (const [p1, p2] of rays) {
      if (Number.isFinite(p1[0]) && Number.isFinite(p1[1]) && Number.isFinite(p2[0]) && Number.isFinite(p2[1])) {
        ctx.moveTo(p1[0], p1[1]);
        ctx.lineTo(p2[0], p2[1]);
      }
    }
    ctx.stroke();

    ctx.restore();
  }

  /**
   * Overlapping image tiles [x, y, w, h] over the band of the far half (+ room for a standing player above the
   * baseline), detected near native resolution: far players are small after the downscale.
   */
  farTiles(W, H, size = 640, maxTiles = 4) {
    const ms = this.marginSides ?? this.marginM;
    const me = this.marginEnds ?? this.marginM;
    const pts = [[-ms, -me], [this.W + ms, -me], [this.W + ms, this.netY + 1.2], [-ms, this.netY + 1.2]].map(p => this.toImg(...p));
    if (!pts.every(p => Number.isFinite(p[0]) && Number.isFinite(p[1]))) return [];
    const tall = Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]) / (this.W + 2 * ms) * (this.sport === 'tennis' ? 3.2 : 2.4);
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const x1 = 0, x2 = W;
    const y1 = Math.max(0, Math.min(...ys) - tall), y2 = Math.min(H, Math.max(...ys) + tall * 0.25);
    if (y2 - y1 < 16 || Math.max(...xs) < 0 || Math.min(...xs) > W) return [];
    const ov = Math.min(Math.max(tall * 0.5, 64), 200);
    const starts = (a, b, s) => {
      if (b - a <= s) return [a];
      const n = Math.ceil((b - a - ov) / (s - ov));
      return Array.from({ length: n }, (_, i) => a + (b - a - s) * i / (n - 1));
    };
    let s = size, tiles;
    for (;;) {
      const sx = starts(x1, x2, s), sy = starts(y1, y2, s);
      tiles = sy.flatMap(y => sx.map(x => [x, y, Math.min(s, x2 - x), Math.min(s, y2 - y)].map(Math.round)));
      if (tiles.length <= maxTiles) return tiles;
      s *= 1.25;
    }
  }

  /**
   * Image polygon (convex hull) of the air above this court: floor + margin, lifted up to `height` m.
   * Defaults to 11.5 m so high clears/lobs at oblique 1080p angles are never clipped by TrackNet's mask.
   */
  airPolygon(height = 11.5, margin = null) {
    const ms = this.marginSides ?? (margin ?? 1.5);
    const me = this.marginEnds ?? (margin ?? 1.5);
    const floor = [[-ms, -me], [this.W + ms, -me], [this.W + ms, this.L + me], [-ms, this.L + me]];
    const pts = [];
    for (const [x, y] of floor) {
      const p = this.toImg(x, y), ax = this.toImg(x + 1, y), ay = this.toImg(x, y + 1);
      const ppm = Math.max(Math.hypot(ax[0] - p[0], ax[1] - p[1]), Math.hypot(ay[0] - p[0], ay[1] - p[1]));
      pts.push(p, [p[0], p[1] - ppm * height]);
    }
    if (!pts.every(p => Number.isFinite(p[0]) && Number.isFinite(p[1]))) return null;
    pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]); // monotone-chain convex hull
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const half = list => {
      const h = [];
      for (const p of list) { while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop(); h.push(p); }
      return h.slice(0, -1);
    };
    return half(pts).concat(half([...pts].reverse()));
  }

  static half(p, hyst = 0, netY = NET_Y) {
    const d = p[1] - netY;
    if (Math.abs(d) < hyst) return null;
    return d < 0 ? 0 : 1;
  }
}

// Defaults + persistence (localStorage). Everything is UTF-8 / Vietnamese.
export const DEFAULT_CONFIG = {
  sport: 'badminton', // 'badminton', 'pickleball', 'tennis'
  quality: 'ultra', // 'ultra' (gốc/4K 2160p), 'high' (tiêu chuẩn), 'medium' (tiết kiệm)
  players: [],     // never preset: cards come from detection on the user's own clip
  court: { orientation: 'behind', marginM: 1.2, showGuidelines: true },
  rev: 3,          // saved configs below this get the migration in loadConfig()
  model: { file: 'models/yolo26s-pose.onnx', conf: 0.25, iou: 0.5, stride: 2, assist: true, reid: true }, // default: YOLO26s-pose + OSNet Re-ID + WASB assist
  tracking: { maxSpeed: 7, maxJump: 1.5, lostTtl: 1.0 },
  stamina: { start: 100, drainPerMeter: 0.25, min: 5 },
  stats: { deadbandM: 0.22 },
  smoothing: { posAlpha: 0.45, tagAlpha: 0.25 },
  score: { enabled: false, review: true, start: { A: 0, B: 0 } },  // needs shuttle tracking; off: the guess was too often wrong
  highlight: { enabled: true, count: 5 },                          // extra reel of the best rallies; count 0 = all
  render: {
    ringRadiusM: 0.55, tags: true, topHud: true, playerPanel: true, courtMap: true, shuttle: true, showIds: false,
    tagScale: 0.6,        // name tag size: 0.6 small, 0.8 medium, 1 large
    playerStats: true,    // player panel: speed / peak / rally distance columns
    trails: true,         // court map: each player's last 1.5 s
    skeleton: false,      // pose keypoints over the players
    theme: 'broadcast', frame: 'angled',  // hud.js THEMES / FRAMES
    ringStyle: 'neon', ringColor: 'player', teamColors: { A: '#FF5A36', B: '#2E9BFF' },
    shuttleMark: true,
    shuttleStyle: 'faint', // 'faint' (vòng mờ nhẹ mặc định) | 'neon' (khoanh tròn sáng nổi bật)
    shuttleTrail: false,   // vệt đuôi quỹ đạo cầu bay (tùy chọn tắt mặc định)
    badge: { mode: 'hit', filter: 'smash', secs: 0.7, ranks: { SSS: 500, SS: 400, S: 300, A: 200, B: 100 } },
    smash: { enabled: true, minKmh: 100 },
    layout: { topHud: null, playerPanel: null, courtMap: null },
    stage: 'overlay',
    layoutLandscape: { topHud: null, playerPanel: null, courtMap: null },
    layoutPortrait: { topHud: null, playerPanel: null, courtMap: null },
  },
};

const KEY = 'bhud.config.v3';
const LEGACY_KEYS = ['bhud.config.v2'];   // v2 shipped preset player names; carry over everything except players
const clone = o => JSON.parse(JSON.stringify(o));

function merge(base, over) {
  if (Array.isArray(base) || typeof base !== 'object' || base === null) return over ?? base;
  const out = { ...base };
  for (const k of Object.keys(over || {})) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    out[k] = k in base ? merge(base[k], over[k]) : over[k];
  }
  return out;
}

function migrate() {
  try {
    if (localStorage.getItem(KEY)) return;
    for (const k of LEGACY_KEYS) {
      const old = localStorage.getItem(k);
      if (!old) continue;
      const cfg = JSON.parse(old); delete cfg.players;
      localStorage.setItem(KEY, JSON.stringify(cfg));
      break;
    }
    LEGACY_KEYS.forEach(k => localStorage.removeItem(k));
  } catch { /* storage unavailable */ }
}

export function loadConfig() {
  migrate();
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    if ((saved.rev ?? 0) < 1 && saved.score) saved.score.enabled = false;   // rev 1: scoring became opt-in
    if ((saved.rev ?? 0) < 2) {
      if (saved.model?.file === 'models/yolo11n-pose.onnx') saved.model.file = 'models/yolo11s-pose.onnx';
      if (saved.model) saved.model.assist = true;
    }
    if ((saved.rev ?? 0) < 3 && saved.model) {
      if (saved.model.file === 'models/yolo11n-pose.onnx' || saved.model.file === 'models/yolo11s-pose.onnx') {
        saved.model.file = 'models/yolo26s-pose.onnx';
      }
      if (saved.model.reid === undefined) saved.model.reid = true;
    }
    return merge(clone(DEFAULT_CONFIG), { ...saved, rev: DEFAULT_CONFIG.rev });
  } catch { return clone(DEFAULT_CONFIG); }
}
export function saveConfig(cfg) {
  try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch { /* storage unavailable */ }
}
export function importConfig(text) { return merge(clone(DEFAULT_CONFIG), JSON.parse(text)); }

const cornerKey = vid => `bhud.corners.v3.${vid.file.name}|${vid.file.size}|${vid.width}x${vid.height}`;
export function loadCorners(vid) {
  try {
    const saved = JSON.parse(localStorage.getItem(cornerKey(vid)) || 'null');
    if (saved?.length === 4) return saved;
  } catch { /* ignore */ }
  const fname = vid?.file?.name || '';
  if (fname.includes('pickleball_sample')) {
    return [[247.4, 86.5], [403.6, 84.5], [636.0, 323.7], [8.1, 324.7]];
  }
  return null;
}
export function saveCorners(vid, corners) {
  try { localStorage.setItem(cornerKey(vid), JSON.stringify(corners)); } catch { /* ignore */ }
}

const postsKey = vid => `bhud.netposts.v1.${vid.file.name}|${vid.file.size}|${vid.width}x${vid.height}`;
export function loadNetPosts(vid) {
  try {
    const saved = JSON.parse(localStorage.getItem(postsKey(vid)) || 'null');
    if (Array.isArray(saved) && saved.length === 2) return saved;
  } catch { /* ignore */ }
  return [];
}
export function saveNetPosts(vid, posts) {
  try {
    if (posts?.length === 2) localStorage.setItem(postsKey(vid), JSON.stringify(posts));
    else localStorage.removeItem(postsKey(vid));
  } catch { /* ignore */ }
}

export const QUALITY_MULTIPLIERS = {
  ultra: 0.48,  // Gốc / 4K 2160p nét căng (20-35 Mbps cho 1080p, 55-95 Mbps cho 2160p)
  high: 0.26,   // Tiêu chuẩn chất lượng cao (12-22 Mbps cho 1080p, 30-50 Mbps cho 2160p)
  medium: 0.14  // Tiết kiệm dung lượng (6-10 Mbps cho 1080p)
};

/** Computes target video bitrate scaled cleanly up to 2160p (4K) without dropping below source bitrate on 'ultra'. */
export function bitrateFor(w, h, fps, quality = 'ultra', sourceBitrate = 0) {
  const mult = QUALITY_MULTIPLIERS[quality] || QUALITY_MULTIPLIERS.ultra;
  const pxScale = Math.max(1, (w * h) / (1920 * 1080));
  const maxBr = quality === 'ultra' ? Math.round(45e6 * Math.min(pxScale, 2.5)) : (quality === 'high' ? Math.round(24e6 * Math.min(pxScale, 2.2)) : Math.round(12e6 * Math.min(pxScale, 2)));
  const minBr = quality === 'ultra' ? Math.round(16e6 * Math.sqrt(pxScale)) : (quality === 'high' ? Math.round(8e6 * Math.sqrt(pxScale)) : 3e6);
  const target = Math.round(w * h * fps * mult);
  const srcFloor = (quality === 'ultra' && sourceBitrate > 0) ? Math.round(sourceBitrate * 1.15) : 0;
  return Math.round(Math.min(Math.max(target, minBr, srcFloor), maxBr));
}

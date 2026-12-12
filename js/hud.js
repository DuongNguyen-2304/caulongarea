// Canvas HUD renderer (broadcast / game style). Vietnamese text renders natively via canvas + Be Vietnam Pro / Segoe UI.
import { COURT_L, COURT_W, NET_Y, courtLines, getSportConfig, SPORT_CONFIGS } from './court.js';
import { SMASH_SECS } from './rally.js';

export const FONT_TEXT = 'HUD Text';        // Kanit / Be Vietnam Pro
export const FONT_DISPLAY = 'HUD Display';  // Bebas Neue (Số & HUD thể thao)
const DARK = '8,18,40', LOW = '#FF5252';

// HUD colour themes (step 4): panel = rgb of the panel fill, glow = shadow-blur multiplier
export const THEMES = {
  broadcast: { panel: '8,18,40', accent: '#00E5FF', muted: '#9FB4D0', text: '#FFFFFF', glow: 1 },
  esports: { panel: '26,6,42', accent: '#FF2BD6', muted: '#C9A6E6', text: '#FFFFFF', glow: 1.4 },
  gold: { panel: '16,13,8', accent: '#FFC400', muted: '#CDBF96', text: '#FFFFFF', glow: 0.8 },
  volt: { panel: '8,22,14', accent: '#B6FF2E', muted: '#A2C79C', text: '#FFFFFF', glow: 1 },
  light: { panel: '246,248,251', accent: '#1F6BFF', muted: '#5A6A80', text: '#0B1220', glow: 0 },
};
export const RING_STYLES = ['neon', 'solid', 'minimal'];
export const FRAMES = ['angled', 'rounded', 'tech'];   // panel shape: slanted / pill / square with glowing corners

// output canvas (cfg.render.stage): HUD over the video, or the video inset in a 16:9 / 9:16 canvas with the panels
// around it. Each stage keeps its own panel layout in cfg.render[layoutKey(stage)]
export const STAGES = ['overlay', 'landscape', 'portrait'];
export const layoutKey = stage => ({ landscape: 'layoutLandscape', portrait: 'layoutPortrait' }[stage] || 'layout');
const TOP_W1 = 4 * 290 + 3 * 16;        // top HUD width at scale 1 with the SCORE panel
const even = v => Math.round(v / 2) * 2;

// shot-speed tiers (all EST.): game-style rank shown after a hit; thresholds (km/h) come from cfg.render.badge.ranks
// (step 4), C is everything below B
export const SPEED_RANKS = SPORT_CONFIGS.badminton.speedRanks;
export const RANK_MIN = { SSS: 400, SS: 320, S: 250, A: 180, B: 100 };
export const speedRank = (kmh, min = null, sport = 'badminton') => {
  const cfg = getSportConfig(sport);
  const ranks = cfg.speedRanks;
  if (!min) {
    return ranks.find(r => r.rank === 'C' || kmh >= r.min) || ranks[ranks.length - 1];
  }
  return ranks.find(r => r.rank === 'C' || kmh >= (min[r.rank] ?? r.min)) || ranks[ranks.length - 1];
};

/** Filter which shot types show speed badges on video: 'smash' (Smash only), 'power' (>= rank B or Smash), or 'all'. */
export function shouldShowShotBadge(lbl, badgeCfg = null) {
  if (!lbl) return false;
  const f = badgeCfg?.filter || 'smash';
  if (f === 'smash') return !!lbl.smash || lbl.shotType === 'SMASH';
  if (f === 'power') return !!lbl.smash || lbl.shotType === 'SMASH' || (lbl.speed ?? 0) >= (badgeCfg?.ranks?.B ?? 100);
  return true;
}
const BADGE_FADE = 0.3;                       // fade-out after cfg.render.badge.secs
const BADGE_W = 190, BADGE_H = 50;            // badge spot at scale 1 (the widest case: 3 digits, the longest rank name); drawn to fit its text
const PANEL_W = 480, PANEL_W_STATS = 700;     // player panel width at scale 1, without / with the speed columns
// COCO keypoints: shoulders, arms, torso, legs
const BONES = [[5, 6], [5, 7], [7, 9], [6, 8], [8, 10], [5, 11], [6, 12], [11, 12], [11, 13], [13, 15], [12, 14], [14, 16]];
const KP_CONF = 0.42;

const rgba = (hex, a) => {
  const h = hex.replace('#', '');
  return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`;
};
export const FONT_THAI = FONT_TEXT; // Backward compatibility alias
const font = (size, fam) => `${Math.round(size)}px "${fam}", "Be Vietnam Pro", "Montserrat", "Segoe UI", "Kanit", sans-serif`;
const fmtTime = s => {
  const m = Math.floor(s / 60), r = s - m * 60;
  return `${String(m).padStart(2, '0')}:${r.toFixed(2).padStart(5, '0')}`;
};

export async function loadFonts(base = 'fonts/') {
  const faces = [
    new FontFace(FONT_THAI, `url(${base}Kanit-SemiBold.ttf)`),
    new FontFace(FONT_DISPLAY, `url(${base}BebasNeue-Regular.ttf)`),
  ];
  for (const f of faces) document.fonts.add(await f.load());
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

export class HudRenderer {
  /** width/height = the video; opts.stage overrides cfg.render.stage (pass-1 preview draws over the video) */
  constructor(cfg, court, width, height, { stage } = {}) {
    this.cfg = cfg;
    this.court = court;
    this.W = width; this.H = height;
    this.s = height / 1080;
    this.stage = STAGES.includes(stage ?? cfg.render.stage) ? (stage ?? cfg.render.stage) : 'overlay';
    this.geometry();
    const r = cfg.render;
    this.ringR = r.ringRadiusM;
    this.unit = Array.from({ length: 73 }, (_, i) => [Math.cos((i / 72) * 2 * Math.PI), Math.sin((i / 72) * 2 * Math.PI)]);
    this.avatars = cfg.players.map(p => {
      if (!p.avatar) return null;
      const img = new Image(); img.src = p.avatar; return img;
    });
    this.ready = Promise.all(this.avatars.map(a => a?.decode().catch(() => null)));
  }

  /**
   * Output size OW × OH and the video's rect in it. landscape: video top-left, top HUD under it, player panel + court
   * map in a right column. portrait (9:16, width = video height): top HUD, video at full width, then the player panel
   * and court map side by side, block centred vertically; panels default to the scale that fills the width.
   */
  geometry() {
    const W = this.W, H = this.H, s = this.s, m = 28 * s;
    this.defScale = {};
    if (this.stage === 'landscape') {
      let vw = W - (PANEL_W * s + 3 * m), vh = (vw * H) / W;
      if (vh > H - 96 * s - 3 * m) { vh = H - 96 * s - 3 * m; vw = (vh * W) / H; }
      this.OW = W; this.OH = H; this.video = [m, m, vw, vh];
      this.defScale = { playerPanel: PANEL_W / this.panelW };   // the column stays PANEL_W wide: the video keeps its size
    } else if (this.stage === 'portrait') {
      const OW = even(H), OH = even((OW * 16) / 9), vh = (OW * H) / W;
      const kTop = (OW - 2 * m) / (TOP_W1 * s), [mw, mh] = this.mapInner(1);
      const kRow = (OW - 3 * m) / ((this.panelW + mw + 44) * s), n = this.cfg.players.length;
      const rowH = Math.max((34 + 64 * n) * s * kRow, (mh + 82) * s * kRow);
      const total = 96 * s * kTop + m + vh + m + rowH, top = Math.max(m, (OH - total) / 2);
      this.OW = OW; this.OH = OH; this.video = [0, top + 96 * s * kTop + m, OW, vh];
      this.defScale = { topHud: kTop, playerPanel: kRow, courtMap: kRow };
    } else { this.OW = W; this.OH = H; this.video = [0, 0, W, H]; }
  }
  get panelW() { return this.cfg.render.playerStats ? PANEL_W_STATS : PANEL_W; }
  get inset() { return this.stage !== 'overlay'; }
  /** run draw(ctx) in video pixel coordinates (rings, tags, shuttle live in the video) */
  inVideo(ctx, draw) {
    ctx.save();
    if (this.inset) {
      const [x, y, w, h] = this.video;
      ctx.translate(x, y); ctx.scale(w / this.W, h / this.H);
      ctx.beginPath(); ctx.rect(0, 0, this.W, this.H); ctx.clip();
    }
    draw(ctx);
    ctx.restore();
  }
  /** video frame (+ the themed background around it for an inset stage) */
  drawBase(ctx, src) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (!this.inset) { ctx.drawImage(src, 0, 0, this.W, this.H); return; }
    const th = this.th, [x, y, w, h] = this.video, s = this.s;
    const dim = th.panel.split(',').map(v => Math.round(v * 0.72)).join(',');
    const g = ctx.createLinearGradient(0, 0, this.OW * 0.3, this.OH);
    g.addColorStop(0, `rgb(${th.panel})`); g.addColorStop(1, `rgb(${dim})`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, this.OW, this.OH);
    ctx.drawImage(src, x, y, w, h);
    ctx.save();
    ctx.strokeStyle = th.accent; ctx.lineWidth = Math.max(2 * s, 1.5); ctx.shadowColor = th.accent; ctx.shadowBlur = 12 * s * th.glow;
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }

  /** st: {t, players:[{idx,name,color,team,pos,head,trackId,show}], stats, shuttle, dets, preview} */
  render(ctx, st) {
    const r = this.cfg.render;
    const shown = st.players.filter(p => p.show && p.pos && p.head);
    this.inVideo(ctx, g => {
      if (r.showIds && st.dets) this.debugIds(g, st.dets);
      for (const p of shown) this.ring(g, p, st.t);
      if (r.skeleton) for (const p of shown) if (p.kps) this.skeleton(g, p);
      if (st.shuttle && r.shuttle) this.shuttle(g, st.shuttle, r.badge?.mode === 'hit');
      if (st.shuttle?.smash?.at && r.shuttle && r.smash?.enabled) this.smash(g, st.shuttle.smash, st.players);
      if (r.tags !== false) for (const p of [...shown].sort((a, b) => a.head[1] - b.head[1])) this.tag(g, p, st.stats);
    });
    if (r.topHud) this.topHud(ctx, st.shuttle, st.preview);
    if (r.playerPanel) this.playerPanel(ctx, st.players, st.stats);
    if (r.courtMap) this.courtMap(ctx, shown, st.trails);
    if (st.shuttle?.speedLabel && r.shuttle && r.badge?.mode === 'fixed' && this.showShotLabel(st.shuttle.speedLabel)) this.speedBadge(ctx, st.shuttle.speedLabel);
  }

  /** Determine whether a shot speed badge should appear according to cfg.render.badge.filter ('smash' | 'power' | 'all'). */
  showShotLabel(lbl) { return shouldShowShotBadge(lbl, this.cfg.render.badge); }

  /** colour theme (read per draw so the step-4 preview follows the select) */
  get th() { return THEMES[this.cfg.render.theme] || THEMES.broadcast; }
  /** floor-ring colour: the player's card colour, their team's colour, or the theme accent */
  ringColor(p) {
    const r = this.cfg.render;
    if (r.ringColor === 'team') return r.teamColors?.[p.team] || p.color;
    if (r.ringColor === 'theme') return this.th.accent;
    return p.color;
  }

  // ---------------------------------------------------------------- panel frame (cfg.render.frame)
  /** path of a panel: 'angled' = parallelogram when skew > 0 (else rounded by r), 'rounded' = pill, 'tech' = square */
  frame(ctx, x, y, w, h, { skew = 0, r = 8 } = {}) {
    const f = this.cfg.render.frame, s = this.s;
    ctx.beginPath();
    if (f === 'rounded') ctx.roundRect(x, y, w, h, Math.min(h / 2, 22 * s));
    else if (f === 'tech') ctx.rect(x, y, w, h);
    else if (skew) { ctx.moveTo(x + skew, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w - skew, y + h); ctx.lineTo(x, y + h); ctx.closePath(); }
    else ctx.roundRect(x, y, w, h, r * s);
  }
  /** fill a strip inside the panel frame (accent bars), clipped so it follows rounded corners */
  frameFill(ctx, box, opts, x, y, w, h) {
    ctx.save(); this.frame(ctx, ...box, opts); ctx.clip(); ctx.fillRect(x, y, w, h); ctx.restore();
  }
  /** 'tech' frame: glowing corner brackets */
  corners(ctx, x, y, w, h, col = this.th.accent) {
    if (this.cfg.render.frame !== 'tech') return;
    const s = this.s, L = Math.min(16 * s, w / 4, h / 3);
    ctx.save();
    ctx.strokeStyle = col; ctx.lineWidth = Math.max(2.5 * s, 1.5); ctx.shadowColor = col; ctx.shadowBlur = 8 * s * this.th.glow;
    for (const [cx, cy, dx, dy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x + w, y + h, -1, -1], [x, y + h, 1, -1]]) {
      ctx.beginPath(); ctx.moveTo(cx, cy + dy * L); ctx.lineTo(cx, cy); ctx.lineTo(cx + dx * L, cy); ctx.stroke();
    }
    ctx.restore();
  }
  get angled() { return !this.cfg.render.frame || this.cfg.render.frame === 'angled'; }

  // ---------------------------------------------------------------- panel layout (user-placed in step 4)
  /** this stage's saved panel layout {topHud, playerPanel, courtMap} (may be undefined) */
  get layout() { return this.cfg.render[layoutKey(this.stage)]; }
  rankOf(kmh) { return speedRank(kmh, this.cfg.render.badge?.ranks, this.court?.sport || this.cfg.sport); }
  /** seconds a speed badge stays up after the hit, fade included (pipeline passes it to shuttleStateAt) */
  get badgeSecs() { return (this.cfg.render.badge?.secs ?? 0.7) + BADGE_FADE; }
  /** size multiplier of a panel: layout[name].scale, else the stage default */
  scaleOf(name) { return Math.min(Math.max(this.layout?.[name]?.scale ?? this.defScale[name] ?? 1, 0.4), 2.5); }
  mapInner(s) {
    const cW = this.court?.W || COURT_W, cL = this.court?.L || COURT_L;
    const longPx = 290 * s, shortPx = (longPx * cW) / cL;
    return this.court?.orientation === 'side' ? [longPx, shortPx] : [shortPx, longPx];
  }
  /**
   * [x, y, w, h] of a panel ('topHud' | 'playerPanel' | 'courtMap') in the output: the stage's default spot, or
   * layout[name] = {x, y, scale} with x, y = top-left as fractions of the output (resolution independent). Clamped.
   */
  rect(name, nPlayers = this.cfg.players.length, nTop = 3) {
    const s = this.s * this.scaleOf(name), m = 28 * this.s, W = this.OW, H = this.OH, [vx, vy, vw, vh] = this.video;
    let w, h;
    if (name === 'topHud') { w = nTop * 290 * s + (nTop - 1) * 16 * s; h = 96 * s; }
    else if (name === 'playerPanel') { w = this.panelW * s; h = 34 * s + 64 * s * nPlayers; }
    else if (name === 'speedBadge') { w = BADGE_W * s; h = BADGE_H * s; }
    else { const [mw, mh] = this.mapInner(s); w = mw + 44 * s; h = mh + 82 * s; }
    let x, y;
    if (name === 'speedBadge') { x = vx + vw - m - w; y = vy + vh * 0.3; }   // fixed-mode default: right side of the video
    else if (this.stage === 'landscape') {
      if (name === 'topHud') { x = vx + (vw - w) / 2; y = vy + vh + m; }
      else if (name === 'playerPanel') { x = W - m - w; y = m; }
      else {                                  // centred under the player panel
        const k = this.s * this.scaleOf('playerPanel');
        x = W - m - (this.panelW * k + w) / 2; y = 2 * m + (34 + 64 * nPlayers) * k;
      }
    } else if (this.stage === 'portrait') {
      if (name === 'topHud') { x = (W - w) / 2; y = vy - m - h; }
      else if (name === 'playerPanel') { x = m; y = vy + vh + m; }
      else { x = W - m - w; y = vy + vh + m; }
    } else if (name === 'topHud') { x = (W - w) / 2; y = 24 * this.s; }
    else if (name === 'playerPanel') { x = m; y = H - m - h; }
    else { x = W - m - w; y = H - m - h; }
    const l = this.layout?.[name];
    if (l?.x != null) { x = l.x * W; y = l.y * H; }
    return [Math.min(Math.max(x, 0), Math.max(0, W - w)), Math.min(Math.max(y, 0), Math.max(0, H - h)), w, h];
  }

  // ---------------------------------------------------------------- floor ring
  projCircle(c, radius, pts = this.unit) {
    return pts.map(([ux, uy]) => this.court.toImg(c[0] + ux * radius, c[1] + uy * radius));
  }
  path(ctx, pts, close = true) {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    if (close) ctx.closePath();
  }
  ring(ctx, p, t) {
    const s = this.s, col = this.ringColor(p), style = this.cfg.render.ringStyle;
    const outer = this.projCircle(p.pos, this.ringR);
    const xs = outer.map(q => q[0]), ys = outer.map(q => q[1]);
    if (Math.max(...xs) - Math.min(...xs) > this.W || Math.max(...ys) - Math.min(...ys) > this.H) return;
    ctx.save();
    this.path(ctx, outer);
    if (style === 'minimal') {                       // one thin line, no fill / glow
      ctx.strokeStyle = col; ctx.lineWidth = Math.max(2 * s, 1.5); ctx.stroke();
      ctx.restore();
      return;
    }
    if (style === 'solid') {                         // filled disc + rim, no spinning arcs
      ctx.fillStyle = rgba(col, 0.45); ctx.fill();
      ctx.strokeStyle = col; ctx.lineWidth = Math.max(4 * s, 2); ctx.stroke();
      this.path(ctx, this.projCircle(p.pos, this.ringR * 0.45));
      ctx.fillStyle = rgba(col, 0.6); ctx.fill();
      ctx.restore();
      return;
    }
    ctx.fillStyle = rgba(col, 0.18); ctx.fill();
    ctx.shadowColor = col; ctx.shadowBlur = 18 * s;
    ctx.strokeStyle = col; ctx.lineWidth = Math.max(3 * s, 2); ctx.stroke();
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1; ctx.stroke();
    this.path(ctx, this.projCircle(p.pos, this.ringR * 0.7));
    ctx.strokeStyle = rgba(col, 0.7); ctx.lineWidth = Math.max(1.5 * s, 1); ctx.stroke();
    ctx.shadowColor = col; ctx.shadowBlur = 10 * s;
    ctx.strokeStyle = col; ctx.lineWidth = Math.max(3 * s, 2); ctx.lineCap = 'round';
    for (let k = 0; k < 3; k++) {
      const a0 = ((t * 90 + k * 120) * Math.PI) / 180;
      const arc = Array.from({ length: 12 }, (_, i) => { const a = a0 + (i / 11) * (38 * Math.PI) / 180; return [Math.cos(a), Math.sin(a)]; });
      this.path(ctx, this.projCircle(p.pos, this.ringR * 1.22, arc), false);
      ctx.stroke();
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------- pose keypoints (optional)
  skeleton(ctx, p) {
    const s = this.s, k = p.kps, on = j => k[j * 3 + 2] > KP_CONF;
    const maxBoneLen = p.box ? Math.max(p.box[3] - p.box[1], p.box[2] - p.box[0]) * 0.95 : 300 * s;
    ctx.save();
    ctx.strokeStyle = rgba(p.color, 0.85); ctx.lineWidth = Math.max(3 * s, 1.5); ctx.lineCap = 'round';
    for (const [a, b] of BONES) {
      if (!on(a) || !on(b)) continue;
      const ax = k[a * 3], ay = k[a * 3 + 1];
      const bx = k[b * 3], by = k[b * 3 + 1];
      if (Math.hypot(ax - bx, ay - by) > maxBoneLen) continue; // Khử nhiễu: bỏ qua đoạn xương biến dạng kéo dài
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    }
    ctx.fillStyle = '#fff';
    for (let j = 5; j < 17; j++) {
      if (!on(j)) continue;
      ctx.beginPath(); ctx.arc(k[j * 3], k[j * 3 + 1], Math.max(3.5 * s, 2), 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------- name tag
  tag(ctx, p, stats) {
    // cfg.render.tagScale, with a floor so a name stays readable on small videos
    const s = Math.max(this.s * (this.cfg.render.tagScale ?? 0.6), 0.45), col = p.color, frac = stats.staminaFrac(p.idx), num = stats.stamina(p.idx).toFixed(0);
    ctx.save();
    const fName = font(24 * s, FONT_THAI), fNum = font(32 * s, FONT_DISPLAY), fLbl = font(17 * s, FONT_DISPLAY);
    ctx.font = fName; const wName = ctx.measureText(p.name).width;
    ctx.font = fLbl; const wLbl = ctx.measureText('STA').width;
    ctx.font = fNum; const wNum = ctx.measureText(num).width;
    const pad = 12 * s, gap = 14 * s;
    const bw = Math.max(pad + 6 * s + wName + gap + wLbl + 5 * s + wNum + pad, 150 * s), bh = 54 * s, ah = 11 * s, aw = 18 * s;
    const cx = p.head[0];
    const x0 = Math.min(Math.max(cx - bw / 2, 4), this.W - bw - 4);
    const y0 = Math.max(p.head[1] - 10 * s - ah - bh, 4), y1 = y0 + bh, x1 = x0 + bw;

    this.frame(ctx, x0, y0, bw, bh, { r: 6 });
    ctx.fillStyle = `rgba(${this.th.panel},0.82)`; ctx.fill();
    ctx.strokeStyle = rgba(col, 0.7); ctx.lineWidth = Math.max(1.5 * s, 1); ctx.stroke();
    ctx.fillStyle = col; this.frameFill(ctx, [x0, y0, bw, bh], { r: 6 }, x0, y0 + 4 * s, 5 * s, bh - 8 * s);
    this.corners(ctx, x0, y0, bw, bh, col);
    const ax = Math.min(Math.max(cx, x0 + 10 * s), x1 - 10 * s);
    ctx.beginPath(); ctx.moveTo(ax - aw / 2, y1 + 1); ctx.lineTo(ax + aw / 2, y1 + 1); ctx.lineTo(ax, y1 + ah); ctx.closePath();
    ctx.fillStyle = col; ctx.fill();

    const base = y0 + 30 * s;
    ctx.textBaseline = 'alphabetic';
    ctx.font = fName; ctx.fillStyle = this.th.text; ctx.fillText(p.name, x0 + pad + 6 * s, base);
    const nx = x1 - pad - wNum;
    ctx.font = fNum; ctx.fillStyle = col; ctx.fillText(num, nx, base + 2 * s);
    ctx.font = fLbl; ctx.fillStyle = this.th.muted; ctx.fillText('STA', nx - 5 * s - wLbl, base);

    const bx0 = x0 + pad + 6 * s, bx1 = x1 - pad, by = y1 - 14 * s;
    ctx.fillStyle = rgba(this.th.text, 0.18); ctx.fillRect(bx0, by, bx1 - bx0, 5 * s);
    ctx.fillStyle = frac < 0.3 ? LOW : col; ctx.fillRect(bx0, by, (bx1 - bx0) * frac, 5 * s);
    if (this.cfg.render.showIds && p.trackId != null) {
      ctx.font = fLbl; ctx.fillStyle = this.th.text; ctx.fillText(`#${p.trackId}`, x1 + 6 * s, y0 + 16 * s);
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------- top HUD
  topHud(ctx, sh, preview) {
    const s = this.s * this.scaleOf('topHud');
    const pausedBetween = !!(sh && !sh.live && sh.idleSecs > 1.8 && sh.rallyTime != null);
    const panels = [
      { label: 'RALLY TIME', value: sh?.rallyTime != null ? fmtTime(sh.rallyTime) : '--:--.--', unit: '', live: sh?.live, note: pausedBetween ? 'LAST' : '' },
      { label: 'RALLY COUNT', value: sh?.rallyCount != null ? String(sh.rallyCount) : '--', unit: 'SHOT' },
      { label: 'SHOT SPEED', value: sh?.lastSpeed != null ? String(sh.lastSpeed) : '--', unit: sh?.lastSpeed != null ? `KM/H ${this.rankOf(sh.lastSpeed).rank}` : 'KM/H', unitDot: sh?.lastSpeed != null ? this.rankOf(sh.lastSpeed).rank : null, note: 'EST.' },
    ];
    if (sh?.score) panels.unshift({ label: 'SCORE A - B', value: `${sh.score.A} - ${sh.score.B}`, unit: '' });
    if (preview) panels[0].value = 'ANALYZING';
    const pw = 290 * s, ph = 96 * s, gap = 16 * s, skew = 18 * s;
    let [x, y] = this.rect('topHud', 0, panels.length);
    ctx.save();
    for (const pnl of panels) {
      this.frame(ctx, x, y, pw, ph, { skew });
      ctx.fillStyle = `rgba(${this.th.panel},0.8)`; ctx.fill();
      ctx.strokeStyle = rgba(this.th.accent, 0.25); ctx.lineWidth = 1; ctx.stroke();
      // accent line along the bottom edge
      ctx.save();
      ctx.shadowColor = this.th.accent; ctx.shadowBlur = 10 * s * this.th.glow;
      ctx.fillStyle = this.th.accent;
      if (this.angled) {
        ctx.beginPath();
        ctx.moveTo(x + 4 * s, y + ph - 4 * s); ctx.lineTo(x + pw - skew - 2 * s, y + ph - 4 * s);
        ctx.lineTo(x + pw - skew - 2.6 * s, y + ph); ctx.lineTo(x + 3.4 * s, y + ph); ctx.closePath(); ctx.fill();
      } else this.frameFill(ctx, [x, y, pw, ph], {}, x, y + ph - 4 * s, pw, 4 * s);
      ctx.restore();
      this.corners(ctx, x, y, pw, ph);

      const cx = x + pw / 2;
      ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.font = font(21 * s, FONT_DISPLAY); ctx.fillStyle = this.th.muted;
      ctx.letterSpacing = `${2 * s}px`;
      ctx.fillText(pnl.label + (pnl.note ? ` (${pnl.note})` : ''), cx, y + 28 * s);
      if (pnl.live) {                                  // pulsing live dot
        ctx.save(); ctx.fillStyle = '#FF3D3D'; ctx.shadowColor = '#FF3D3D'; ctx.shadowBlur = 8 * s;
        ctx.beginPath(); ctx.arc(x + skew + 16 * s, y + 21 * s, 5 * s, 0, Math.PI * 2); ctx.fill(); ctx.restore();
      }
      ctx.letterSpacing = '0px';
      ctx.font = font(54 * s, FONT_DISPLAY);
      const vw = ctx.measureText(pnl.value).width;
      ctx.font = font(22 * s, FONT_DISPLAY);
      let uw = 0;
      if (pnl.unitDot) {
        uw = ctx.measureText('KM/H').width + 20 * s + ctx.measureText(pnl.unitDot).width;
      } else if (pnl.unit) {
        uw = ctx.measureText(pnl.unit).width + 8 * s;
      }
      const vx = cx - (vw + uw) / 2;
      ctx.textAlign = 'left';
      ctx.font = font(54 * s, FONT_DISPLAY); ctx.fillStyle = this.th.text; ctx.fillText(pnl.value, vx, y + 80 * s);
      if (pnl.unitDot) {
        ctx.font = font(22 * s, FONT_DISPLAY); ctx.fillStyle = this.th.accent;
        const kmhX = vx + vw + 8 * s;
        ctx.fillText('KM/H', kmhX, y + 80 * s);
        const kmhW = ctx.measureText('KM/H').width;
        ctx.beginPath();
        ctx.arc(kmhX + kmhW + 6 * s, y + 73 * s, 2.2 * s, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillText(pnl.unitDot, kmhX + kmhW + 12 * s, y + 80 * s);
      } else if (pnl.unit) {
        ctx.font = font(22 * s, FONT_DISPLAY); ctx.fillStyle = this.th.accent; ctx.fillText(pnl.unit, vx + vw + 8 * s, y + 80 * s);
      }
      x += pw + gap;
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------- bottom-left player panel
  playerPanel(ctx, players, stats) {
    const s = this.s * this.scaleOf('playerPanel'), n = players.length;
    const headH = 34 * s, rowH = 64 * s, extra = !!this.cfg.render.playerStats;
    const [x0, y0, w] = this.rect('playerPanel', n);
    const colSpd = x0 + 350 * s, colTop = x0 + 430 * s, colRally = x0 + 520 * s;
    const colMove = x0 + (extra ? 610 : 360) * s, colSta = x0 + w - 18 * s, nameEnd = extra ? colSpd - 60 * s : colMove - 70 * s;
    const num = v => (v == null ? '--' : v.toFixed(1));
    ctx.save();
    const box = [x0, y0, w, headH + rowH * n];
    this.frame(ctx, ...box);
    ctx.fillStyle = `rgba(${this.th.panel},0.8)`; ctx.fill();
    ctx.fillStyle = this.th.accent; this.frameFill(ctx, box, {}, x0, y0, w, 3 * s);
    this.corners(ctx, ...box);
    ctx.textBaseline = 'alphabetic';
    ctx.font = font(21 * s, FONT_DISPLAY); ctx.letterSpacing = `${2 * s}px`;
    ctx.fillStyle = this.th.text; ctx.textAlign = 'left'; ctx.fillText('PLAYERS', x0 + 18 * s, y0 + 25 * s);
    ctx.fillStyle = this.th.muted; ctx.textAlign = 'right';
    ctx.fillText('MOVE', colMove, y0 + 25 * s); ctx.fillText('STA', colSta, y0 + 25 * s);
    if (extra) {
      ctx.fillText('SPD', colSpd, y0 + 25 * s); ctx.fillText('TOP', colTop, y0 + 25 * s); ctx.fillText('RALLY', colRally, y0 + 25 * s);
      ctx.font = font(16 * s, FONT_DISPLAY); ctx.textAlign = 'left';
      ctx.fillText('EST. M/S · M', x0 + 118 * s, y0 + 25 * s);
    }
    ctx.letterSpacing = '0px';

    const sorted = [...players].sort((a, b) => String(a.team).localeCompare(String(b.team)) || a.idx - b.idx);
    sorted.forEach((p, i) => {
      const ry = y0 + headH + i * rowH, col = p.color, frac = stats.staminaFrac(p.idx);
      if (i % 2 === 0) { ctx.fillStyle = rgba(this.th.text, 0.05); this.frameFill(ctx, box, {}, x0, ry, w, rowH); }
      if (i > 0 && sorted[i - 1].team !== p.team) { ctx.fillStyle = rgba(this.th.accent, 0.35); ctx.fillRect(x0 + 12 * s, ry, w - 24 * s, 1.5 * s); }
      ctx.fillStyle = col; ctx.fillRect(x0 + 10 * s, ry + 10 * s, 5 * s, rowH - 20 * s);
      // team badge
      ctx.font = font(18 * s, FONT_DISPLAY); ctx.textAlign = 'center';
      roundRect(ctx, x0 + 24 * s, ry + 12 * s, 22 * s, 20 * s, 3 * s);
      ctx.fillStyle = rgba(col, 0.22); ctx.fill();
      ctx.fillStyle = col; ctx.fillText(String(p.team || '').slice(0, 2), x0 + 35 * s, ry + 28.5 * s);
      // avatar + name
      let nx = x0 + 56 * s;
      const av = this.avatars[p.idx];
      if (av?.complete && av.naturalWidth) {
        const a = 34 * s, ax = x0 + 54 * s, ay = ry + 7 * s;
        ctx.save(); roundRect(ctx, ax, ay, a, a, 6 * s); ctx.clip(); ctx.drawImage(av, ax, ay, a, a); ctx.restore();
        roundRect(ctx, ax, ay, a, a, 6 * s); ctx.strokeStyle = col; ctx.lineWidth = Math.max(1.5 * s, 1); ctx.stroke();
        nx = ax + a + 10 * s;
      }
      ctx.textAlign = 'left'; ctx.font = font(24 * s, FONT_THAI); ctx.fillStyle = this.th.text;
      ctx.fillText(p.name, nx, ry + 31 * s, nameEnd - nx);
      // segmented stamina bar
      const segs = 12, sw = 16 * s, sg = 3 * s, bx = x0 + 24 * s, by = ry + 46 * s, lit = Math.round(frac * segs);
      for (let k = 0; k < segs; k++) {
        ctx.fillStyle = k < lit ? (frac < 0.3 ? LOW : col) : rgba(this.th.text, 0.14);
        ctx.beginPath(); ctx.moveTo(bx + k * (sw + sg) + 3 * s, by); ctx.lineTo(bx + k * (sw + sg) + sw + 3 * s, by);
        ctx.lineTo(bx + k * (sw + sg) + sw, by + 8 * s); ctx.lineTo(bx + k * (sw + sg), by + 8 * s); ctx.closePath(); ctx.fill();
      }
      // MOVE + STA
      ctx.textAlign = 'right';
      if (extra) {                                  // the header says the units here: no room for an M on every number
        ctx.font = font(34 * s, FONT_DISPLAY); ctx.fillStyle = this.th.text;
        ctx.fillText(num(stats.speed?.(p.idx)), colSpd, ry + 40 * s);
        ctx.fillStyle = col; ctx.fillText(num(stats.top?.(p.idx)), colTop, ry + 40 * s);
        ctx.fillStyle = this.th.text; ctx.fillText(num(stats.rally?.(p.idx)), colRally, ry + 40 * s);
        ctx.fillText(stats.distance(p.idx).toFixed(1), colMove, ry + 40 * s);
      } else {
        ctx.font = font(18 * s, FONT_DISPLAY); ctx.fillStyle = this.th.muted; ctx.fillText('M', colMove, ry + 40 * s);
        const mw = ctx.measureText('M').width + 5 * s;
        ctx.font = font(34 * s, FONT_DISPLAY); ctx.fillStyle = this.th.text;
        ctx.fillText(stats.distance(p.idx).toFixed(1), colMove - mw, ry + 40 * s);
      }
      ctx.font = font(34 * s, FONT_DISPLAY);
      ctx.fillStyle = frac < 0.3 ? LOW : col; ctx.fillText(stats.stamina(p.idx).toFixed(0), colSta, ry + 40 * s);
    });
    ctx.restore();
  }

  // ---------------------------------------------------------------- bottom-right court map
  courtMap(ctx, shown, trails = null) {
    const s = this.s * this.scaleOf('courtMap'), side = this.court?.orientation === 'side';
    const cW = this.court?.W || COURT_W, cL = this.court?.L || COURT_L, netY = this.court?.netY || NET_Y;
    const [mw, mh] = this.mapInner(s);
    const pad = 22 * s, titleH = 38 * s;
    const [px0, py0, pw, ph] = this.rect('courtMap');
    const ox = px0 + pad, oy = py0 + titleH + pad;
    const maxMx = this.court?.sport === 'tennis' ? 3.0 : 0.8;
    const maxMy = this.court?.sport === 'tennis' ? 5.5 : 1.2;
    const toMap = (x, y) => {
      x = Math.min(Math.max(x, -maxMx), cW + maxMx); y = Math.min(Math.max(y, -maxMy), cL + maxMy);
      return side ? [ox + (y / cL) * mw, oy + (x / cW) * mh] : [ox + (x / cW) * mw, oy + (y / cL) * mh];
    };
    ctx.save();
    this.frame(ctx, px0, py0, pw, ph); ctx.fillStyle = `rgba(${this.th.panel},0.8)`; ctx.fill();
    ctx.fillStyle = this.th.accent; this.frameFill(ctx, [px0, py0, pw, ph], {}, px0, py0, pw, 3 * s);
    this.corners(ctx, px0, py0, pw, ph);
    ctx.font = font(24 * s, FONT_DISPLAY); ctx.fillStyle = this.th.text; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.letterSpacing = `${1.5 * s}px`; ctx.fillText('COURT MAP', px0 + pad, py0 + 28 * s); ctx.letterSpacing = '0px';
    const [ax, ay] = toMap(0, 0), [bx, by] = toMap(cW, cL);
    ctx.fillStyle = 'rgba(20,110,95,0.6)'; ctx.fillRect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay));
    ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = Math.max(1.5 * s, 1);
    for (const [a, b] of courtLines(this.court?.sport)) { ctx.beginPath(); ctx.moveTo(...toMap(...a)); ctx.lineTo(...toMap(...b)); ctx.stroke(); }
    ctx.strokeStyle = this.th.accent; ctx.lineWidth = Math.max(2.5 * s, 2);
    ctx.beginPath(); ctx.moveTo(...toMap(-0.3, netY)); ctx.lineTo(...toMap(cW + 0.3, netY)); ctx.stroke();
    if (trails) {
      ctx.lineWidth = Math.max(3 * s, 1.5); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (const p of shown) {
        ctx.strokeStyle = rgba(p.color, 0.65);
        ctx.beginPath();
        let on = false;
        for (const q of trails[p.idx] ?? []) {
          if (!q) { on = false; continue; }
          const [mx, my] = toMap(...q);
          if (on) ctx.lineTo(mx, my); else ctx.moveTo(mx, my);
          on = true;
        }
        ctx.stroke();
      }
    }
    for (const p of shown) {
      const [x, y] = toMap(...p.pos), r = 6.5 * s;
      ctx.fillStyle = rgba(p.color, 0.3); ctx.beginPath(); ctx.arc(x, y, r * 2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(1.5 * s, 1); ctx.stroke();
    }
    ctx.restore();
  }

  debugIds(ctx, dets) {
    const s = this.s;
    ctx.save();
    this.court.drawLines(ctx, 'rgba(0,255,100,0.6)', 1);
    ctx.font = font(22 * s, FONT_DISPLAY); ctx.textBaseline = 'top';
    for (const d of dets) {
      const [x1, y1, x2, y2] = d.box;
      ctx.strokeStyle = 'rgba(200,200,200,0.8)'; ctx.lineWidth = 1; ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
      ctx.fillStyle = '#ff0'; ctx.beginPath(); ctx.arc(d.foot[0], d.foot[1], 4, 0, Math.PI * 2); ctx.fill();
      ctx.lineWidth = 3; ctx.strokeStyle = '#000'; ctx.strokeText(`ID ${d.tid}`, x1 + 3, y2 + 2);
      ctx.fillStyle = '#fff'; ctx.fillText(`ID ${d.tid}`, x1 + 3, y2 + 2);
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------- shuttle: subtle faint circle (default) or bright neon ring + optional comet trail
  shuttle(ctx, sh, badge) {
    const s = this.s;
    const r = this.cfg.render;
    if (r.shuttleMark !== false) {
      const style = r.shuttleStyle || 'faint';
      if (r.shuttleTrail === true && sh.trail?.length >= 2) {
        ctx.save();
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        const pts = sh.trail, n = pts.length - 1;
        for (let k = 0; k < n; k++) {
          const t = (k + 1) / n;
          const [x0, y0] = pts[k], [x1, y1] = pts[k + 1];
          if (style === 'neon' && t > 0.55) {
            ctx.strokeStyle = `rgba(${DARK},${(0.42 * t).toFixed(2)})`;
            ctx.lineWidth = Math.max((1.8 + 3.4 * t) * s, 2);
            ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
          }
          ctx.strokeStyle = rgba(this.th.accent, +(0.10 + (style === 'neon' ? 0.62 : 0.36) * t * t).toFixed(2));
          ctx.lineWidth = Math.max((1.0 + (style === 'neon' ? 2.6 : 1.6) * t) * s, 1.2);
          ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
        }
        ctx.restore();
      }
      if (sh.pos) {
        const [x, y] = sh.pos, rad = (style === 'neon' ? 14 : 13) * s;
        ctx.save();
        if (style === 'neon') {
          ctx.strokeStyle = `rgba(${DARK},0.72)`;
          ctx.lineWidth = Math.max(4.0 * s, 2.5);
          ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.stroke();
          ctx.fillStyle = rgba(this.th.accent, 0.14);
          ctx.strokeStyle = this.th.accent;
          ctx.lineWidth = Math.max(2.2 * s, 1.5);
          ctx.shadowColor = this.th.accent; ctx.shadowBlur = 10 * s * this.th.glow;
          ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        } else {
          // Preferred subtle faint circle around the shuttle
          ctx.fillStyle = 'rgba(255,255,255,0.12)';
          ctx.strokeStyle = rgba(this.th.accent, 0.58);
          ctx.lineWidth = Math.max(1.8 * s, 1.2);
          ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        }
        ctx.restore();
      }
    }
    if (badge && sh.speedLabel?.at && this.showShotLabel(sh.speedLabel)) this.speedBadge(ctx, sh.speedLabel, sh.speedLabel.at);
  }

  // ---------------------------------------------------------------- SMASH! call: no box, so it hides little of the
  // court; up-left of the hit (the speed badge sits up-right), flipped to stay in frame
  smash(ctx, { age, at, player }, players) {
    const s = this.s, fade = 0.3, a = Math.min(1, (SMASH_SECS - age) / fade);
    if (a <= 0) return;
    const [x, y] = at, text = 'SMASH!', name = players[player]?.name, pop = age < 0.12 ? 1 + (1 - age / 0.12) * 0.35 : 1;
    ctx.save();
    ctx.globalAlpha = a;
    if (age < 0.3) {                                 // impact rays
      const u = age / 0.3, col = '#FFE14D';
      ctx.strokeStyle = col; ctx.lineWidth = 3 * s * (1 - u); ctx.shadowColor = col; ctx.shadowBlur = 12 * s;
      for (let k = 0; k < 12; k++) {
        const th = (k / 12) * Math.PI * 2 + 0.2, r0 = (18 + 30 * u) * s, r1 = (30 + 62 * u) * s;
        ctx.beginPath(); ctx.moveTo(x + Math.cos(th) * r0, y + Math.sin(th) * r0); ctx.lineTo(x + Math.cos(th) * r1, y + Math.sin(th) * r1); ctx.stroke();
      }
      ctx.shadowBlur = 0;
    }
    ctx.font = font(58 * s, FONT_DISPLAY); ctx.letterSpacing = `${2 * s}px`;
    const w = ctx.measureText(text).width, h = 58 * s + (name ? 24 * s : 0);
    let tx = x - 30 * s - w, ty = y - 26 * s - h;
    if (tx < 10 * s) tx = x + 30 * s;
    if (tx + w > this.W - 10 * s) tx = this.W - 10 * s - w;
    if (ty < 10 * s) ty = y + 26 * s;
    if (ty + h > this.H - 10 * s) ty = this.H - 10 * s - h;
    ctx.translate(tx + w / 2, ty + 29 * s); ctx.scale(pop, pop); ctx.transform(1, 0, -0.14, 1, 0, 0);   // leaning forward
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    ctx.strokeStyle = `rgba(${DARK},0.9)`; ctx.lineWidth = 7 * s; ctx.strokeText(text, 0, 0);
    ctx.fillStyle = '#FFE14D'; ctx.shadowColor = '#FF7A00'; ctx.shadowBlur = 16 * s * this.th.glow; ctx.fillText(text, 0, 0);
    ctx.shadowBlur = 0; ctx.letterSpacing = '0px';
    if (name) {
      ctx.font = font(22 * s, FONT_THAI); ctx.lineWidth = 5 * s; ctx.strokeText(name, 0, 38 * s);
      ctx.fillStyle = '#FFFFFF'; ctx.fillText(name, 0, 38 * s);
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------- highlight reel: clip banner + fade between clips
  /** clip: {index, total, shots, top (km/h | null)}; age / left = seconds since the clip start / until its end */
  highlight(ctx, clip, age, left) {
    const s = this.s, th = this.th, fade = 0.3;
    ctx.save();
    if (age < 2.4) {
      const a = Math.min(1, age / 0.25, (2.4 - age) / 0.4), slide = (1 - Math.min(1, age / 0.25)) * 60 * s;
      const title = `HIGHLIGHT ${clip.index}/${clip.total}`;
      const sub = `${clip.shots} SHOTS` + (clip.top != null ? `  ·  TOP ${clip.top} KM/H ${this.rankOf(clip.top).rank} (EST.)` : '');
      ctx.globalAlpha = a;
      ctx.font = font(46 * s, FONT_DISPLAY); ctx.letterSpacing = `${3 * s}px`; const tw = ctx.measureText(title).width;
      ctx.font = font(22 * s, FONT_DISPLAY); ctx.letterSpacing = `${2 * s}px`; const sw = ctx.measureText(sub).width;
      const pad = 22 * s, skew = 20 * s, w = Math.max(tw, sw) + pad * 2 + skew, h = 96 * s;
      const x = this.video[0] + 28 * this.s - slide, y = this.video[1] + this.video[3] * 0.36;
      this.frame(ctx, x, y, w, h, { skew });
      ctx.fillStyle = `rgba(${th.panel},0.88)`; ctx.fill();
      ctx.shadowColor = th.accent; ctx.shadowBlur = 14 * s * th.glow;
      ctx.fillStyle = th.accent; this.frameFill(ctx, [x, y, w, h], { skew }, x + (this.angled ? skew * 0.6 : 0), y, 6 * s, h);
      ctx.shadowBlur = 0;
      this.corners(ctx, x, y, w, h);
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.font = font(46 * s, FONT_DISPLAY); ctx.letterSpacing = `${3 * s}px`; ctx.fillStyle = th.text;
      ctx.fillText(title, x + skew + pad, y + 50 * s);
      ctx.font = font(22 * s, FONT_DISPLAY); ctx.letterSpacing = `${2 * s}px`; ctx.fillStyle = th.accent;
      ctx.fillText(sub, x + skew + pad, y + 80 * s);
      ctx.letterSpacing = '0px';
    }
    const dark = Math.max(0, 1 - age / fade, 1 - left / fade);       // dip to black at the cuts
    if (dark > 0) { ctx.globalAlpha = dark; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, this.OW, this.OH); }
    ctx.restore();
  }

  // ---------------------------------------------------------------- speed badge: rank + km/h, pops in after a hit,
  // stays for cfg.render.badge.secs and fades. at = hit point (video px, mode 'hit': next to it, with a leader line);
  // no at = mode 'fixed': the 'speedBadge' panel spot (output px, placed in the step-4 layout editor)
  speedBadge(ctx, { speed, age, smash = false, netFault = false, shotType = null }, at = null) {
    const isNet = !!netFault || shotType === 'NET';
    const rk = isNet
      ? { rank: 'NET', name: 'LỖI LƯỚI (NET FAULT)', color: LOW }
      : {
          ...this.rankOf(speed),
          name: (smash || shotType === 'SMASH') ? 'CÚ ĐẬP (SMASH)' : (shotType === 'CLEAR' ? 'PHÔNG CẦU (CLEAR)' : this.rankOf(speed).name),
        };
    const secs = this.cfg.render.badge?.secs ?? 0.7;
    const a = Math.max(0, 1 - Math.max(0, age - secs) / BADGE_FADE);
    if (a <= 0) return;
    const pop = age < 0.15 ? 1 + (1 - age / 0.15) * 0.2 : 1;
    const s = at ? this.s : this.s * this.scaleOf('speedBadge'), h = BADGE_H * s;
    const num = isNet ? 'NET' : String(speed), unitTxt = isNet ? 'FAULT' : 'KM/H EST';
    const skew = 8 * s, rb = 44 * s, pad = 10 * s, gap = 6 * s, spacing = `${s}px`;
    const fNum = font(38 * s, FONT_DISPLAY), fSmall = font(13 * s, FONT_DISPLAY);
    let bx, by;
    ctx.save();
    ctx.font = fNum; const tw = ctx.measureText(num).width;
    ctx.font = fSmall; ctx.letterSpacing = spacing;
    const w = rb + pad + Math.max(tw + gap + ctx.measureText(unitTxt).width, ctx.measureText(rk.name).width) + pad + (this.angled ? skew : 0);
    ctx.letterSpacing = '0px';
    ctx.globalAlpha = a;
    if (at) {
      const [x, y] = at;
      bx = x + 34 * s; by = y - h - 30 * s;                         // up-right of the hit, flipped to stay in frame
      if (bx + w > this.W - 12 * s) bx = x - 34 * s - w;
      if (by < 12 * s) by = y + 30 * s;
      if (by + h > this.H - 12 * s) by = this.H - 12 * s - h;
      // impact burst for the top tiers
      if (['S', 'SS', 'SSS'].includes(rk.rank) && age < 0.35) {
        const u = age / 0.35, n = rk.rank === 'S' ? 10 : 16;
        ctx.strokeStyle = rk.color; ctx.lineWidth = 3 * s * (1 - u); ctx.shadowColor = rk.color; ctx.shadowBlur = 14 * s;
        for (let k = 0; k < n; k++) {
          const th = (k / n) * Math.PI * 2 + 0.3, r0 = (26 + 40 * u) * s, r1 = (40 + 80 * u) * s;
          ctx.beginPath(); ctx.moveTo(x + Math.cos(th) * r0, y + Math.sin(th) * r0); ctx.lineTo(x + Math.cos(th) * r1, y + Math.sin(th) * r1); ctx.stroke();
        }
        ctx.shadowBlur = 0;
      }
      // leader line from the hit to the badge
      ctx.strokeStyle = rk.color; ctx.lineWidth = 1.5 * s;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(bx + (bx > x ? 0 : w), by + h / 2); ctx.stroke();
    } else [bx, by] = this.rect('speedBadge');
    ctx.translate(bx + w / 2, by + h / 2); ctx.scale(pop, pop); ctx.translate(-w / 2, -h / 2);
    this.frame(ctx, 0, 0, w, h, { skew }); ctx.fillStyle = `rgba(${this.th.panel},0.88)`; ctx.fill();
    ctx.strokeStyle = rgba(rk.color, 0.7); ctx.lineWidth = 1.5 * s; ctx.stroke();
    ctx.fillStyle = rk.color; ctx.shadowColor = rk.color; ctx.shadowBlur = 18 * s;
    if (this.angled) { this.frame(ctx, 0, 0, rb, h, { skew }); ctx.fill(); }      // rank block
    else this.frameFill(ctx, [0, 0, w, h], {}, 0, 0, rb, h);
    ctx.shadowBlur = 0;
    this.corners(ctx, 0, 0, w, h, rk.color);
    ctx.fillStyle = `rgb(${DARK})`; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.font = font([38, 30, 23][rk.rank.length - 1] * s, FONT_DISPLAY); ctx.fillText(rk.rank, rb / 2 + s, h / 2 + [13, 11, 8][rk.rank.length - 1] * s);
    ctx.textAlign = 'left';
    const tx = rb + pad;
    ctx.font = fNum; ctx.fillStyle = this.th.text; ctx.fillText(num, tx, 31 * s);
    ctx.font = fSmall; ctx.letterSpacing = spacing;
    ctx.fillStyle = rk.color; ctx.fillText(unitTxt, tx + tw + gap, 30 * s);
    ctx.fillText(rk.name, tx, 44 * s);
    ctx.restore();
  }
}

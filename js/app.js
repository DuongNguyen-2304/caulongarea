import { DEFAULT_CONFIG, loadConfig, saveConfig, importConfig, loadCorners, saveCorners, loadNetPosts, saveNetPosts } from './config.js';
import { openVideo, grabFrame, renderVideo } from './pipeline.js';
import { PoseDetector } from './detector.js';
import { ReIdEmbedder } from './reid.js';
import { ShuttleTracker, WasbTracker } from './shuttle.js';
import { footPoint, torsoHist, similarity } from './players.js';
import { Court, orderCorners, setSport } from './court.js';
import { Stage } from './stage.js';
import { loadFonts, layoutKey } from './hud.js';
import { buildScore } from './rally.js';
import { ClipPlayer } from './clip.js';
import { LayoutEditor } from './layout.js';
import { renderReport } from './report.js';
import { initPages } from './pages.js';
import { t, setLang, getLang, onLangChange, applyI18n } from './i18n.js';

const $ = id => document.getElementById(id);
const PALETTE = ['#00E5FF', '#FF3D7F', '#FFC400', '#7CFF4F', '#B388FF', '#FF9100'];
const SHUTTLE_MODEL = 'models/tracknetv3.onnx';
const ASSIST_MODEL = 'models/wasb.onnx';
const REID_MODEL = 'models/osnet_x0_25_msmt17.onnx';
const state = {
  cfg: loadConfig(), vid: null, frame: null, frameT: 0,
  detector: null, detectorUrl: null, reid: null, shuttle: null, assist: null,
  dets: [], hl: -1, busy: false, abort: null,
};
const stage = new Stage($('stage'), { onChange: onCourtChange });
const layoutEd = new LayoutEditor($('out'), () => save());

// Điều khiển tỷ lệ màn hình (Zoom & Pan Toolbar)
$('btn-zoom-in')?.addEventListener('click', () => stage.zoomIn());
$('btn-zoom-out')?.addEventListener('click', () => stage.zoomOut());
$('btn-zoom-fit')?.addEventListener('click', () => stage.zoomFit());
$('zoom-level')?.addEventListener('click', () => stage.zoomReset());
stage.onZoomChange = z => {
  const lbl = $('zoom-level');
  if (lbl) lbl.textContent = `${Math.round(z * 100)}%`;
};

// ------------------------------------------------------------------ helpers
const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
// status lines / stage title keep a text function so they re-translate when the language changes
const live = new Map();
function setText(id, text, cls) {
  const el = $(id), fn = typeof text === 'function' ? text : () => text;
  live.set(id, { fn, cls }); el.textContent = fn();
  if (cls != null) el.className = cls;
}
const setStatus = (id, text, cls = '') => setText(id, text, `status ${cls}`);
const setTitle = text => setText('stage-title', text);
function toast(text, ms = 4000) {
  const el = $('toast'); el.textContent = text; el.hidden = false;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => { el.hidden = true; }, ms);
}
const save = () => saveConfig(state.cfg);
const range = () => {
  const d = state.vid?.duration || 0;
  const start = Math.min(Math.max(+$('start').value || 0, 0), d);
  const end = Math.min(Math.max(+$('end').value || d, start), d);
  return { start, end };
};
// wizard: one step visible; the stepper and the back / next buttons switch, next only once the step before is done
const STEPS = ['video', 'court', 'players', 'render'];
const missing = step => {          // i18n key of the first thing a step needs, or null
  const k = STEPS.indexOf(step);
  if (k >= 1 && !state.vid) return 'needVideo';
  if (k >= 2 && !stage.court()) return 'needCourt';
  if (k >= 3 && !state.cfg.players.length) return 'needPlayer';
  return null;
};
function syncSteps() {
  const done = { video: !!state.vid, court: !!(state.vid && stage.court()), players: state.cfg.players.length > 0, render: !!state.result };
  document.querySelectorAll('#stepper [data-go]').forEach(b => {
    b.classList.toggle('on', b.dataset.go === state.step); b.classList.toggle('done', done[b.dataset.go]);
  });
}
function go(step) {
  if (state.busy || step === state.step) return;
  const need = missing(step);
  if (need && STEPS.indexOf(step) > STEPS.indexOf(state.step)) {
    toast(t(need));
    return activate({ needVideo: 'video', needCourt: 'court', needPlayer: 'players' }[need]);
  }
  activate(step);
}
document.querySelectorAll('[data-go]').forEach(b => { b.onclick = () => go(b.dataset.go); });

function activate(step) {
  document.querySelectorAll('.step').forEach(s => s.classList.toggle('active', s.dataset.step === step));
  state.step = step;
  syncSteps();
  document.querySelector('.panel').scrollTop = 0;
  if (state.busy) return;
  setTitle(() => t(state.vid ? `title.${step}` : 'title.empty'));
  if (step === 'render' && state.frame) { $('stage-zoom-bar')?.setAttribute('hidden', ''); openLayout(); return; }   // step 4: drag / resize the HUD panels
  layoutEd.close();
  if (state.frame) {
    $('stage').hidden = false; $('out').hidden = true;
    $('stage-zoom-bar')?.removeAttribute('hidden');
    stage.setMode(step === 'players' ? 'assign' : 'calibrate');
  }
}
async function openLayout() {
  $('stage').hidden = true; $('out').hidden = false;
  $('stage-zoom-bar')?.setAttribute('hidden', '');
  await state.fontsReady;
  await layoutEd.open(state.frame, state.cfg, stage.court());
  setTitle(() => t('title.layout'));
}

// ------------------------------------------------------------------ capability badge
(async () => {
  const b = $('badge-gpu');
  const enc = 'VideoEncoder' in window;
  let gpu = false;
  let gpuInfo = '';
  try {
    let adapter = null;
    if (navigator.gpu) {
      adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' })
             || await navigator.gpu.requestAdapter();
    }
    if (adapter) {
      gpu = true;
      try {
        if (adapter.info) {
          gpuInfo = adapter.info.description || adapter.info.device || '';
        } else if (typeof adapter.requestAdapterInfo === 'function') {
          const info = await adapter.requestAdapterInfo();
          gpuInfo = info?.description || info?.device || '';
        }
      } catch {}
    }
  } catch (e) {
    console.warn('WebGPU check error:', e);
  }
  delete b.dataset.i18n;
  setText('badge-gpu', () => `${gpu ? `WebGPU ✓${gpuInfo ? ' (' + gpuInfo + ')' : ''}` : t('badge.noGpu')} · ${enc ? 'WebCodecs ✓' : 'WebCodecs ✗'}`, `badge ${gpu && enc ? 'ok' : 'warn'}`);
  if (!enc) toast(t('noWebCodecs'), 8000);
})();
// only Chromium (Chrome/Edge) is tested; Safari, Firefox and every iOS browser (WebKit) lack userAgentData.
// iOS gets its own text: "open in Chrome" made no sense to people already in Chrome for iOS (WebKit underneath).
// iPadOS asks for desktop sites and reports MacIntel, but has touch.
const IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
if (IOS || !navigator.userAgentData?.brands?.some(b => b.brand === 'Chromium')) {
  if (IOS) document.querySelector('#browser-warn [data-i18n]').dataset.i18n = 'browser.ios';
  $('browser-warn').hidden = false;
  $('browser-warn-x').onclick = () => { $('browser-warn').hidden = true; };
}

// ------------------------------------------------------------------ player cards
function crop(src, box, kind) {
  const [x1, y1, x2, y2] = box, bw = x2 - x1, bh = y2 - y1;
  let sx, sy, sw, sh, ow, oh;
  if (kind === 'avatar') {           // square around head + shoulders
    sw = sh = Math.max(bw * 1.05, bh * 0.42); sx = (x1 + x2) / 2 - sw / 2; sy = y1 - bh * 0.04; ow = oh = 96;
  } else {                           // full body
    sw = bw * 1.15; sh = bh * 1.06; sx = (x1 + x2) / 2 - sw / 2; sy = y1 - bh * 0.03;
    ow = 116; oh = Math.round(116 * (sh / sw)); if (oh > 172) { oh = 172; }
  }
  const c = document.createElement('canvas'); c.width = ow; c.height = oh;
  const g = c.getContext('2d');
  g.fillStyle = '#0b1730'; g.fillRect(0, 0, ow, oh);
  const k = Math.min(ow / sw, oh / sh);
  g.drawImage(src, sx, sy, sw, sh, (ow - sw * k) / 2, (oh - sh * k) / 2, sw * k, sh * k);
  const url = c.toDataURL('image/jpeg', 0.85);
  c.width = c.height = 0;            // free the backing store now, not at GC (WebKit canvas memory limit)
  return url;
}

function renderCards() {
  syncSteps();
  const box = $('cards');
  box.innerHTML = '';
  state.cfg.players.forEach((p, i) => {
    const card = document.createElement('div');
    card.className = 'card' + (i === state.hl ? ' hl' : '');
    card.style.setProperty('--c', p.color);
    card.innerHTML = `
      ${p.thumb ? `<img class="thumb" alt="" title="Nhấp để chọn / định vị lại">` : '<div class="thumb" title="Chưa có vị trí - nhấp để chấm trên ảnh">👤</div>'}
      <div class="fields">
        <input type="text" placeholder="${t('card.name')}">
        <div class="line">
          <input type="color" title="${t('card.color')}">
          <select title="${t('card.team')}"><option value="A">${t('team', { t: 'A' })}</option><option value="B">${t('team', { t: 'B' })}</option></select>
          <select title="${t('card.side')}"><option value="far">${t('side.far')}</option><option value="near">${t('side.near')}</option></select>
          <button type="button" class="ghost pin-btn" title="Chấm lại vị trí người chơi trên ảnh" style="padding: 2px 8px; font-size: 11px; margin-left: 2px; border-color: rgba(0, 229, 255, 0.4);">📍</button>
        </div>
      </div>
      <button class="x ghost" title="${t('card.del')}">✕</button>`;
    if (p.thumb) card.querySelector('img').src = p.thumb;
    const [name, color, team, side] = card.querySelectorAll('input[type=text], input[type=color], select');
    name.value = p.name; color.value = p.color; team.value = p.team; side.value = p.side;
    name.oninput = () => { p.name = name.value; save(); labelStage(); };
    color.oninput = () => { p.color = color.value.toUpperCase(); card.style.setProperty('--c', p.color); save(); labelStage(); };
    team.onchange = () => {
      p.team = team.value;
      if (p.team === 'A') { p.side = 'far'; side.value = 'far'; }
      else if (p.team === 'B') { p.side = 'near'; side.value = 'near'; }
      save(); labelStage();
    };
    side.onchange = () => {
      p.side = side.value;
      if (p.side === 'far') { p.team = 'A'; team.value = 'A'; }
      else if (p.side === 'near') { p.team = 'B'; team.value = 'B'; }
      save(); labelStage();
    };
    const pin = card.querySelector('.pin-btn');
    if (pin) pin.onclick = e => {
      e.stopPropagation();
      state.hl = i;
      setManualAddMode(true, i);
    };
    const th = card.querySelector('.thumb');
    if (th) th.onclick = e => {
      e.stopPropagation();
      state.hl = i;
      setManualAddMode(true, i);
    };
    card.querySelector('.x').onclick = e => {
      e.stopPropagation();
      state.cfg.players.splice(i, 1); state.hl = -1; save(); renderCards(); labelStage();
    };
    card.onclick = e => { if (e.target.tagName === 'DIV' || e.target.tagName === 'IMG') { state.hl = i; renderCards(); labelStage(); } };
    box.appendChild(card);
  });
}

function labelStage() {
  stage.labels.clear();
  state.cfg.players.forEach((p, i) => {
    if (p.detIndex != null && p.seedT === state.frameT && state.dets[p.detIndex]) stage.labels.set(p.detIndex, { name: p.name || '?', color: p.color, hl: i === state.hl });
  });
  stage.draw();
}

function playerFromDet(d, i, prev) {
  const court = stage.court();
  const rawCourt = (d.court && Number.isFinite(d.court[0]) && Number.isFinite(d.court[1])) ? d.court : null;
  const cPt = rawCourt || (court && d.foot ? court.toCourt(d.foot[0], d.foot[1]) : null) || [3.0, 6.7];
  const isFar = court ? court.isFar(cPt) : (cPt[1] < 6.7);
  const side = isFar ? 'far' : 'near';
  const team = isFar ? 'A' : 'B';
  return {
    name: prev?.name ?? t('playerN', { n: i + 1 }),
    color: prev?.color ?? PALETTE[i % PALETTE.length],
    team,
    side,
    thumb: crop(state.frame, d.box, 'thumb'),
    avatar: crop(state.frame, d.box, 'avatar'),
    seed: cPt.map(v => +v.toFixed(3)), seedT: state.frameT, detIndex: i,
    hist: Array.from(torsoHist(state.frame.getContext('2d'), d.box, d.kps) || []).map(v => +v.toFixed(4)),
    reid: d.reid || null,
  };
}

/** fresh[i] → previous card of the same person: same court side, most similar shirt (frames may reorder players) */
function matchCards(prev, fresh) {
  const pairs = [];
  fresh.forEach((f, i) => prev.forEach((p, j) => {
    if (p.side !== f.side) return;
    pairs.push({ i, j, s: p.hist?.length === 16 && f.hist.length === 16 ? similarity(p.hist, f.hist) : 0 });
  }));
  pairs.sort((a, b) => b.s - a.s || a.i - b.i || a.j - b.j);
  const match = [], used = new Set();
  for (const { i, j } of pairs) if (!match[i] && !used.has(j)) { match[i] = prev[j]; used.add(j); }
  return match;
}

// one detector session: runs are queued, and rendering waits for them (concurrent session.run hung the page)
let detectRun = Promise.resolve();
const detectPlayers = () => (detectRun = detectRun.then(detectPlayersNow));
async function detectPlayersNow() {
  if (state.busy) return;
  if (!state.vid) return toast(t('needVideo'));
  if (!state.frame) await refreshFrame();
  if (!state.frame) return setStatus('assign-status', () => t('frameErr'), 'err');
  const court = stage.court();
  if (!court) { activate('court'); return toast(t('needCourt')); }
  activate('players');
  try {
    const det = await getDetector('assign-status');
    const reid = state.cfg.model.reid !== false ? await getReid('assign-status') : null;
    setStatus('assign-status', () => t('detecting'));
    const { width: W, height: H } = state.frame;
    const raw = await det.detect(state.frame, W, H, state.cfg.model.iou, court.farTiles(W, H));
    const minConf = state.cfg.model.conf ?? 0.25;
    const dets = raw.filter(d => d.score >= minConf).map(d => {
      const f = footPoint(d), c = court.toCourt(f[0], f[1]);
      return { ...d, foot: f, court: c };
    });
    const inCourt = dets.filter(d => d.court && court.inPlay(d.court));
    if (reid && inCourt.length > 0) {
      try {
        const embs = await reid.embedBatch(state.frame, inCourt.map(d => d.box));
        inCourt.forEach((d, idx) => { if (embs[idx]) d.reid = Array.from(embs[idx], v => +v.toFixed(5)); });
      } catch {}
    }

    // Group candidates by court side
    const farDets = inCourt.filter(d => court.isFar(d.court));
    const nearDets = inCourt.filter(d => !court.isFar(d.court));

    // Prioritize active players: confidence score & central playing position
    farDets.sort((a, b) => {
      const distA = Math.hypot(a.court[0] - court.W / 2, a.court[1] - court.netY * 0.5);
      const distB = Math.hypot(b.court[0] - court.W / 2, b.court[1] - court.netY * 0.5);
      return (b.score * 2 - distA * 0.15) - (a.score * 2 - distB * 0.15);
    });

    nearDets.sort((a, b) => {
      const distA = Math.hypot(a.court[0] - court.W / 2, a.court[1] - (court.netY + court.L) * 0.5);
      const distB = Math.hypot(b.court[0] - court.W / 2, b.court[1] - (court.netY + court.L) * 0.5);
      return (b.score * 2 - distA * 0.15) - (a.score * 2 - distB * 0.15);
    });

    // Lựa chọn số lượng người chơi theo thể thức (đánh đơn 1-1 hoặc đánh đôi 2-2)
    const isSingles = farDets.length === 1 && nearDets.length === 1;
    const maxPerSide = isSingles ? 1 : 2;
    const bestFar = farDets.slice(0, maxPerSide).sort((a, b) => a.court[0] - b.court[0]);
    const bestNear = nearDets.slice(0, maxPerSide).sort((a, b) => a.court[0] - b.court[0]);

    // Active roster: Far players (Team A) first, then Near players (Team B)
    let chosen = bestFar.concat(bestNear);
    if (!chosen.length && dets.length > 0) {
      // Fallback nếu biên sân chưa khớp hoàn hảo: chọn các phát hiện có điểm tin cậy cao nhất
      chosen = [...dets].sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, 4);
    }

    // Outsiders / spectators remain clickable on canvas but NOT added to cfg.players
    state.dets = chosen.concat(dets.filter(d => !chosen.includes(d)));
    stage.dets = state.dets;

    const fresh = chosen.map((d, i) => {
      const isFar = court.isFar(d.court);
      const p = playerFromDet(d, i, null);
      p.team = isFar ? 'A' : 'B';
      p.side = isFar ? 'far' : 'near';
      return p;
    });
    const prev = state.cfg.players;
    const match = prev.length === fresh.length ? matchCards(prev, fresh) : []; // same line-up → keep names/colors
    state.cfg.players = fresh.map((p, i) => match[i] ? { ...p, name: match[i].name, color: match[i].color } : p);
    state.hl = state.cfg.players.length ? 0 : -1;
    save(); renderCards(); labelStage();

    const nIn = chosen.length, nExtra = dets.length - chosen.length;
    setStatus('assign-status', () => `✓ Tìm thấy ${nIn} người chơi (${bestFar.length} sân xa · Đội A, ${bestNear.length} sân gần · Đội B)` + (nExtra > 0 ? ` · ${nExtra} người ngoài sân` : ''), 'ok');
    if (nIn) $('cards').querySelector('input[type=text]')?.focus();
  } catch (e) { setStatus('assign-status', e.message, 'err'); }
}
$('btn-detect').onclick = detectPlayers;

function setManualAddMode(active, targetIndex = null) {
  stage.manualAdd = active;
  state.manualTargetIndex = targetIndex;
  const btn = $('btn-add-player');
  if (btn) {
    if (active) {
      btn.classList.add('active');
      btn.style.borderColor = 'var(--cyan)';
      btn.style.background = 'rgba(0, 229, 255, 0.2)';
      btn.innerHTML = '🎯 <b>Đang chọn... (✕ Huỷ)</b>';
      $('stage').style.cursor = 'crosshair';
      toast('🎯 Kéo thả hoặc nhấp vào vận động viên trên khung hình video để khoanh vùng!', 6000);
    } else {
      btn.classList.remove('active');
      btn.style.borderColor = '';
      btn.style.background = '';
      btn.innerHTML = '➕ ' + t('addPlayer');
      $('stage').style.cursor = '';
    }
  }
  stage.draw();
}

function addManualPlayer(box) {
  if (!state.frame) return;
  const court = stage.court();
  const foot = [(box[0] + box[2]) / 2, box[3]];
  const courtPt = court ? court.toCourt(foot[0], foot[1]) : [3.0, 6.7];
  const di = state.dets.length;
  const det = {
    box,
    score: 1.0,
    kps: null,
    foot,
    court: courtPt,
    manual: true
  };
  state.dets.push(det);
  stage.dets = state.dets;

  let targetIndex = -1;
  if (state.hl >= 0 && (!state.cfg.players[state.hl]?.thumb || state.manualTargetIndex === state.hl)) {
    targetIndex = state.hl;
  } else if (state.manualTargetIndex != null && state.manualTargetIndex >= 0) {
    targetIndex = state.manualTargetIndex;
  } else {
    targetIndex = state.cfg.players.findIndex(p => !p.thumb);
  }

  if (targetIndex >= 0 && state.cfg.players[targetIndex]) {
    const prev = state.cfg.players[targetIndex];
    state.cfg.players[targetIndex] = playerFromDet(det, di, prev);
    state.hl = targetIndex;
  } else {
    const n = state.cfg.players.length;
    const p = playerFromDet(det, di, null);
    p.name = t('playerN', { n: n + 1 });
    p.color = PALETTE[n % PALETTE.length];
    state.cfg.players.push(p);
    state.hl = n;
  }
  state.manualTargetIndex = null;
  setManualAddMode(false);
  save();
  renderCards();
  labelStage();
  toast('✓ Đã định vị vận động viên thành công!');
}

stage.onManualBox = addManualPlayer;

stage.onPickDet = di => {
  const existing = state.cfg.players.findIndex(p => p.detIndex === di && p.seedT === state.frameT);
  if (existing >= 0) { state.hl = existing; renderCards(); labelStage(); return; }
  const n = state.cfg.players.length;
  state.cfg.players.push(playerFromDet(state.dets[di], di, null));
  state.cfg.players[n].name = t('playerN', { n: n + 1 });
  state.cfg.players[n].color = PALETTE[n % PALETTE.length];
  state.hl = n; save(); renderCards(); labelStage();
};

$('btn-add-player').onclick = () => {
  setManualAddMode(!stage.manualAdd);
};
$('btn-export').onclick = () => {
  const blob = new Blob([JSON.stringify(state.cfg, null, 2)], { type: 'application/json' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'badminton-hud-config.json' });
  a.click(); URL.revokeObjectURL(a.href);
};
$('import').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try { state.cfg = importConfig(await f.text()); save(); syncControls(); renderCards(); toast(t('importOk')); }
  catch (err) { toast(t('importBad', { msg: err.message })); }
  e.target.value = '';
};

// ------------------------------------------------------------------ render options
const TOGGLES = ['tags', 'topHud', 'playerPanel', 'playerStats', 'courtMap', 'trails', 'skeleton', 'shuttle', 'shuttleMark', 'shuttleTrail', 'showIds'];
function syncControls() {
  for (const k of TOGGLES) if ($('r-' + k)) $('r-' + k).checked = !!state.cfg.render[k];
  $('model').value = state.cfg.model.file;
  $('stride').value = String(state.cfg.model.stride);
  $('m-assist').checked = !!state.cfg.model.assist;
  $('orientation').value = state.cfg.court.orientation;
  if ($('show-guidelines')) {
    $('show-guidelines').checked = state.cfg.court.showGuidelines !== false;
    stage.showGuidelines = $('show-guidelines').checked;
  }
  $('score-on').checked = !!state.cfg.score.enabled;
  $('score-review').checked = !!state.cfg.score.review;
  $('score-a').value = state.cfg.score.start.A; $('score-b').value = state.cfg.score.start.B;
  const r = state.cfg.render;
  $('tag-size').value = String(r.tagScale);
  $('stage-mode').value = r.stage; $('theme').value = r.theme; $('frame').value = r.frame; $('ring-style').value = r.ringStyle; $('ring-color').value = r.ringColor;
  if ($('shuttle-style')) $('shuttle-style').value = r.shuttleStyle || 'faint';
  for (const k of ['A', 'B']) $('tc-' + k).value = r.teamColors[k];
  $('badge-mode').value = r.badge.mode; $('badge-secs').value = String(r.badge.secs);
  if ($('badge-filter')) $('badge-filter').value = r.badge.filter || 'smash';
  $('r-smash').checked = !!r.smash.enabled; $('smash-min').value = r.smash.minKmh;
  for (const k of RANKS) $('rank-' + k).value = r.badge.ranks[k];
  $('hl-on').checked = !!state.cfg.highlight.enabled; $('hl-count').value = String(state.cfg.highlight.count);
  syncScoreOpts();
}
const syncScoreOpts = () => {
  $('score-on').closest('.score-opts').classList.toggle('off', !state.cfg.score.enabled || !state.cfg.render.shuttle);
  $('hl-on').closest('.hl-opts').classList.toggle('off', !state.cfg.highlight.enabled || !state.cfg.render.shuttle);
  $('m-assist').closest('label').classList.toggle('off', !state.cfg.render.shuttle);
  $('team-colors').hidden = state.cfg.render.ringColor !== 'team';
  $('badge-mode').closest('.badge-opts').classList.toggle('off', !state.cfg.render.shuttle);
  if ($('shuttle-style')) $('shuttle-style').closest('label').classList.toggle('off', !state.cfg.render.shuttleMark);
  if ($('r-shuttleTrail')) $('r-shuttleTrail').closest('label').classList.toggle('off', !state.cfg.render.shuttleMark);
};
for (const k of TOGGLES) if ($('r-' + k)) $('r-' + k).onchange = e => {
  state.cfg.render[k] = e.target.checked; save(); syncScoreOpts();
  if (k === 'playerStats' && layoutEd.active) openLayout(); else layoutEd.draw();   // panel width sets the stage's default scales
};
$('score-on').onchange = e => { state.cfg.score.enabled = e.target.checked; save(); syncScoreOpts(); layoutEd.draw(); };
$('btn-layout-reset').onclick = () => {
  state.cfg.render[layoutKey(state.cfg.render.stage)] = { topHud: null, playerPanel: null, courtMap: null };   // this stage only
  save(); if (layoutEd.active) openLayout();
};
$('score-review').onchange = e => { state.cfg.score.review = e.target.checked; save(); };
// HUD style: theme / floor ring (the step-4 preview redraws live)
const setRender = (k, v) => { state.cfg.render[k] = v; save(); syncScoreOpts(); layoutEd.draw(); };
$('tag-size').onchange = e => setRender('tagScale', +e.target.value);
$('theme').onchange = e => setRender('theme', e.target.value);
$('stage-mode').onchange = e => { setRender('stage', e.target.value); if (layoutEd.active) openLayout(); };   // canvas size changes
$('frame').onchange = e => setRender('frame', e.target.value);
$('ring-style').onchange = e => setRender('ringStyle', e.target.value);
$('ring-color').onchange = e => setRender('ringColor', e.target.value);
if ($('shuttle-style')) $('shuttle-style').onchange = e => setRender('shuttleStyle', e.target.value);
// speed badge: mode 'fixed' adds a draggable 'speedBadge' panel to the layout editor
const RANKS = ['SSS', 'SS', 'S', 'A', 'B'];
$('badge-mode').onchange = e => { state.cfg.render.badge.mode = e.target.value; save(); layoutEd.draw(); };
if ($('badge-filter')) $('badge-filter').onchange = e => { state.cfg.render.badge.filter = e.target.value; save(); layoutEd.draw(); };
$('badge-secs').onchange = e => { state.cfg.render.badge.secs = +e.target.value; save(); };
$('r-smash').onchange = e => { state.cfg.render.smash.enabled = e.target.checked; save(); };
$('smash-min').onchange = e => {
  const v = Math.round(+e.target.value);
  state.cfg.render.smash.minKmh = v > 0 ? v : DEFAULT_CONFIG.render.smash.minKmh;
  e.target.value = state.cfg.render.smash.minKmh; save();
};
for (const k of RANKS) $('rank-' + k).onchange = e => {
  const v = Math.round(+e.target.value);
  state.cfg.render.badge.ranks[k] = v > 0 ? v : DEFAULT_CONFIG.render.badge.ranks[k];
  e.target.value = state.cfg.render.badge.ranks[k]; save(); layoutEd.draw();
};
for (const k of ['A', 'B']) $('tc-' + k).oninput = e => { state.cfg.render.teamColors[k] = e.target.value.toUpperCase(); save(); layoutEd.draw(); };
$('hl-on').onchange = e => { state.cfg.highlight.enabled = e.target.checked; save(); syncScoreOpts(); };
$('hl-count').onchange = e => { state.cfg.highlight.count = +e.target.value; save(); };
for (const k of ['A', 'B']) $('score-' + k.toLowerCase()).onchange = e => { state.cfg.score.start[k] = Math.max(0, Math.round(+e.target.value || 0)); e.target.value = state.cfg.score.start[k]; save(); };
$('model').onchange = e => { state.cfg.model.file = e.target.value; save(); };
$('stride').onchange = e => { state.cfg.model.stride = +e.target.value; save(); };
$('m-assist').onchange = e => { state.cfg.model.assist = e.target.checked; save(); };
$('orientation').onchange = e => { state.cfg.court.orientation = e.target.value; stage.orientation = e.target.value; stage.draw(); onCourtChange(); save(); };
if ($('show-guidelines')) {
  $('show-guidelines').checked = state.cfg.court.showGuidelines !== false;
  stage.showGuidelines = $('show-guidelines').checked;
  $('show-guidelines').onchange = e => {
    state.cfg.court.showGuidelines = e.target.checked;
    stage.showGuidelines = e.target.checked;
    stage.draw();
    save();
  };
}

// Multi-Sport selection
if ($('sport-select')) {
  $('sport-select').value = state.cfg.sport || 'badminton';
  setSport(state.cfg.sport || 'badminton');
  stage.setSport(state.cfg.sport || 'badminton');
  $('sport-select').onchange = e => {
    state.cfg.sport = e.target.value;
    setSport(e.target.value);
    stage.setSport(e.target.value);
    save();
    stage.draw();
    onCourtChange();
    toast(`Đã chuyển sang môn: ${e.target.options[e.target.selectedIndex].text}`);
  };
}

// Quality selection
if ($('quality-select')) {
  $('quality-select').value = state.cfg.quality || 'ultra';
  $('quality-select').onchange = e => {
    state.cfg.quality = e.target.value;
    save();
  };
}

// ------------------------------------------------------------------ video
async function loadVideo(file) {
  if (state.busy) return;
  setText('drop-text', () => t('opening', { name: file.name }));
  try { state.vid = await openVideo(file); state.result = null; }
  catch (e) { setText('drop-text', () => t('drop')); toast(e.message, 8000); return; }
  const v = state.vid;
  setText('drop-text', '📹 ' + file.name);
  setText('video-info', () => t('videoInfo', { w: v.width, h: v.height, fps: v.fps.toFixed(2), dur: fmt(v.duration), codec: v.codec }) + (v.audioCodec ? ' + ' + v.audioCodec : t('noAudio')));
  $('start').value = 0; $('end').value = v.duration.toFixed(1); $('start').max = $('end').max = v.duration;
  $('pick-t').max = $('pick-n').max = v.duration;
  if ($('court-pick-t')) $('court-pick-t').max = $('court-pick-n').max = v.duration;
  $('empty').hidden = true;
  $('stage-zoom-bar')?.removeAttribute('hidden');
  stage.points = orderCorners(loadCorners(v) || []);   // corners saved before auto-ordering may be in click order
  stage.netPosts = loadNetPosts(v);
  stage.pickPosts = false;
  stage.orientation = state.cfg.court.orientation;
  const initT = v.duration > 2 ? 2.0 : (range().start || 0);
  await refreshFrame(initT);
  onCourtChange();
  if (!stage.court()) activate('court');
}
async function refreshFrame(sec = range().start) {
  sec = Math.min(Math.max(sec, 0), state.vid.duration);
  const secStr = sec.toFixed(1);
  if ($('pick-t')) $('pick-t').value = secStr;
  if ($('pick-n')) $('pick-n').value = secStr;
  if ($('court-pick-t')) $('court-pick-t').value = secStr;
  if ($('court-pick-n')) $('court-pick-n').value = secStr;
  const src = await grabFrame(state.vid, sec);
  if (!src) { toast(t('frameAtErr', { t: sec.toFixed(1) })); return; }
  // one frame canvas for the whole session: WebKit (every iOS browser) keeps old canvases' memory until GC and blanks
  // canvases past its total limit — a new 4K canvas per picked frame added ~33 MB each
  const c = state.frame || document.createElement('canvas');
  if (c.width !== src.width || c.height !== src.height) { c.width = src.width; c.height = src.height; }
  const g = c.getContext('2d');
  g.drawImage(src, 0, 0);

  // Auto-detect black intro / fade-in frames at start of video:
  if (sec === 0 && state.vid.duration > 1.5) {
    try {
      const idata = g.getImageData(Math.floor(c.width * 0.25), Math.floor(c.height * 0.25), Math.floor(c.width * 0.5), Math.floor(c.height * 0.5));
      let sum = 0, count = 0;
      for (let i = 0; i < idata.data.length; i += 64) {
        sum += idata.data[i] * 0.299 + idata.data[i + 1] * 0.587 + idata.data[i + 2] * 0.114;
        count++;
      }
      if (count > 0 && (sum / count) < 10) {
        // Frame at 0.0s is pitch black! Auto-seek to 2.0s for clear court visibility
        const autoSeek = Math.min(2.0, state.vid.duration);
        return refreshFrame(autoSeek);
      }
    } catch {}
  }

  state.frame = c; state.frameT = +sec.toFixed(3);
  state.dets = []; stage.dets = []; stage.labels.clear();
  stage.setFrame(c);
  $('stage').hidden = false; $('out').hidden = true;
}
$('file').onchange = e => e.target.files[0] && loadVideo(e.target.files[0]);
const loadSample = async (url, filename, sport) => {
  try {
    toast(`Đang tải clip mẫu ${sport.toUpperCase()}...`);
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const blob = await resp.blob();
    const file = new File([blob], filename, { type: 'video/mp4' });
    if ($('sport-select')) {
      $('sport-select').value = sport;
      state.cfg.sport = sport;
      setSport(sport);
      stage.setSport(sport);
      save();
    }
    await loadVideo(file);
    if (sport === 'pickleball') {
      await refreshFrame(2.0);
    }
    toast(`✓ Đã nạp xong clip mẫu ${sport.toUpperCase()}`);
  } catch (err) {
    toast(`Lỗi nạp clip: ${err.message}`);
  }
};
$('btn-load-tennis')?.addEventListener('click', () => loadSample('samples/tennis_sample.mp4', 'tennis_sample.mp4', 'tennis'));
$('btn-load-pickle')?.addEventListener('click', () => loadSample('samples/pickleball_sample.mp4', 'pickleball_sample.mp4', 'pickleball'));
const drop = $('drop');
['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', e => e.dataTransfer.files[0] && loadVideo(e.dataTransfer.files[0]));
let startTimer;
$('start').oninput = () => { clearTimeout(startTimer); startTimer = setTimeout(() => state.vid && refreshFrame(), 300); };
// scrubber: pick another frame for court calibration or player detection
let pickTimer;
const pickFrame = (sec, isPlayerTriggered = false) => {
  if (!state.vid || state.busy) return;
  const s = (+sec).toFixed(1);
  if ($('pick-t')) $('pick-t').value = s;
  if ($('pick-n')) $('pick-n').value = s;
  if ($('court-pick-t')) $('court-pick-t').value = s;
  if ($('court-pick-n')) $('court-pick-n').value = s;
  clearTimeout(pickTimer);
  pickTimer = setTimeout(async () => {
    await refreshFrame(+sec);
    if (isPlayerTriggered || state.step === 'players') {
      activate('players');
      labelStage();
    }
  }, 200);
};
$('pick-t').oninput = e => pickFrame(e.target.value, true);
$('pick-n').onchange = e => pickFrame(e.target.value, true);
$('pick-prev').onclick = () => pickFrame(Math.max(+$('pick-n').value - 1, 0), true);
$('pick-next').onclick = () => pickFrame(Math.min(+$('pick-n').value + 1, state.vid?.duration || 0), true);

$('court-pick-t')?.addEventListener('input', e => pickFrame(e.target.value, false));
$('court-pick-n')?.addEventListener('change', e => pickFrame(e.target.value, false));
$('court-pick-prev')?.addEventListener('click', () => pickFrame(Math.max(+($('court-pick-n')?.value || 0) - 1, 0), false));
$('court-pick-next')?.addEventListener('click', () => pickFrame(Math.min(+($('court-pick-n')?.value || 0) + 1, state.vid?.duration || 0), false));

$('btn-test15').onclick = () => { if (!state.vid) return; $('end').value = Math.min(range().start + 15, state.vid.duration).toFixed(1); };
$('btn-full').onclick = () => { if (!state.vid) return; $('start').value = 0; $('end').value = state.vid.duration.toFixed(1); refreshFrame(); };

// ------------------------------------------------------------------ court
let hadCourt = false;
function onCourtChange() {
  syncSteps();
  if (!state.vid) return;
  const n = stage.points.length;
  if (n < 4) { hadCourt = false; setStatus('court-status', () => t('court.click', { n: n + 1 }), 'warn'); return; }
  const court = stage.court();
  if (!court) { setStatus('court-status', () => t('court.bad'), 'err'); return; }
  saveCorners(state.vid, stage.points.map(p => p.map(v => +v.toFixed(1))));
  saveNetPosts(state.vid, stage.netPosts.map(p => p.map(v => +v.toFixed(1))));
  updateNetPostUi(court);
  setStatus('court-status', () => t('court.ok') + (court.has3D ? ' · 3D 1.55m ✓' : ''), 'ok');
  if (!hadCourt && stage.drag < 0 && !stage.pickPosts && !state.dets.length && state.frame) { hadCourt = true; detectPlayers(); }
  hadCourt = true;
}
function updateNetPostUi(court = stage.court()) {
  const btn = $('btn-net-posts'), clr = $('btn-clear-posts'), st = $('net-posts-status');
  if (!btn) return;
  const nP = stage.netPosts.length;
  btn.textContent = stage.pickPosts ? '✓ Đang chấm 2 đỉnh cột (Bấm để xong)' : (nP === 2 ? '🥅 Sửa 2 đỉnh cột lưới (3D ✓)' : '🥅 Chấm đỉnh 2 cột lưới (Đo Smash 3D)');
  btn.style.background = stage.pickPosts ? 'rgba(0, 229, 255, 0.2)' : '';
  if (clr) clr.hidden = nP === 0;
  if (st) {
    if (court?.has3D) st.textContent = `✓ Đã chuẩn hóa 3D (${court.postH}m) — đo được độ cao đánh cầu & Smash 3D ăn điểm trực tiếp!`;
    else if (nP === 2) st.textContent = '⚠ Vị trí 2 đỉnh cột chưa khớp mặt sân, hãy kéo lại đúng đỉnh cột lưới.';
    else if (stage.pickPosts) st.textContent = `Chạm vào đỉnh cột lưới trái và phải trên ảnh (${nP}/2 điểm).`;
    else st.textContent = 'Tùy chọn: chấm thêm đỉnh 2 cột lưới để bật tính tốc độ Smash 3D thực.';
  }
}
$('btn-net-posts')?.addEventListener('click', () => {
  if (!stage.court() && stage.points.length < 4) { toast('Vui lòng chấm đủ 4 góc sân trước!'); return; }
  stage.pickPosts = !stage.pickPosts;
  stage.draw();
  updateNetPostUi();
});
$('btn-clear-posts')?.addEventListener('click', () => {
  stage.netPosts = [];
  stage.pickPosts = false;
  if (state.vid) saveNetPosts(state.vid, []);
  stage.draw();
  onCourtChange();
});
$('btn-undo').onclick = () => stage.undo();
$('btn-reset').onclick = () => { stage.reset(); updateNetPostUi(); };

// ------------------------------------------------------------------ models
async function getDetector(statusId) {
  const url = state.cfg.model.file;
  if (state.detector && state.detectorUrl === url) return state.detector;
  state.detector = await PoseDetector.create(url, p => setStatus(statusId, () => t('loadPlayerModel', { p: (p * 100).toFixed(0) })));
  state.detectorUrl = url;
  setStatus(statusId, '');
  return state.detector;
}
async function getShuttle(statusId) {
  if (state.shuttle) return state.shuttle;
  state.shuttle = await ShuttleTracker.create(SHUTTLE_MODEL, p => setStatus(statusId, () => t('loadShuttleModel', { p: (p * 100).toFixed(0) })));
  setStatus(statusId, '');
  return state.shuttle;
}
async function getAssist(statusId) {
  if (state.assist) return state.assist;
  state.assist = await WasbTracker.create(ASSIST_MODEL, p => setStatus(statusId, () => t('loadAssistModel', { p: (p * 100).toFixed(0) })));
  setStatus(statusId, '');
  return state.assist;
}
async function getReid(statusId) {
  if (state.reid) return state.reid;
  try {
    state.reid = await ReIdEmbedder.create(REID_MODEL, p => setStatus(statusId, () => `Đang tải OSNet Re-ID ${(p * 100).toFixed(0)}%`));
    setStatus(statusId, '');
  } catch { state.reid = null; }
  return state.reid;
}

// ------------------------------------------------------------------ score review (pipeline pauses here)
const BY = { box: 'rv.by.box', serve: 'rv.by.serve', land: 'rv.by.land', last: 'rv.by.last' };
function reviewScore({ an, auto, ctx, start, time }) {
  const winners = auto.map(a => a.winner), extras = [];
  const box = $('review'), list = $('review-rows');
  let sel = -1;
  // click a rally row → play it with the analysed shuttle drawn on top
  const fps = state.vid.fps, last = an.pos.length - 1, out = $('out'), P = an.view ?? an.pos;   // smoothed path
  const player = new ClipPlayer(state.vid.file, out, out.parentElement);
  out.onclick = () => player.toggle();
  const play = i => {
    sel = i; draw();
    const r = an.rallies[i], hits = new Set(r.hits.map(h => h.frame)), u = out.height / 720;
    // from 1 s before the serve to when the players line up for the next serve (or 1.5 s after the end)
    const stop = r.limit != null ? Math.max(r.end, r.limit) : r.end + Math.round(1.5 * fps);
    player.play(time(Math.max(0, r.start - fps)), time(Math.min(last, stop)), (g, mt) => {
      const f = Math.round((mt - time(0)) * fps);
      g.save();
      g.lineCap = 'round'; g.strokeStyle = 'rgba(0,229,255,0.85)'; g.lineWidth = 3 * u;
      g.beginPath();
      for (let k = Math.max(0, f - 12), on = false; k <= Math.min(f, last); k++) {
        const p = P[k];
        if (!p) { on = false; continue; }
        on ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]); on = true;
      }
      g.stroke();
      const p = P[Math.min(Math.max(f, 0), last)];
      if (p) { g.fillStyle = '#fff'; g.beginPath(); g.arc(p[0], p[1], 6 * u, 0, Math.PI * 2); g.fill(); }
      for (let k = f - 6; k <= f; k++) {
        if (!hits.has(k) || !an.pos[k]) continue;
        g.strokeStyle = '#FFC400'; g.lineWidth = 3 * u;
        g.beginPath(); g.arc(an.pos[k][0], an.pos[k][1], (14 + (f - k) * 4) * u, 0, Math.PI * 2); g.stroke();
      }
      g.font = `${Math.round(28 * u)}px "HUD Display", sans-serif`; g.fillStyle = 'rgba(8,18,40,0.8)';
      g.fillRect(12 * u, 12 * u, 260 * u, 40 * u);
      g.fillStyle = '#00E5FF'; g.fillText(`RALLY #${i + 1}  ·  ${fmt(mt - range().start)}`, 22 * u, 42 * u);
      g.restore();
    });
  };
  const pick = (value, onChange, none = true) => {
    const s = document.createElement('select');
    s.innerHTML = `<option value="A">${t('team', { t: 'A' })}</option><option value="B">${t('team', { t: 'B' })}</option>`
      + (none ? `<option value="">${t('rv.none')}</option>` : '');
    s.value = value ?? '';
    s.onclick = e => e.stopPropagation();
    s.onchange = () => { onChange(s.value || null); draw(); };
    return s;
  };
  const button = (text, onClick) => Object.assign(document.createElement('button'), {
    className: 'ghost', textContent: text, onclick: e => { e.stopPropagation(); onClick(); draw(); },
  });
  function draw() {
    const sc = buildScore(an, winners, extras, start, ctx);
    setText('review-head', () => t(an.rallies.length ? 'rv.head' : 'rv.noRally', { n: an.rallies.length }), 'hint');
    setText('review-final', () => t('rv.final', { a: sc.final.A, b: sc.final.B }), 'review-final');
    list.innerHTML = '';
    if (extras.some(e => e.after < 0) || an.rallies.length) {
      const li = document.createElement('li');
      li.appendChild(button(t('rv.addFirst'), () => extras.push({ after: -1, winner: 'A' })));
      li.style.gridTemplateColumns = '1fr';
      list.appendChild(li);
    }
    sc.rows.forEach(row => {
      const li = document.createElement('li');
      li.className = (row.extra ? 'extra ' : '') + (row.serveWarn ? 'warn ' : '') + (sel === row.rally && !row.extra ? 'sel' : '');
      if (row.serveWarn) li.title = t('rv.warn');
      const num = row.extra ? '+' : `#${row.rally + 1}`;
      const a = auto[row.rally];
      const by = row.extra ? t('rv.manual') : `${fmt(time(row.frame) - range().start)} · ${t(BY[a?.by] ?? 'rv.by.null')}`;
      li.innerHTML = `<span class="num">${num}</span><span class="sc">${row.A}-${row.B}</span><span class="by"></span><span class="acts"></span>`;
      li.querySelector('.by').textContent = by;
      const acts = li.querySelector('.acts');
      if (row.extra) {
        const e = extras.filter(x => x.after === row.rally)[sc.rows.filter(r => r.extra && r.rally === row.rally).indexOf(row)];
        acts.append(pick(e.winner, v => { e.winner = v; }, false), button('✕', () => extras.splice(extras.indexOf(e), 1)));
      } else {
        acts.append(pick(winners[row.rally], v => { winners[row.rally] = v; }), button(t('rv.addAfter'), () => extras.push({ after: row.rally, winner: 'A' })));
        li.onclick = () => play(row.rally);
      }
      list.appendChild(li);
    });
  }
  box.hidden = false; draw();
  setTitle(() => t('title.review'));
  return new Promise(resolve => {
    const done = v => {
      box.hidden = true; player.destroy(); out.onclick = null;
      state.abort.signal.removeEventListener('abort', onAbort); resolve(v);
    };
    const onAbort = () => done(null);
    state.abort.signal.addEventListener('abort', onAbort);
    $('btn-review-ok').onclick = () => done({ winners: [...winners], extras: extras.map(e => ({ ...e })) });
  });
}

// ------------------------------------------------------------------ report (table, heatmap, data downloads)
const showReport = () => {
  const res = state.result, canvas = renderReport($('report'), res?.report, state.cfg.sport);
  $('downloads').querySelectorAll('.from-report').forEach(el => el.remove());
  if (!res) return;
  const base = state.vid.file.name.replace(/\.[^.]+$/, '') + '_hud';
  const link = (text, name, make) => {
    const a = Object.assign(document.createElement('a'), { href: '#', download: name, className: 'button from-report', textContent: text });
    a.onclick = () => { URL.revokeObjectURL(a.href); a.href = URL.createObjectURL(make()); };   // runs before the browser follows it
    $('downloads').appendChild(a);
  };
  if (canvas) {
    const a = Object.assign(document.createElement('a'), { href: canvas.toDataURL('image/png'), download: base + '_heatmap.png', className: 'button from-report', textContent: t('dlHeatmap') });
    $('downloads').appendChild(a);
  }
  link(t('dlFrames'), base + '.frames.jsonl', () => new Blob([res.framesJsonl()], { type: 'application/x-ndjson' }));
};

// ------------------------------------------------------------------ render
$('btn-render').onclick = async () => {
  if (state.busy) return;
  if (!state.vid) return toast(t('needVideo'));
  await detectRun;
  const court = stage.court();
  if (!court) { activate('court'); return toast(t('needCourt')); }
  if (!state.cfg.players.length) { activate('players'); return toast(t('needPlayer')); }
  const { start, end } = range();
  if (end - start < 0.5) return toast(t('tooShort'));

  let fileHandle = null;
  if ($('save-direct').checked && 'showSaveFilePicker' in window) {
    try {
      fileHandle = await window.showSaveFilePicker({
        suggestedName: state.vid.file.name.replace(/\.[^.]+$/, '') + '_hud.mp4',
        types: [{ description: 'MP4 video', accept: { 'video/mp4': ['.mp4'] } }],
      });
    } catch (e) { if (e.name === 'AbortError') return; }
  } else if (end - start > 120) {
    toast(t('longClip'));
  }

  layoutEd.close();
  state.busy = true; state.abort = new AbortController();
  $('btn-render').disabled = true; $('btn-cancel').disabled = false; $('downloads').innerHTML = '';
  const fcInit = $('feedback-card'); if (fcInit) fcInit.hidden = true;
  state.result = null; showReport();
  activate('render');
  const out = $('out');
  $('stage').hidden = true; out.hidden = false;
  $('stage-zoom-bar')?.setAttribute('hidden', '');
  setTitle(() => t('title.processing'));
  const onBeforeUnload = e => { e.preventDefault(); e.returnValue = ''; };
  window.addEventListener('beforeunload', onBeforeUnload);
  try {
    await state.fontsReady;
    const cfg = structuredClone(state.cfg);
    const detector = await getDetector('render-status');
    const reid = cfg.model?.reid !== false ? await getReid('render-status') : null;
    const shuttle = state.cfg.render.shuttle ? await getShuttle('render-status') : null;
    const assist = shuttle && state.cfg.model.assist ? await getAssist('render-status') : null;
    const seeds = {};
    cfg.players.forEach((p, i) => {
      if (p.seed) {
        // Keep exact seed when near start, and still provide a fallback seed + shirt fingerprint when user picked at a later timestamp
        seeds[i] = p.seed;
      }
    });
    const res = await renderVideo({
      vid: state.vid, cfg, court: new Court(stage.points, cfg.court.orientation, cfg.court.marginM, cfg.sport, stage.netPosts.length === 2 ? stage.netPosts : null),
      detector, reid, shuttle, assist, seeds, start, end, canvas: out, fileHandle, signal: state.abort.signal,
      review: cfg.score.enabled && cfg.score.review ? reviewScore : null,
      onProgress: p => {
        $('bar').style.width = `${Math.min(100, p.frac * 100).toFixed(1)}%`;
        setTitle(() => t(p.phase === 'render' ? 'title.encoding' : 'title.analyzing'));
        setStatus('render-status', () => t(`phase.${p.phase}`) + (p.frame ? t('progress.frame', { a: p.frame, b: p.total }) : '') + (p.eta != null ? t('progress.eta', { t: fmt(p.eta) }) : ''));
      },
    });
    if (!res) { setStatus('render-status', () => t('canceled'), 'warn'); return; }
    $('bar').style.width = '100%';
    const dl = $('downloads');
    const base = state.vid.file.name.replace(/\.[^.]+$/, '') + '_hud';
    if (res.blob) dl.appendChild(Object.assign(document.createElement('a'), { href: URL.createObjectURL(res.blob), download: base + '.mp4', className: 'button primary', textContent: t('download') }));
    if (res.highlight) dl.appendChild(Object.assign(document.createElement('a'), { href: URL.createObjectURL(res.highlight.blob), download: base + '_highlight.mp4', className: 'button', textContent: t('dlHighlight') }));
    const js = new Blob([JSON.stringify(res.stats, null, 2)], { type: 'application/json' });
    dl.appendChild(Object.assign(document.createElement('a'), { href: URL.createObjectURL(js), download: base + '.stats.json', className: 'button', textContent: '⬇ stats.json' }));
    const sh = res.stats.shuttle, scf = res.stats.score?.final;
    setStatus('render-status', () => t('done', { n: res.frames, codec: res.codec.toUpperCase() }) + (fileHandle ? t('doneSaved') : '')
      + (scf ? t('doneScore', { a: scf.A, b: scf.B }) : '') + (sh ? t('doneShuttle', { r: sh.rallies.length, s: sh.shots.length }) : '')
      + (res.highlight ? t('doneHighlight', { n: res.highlight.clips, s: res.highlight.duration_s }) : ''), 'ok');
    setTitle(() => t('title.result'));
    window.__lastResult = state.result = res;
    showReport();
    showFeedbackSection();
    toast(t('doneToast'));
  } catch (e) {
    console.error(e);
    setStatus('render-status', () => t('error', { msg: e.message || e }), 'err');
  } finally {
    state.busy = false; $('review').hidden = true;
    $('btn-render').disabled = false; $('btn-cancel').disabled = true;
    window.removeEventListener('beforeunload', onBeforeUnload);
  }
};
$('btn-cancel').onclick = () => state.abort?.abort();

// ------------------------------------------------------------------ donate modal (VietQR)
function initDonateModal() {
  const modal = $('modal-donate');
  if (!modal) return;
  const openModal = (e) => {
    if (e) e.preventDefault();
    modal.hidden = false;
  };
  const closeModal = (e) => {
    if (e) e.preventDefault();
    modal.hidden = true;
  };

  ['btn-topbar-donate', 'btn-hero-donate', 'btn-band-donate', 'foot-donate-link', 'btn-thanks-donate'].forEach(id => {
    const el = $(id);
    if (el) el.onclick = openModal;
  });

  const btnClose = $('btn-close-donate');
  if (btnClose) btnClose.onclick = closeModal;
  modal.onclick = (e) => {
    if (e.target === modal) closeModal();
  };
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.hidden) closeModal();
  });

  const copyText = async (text, msg) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(msg);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      toast(msg);
    }
  };

  const btnCopyStk = $('btn-copy-stk');
  if (btnCopyStk) {
    btnCopyStk.onclick = () => copyText('023041', t('donate.copied'));
  }

  const btnCopyMemo = $('btn-copy-memo');
  if (btnCopyMemo) {
    btnCopyMemo.onclick = () => copyText('Ung ho Sports HUD AI', t('donate.copiedContent'));
  }
}

// ------------------------------------------------------------------ feedback module
function showFeedbackSection() {
  const card = $('feedback-card');
  if (!card) return;
  card.hidden = false;
  $('feedback-thanks-box').hidden = true;
  try {
    const stored = JSON.parse(localStorage.getItem('sports_hud_feedbacks') || '[]');
    const btnExport = $('btn-export-feedback');
    if (btnExport) btnExport.style.display = stored.length > 0 ? 'inline-flex' : 'none';
  } catch {}
}

function initFeedbackModule() {
  let currentRating = 5;
  const starDesc = $('star-desc');
  const getRatingDesc = (val) => {
    const map = {
      1: '😡 ' + t('feedback.r1'),
      2: '🙁 ' + t('feedback.r2'),
      3: '😐 ' + t('feedback.r3'),
      4: '🙂 ' + t('feedback.r4'),
      5: '🤩 ' + t('feedback.r5'),
    };
    return map[val] || '🤩 Tuyệt vời';
  };

  const updateStars = (val) => {
    currentRating = val;
    document.querySelectorAll('#star-rating .star-btn').forEach(btn => {
      const bval = parseInt(btn.dataset.val, 10);
      btn.classList.toggle('active', bval <= val);
    });
    if (starDesc) starDesc.textContent = getRatingDesc(val);
  };

  document.querySelectorAll('#star-rating .star-btn').forEach(btn => {
    btn.onclick = () => updateStars(parseInt(btn.dataset.val, 10));
  });

  document.querySelectorAll('#feedback-tags .tag-chip').forEach(chip => {
    chip.onclick = () => chip.classList.toggle('active');
  });

  const btnSubmit = $('btn-submit-feedback');
  if (btnSubmit) {
    btnSubmit.onclick = () => {
      const selectedTags = Array.from(document.querySelectorAll('#feedback-tags .tag-chip.active')).map(c => c.textContent.trim());
      const comment = ($('feedback-text')?.value || '').trim();
      const feedbackItem = {
        id: 'fb_' + Date.now(),
        time: new Date().toISOString(),
        rating: currentRating,
        tags: selectedTags,
        comment,
        sport: state.cfg.sport || 'badminton',
        videoName: state.vid?.file?.name || 'video_clip',
        durationSec: state.vid?.dur || 0,
      };

      try {
        const stored = JSON.parse(localStorage.getItem('sports_hud_feedbacks') || '[]');
        stored.push(feedbackItem);
        localStorage.setItem('sports_hud_feedbacks', JSON.stringify(stored));
      } catch (err) {
        console.warn('Could not save feedback to localStorage', err);
      }

      $('feedback-thanks-box').hidden = false;
      const btnExport = $('btn-export-feedback');
      if (btnExport) btnExport.style.display = 'inline-flex';
      toast(t('feedback.thanks'));
    };
  }

  const btnExport = $('btn-export-feedback');
  if (btnExport) {
    btnExport.onclick = () => {
      const stored = localStorage.getItem('sports_hud_feedbacks') || '[]';
      const blob = new Blob([stored], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `sports_hud_feedback_${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    };
  }

  const btnThanksDonate = $('btn-thanks-donate');
  if (btnThanksDonate) {
    btnThanksDonate.onclick = () => {
      const modal = $('modal-donate');
      if (modal) modal.hidden = false;
    };
  }
}

// ------------------------------------------------------------------ language
const syncLangButtons = () => document.querySelectorAll('[data-lang]').forEach(b => b.classList.toggle('on', b.dataset.lang === getLang()));
document.querySelectorAll('[data-lang]').forEach(b => { b.onclick = () => setLang(b.dataset.lang); });
onLangChange(() => {
  syncLangButtons();
  for (const [id, { fn }] of live) $(id).textContent = fn();
  renderCards(); stage.draw();
  if (state.result) showReport();
});

// ------------------------------------------------------------------ init
applyI18n(); syncLangButtons();
initPages(t);
syncControls();
renderCards();
initDonateModal();
initFeedbackModule();
activate('video');
state.fontsReady = loadFonts().catch(e => toast(t('fontErr', { msg: e.message })));
window.__app = { state, stage, loadVideo, detectPlayers };

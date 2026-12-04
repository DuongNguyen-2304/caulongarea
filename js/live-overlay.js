import {
  addPoint,
  createDefaultLiveState,
  detectPointStatus,
  formatElapsed,
  getDisplayName,
  subtractPoint,
  swapCourtSides,
  undoPoint,
} from './live-state.js';
import { LiveSync } from './live-sync.js';

const params = new URLSearchParams(window.location.search);
let savedRoom = '';
try { savedRoom = localStorage.getItem('shud_last_room') || ''; } catch (_) {}
const roomId = (params.get('room') || savedRoom || 'DEMO01').toUpperCase();
const forcedLayout = params.get('layout'); // optional '16:9' | '9:16'
const enableCamera = params.get('camera') === '1';
const isPreview = params.get('preview') === '1';

if (isPreview) {
  document.body.classList.add('is-preview');
}

let state = createDefaultLiveState(roomId);
if (forcedLayout === '9:16' || forcedLayout === '16:9') {
  state.layout = forcedLayout;
}

// Preview-only TikTok safe-zone guide (default ON in preview 9:16, never on live broadcast)
let showSafeZoneGuide = isPreview && params.get('guide') !== '0';

let prevScores = [0, 0];
let lastFxTs = 0;
let lastReplayTs = 0;
let fxTimer = null;
let replayTimer = null;

// Ring buffer for real on-device slow-motion replay when ?camera=1 is enabled
let mediaStream = null;
let mediaRecorder = null;
let ringChunks = []; // { blob, ts }
const RING_MAX_MS = 14000;

const $ = (id) => document.getElementById(id);

function resolveHudStyle(s, isPortrait) {
  const pref = s.graphics?.hudStyle || 'auto';
  if (pref === 'tiktok_bar' || pref === 'bwf') return pref;
  // Auto: ultra-slim horizontal bar on 9:16 TikTok, compact BWF 2-row on 16:9
  return isPortrait ? 'tiktok_bar' : 'bwf';
}

function applyLayout(layout, hudStyle) {
  const isPortrait = layout === '9:16';
  document.body.classList.toggle('layout-9-16', isPortrait);
  document.body.classList.toggle('layout-16-9', !isPortrait);
  document.body.classList.toggle('hud-tiktok-bar', hudStyle === 'tiktok_bar');
  document.body.classList.toggle('hud-bwf', hudStyle !== 'tiktok_bar');

  const guide = $('tiktok-safe-guide');
  if (guide) {
    guide.hidden = !(isPreview && isPortrait && showSafeZoneGuide);
  }
}

function renderStackedNames(container, team, mode) {
  container.innerHTML = '';
  const p1 = (team.players?.[0] || '').trim();
  const p2 = (team.players?.[1] || '').trim();
  const isSingles = mode === 'singles' || !p2;
  container.classList.toggle('is-singles', isSingles);

  if (isSingles) {
    const s = document.createElement('span');
    s.className = 'sbar-p';
    s.textContent = (p1 || team.name || 'VĐV').toUpperCase();
    container.appendChild(s);
  } else {
    [p1, p2].forEach((name) => {
      const s = document.createElement('span');
      s.className = 'sbar-p';
      s.textContent = name.toUpperCase();
      container.appendChild(s);
    });
  }
}

function updateClocks() {
  const t = formatElapsed(state.matchStartTs);
  $('live-clock').textContent = t;
  $('sbar-clock').textContent = t;
  $('sb-clock-mini').textContent = t;
}

function render(s) {
  state = s;
  const layout = forcedLayout || s.layout || '16:9';
  const isPortrait = layout === '9:16';
  const hudStyle = resolveHudStyle(s, isPortrait);
  applyLayout(layout, hudStyle);

  const isVisible = !!s.graphics?.scoreboardVisible;
  const useBar = hudStyle === 'tiktok_bar';

  // 1. Live pill (16:9 BWF mode only; horizontal bar & 9:16 merge LIVE inside header)
  const livePill = $('live-pill');
  $('live-stage-text').textContent = s.tournament?.stage || 'TRỰC TIẾP';
  livePill.hidden = isPortrait || useBar || !!(s.graphics?.replay?.active);
  updateClocks();

  // 2. Toggle between Ultra-Slim Horizontal Scorebar vs Compact BWF 2-Row Scorebug
  const sbar = $('scorebar');
  const sb = $('scorebug');
  sbar.hidden = !useBar;
  sb.hidden = useBar;
  sbar.classList.toggle('hidden-bug', !isVisible);
  sb.classList.toggle('hidden-bug', !isVisible);

  // Common set history & point status
  const historyStr = (s.setHistory || []).map((pair, idx) => `S${idx + 1}: ${pair[0]}-${pair[1]}`).join(' · ');
  const ptStatus = detectPointStatus(s);
  const statusLabel = ptStatus ? (ptStatus.type === 'match_point' ? 'MATCH POINT' : 'SET POINT') : '';

  // Populate Scorebar (Horizontal)
  $('sbar-stage').textContent = s.tournament?.stage || s.tournament?.name || 'TRỰC TIẾP';
  const sbarHist = $('sbar-history');
  sbarHist.textContent = historyStr;
  sbarHist.hidden = !historyStr;
  const sbarStat = $('sbar-status');
  sbarStat.textContent = statusLabel;
  sbarStat.hidden = !ptStatus;

  // Populate BWF 2-Row Scorebug
  $('sb-tournament').textContent = s.tournament?.name || 'SPORTS HUD AI LIVE';
  $('sb-court').textContent = s.tournament?.courtLabel || '';

  for (let i = 0; i < 2; i++) {
    const t = s.teams[i];
    const color = t.shirtColor || (i === 0 ? '#0ea5e9' : '#ef4444');
    const isNear = t.courtSide === 'near';

    // Scorebar team
    const sbarTeam = $(`sbar-team-${i}`);
    sbarTeam.classList.toggle('is-serving', !!t.serving);
    $(`sbar-color-${i}`).style.background = color;
    renderStackedNames($(`sbar-names-${i}`), t, s.mode);
    $(`sbar-serve-${i}`).hidden = !t.serving;
    $(`sbar-sets-${i}`).textContent = String(t.sets ?? 0);
    $(`sbar-score-${i}`).textContent = String(t.score ?? 0);

    // BWF 2-Row team
    const row = $(`sb-row-${i}`);
    row.classList.toggle('is-serving', !!t.serving);
    $(`sb-color-${i}`).style.background = color;
    $(`sb-name-${i}`).textContent = getDisplayName(t, s.mode);
    $(`sb-serve-${i}`).hidden = !t.serving;

    const sideEl = $(`sb-side-${i}`);
    sideEl.textContent = isNear ? 'GẦN' : 'XA';
    sideEl.classList.toggle('side-near', isNear);
    sideEl.classList.toggle('side-far', !isNear);

    $(`sb-club-${i}`).textContent = t.club || '';
    $(`sb-sets-${i}`).textContent = String(t.sets ?? 0);
    $(`sb-score-${i}`).textContent = String(t.score ?? 0);

    if (t.score !== prevScores[i]) {
      [row, sbarTeam].forEach((el) => {
        el.classList.remove('score-flash');
        void el.offsetWidth;
        el.classList.add('score-flash');
      });
      prevScores[i] = t.score;
    }
  }

  // BWF Footer
  const footer = $('sb-footer');
  $('sb-set-history').textContent = historyStr;
  const statusEl = $('sb-status-pill');
  statusEl.hidden = !ptStatus;
  if (ptStatus) statusEl.textContent = statusLabel;
  footer.hidden = !historyStr && !ptStatus;

  // 3. Scenes: Intro / Lineup / Lower-Third
  const scene = s.graphics?.activeScene || 'live';
  $('scene-intro').hidden = scene !== 'intro';
  $('scene-lineup').hidden = scene !== 'lineup';
  $('scene-lower-third').hidden = scene !== 'lower_third';

  $('intro-stage').textContent = s.tournament?.stage || '';
  $('intro-tournament').textContent = s.tournament?.name || '';
  $('intro-court').textContent = s.tournament?.courtLabel || '';
  $('intro-sponsor').textContent = s.tournament?.sponsor || '';
  for (let i = 0; i < 2; i++) {
    const t = s.teams[i];
    $(`intro-color-${i}`).style.background = t.shirtColor || '#0ea5e9';
    $(`intro-name-${i}`).textContent = getDisplayName(t, s.mode);
    $(`intro-club-${i}`).textContent = `${t.club || ''} · ${t.courtSide === 'near' ? 'SÂN GẦN' : 'SÂN XA'}`;
  }

  $('lineup-stage').textContent = s.tournament?.stage || '';
  for (let i = 0; i < 2; i++) {
    const t = s.teams[i];
    $(`lu-color-${i}`).style.background = t.shirtColor || '#0ea5e9';
    $(`lu-side-${i}`).textContent = t.courtSide === 'near' ? 'SÂN GẦN' : 'SÂN XA';
    $(`lu-club-${i}`).textContent = t.club || '';
    const container = $(`lu-players-${i}`);
    container.innerHTML = '';
    const names = s.mode === 'singles' ? [t.players?.[0] || t.name] : (t.players || [t.name]);
    names.filter(Boolean).forEach((p) => {
      const div = document.createElement('div');
      div.textContent = p.toUpperCase();
      container.appendChild(div);
    });
  }

  $('lt-title').textContent = s.graphics?.lowerThird?.title || '';
  $('lt-subtitle').textContent = s.graphics?.lowerThird?.subtitle || '';

  // 4. FX Banner (Set Point / Match Point / Set Won / Match Won)
  const fx = s.graphics?.fx;
  if (fx && fx.ts && fx.ts !== lastFxTs && fx.type !== 'none' && fx.type !== 'point') {
    lastFxTs = fx.ts;
    showFxBanner(fx, s);
  }

  // 5. Instant Replay
  const rep = s.graphics?.replay;
  if (rep && rep.active && rep.triggeredAt && rep.triggeredAt !== lastReplayTs) {
    lastReplayTs = rep.triggeredAt;
    triggerReplayOverlay(rep);
  } else if (rep && !rep.active) {
    stopReplayOverlay();
  }

  syncCamHudUi();
}

function showFxBanner(fx, s) {
  const banner = $('fx-banner');
  const team = s.teams[fx.teamIdx];
  $('fx-label').textContent = fx.label || 'HIGHLIGHT';
  $('fx-team').textContent = team ? getDisplayName(team, s.mode) : '';
  $('fx-accent').style.background = team?.shirtColor || '#facc15';
  banner.hidden = false;
  clearTimeout(fxTimer);
  fxTimer = setTimeout(() => {
    banner.hidden = true;
  }, 3600);
}

function triggerReplayOverlay(rep) {
  const stinger = $('replay-stinger');
  const bug = $('replay-bug');
  const livePill = $('live-pill');

  $('replay-speed').textContent = `${rep.speed || 0.6}x`;
  $('replay-label').textContent = rep.label || 'PHA CẦU ĐÁNG CHÚ Ý';

  stinger.hidden = false;
  setTimeout(() => {
    stinger.hidden = true;
  }, 780);

  livePill.hidden = true;
  bug.hidden = false;

  if (enableCamera && ringChunks.length > 1) {
    const replayVideo = $('replay-video');
    const blob = new Blob(ringChunks.map((c) => c.blob), { type: ringChunks[0].blob.type || 'video/webm' });
    const url = URL.createObjectURL(blob);
    replayVideo.src = url;
    replayVideo.playbackRate = rep.speed || 0.6;
    replayVideo.hidden = false;
    replayVideo.play().catch(() => {});
    replayVideo.onended = () => {
      URL.revokeObjectURL(url);
      stopReplayOverlay();
    };
  }

  clearTimeout(replayTimer);
  const totalMs = Math.round(((rep.durationSec || 8) / (rep.speed || 0.6)) * 1000);
  replayTimer = setTimeout(() => {
    stopReplayOverlay();
  }, Math.min(totalMs, 16000));
}

function stopReplayOverlay() {
  clearTimeout(replayTimer);
  $('replay-bug').hidden = true;
  const layout = forcedLayout || state.layout || '16:9';
  const isPortrait = layout === '9:16';
  const hudStyle = resolveHudStyle(state, isPortrait);
  $('live-pill').hidden = isPortrait || hudStyle === 'tiktok_bar';
  const replayVideo = $('replay-video');
  if (!replayVideo.hidden) {
    replayVideo.pause();
    replayVideo.hidden = true;
    replayVideo.removeAttribute('src');
  }
}

async function initCleanCameraMode() {
  if (!enableCamera || !navigator.mediaDevices?.getUserMedia) return;
  try {
    const isPortrait = (forcedLayout || state.layout) === '9:16';
    mediaStream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: isPortrait ? 1080 : 1920 },
        height: { ideal: isPortrait ? 1920 : 1080 },
        frameRate: { ideal: 60, max: 60 },
      },
      audio: true,
    });
    const videoEl = $('camera-bg');
    videoEl.srcObject = mediaStream;
    videoEl.hidden = false;

    if (typeof MediaRecorder !== 'undefined') {
      const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
        ? 'video/webm;codecs=vp8'
        : MediaRecorder.isTypeSupported('video/mp4')
          ? 'video/mp4'
          : '';
      mediaRecorder = mime
        ? new MediaRecorder(mediaStream, { mimeType: mime, videoBitsPerSecond: 3500000 })
        : new MediaRecorder(mediaStream);

      mediaRecorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          const now = Date.now();
          ringChunks.push({ blob: ev.data, ts: now });
          while (ringChunks.length > 2 && now - ringChunks[0].ts > RING_MAX_MS) {
            ringChunks.shift();
          }
        }
      };
      mediaRecorder.start(1000);
    }
  } catch (err) {
    console.warn('Camera init failed:', err);
  }
}

// Listen for preview-only safe-zone toggle from Live Studio parent frame (strict same-origin)
window.addEventListener('message', (ev) => {
  if (ev.origin !== window.location.origin) return;
  if (ev.data && ev.data.type === 'TOGGLE_SAFE_ZONE' && isPreview) {
    showSafeZoneGuide = !!ev.data.enabled;
    const layout = forcedLayout || state.layout || '16:9';
    const isPortrait = layout === '9:16';
    applyLayout(layout, resolveHudStyle(state, isPortrait));
  }
});

setInterval(updateClocks, 1000);

const sync = new LiveSync({
  role: enableCamera ? 'controller' : 'overlay',
  roomId,
  onState: (incoming) => render(incoming),
});

// =========================================================
// BLV ON-CAMERA CONTROLS (ONLY active when ?camera=1)
// Clean viewer output (without ?camera=1) NEVER shows these buttons.
// =========================================================
const camComments = [
  { user: 'clb_hanoi', text: 'Pha đập cầu cháy quá BLV ơi!' },
  { user: 'badminton_vn', text: 'Cho xem lại pha cầu vừa rồi đi anh!' },
  { user: 'nguyen_minh', text: 'Đội áo xanh đang đánh hay quá' },
];

function syncCamHudUi() {
  if (!enableCamera) return;
  const n0 = $('cam-name-0');
  const n1 = $('cam-name-1');
  if (n0) n0.textContent = getDisplayName(state.teams[0], state.mode);
  if (n1) n1.textContent = getDisplayName(state.teams[1], state.mode);
  if ($('cam-score-0')) $('cam-score-0').textContent = state.teams[0].score;
  if ($('cam-score-1')) $('cam-score-1').textContent = state.teams[1].score;
  if ($('cam-color-0')) $('cam-color-0').style.background = state.teams[0].shirtColor || '#0ea5e9';
  if ($('cam-color-1')) $('cam-color-1').style.background = state.teams[1].shirtColor || '#ef4444';
  const bugBtn = $('cam-btn-bug');
  if (bugBtn) bugBtn.textContent = state.graphics?.scoreboardVisible ? 'Ẩn điểm' : 'Hiện điểm';
}

function commitCamState() {
  state.updatedAt = Date.now();
  render(state);
  sync.publish(state);
}

function renderCamComments() {
  const list = $('cam-chat-list');
  if (!list) return;
  list.innerHTML = '';
  camComments.forEach((c) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cam-cmt-item';
    btn.innerHTML = `<b>${c.user}:</b> ${c.text}`;
    btn.addEventListener('click', () => {
      state.graphics.lowerThird = { title: `@${c.user}`, subtitle: c.text };
      state.graphics.activeScene = 'lower_third';
      commitCamState();
    });
    list.appendChild(btn);
  });
}

function initCamBlvHud() {
  if (!enableCamera) return;
  const hud = $('cam-blv-hud');
  if (!hud) return;
  hud.hidden = false;
  document.body.classList.add('has-cam-blv');
  renderCamComments();
  syncCamHudUi();

  const dock = $('cam-blv-dock');
  $('cam-btn-toggle')?.addEventListener('click', () => {
    const collapsed = !dock.hidden;
    dock.hidden = collapsed;
    $('cam-btn-toggle').textContent = collapsed ? 'Hiện nút BLV' : 'Ẩn nút BLV';
  });

  $('cam-btn-clean')?.addEventListener('click', async () => {
    const cleanUrl = new URL(window.location.href);
    cleanUrl.searchParams.delete('camera');
    cleanUrl.searchParams.set('room', roomId);
    try {
      await navigator.clipboard.writeText(cleanUrl.toString());
      $('cam-btn-clean').textContent = 'Đã copy link sạch ✓';
      setTimeout(() => { $('cam-btn-clean').textContent = 'Copy link sạch cho khán giả'; }, 2000);
    } catch {
      window.prompt('Link sạch cho khán giả / OBS (không hiện nút bấm):', cleanUrl.toString());
    }
  });

  $('cam-btn-add-cmt')?.addEventListener('click', () => {
    const text = window.prompt('Nhập bình luận / câu hỏi để hiện lên sóng:');
    if (!text || !text.trim()) return;
    camComments.unshift({ user: 'BLV', text: text.trim() });
    renderCamComments();
    state.graphics.lowerThird = { title: 'BÌNH LUẬN VIÊN', subtitle: text.trim() };
    state.graphics.activeScene = 'lower_third';
    commitCamState();
  });

  hud.querySelectorAll('[data-add]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state = addPoint(state, Number(btn.dataset.add));
      commitCamState();
    });
  });

  hud.querySelectorAll('[data-sub]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state = subtractPoint(state, Number(btn.dataset.sub));
      commitCamState();
    });
  });

  $('cam-btn-undo')?.addEventListener('click', () => {
    state = undoPoint(state);
    commitCamState();
  });

  $('cam-btn-swap')?.addEventListener('click', () => {
    state = swapCourtSides(state);
    commitCamState();
  });

  $('cam-btn-replay')?.addEventListener('click', () => {
    state.graphics.replay = {
      active: true,
      speed: 0.6,
      durationSec: 6,
      label: 'PHA CẦU ĐÁNG CHÚ Ý',
      triggeredAt: Date.now(),
    };
    commitCamState();
  });

  hud.querySelectorAll('[data-scene]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.graphics.activeScene = btn.dataset.scene;
      commitCamState();
    });
  });

  $('cam-btn-bug')?.addEventListener('click', () => {
    state.graphics.scoreboardVisible = !state.graphics.scoreboardVisible;
    commitCamState();
  });
}

render(state);
initCleanCameraMode();
initCamBlvHud();

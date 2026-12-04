import {
  createDefaultLiveState,
  detectPointStatus,
  formatElapsed,
  getDisplayName,
} from './live-state.js';
import { LiveSync } from './live-sync.js';

const params = new URLSearchParams(window.location.search);
const roomId = (params.get('room') || 'DEMO01').toUpperCase();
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

function applyLayout(layout) {
  const isPortrait = layout === '9:16';
  document.body.classList.toggle('layout-9-16', isPortrait);
  document.body.classList.toggle('layout-16-9', !isPortrait);
}

function render(s) {
  state = s;
  applyLayout(forcedLayout || s.layout || '16:9');

  // 1. Live pill
  $('live-stage-text').textContent = s.tournament?.stage || 'TRỰC TIẾP';
  $('live-clock').textContent = formatElapsed(s.matchStartTs);

  // 2. Scoreboard Bug
  const sb = $('scorebug');
  sb.classList.toggle('hidden-bug', !s.graphics?.scoreboardVisible);
  $('sb-tournament').textContent = s.tournament?.name || 'SPORTS HUD AI LIVE';
  $('sb-court').textContent = s.tournament?.courtLabel || '';

  for (let i = 0; i < 2; i++) {
    const t = s.teams[i];
    const row = $(`sb-row-${i}`);
    row.classList.toggle('is-serving', !!t.serving);
    $(`sb-color-${i}`).style.background = t.shirtColor || '#0ea5e9';
    $(`sb-name-${i}`).textContent = getDisplayName(t, s.mode);
    $(`sb-serve-${i}`).hidden = !t.serving;

    const sideEl = $(`sb-side-${i}`);
    const isNear = t.courtSide === 'near';
    sideEl.textContent = isNear ? 'SÂN GẦN' : 'SÂN XA';
    sideEl.classList.toggle('side-near', isNear);
    sideEl.classList.toggle('side-far', !isNear);

    $(`sb-club-${i}`).textContent = t.club || '';
    $(`sb-sets-${i}`).textContent = String(t.sets ?? 0);
    $(`sb-score-${i}`).textContent = String(t.score ?? 0);

    if (t.score !== prevScores[i]) {
      row.classList.remove('score-flash');
      void row.offsetWidth;
      row.classList.add('score-flash');
      prevScores[i] = t.score;
    }
  }

  // Footer: Set History + Match/Set Point pill
  const historyStr = (s.setHistory || []).map((pair, idx) => `S${idx + 1}: ${pair[0]}-${pair[1]}`).join('  ·  ');
  const ptStatus = detectPointStatus(s);
  const footer = $('sb-footer');
  const histEl = $('sb-set-history');
  const statusEl = $('sb-status-pill');

  histEl.textContent = historyStr;
  if (ptStatus) {
    statusEl.hidden = false;
    statusEl.textContent = ptStatus.type === 'match_point' ? 'MATCH POINT' : 'SET POINT';
  } else {
    statusEl.hidden = true;
  }
  footer.hidden = !historyStr && !ptStatus;

  // 3. Scenes: Intro / Lineup / Lower-Third
  const scene = s.graphics?.activeScene || 'live';
  $('scene-intro').hidden = scene !== 'intro';
  $('scene-lineup').hidden = scene !== 'lineup';
  $('scene-lower-third').hidden = scene !== 'lower_third';

  // Populate Intro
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

  // Populate Lineup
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

  // Populate Lower-Third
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

  // Play Stinger Wipe
  stinger.hidden = false;
  setTimeout(() => {
    stinger.hidden = true;
  }, 780);

  livePill.hidden = true;
  bug.hidden = false;

  // If ?camera=1 ring buffer has recorded chunks, play actual slow-mo video!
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
  $('live-pill').hidden = false;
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

    // Start lightweight Ring Buffer recorder for real on-device Replay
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

// Keep live match clock ticking every second
setInterval(() => {
  $('live-clock').textContent = formatElapsed(state.matchStartTs);
}, 1000);

// Initialize real-time sync
new LiveSync({
  role: 'overlay',
  roomId,
  onState: (incoming) => render(incoming),
});

render(state);
initCleanCameraMode();

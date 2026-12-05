import {
  addPoint,
  createDefaultLiveState,
  detectPointStatus,
  formatElapsed,
  getDisplayName,
  resetMatch,
  subtractPoint,
  swapCourtSides,
  undoPoint,
} from './live-state.js';
import { LiveSync } from './live-sync.js';

const params = new URLSearchParams(window.location.search);
let savedRoom = '';
try { savedRoom = localStorage.getItem('shud_last_room') || ''; } catch (_) {}
const roomId = (params.get('room') || savedRoom || 'DEMO01').toUpperCase();
let forcedLayout = params.get('layout'); // optional '16:9' | '9:16'
const enableCamera = params.get('camera') === '1';
const isPreview = params.get('preview') === '1';
const isTransparent = params.get('transparent') === '1';
const isViewerMode = !enableCamera && !isPreview && !isTransparent;

if (isPreview) {
  document.body.classList.add('is-preview');
}
if (isViewerMode) {
  document.body.classList.add('is-viewer-mode');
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

// Clean Self-Contained Dual-Segment Replay Recorder (100% valid keyframe at t=0 -> ZERO pixel noise / datamoshing!)
let mediaStream = null;
let replaySourceStream = null;
let activeRecA = null;
let activeRecB = null;
let recCycleTimer = null;
let lastCleanReplayBlob = null; // Most recent 100% complete standalone WebM/MP4 clip
let currentFacingMode = 'environment';
let currentZoom = 1.0;
let cameraFitContain = true; // Default: uncropped full native FOV (fixes 1x appearing zoomed-in on iPhone!)
let minNativeZoom = 1.0;
let replaySpeedPref = 0.6;
let replayDurPref = 7;
let rotateHintDismissed = false;
let lastAppliedCamLayout = null;

function syncOrientationForLayout(layout) {
  if (!enableCamera) return;
  const isLandscapeTarget = layout === '16:9';

  // Attempt native Screen Orientation Lock (works on Android Chrome / installed PWA)
  try {
    if (screen.orientation) {
      if (isLandscapeTarget && screen.orientation.lock) {
        screen.orientation.lock('landscape').catch(() => {});
      } else if (!isLandscapeTarget && screen.orientation.unlock) {
        screen.orientation.unlock();
      }
    }
  } catch (_) {}

  // Update rotate prompt banner on iOS Safari / unlocked mobile browsers
  const hint = $('cam-rotate-hint');
  if (hint) {
    const phoneIsPortrait = window.innerHeight > window.innerWidth;
    if (!phoneIsPortrait) rotateHintDismissed = false;
    hint.hidden = !(isLandscapeTarget && phoneIsPortrait && !rotateHintDismissed);
  }

  // Re-apply camera track aspect ratio when switching 16:9 <-> 9:16
  if (mediaStream && lastAppliedCamLayout !== layout) {
    lastAppliedCamLayout = layout;
    const vTrack = mediaStream.getVideoTracks()[0];
    if (vTrack && vTrack.applyConstraints) {
      const targetConstraints = isLandscapeTarget
        ? { width: { ideal: 1280 }, height: { ideal: 720 }, aspectRatio: { ideal: 16 / 9 } }
        : { width: { ideal: 720 }, height: { ideal: 1280 }, aspectRatio: { ideal: 9 / 16 } };
      vTrack.applyConstraints(targetConstraints).catch(() => {});
    }
  }
}

function pickBestReplayMime() {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm;codecs=h264',
    'video/webm',
    'video/mp4',
  ];
  return candidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
}

function spawnCleanSegment(stream, durSec, onFinished) {
  const vTracks = stream.getVideoTracks();
  if (!vTracks.length || vTracks[0].readyState !== 'live') return null;
  const recStream = new MediaStream([vTracks[0]]);
  const mime = pickBestReplayMime();
  let rec;
  try {
    rec = mime
      ? new MediaRecorder(recStream, { mimeType: mime, videoBitsPerSecond: 2600000 })
      : new MediaRecorder(recStream);
  } catch (_) {
    return null;
  }

  const chunks = [];
  rec._startedAt = Date.now();
  rec._chunks = chunks;
  rec._mime = mime || 'video/webm';

  rec.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };
  rec.onstop = () => {
    if (chunks.length > 0) {
      const blob = new Blob(chunks, { type: rec._mime });
      if (blob.size > 4000) {
        lastCleanReplayBlob = blob;
        if (onFinished) onFinished(blob);
      }
    }
  };

  try {
    // No mid-stream slicing: produces one 100% clean, keyframe-anchored file on stop()
    rec.start();
    rec._stopTimeout = setTimeout(() => {
      if (rec.state === 'recording') {
        try { rec.stop(); } catch (_) {}
      }
    }, Math.max(4, durSec) * 1000);
  } catch (_) {
    return null;
  }
  return rec;
}

function stopAllReplayRecorders() {
  clearInterval(recCycleTimer);
  [activeRecA, activeRecB].forEach((r) => {
    if (r) {
      clearTimeout(r._stopTimeout);
      if (r.state === 'recording') {
        try { r.stop(); } catch (_) {}
      }
    }
  });
  activeRecA = null;
  activeRecB = null;
}

function startRingRecorder(stream) {
  if (!stream || typeof MediaRecorder === 'undefined') return;
  stopAllReplayRecorders();
  replaySourceStream = stream;
  lastCleanReplayBlob = null;

  const segSec = Math.max(5, Math.min(10, replayDurPref || 7));
  const halfMs = Math.round((segSec * 1000) / 2);

  // Staggered dual-segment recording: every half-cycle a brand new clean keyframe clip starts
  let toggle = false;
  const launchNext = () => {
    if (!replaySourceStream) return;
    if (!toggle) {
      activeRecA = spawnCleanSegment(replaySourceStream, segSec);
    } else {
      activeRecB = spawnCleanSegment(replaySourceStream, segSec);
    }
    toggle = !toggle;
  };

  launchNext();
  recCycleTimer = setInterval(launchNext, halfMs);
}

function captureLatestCleanReplayBlob() {
  return new Promise((resolve) => {
    // Finalize the longest-running active clip (>= 2s) so Replay captures the exact moment just happened cleanly!
    const now = Date.now();
    const candidates = [activeRecA, activeRecB]
      .filter((r) => r && r.state === 'recording' && now - r._startedAt >= 2000)
      .sort((a, b) => a._startedAt - b._startedAt);

    if (candidates.length > 0) {
      const target = candidates[0];
      clearTimeout(target._stopTimeout);
      const prevOnStop = target.onstop;
      let resolved = false;
      const done = (blob) => {
        if (resolved) return;
        resolved = true;
        resolve(blob || lastCleanReplayBlob);
      };
      target.onstop = () => {
        if (prevOnStop) prevOnStop();
        const blob = target._chunks.length ? new Blob(target._chunks, { type: target._mime }) : lastCleanReplayBlob;
        done(blob);
      };
      setTimeout(() => done(lastCleanReplayBlob), 900);
      try {
        target.stop();
      } catch (_) {
        done(lastCleanReplayBlob);
      }
      return;
    }

    resolve(lastCleanReplayBlob);
  });
}

async function applyCameraZoom(z) {
  currentZoom = Math.max(minNativeZoom, Math.min(4, Number(z) || 1));
  if ($('cam-zoom-val')) $('cam-zoom-val').textContent = `${currentZoom.toFixed(1)}x`;
  if ($('cam-zoom-slider')) $('cam-zoom-slider').value = String(currentZoom);
  document.querySelectorAll('.cam-z-btn[data-zoom]').forEach((b) => {
    b.classList.toggle('active', Math.abs(Number(b.dataset.zoom) - currentZoom) < 0.06);
  });

  const videoEl = $('camera-bg');
  let appliedNative = false;
  try {
    const track = mediaStream?.getVideoTracks?.()[0];
    const caps = track?.getCapabilities?.();
    if (track && caps && typeof caps.zoom === 'object') {
      const clamped = Math.max(caps.zoom.min || 1, Math.min(caps.zoom.max || 4, currentZoom));
      await track.applyConstraints({ advanced: [{ zoom: clamped }] });
      appliedNative = true;
    }
  } catch (_) {}

  // Smooth digital zoom fallback (always works on iOS Safari)
  if (videoEl) {
    videoEl.style.objectFit = cameraFitContain ? 'contain' : 'cover';
    const scaleX = currentFacingMode === 'user' ? -1 : 1;
    const zScale = appliedNative ? 1 : Math.max(1, currentZoom);
    videoEl.style.transform = `scale(${scaleX * zScale}, ${zScale})`;
  }
}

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
  syncOrientationForLayout(layout);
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
  const layout = s.layout || forcedLayout || '16:9';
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
    const photoEl = $(`lu-photo-${i}`);
    if (photoEl) {
      photoEl.hidden = !t.photo;
      if (t.photo) photoEl.src = t.photo;
    }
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

async function triggerReplayOverlay(rep) {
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

  const blob = await captureLatestCleanReplayBlob();
  if (blob && blob.size > 4000) {
    const replayVideo = $('replay-video');
    const camEl = $('camera-bg');
    // Match live camera aspect ratio / object-fit so Replay NEVER stretches or crops differently!
    if (camEl) {
      replayVideo.style.objectFit = camEl.style.objectFit || 'contain';
    }
    const url = URL.createObjectURL(blob);
    replayVideo.src = url;
    replayVideo.muted = true;
    replayVideo.playsInline = true;
    replayVideo.playbackRate = rep.speed || 0.6;
    replayVideo.hidden = false;
    replayVideo.onloadedmetadata = () => {
      replayVideo.playbackRate = rep.speed || 0.6;
    };
    replayVideo.play().catch(() => {});
    replayVideo.onended = () => {
      URL.revokeObjectURL(url);
      stopReplayOverlay();
    };
  }

  clearTimeout(replayTimer);
  const totalMs = Math.round(((rep.durationSec || 7) / (rep.speed || 0.6)) * 1000) + 1200;
  replayTimer = setTimeout(() => {
    stopReplayOverlay();
  }, Math.min(totalMs, 18000));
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
    if (mediaStream) {
      mediaStream.getTracks().forEach((t) => t.stop());
      mediaStream = null;
    }
    // Smooth 720p@30fps wide sensor + clear voice audio for WebRTC
    mediaStream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: currentFacingMode },
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 30, max: 30 },
      },
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    const videoEl = $('camera-bg');
    // Use a video-only MediaStream for local preview (prevents iOS Safari blanking/pausing local video during WebRTC audio+video call)
    const vTrack = mediaStream.getVideoTracks()[0];
    videoEl.srcObject = vTrack ? new MediaStream([vTrack]) : mediaStream;
    videoEl.muted = true;
    videoEl.playsInline = true;
    videoEl.hidden = false;
    videoEl.play().catch(() => {});

    // Keep local preview playing on iOS Safari if paused after backgrounding or WebRTC call setup
    const ensureLocalPreviewPlaying = () => {
      if (enableCamera && videoEl && videoEl.srcObject && videoEl.paused) {
        videoEl.play().catch(() => {});
      }
    };
    setInterval(ensureLocalPreviewPlaying, 2000);
    document.addEventListener('visibilitychange', ensureLocalPreviewPlaying);
    document.addEventListener('pointerdown', ensureLocalPreviewPlaying, { passive: true });

    // Detect hardware ultra-wide (0.5x) if supported by the phone
    try {
      const caps = vTrack?.getCapabilities?.();
      if (caps && typeof caps.zoom === 'object' && caps.zoom.min < 1) {
        minNativeZoom = Number(caps.zoom.min) || 0.5;
        if ($('cam-zoom-slider')) $('cam-zoom-slider').min = String(minNativeZoom);
      }
    } catch (_) {}

    applyCameraZoom(currentZoom);
    sync.attachLocalStream(mediaStream);

    // Note: Skip continuous background MediaRecorder on iOS Safari (known WebKit bug: MediaRecorder + WebRTC on same camera track causes severe lag and blank white local preview).
    // On iOS, the PC Viewer / OBS side automatically records the rolling Replay ring buffer from remoteStream!
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (!isIOS) {
      startRingRecorder(mediaStream);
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
  role: enableCamera ? 'host' : 'overlay',
  roomId,
  localOnly: isPreview,
  onState: (incoming) => {
    render(incoming);
    if (isViewerMode && $('viewer-wait') && !enableCamera) {
      const waitTxt = $('viewer-wait-text');
      if (waitTxt && $('camera-bg')?.hidden) {
        waitTxt.textContent = `Đã đồng bộ tỷ số (${roomId}) · Đang nhận hình ảnh...`;
      }
    }
  },
  onStatus: (st) => {
    const camBadge = $('cam-p2p-badge');
    if (camBadge && enableCamera) {
      camBadge.classList.toggle('ok', st.mode === 'connected');
      camBadge.textContent = st.mode === 'connected' ? '● Đã nối' : '● Chờ xem';
      camBadge.title = st.text || '';
    }
    const waitEl = $('viewer-wait');
    const waitTxt = $('viewer-wait-text');
    if (!waitEl || !isViewerMode) return;
    if (st.mode === 'connected') {
      if (waitTxt) waitTxt.textContent = `Đã kết nối phòng ${roomId} · Đang tải hình ảnh...`;
    } else {
      waitEl.hidden = false;
      if (waitTxt) waitTxt.textContent = `Phòng ${roomId} · ${st.text}`;
    }
  },
  onRemoteStream: (remoteStream) => {
    const videoEl = $('camera-bg');
    const unmuteBtn = $('viewer-unmute');
    if ($('viewer-wait')) $('viewer-wait').hidden = true;
    if (!videoEl) return;

    const enableSound = () => {
      videoEl.removeAttribute('muted');
      videoEl.muted = false;
      videoEl.volume = 1.0;
      return videoEl.play();
    };

    // Unmute BEFORE attaching srcObject so Chrome/OBS with autoplay permission plays with sound immediately
    videoEl.removeAttribute('muted');
    videoEl.muted = false;
    videoEl.volume = 1.0;
    videoEl.srcObject = remoteStream;
    videoEl.hidden = false;
    // Start rolling 14s Replay Ring Buffer on Viewer/OBS side (works even when BLV phone is iPhone!)
    startRingRecorder(remoteStream);

    // Try playing WITH sound first (works immediately in OBS & when user already interacted)
    enableSound()
      .then(() => {
        if (unmuteBtn) unmuteBtn.hidden = true;
      })
      .catch(() => {
        // Browser blocked unmuted autoplay -> start muted so video never stalls, and unmute on first tap/click anywhere
        videoEl.muted = true;
        videoEl.play().catch(() => {});
        if (unmuteBtn) {
          unmuteBtn.hidden = false;
          unmuteBtn.textContent = '🔊 Bấm để bật tiếng';
          const unlock = () => {
            enableSound()
              .then(() => {
                unmuteBtn.hidden = true;
                document.removeEventListener('pointerdown', unlock);
              })
              .catch(() => {});
          };
          unmuteBtn.onclick = unlock;
          document.addEventListener('pointerdown', unlock, { passive: true });
        }
      });
  },
});

if (isViewerMode && $('viewer-wait')) {
  $('viewer-wait').hidden = false;
}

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
  $('cam-team-0')?.classList.toggle('is-serving', !!state.teams[0].serving);
  $('cam-team-1')?.classList.toggle('is-serving', !!state.teams[1].serving);

  const bugBtn = $('cam-btn-bug');
  if (bugBtn) bugBtn.textContent = state.graphics?.scoreboardVisible ? 'Ẩn điểm' : 'Hiện điểm';

  const activeScene = state.graphics?.activeScene || 'live';
  document.querySelectorAll('#cam-blv-hud [data-scene]').forEach((b) => {
    b.classList.toggle('active', b.dataset.scene === activeScene);
  });

  // Sync Setup Sheet form values (only when not currently focused to avoid cursor jump)
  const setVal = (id, val) => {
    const el = $(id);
    if (el && document.activeElement !== el) el.value = val ?? '';
  };
  setVal('cam-inp-t0-p1', state.teams[0].players?.[0] || '');
  setVal('cam-inp-t0-p2', state.teams[0].players?.[1] || '');
  setVal('cam-inp-t0-club', state.teams[0].club || '');
  setVal('cam-inp-t0-color', state.teams[0].shirtColor || '#0ea5e9');
  setVal('cam-inp-t1-p1', state.teams[1].players?.[0] || '');
  setVal('cam-inp-t1-p2', state.teams[1].players?.[1] || '');
  setVal('cam-inp-t1-club', state.teams[1].club || '');
  setVal('cam-inp-t1-color', state.teams[1].shirtColor || '#ef4444');
  setVal('cam-inp-tourney', state.tournament?.name || '');
  setVal('cam-inp-stage', state.tournament?.stage || '');
  setVal('cam-inp-court', state.tournament?.courtLabel || '');
  setVal('cam-inp-mode', state.mode || 'doubles');
  setVal('cam-inp-lt-title', state.graphics?.lowerThird?.title || '');
  setVal('cam-inp-lt-sub', state.graphics?.lowerThird?.subtitle || '');

  if ($('cam-ed-side-0')) $('cam-ed-side-0').textContent = state.teams[0].courtSide === 'near' ? 'Sân Gần' : 'Sân Xa';
  if ($('cam-ed-side-1')) $('cam-ed-side-1').textContent = state.teams[1].courtSide === 'near' ? 'Sân Gần' : 'Sân Xa';
  if ($('cam-room-id')) $('cam-room-id').textContent = roomId;

  [0, 1].forEach((idx) => {
    const photo = state.teams[idx]?.photo || '';
    const img = $(`cam-prev-photo-${idx}`);
    const clr = $(`cam-clr-photo-${idx}`);
    if (img) {
      img.hidden = !photo;
      if (photo) img.src = photo;
    }
    if (clr) clr.hidden = !photo;
  });

  const curLayout = state.layout || '9:16';
  const curHud = state.graphics?.hudStyle || 'auto';
  document.querySelectorAll('[data-cam-layout]').forEach((b) => {
    b.classList.toggle('active', b.dataset.camLayout === curLayout);
  });
  document.querySelectorAll('[data-cam-hud]').forEach((b) => {
    b.classList.toggle('active', b.dataset.camHud === curHud);
  });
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
    $('cam-btn-toggle').textContent = collapsed ? 'Hiện nút' : 'Ẩn nút';
  });

  $('cam-btn-clean')?.addEventListener('click', async () => {
    const cleanUrl = new URL(window.location.href);
    cleanUrl.searchParams.delete('camera');
    cleanUrl.searchParams.set('room', roomId);
    try {
      await navigator.clipboard.writeText(cleanUrl.toString());
      $('cam-btn-clean').textContent = 'Đã copy ✓';
      setTimeout(() => { $('cam-btn-clean').textContent = 'Link sạch'; }, 2000);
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
      speed: replaySpeedPref,
      durationSec: replayDurPref,
      label: 'PHA CẦU ĐÁNG CHÚ Ý',
      triggeredAt: Date.now(),
    };
    commitCamState();
  });

  // Live Mic mute/unmute toggle on BLV phone
  $('cam-btn-mic')?.addEventListener('click', () => {
    const aTracks = mediaStream?.getAudioTracks?.() || [];
    if (!aTracks.length) return;
    const nextEnabled = !aTracks[0].enabled;
    aTracks.forEach((t) => { t.enabled = nextEnabled; });
    const micBtn = $('cam-btn-mic');
    if (micBtn) {
      micBtn.classList.toggle('mic-on', nextEnabled);
      micBtn.classList.toggle('mic-off', !nextEnabled);
      micBtn.textContent = nextEnabled ? '🎙 Mic' : '🔇 Tắt';
    }
  });

  // Replay speed & duration selectors
  $('cam-sel-replay-speed')?.addEventListener('change', (e) => {
    replaySpeedPref = Number(e.target.value) || 0.6;
    if ($('cam-btn-replay')) $('cam-btn-replay').textContent = `Replay ${replaySpeedPref}x`;
  });
  $('cam-sel-replay-dur')?.addEventListener('change', (e) => {
    replayDurPref = Number(e.target.value) || 7;
  });

  // 1-Tap Platform Presets (TikTok / YouTube / Facebook / OBS Transparent)
  hud.querySelectorAll('[data-plat]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const plat = btn.dataset.plat;
      forcedLayout = null;
      const outUrl = new URL(window.location.href);
      outUrl.searchParams.delete('camera');
      outUrl.searchParams.delete('transparent');
      outUrl.searchParams.set('room', roomId);

      let hint = '';
      if (plat === 'tiktok') {
        state.layout = '9:16';
        state.graphics.hudStyle = 'tiktok_bar';
        outUrl.searchParams.set('layout', '9:16');
        hint = 'Đã chọn TikTok 9:16 & copy link! Dán vào TikTok Live Studio / OBS / PRISM Live (1080×1920).';
      } else if (plat === 'youtube') {
        state.layout = '16:9';
        state.graphics.hudStyle = 'bwf';
        outUrl.searchParams.set('layout', '16:9');
        hint = 'Đã chọn YouTube 16:9 & copy link! Dán vào OBS Browser Source (1920×1080) rồi phát lên YouTube.';
      } else if (plat === 'facebook') {
        state.layout = '16:9';
        state.graphics.hudStyle = 'bwf';
        outUrl.searchParams.set('layout', '16:9');
        hint = 'Đã chọn Facebook 16:9 & copy link! Dán vào OBS / PRISM Live rồi đẩy lên Facebook Live.';
      } else if (plat === 'obs') {
        outUrl.searchParams.set('layout', state.layout || '9:16');
        outUrl.searchParams.set('transparent', '1');
        hint = 'Đã copy link OBS Trong suốt (?transparent=1) — chỉ hiển thị đồ họa sạch để đè lên nguồn camera riêng trong OBS.';
      }
      commitCamState();
      if ($('cam-plat-hint')) $('cam-plat-hint').textContent = hint;
      try {
        await navigator.clipboard.writeText(outUrl.toString());
      } catch {
        window.prompt('Copy link phát sóng:', outUrl.toString());
      }
    });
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

  // Camera Zoom presets + slider + fit toggle (Góc rộng vs Đầy khung) + flip front/back
  const fitBtn = $('cam-btn-fit');
  if (fitBtn) {
    fitBtn.classList.toggle('active', cameraFitContain);
    fitBtn.textContent = cameraFitContain ? 'Góc rộng' : 'Đầy khung';
    fitBtn.addEventListener('click', () => {
      cameraFitContain = !cameraFitContain;
      fitBtn.classList.toggle('active', cameraFitContain);
      fitBtn.textContent = cameraFitContain ? 'Góc rộng' : 'Đầy khung';
      applyCameraZoom(currentZoom);
    });
  }
  hud.querySelectorAll('.cam-z-btn[data-zoom]').forEach((btn) => {
    btn.addEventListener('click', () => applyCameraZoom(Number(btn.dataset.zoom)));
  });
  $('cam-zoom-slider')?.addEventListener('input', (e) => applyCameraZoom(Number(e.target.value)));
  $('cam-btn-flip')?.addEventListener('click', () => {
    currentFacingMode = currentFacingMode === 'environment' ? 'user' : 'environment';
    initCleanCameraMode();
  });

  // Setup Sheet open / close / tabs
  const sheet = $('cam-setup-sheet');
  $('cam-btn-setup')?.addEventListener('click', () => {
    sheet.hidden = !sheet.hidden;
    syncCamHudUi();
  });
  $('cam-btn-close-setup')?.addEventListener('click', () => {
    sheet.hidden = true;
  });
  hud.querySelectorAll('.cam-stab').forEach((tab) => {
    tab.addEventListener('click', () => {
      hud.querySelectorAll('.cam-stab').forEach((t) => t.classList.remove('active'));
      hud.querySelectorAll('.cam-tab-pane').forEach((p) => p.classList.remove('active'));
      tab.classList.add('active');
      $(`ctab-${tab.dataset.ctab}`)?.classList.add('active');
    });
  });

  // Live Player / Tournament / Lower-Third inputs
  const bindCamTeam = (id, idx, fn) => {
    $(id)?.addEventListener('input', (e) => {
      fn(state.teams[idx], e.target.value);
      state.teams[idx].name = getDisplayName(state.teams[idx], state.mode);
      commitCamState();
    });
  };
  bindCamTeam('cam-inp-t0-p1', 0, (t, v) => { t.players[0] = v; });
  bindCamTeam('cam-inp-t0-p2', 0, (t, v) => { t.players[1] = v; });
  bindCamTeam('cam-inp-t0-club', 0, (t, v) => { t.club = v; });
  bindCamTeam('cam-inp-t0-color', 0, (t, v) => { t.shirtColor = v; });
  bindCamTeam('cam-inp-t1-p1', 1, (t, v) => { t.players[0] = v; });
  bindCamTeam('cam-inp-t1-p2', 1, (t, v) => { t.players[1] = v; });
  bindCamTeam('cam-inp-t1-club', 1, (t, v) => { t.club = v; });
  bindCamTeam('cam-inp-t1-color', 1, (t, v) => { t.shirtColor = v; });

  const compressCamPhoto = (file) => new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxSide = 240;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.width * scale));
        c.height = Math.max(1, Math.round(img.height * scale));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', 0.78));
      };
      img.onerror = () => resolve('');
      img.src = reader.result;
    };
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });

  [0, 1].forEach((idx) => {
    const inp = $(`cam-inp-photo-${idx}`);
    const clr = $(`cam-clr-photo-${idx}`);
    inp?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const dataUrl = await compressCamPhoto(file);
      if (dataUrl) {
        state.teams[idx].photo = dataUrl;
        commitCamState();
      }
      inp.value = '';
    });
    clr?.addEventListener('click', () => {
      state.teams[idx].photo = '';
      commitCamState();
    });
  });

  const bindCamField = (id, fn, evName = 'input') => {
    $(id)?.addEventListener(evName, (e) => {
      fn(e.target.value);
      commitCamState();
    });
  };
  bindCamField('cam-inp-tourney', (v) => { state.tournament.name = v; });
  bindCamField('cam-inp-stage', (v) => { state.tournament.stage = v; });
  bindCamField('cam-inp-court', (v) => { state.tournament.courtLabel = v; });
  bindCamField('cam-inp-mode', (v) => { state.mode = v; }, 'change');
  bindCamField('cam-inp-lt-title', (v) => { state.graphics.lowerThird.title = v; });
  bindCamField('cam-inp-lt-sub', (v) => { state.graphics.lowerThird.subtitle = v; });

  $('cam-btn-reset')?.addEventListener('click', () => {
    if (!window.confirm('Đặt lại tỷ số về 0 - 0 cho trận mới?')) return;
    state = resetMatch(state);
    commitCamState();
  });

  hud.querySelectorAll('[data-cam-layout]').forEach((b) => {
    b.addEventListener('click', () => {
      forcedLayout = null;
      state.layout = b.dataset.camLayout;
      commitCamState();
    });
  });
  hud.querySelectorAll('[data-cam-hud]').forEach((b) => {
    b.addEventListener('click', () => {
      state.graphics.hudStyle = b.dataset.camHud;
      commitCamState();
    });
  });

  // Keep phone screen awake during livestream (Screen Wake Lock API + auto re-acquire)
  let wakeLockSentinel = null;
  const requestKeepAwake = async () => {
    try {
      if ('wakeLock' in navigator && document.visibilityState === 'visible') {
        if (!wakeLockSentinel || wakeLockSentinel.released) {
          wakeLockSentinel = await navigator.wakeLock.request('screen');
        }
      }
    } catch (_) {}
  };
  requestKeepAwake();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') requestKeepAwake();
  });
  document.addEventListener('pointerdown', requestKeepAwake, { passive: true });

  // Dismissible rotate hint + auto-hide on phone rotation
  $('cam-btn-dismiss-rotate')?.addEventListener('click', () => {
    rotateHintDismissed = true;
    if ($('cam-rotate-hint')) $('cam-rotate-hint').hidden = true;
  });
  const onOrientChange = () => {
    syncOrientationForLayout(state.layout || forcedLayout || '9:16');
  };
  window.addEventListener('resize', onOrientChange);
  window.addEventListener('orientationchange', onOrientChange);

  // Disable iOS Safari double-tap zoom globally on BLV buttons
  let lastTouchEnd = 0;
  document.addEventListener('touchend', (ev) => {
    const tag = ev.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const now = Date.now();
    if (now - lastTouchEnd <= 320) {
      ev.preventDefault();
    }
    lastTouchEnd = now;
  }, { passive: false });
  document.addEventListener('gesturestart', (ev) => ev.preventDefault(), { passive: false });
}

render(state);
initCleanCameraMode();
initCamBlvHud();

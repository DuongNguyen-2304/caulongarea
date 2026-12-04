import {
  SHIRT_PRESETS,
  addHighlight,
  addPoint,
  createDefaultLiveState,
  generateRoomId,
  getDisplayName,
  resetMatch,
  subtractPoint,
  swapCourtSides,
  toggleServer,
  undoPoint,
} from './live-state.js';
import { LiveSync } from './live-sync.js';

const $ = (id) => document.getElementById(id);

// Persist room ID in URL or localStorage so refreshing doesn't break Moblin/OBS link
const urlParams = new URLSearchParams(window.location.search);
let roomId = (urlParams.get('room') || localStorage.getItem('shud_last_room') || generateRoomId()).toUpperCase();
localStorage.setItem('shud_last_room', roomId);

let state = loadInitialState(roomId);
let safeZoneVisible = true;
let blvModeActive = false;
let pinnedCommentId = null;
const blvComments = [
  { id: 'c1', user: '@minh_badminton', text: 'Pha đập cầu chéo sân vừa rồi cháy quá BLV ơi!' },
  { id: 'c2', user: '@clb_hanoi', text: 'Đội áo xanh đang dẫn set, cố lên anh em!' },
  { id: 'c3', user: '@lan_anh', text: 'Cho hỏi cặp đôi sân xa tên gì vậy ạ?' },
];
const sync = new LiveSync({
  role: 'controller',
  roomId,
  onState: (incoming) => {
    state = incoming;
    renderController();
  },
  onStatus: (st) => updateSyncTelemetry(st),
});

function loadInitialState(id) {
  try {
    const raw = localStorage.getItem(`shud_live_state_${id}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.roomId === id && Array.isArray(parsed.teams)) {
        return parsed;
      }
    }
  } catch (_) {}
  return createDefaultLiveState(id);
}

function getOverlayUrl(extra = '') {
  const base = new URL('live-overlay.html', window.location.href);
  base.searchParams.set('room', roomId);
  if (extra) {
    extra.split('&').forEach((kv) => {
      const [k, v] = kv.split('=');
      if (k) base.searchParams.set(k, v || '1');
    });
  }
  return base.toString();
}

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    el.hidden = true;
  }, 2600);
}

function commit(nextState) {
  state = nextState;
  state.updatedAt = Date.now();
  sync.publish(state);
  renderController();
}

function renderController() {
  $('room-code').textContent = roomId;

  // Layout buttons & preview shell
  const isPortrait = state.layout === '9:16';
  document.querySelectorAll('.seg-btn[data-layout]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.layout === state.layout);
  });
  const hudStyle = state.graphics?.hudStyle || 'auto';
  document.querySelectorAll('.hud-btn[data-hud]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.hud === hudStyle);
  });
  const safeBtn = $('btn-safe-zone');
  if (safeBtn) {
    safeBtn.hidden = !isPortrait;
    safeBtn.classList.toggle('active', safeZoneVisible);
  }
  const shell = $('preview-shell');
  shell.classList.toggle('ratio-9-16', isPortrait);
  shell.classList.toggle('ratio-16-9', !isPortrait);
  const resTag = $('res-tag');
  if (resTag) resTag.textContent = isPortrait ? '1080×1920' : '1920×1080';
  scalePreviewIframe();

  // Scene buttons
  const activeScene = state.graphics?.activeScene || 'live';
  document.querySelectorAll('.scene-btn[data-scene]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.scene === activeScene);
  });
  $('btn-toggle-sb').classList.toggle('active', !state.graphics?.scoreboardVisible);

  // Team score cards
  for (let i = 0; i < 2; i++) {
    const t = state.teams[i];
    const sideText = t.courtSide === 'near' ? 'SÂN GẦN' : 'SÂN XA';
    $(`ctrl-color-${i}`).style.background = t.shirtColor;
    $(`ctrl-card-${i}`).style.borderColor = t.serving ? t.shirtColor : 'rgba(255,255,255,0.08)';
    $(`ctrl-side-${i}`).textContent = sideText + (t.serving ? ' · GIAO CẦU' : '');
    $(`ctrl-sets-${i}`).textContent = String(t.sets);
    $(`ctrl-name-${i}`).textContent = getDisplayName(t, state.mode);
    $(`ctrl-score-${i}`).textContent = String(t.score);
    $(`ed-side-${i}`).textContent = sideText;

    // Sync BLV 1-screen cockpit score cards
    if ($(`blv-name-${i}`)) {
      $(`blv-color-${i}`).style.background = t.shirtColor;
      $(`blv-team-${i}`).style.borderColor = t.serving ? t.shirtColor : 'rgba(255,255,255,0.08)';
      $(`blv-name-${i}`).textContent = getDisplayName(t, state.mode);
      $(`blv-score-${i}`).textContent = String(t.score);
    }
  }

  // Sync BLV scene buttons & ratio label
  if ($('blv-btn-ratio')) {
    $('blv-btn-ratio').textContent = isPortrait ? '9:16 TikTok' : '16:9 Ngang';
    $('blv-preview-box').classList.toggle('ratio-16-9', !isPortrait);
    document.querySelectorAll('[data-blv-scene]').forEach((b) => {
      b.classList.toggle('active', b.dataset.blvScene === activeScene);
    });
    $('blv-toggle-sb')?.classList.toggle('active', !state.graphics?.scoreboardVisible);
    scaleBlvIframe();
  }

  // Doubles-only fields & team lineup photo previews
  document.querySelectorAll('.doubles-only').forEach((el) => {
    el.style.display = state.mode === 'singles' ? 'none' : 'flex';
  });
  [0, 1].forEach((idx) => {
    const photo = state.teams[idx]?.photo || '';
    const img = $(`prev-t${idx}-photo`);
    const clr = $(`btn-clear-photo-${idx}`);
    if (img) {
      img.hidden = !photo;
      if (photo) img.src = photo;
    }
    if (clr) clr.hidden = !photo;
  });

  // Render Highlights & Replay list
  const list = $('hl-list');
  if (!state.highlights || state.highlights.length === 0) {
    list.innerHTML =
      '<div class="hl-empty">Chưa có pha cầu nào được đánh dấu. Bấm +1 điểm hoặc ★ Đánh dấu pha hay để tạo mốc Replay.</div>';
  } else {
    list.innerHTML = '';
    state.highlights.forEach((hl) => {
      const row = document.createElement('div');
      row.className = 'hl-item';
      const tagClass = hl.reason === 'audio' ? 'audio' : hl.reason === 'manual' ? 'manual' : 'score';
      const tagLabel = hl.reason === 'audio' ? 'MIC BẮT' : hl.reason === 'manual' ? 'ĐÁNH DẤU' : 'GHI ĐIỂM';
      row.innerHTML = `
        <div class="hl-meta">
          <div class="hl-title"><span class="hl-tag ${tagClass}">${tagLabel}</span>${escapeHtml(hl.label)}</div>
          <div class="hl-sub">Phút ${hl.timeStr} · Tỷ số ${hl.scoreSnap}</div>
        </div>
        <button type="button" class="btn accent mini">▶ Chiếu lại</button>
      `;
      row.querySelector('button').addEventListener('click', () => triggerReplay(hl));
      list.appendChild(row);
    });
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function triggerReplay(hl) {
  const speed = parseFloat($('sel-replay-speed').value) || 0.6;
  state.graphics.replay = {
    active: true,
    label: hl.label || 'PHA CẦU ĐÁNG CHÚ Ý',
    speed,
    durationSec: 8,
    triggeredAt: Date.now(),
  };
  commit(state);
  showToast(`🎬 Đang phát lại (${speed}x): ${hl.label}`);
}

function populateFormInputs() {
  $('inp-mode').value = state.mode;
  $('inp-target').value = String(state.rules.targetPoints);
  $('inp-bestof').value = String(state.rules.bestOf);

  $('inp-t0-p1').value = state.teams[0].players[0] || '';
  $('inp-t0-p2').value = state.teams[0].players[1] || '';
  $('inp-t0-club').value = state.teams[0].club || '';
  $('inp-t0-color').value = state.teams[0].shirtColor || '#0ea5e9';

  $('inp-t1-p1').value = state.teams[1].players[0] || '';
  $('inp-t1-p2').value = state.teams[1].players[1] || '';
  $('inp-t1-club').value = state.teams[1].club || '';
  $('inp-t1-color').value = state.teams[1].shirtColor || '#ef4444';

  $('inp-tourney').value = state.tournament.name || '';
  $('inp-stage').value = state.tournament.stage || '';
  $('inp-court').value = state.tournament.courtLabel || '';
  $('inp-sponsor').value = state.tournament.sponsor || '';

  $('inp-lt-title').value = state.graphics.lowerThird.title || '';
  $('inp-lt-sub').value = state.graphics.lowerThird.subtitle || '';
}

function buildShirtSwatches() {
  for (let i = 0; i < 2; i++) {
    const wrap = $(`swatches-${i}`);
    wrap.innerHTML = '';
    SHIRT_PRESETS.forEach((p) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'swatch-btn';
      b.style.background = p.hex;
      b.title = p.name;
      b.addEventListener('click', () => {
        state.teams[i].shirtColor = p.hex;
        $(`inp-t${i}-color`).value = p.hex;
        commit(state);
      });
      wrap.appendChild(b);
    });
  }
}

// =========================================================
// Stream Health Telemetry (Network, FPS, Battery, Mic Peak)
// =========================================================
function updateSyncTelemetry(st) {
  const dot = $('tel-sync-dot');
  const val = $('tel-sync-val');
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const netInfo = conn && conn.downlink ? ` · ${conn.downlink}Mbps` : '';
  val.textContent = `${st.text}${netInfo}`;
  dot.className = 'tel-dot ' + (st.mode === 'connected' ? 'ok' : st.mode === 'local' ? 'warn' : 'bad');
}

function startFpsMonitor() {
  let frames = 0;
  let last = performance.now();
  function tick(now) {
    frames++;
    if (now - last >= 1000) {
      const fps = Math.round((frames * 1000) / (now - last));
      $('tel-fps-val').textContent = `${fps} FPS`;
      $('tel-fps-dot').className = 'tel-dot ' + (fps >= 50 ? 'ok' : fps >= 30 ? 'warn' : 'bad');
      frames = 0;
      last = now;
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

async function startDeviceMonitor() {
  const dot = $('tel-dev-dot');
  const val = $('tel-dev-val');
  try {
    if (navigator.getBattery) {
      const bat = await navigator.getBattery();
      const updateBat = () => {
        const pct = Math.round(bat.level * 100);
        val.textContent = `Pin ${pct}%${bat.charging ? ' ⚡' : ''}`;
        dot.className = 'tel-dot ' + (pct > 25 ? 'ok' : pct > 12 ? 'warn' : 'bad');
      };
      updateBat();
      bat.addEventListener('levelchange', updateBat);
      bat.addEventListener('chargingchange', updateBat);
    } else {
      val.textContent = navigator.onLine ? 'Trực tuyến · Ổn định' : 'Mất kết nối mạng!';
      dot.className = 'tel-dot ' + (navigator.onLine ? 'ok' : 'bad');
    }
  } catch (_) {}
}

// Lightweight Audio VU Meter + Auto Smash/Applause Peak Detector (<1% CPU)
let micCtx = null;
let micStream = null;
let micRaf = 0;
let lastAudioPeakTs = 0;

async function toggleMicMonitor() {
  const lbl = $('mic-btn-lbl');
  const val = $('tel-mic-val');
  if (micStream) {
    cancelAnimationFrame(micRaf);
    micStream.getTracks().forEach((t) => t.stop());
    if (micCtx) micCtx.close();
    micStream = null;
    micCtx = null;
    $('vu-bar').style.width = '0%';
    val.textContent = 'Tắt';
    if (lbl) lbl.textContent = 'Bật Mic';
    return;
  }
  try {
    micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    micCtx = new (window.AudioContext || window.webkitAudioContext)();
    const src = micCtx.createMediaStreamSource(micStream);
    const analyser = micCtx.createAnalyser();
    analyser.fftSize = 512;
    src.connect(analyser);

    const data = new Uint8Array(analyser.fftSize);
    if (lbl) lbl.textContent = 'Tắt Mic';

    const loop = () => {
      if (!micStream) return;
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) {
        const v = (data[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / data.length);
      const pct = Math.min(100, Math.round(rms * 260));
      $('vu-bar').style.width = `${pct}%`;
      val.textContent = pct > 88 ? 'RÈ (Quá to!)' : `${pct}%`;

      // Auto-detect loud smash / crowd cheer spike (cooldown 7 seconds)
      const now = Date.now();
      if (rms > 0.34 && now - lastAudioPeakTs > 7000) {
        lastAudioPeakTs = now;
        commit(addHighlight(state, { reason: 'audio', label: 'Tiếng đập cầu / Hò reo lớn', now }));
        showToast('★ Mic tự bắt 1 pha cầu sôi động!');
      }
      micRaf = requestAnimationFrame(loop);
    };
    loop();
  } catch (err) {
    showToast('Không thể truy cập Micro. Hãy cấp quyền Mic trong trình duyệt.');
  }
}

// =========================================================
// Event Bindings
// =========================================================
function bindEvents() {
  // Tabs
  document.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      tab.classList.add('active');
      $(`panel-${tab.dataset.tab}`).classList.add('active');
    });
  });

  // Layout switcher (16:9 vs 9:16)
  document.querySelectorAll('.seg-btn[data-layout]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.layout = btn.dataset.layout;
      commit(state);
    });
  });

  // HUD style switcher (auto vs tiktok_bar vs bwf)
  document.querySelectorAll('.hud-btn[data-hud]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.graphics.hudStyle = btn.dataset.hud;
      commit(state);
    });
  });

  // Preview-only TikTok Safe Zone Guide toggle
  $('btn-safe-zone')?.addEventListener('click', () => {
    safeZoneVisible = !safeZoneVisible;
    $('btn-safe-zone').classList.toggle('active', safeZoneVisible);
    $('overlay-iframe')?.contentWindow?.postMessage({ type: 'TOGGLE_SAFE_ZONE', enabled: safeZoneVisible }, '*');
  });

  // Commentator 1-Screen Cockpit (BLV Mode)
  $('btn-blv-mode')?.addEventListener('click', () => setBlvMode(true));
  $('blv-btn-exit')?.addEventListener('click', () => setBlvMode(false));
  $('blv-btn-ratio')?.addEventListener('click', () => {
    state.layout = state.layout === '9:16' ? '16:9' : '9:16';
    commit(state);
  });
  $('blv-undo')?.addEventListener('click', () => commit(undoPoint(state)));
  $('blv-swap')?.addEventListener('click', () => commit(swapCourtSides(state)));
  $('blv-replay')?.addEventListener('click', () => {
    const latest = state.highlights?.[0] || { label: 'Pha cầu đáng chú ý vừa diễn ra' };
    triggerReplay(latest);
  });
  $('blv-toggle-sb')?.addEventListener('click', () => {
    state.graphics.scoreboardVisible = !state.graphics.scoreboardVisible;
    commit(state);
  });
  document.querySelectorAll('[data-blv-scene]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.graphics.activeScene = btn.dataset.blvScene;
      commit(state);
    });
  });
  $('blv-btn-add-cmt')?.addEventListener('click', () => {
    const txt = prompt('Nhập câu hỏi / bình luận khán giả để ghim lên sóng:');
    if (!txt || !txt.trim()) return;
    blvComments.unshift({
      id: `c_${Date.now()}`,
      user: '@khan_gia',
      text: txt.trim(),
    });
    renderBlvComments();
  });

  // Scene buttons
  document.querySelectorAll('[data-scene]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.graphics.activeScene = btn.dataset.scene;
      commit(state);
    });
  });

  $('btn-toggle-sb').addEventListener('click', () => {
    state.graphics.scoreboardVisible = !state.graphics.scoreboardVisible;
    commit(state);
  });

  // Score buttons
  document.querySelectorAll('[data-add]').forEach((btn) => {
    btn.addEventListener('click', () => commit(addPoint(state, Number(btn.dataset.add))));
  });
  document.querySelectorAll('[data-sub]').forEach((btn) => {
    btn.addEventListener('click', () => commit(subtractPoint(state, Number(btn.dataset.sub))));
  });

  $('btn-undo').addEventListener('click', () => commit(undoPoint(state)));
  $('btn-swap-court').addEventListener('click', () => {
    commit(swapCourtSides(state));
    showToast('Đã đổi sân Gần ↔ Xa');
  });
  $('btn-toggle-serve').addEventListener('click', () => commit(toggleServer(state)));
  $('btn-mark-hl').addEventListener('click', () => {
    commit(addHighlight(state, { reason: 'manual' }));
    showToast('★ Đã đánh dấu pha cầu đáng chú ý!');
  });
  $('btn-stop-replay').addEventListener('click', () => {
    state.graphics.replay.active = false;
    commit(state);
  });
  $('btn-reset-match').addEventListener('click', () => {
    if (confirm('Đặt lại tỷ số và số set về 0? (Tên VĐV và giải đấu được giữ nguyên)')) {
      commit(resetMatch(state));
    }
  });

  // Top actions
  $('btn-copy-overlay').addEventListener('click', async () => {
    const url = getOverlayUrl();
    try {
      await navigator.clipboard.writeText(url);
      showToast('📋 Đã copy Link Overlay! Dán vào Moblin / PRISM / OBS.');
    } catch (_) {
      prompt('Copy Link Overlay bên dưới:', url);
    }
  });

  $('btn-open-camera').addEventListener('click', () => {
    window.open(getOverlayUrl(`camera=1&layout=${state.layout}`), '_blank');
  });

  $('btn-guide').addEventListener('click', () => { $('guide-modal').hidden = false; });
  $('btn-close-guide').addEventListener('click', () => { $('guide-modal').hidden = true; });
  $('guide-modal').addEventListener('click', (e) => {
    if (e.target.id === 'guide-modal') $('guide-modal').hidden = true;
  });

  $('btn-mic-toggle').addEventListener('click', toggleMicMonitor);

  // Team & rules inputs
  $('inp-mode').addEventListener('change', (e) => { state.mode = e.target.value; commit(state); });
  $('inp-target').addEventListener('change', (e) => { state.rules.targetPoints = Number(e.target.value); commit(state); });
  $('inp-bestof').addEventListener('change', (e) => { state.rules.bestOf = Number(e.target.value); commit(state); });

  const bindTeamInput = (id, teamIdx, fn) => {
    $(id).addEventListener('input', (e) => {
      fn(state.teams[teamIdx], e.target.value);
      const t = state.teams[teamIdx];
      t.name = getDisplayName(t, state.mode);
      commit(state);
    });
  };
  bindTeamInput('inp-t0-p1', 0, (t, v) => { t.players[0] = v; });
  bindTeamInput('inp-t0-p2', 0, (t, v) => { t.players[1] = v; });
  bindTeamInput('inp-t0-club', 0, (t, v) => { t.club = v; });
  bindTeamInput('inp-t0-color', 0, (t, v) => { t.shirtColor = v; });

  bindTeamInput('inp-t1-p1', 1, (t, v) => { t.players[0] = v; });
  bindTeamInput('inp-t1-p2', 1, (t, v) => { t.players[1] = v; });
  bindTeamInput('inp-t1-club', 1, (t, v) => { t.club = v; });
  bindTeamInput('inp-t1-color', 1, (t, v) => { t.shirtColor = v; });

  // Lineup photo upload (auto-compressed to 240px JPEG for instant sync)
  const compressPhoto = (file) => new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxSide = 240;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        c.getContext('2d').drawImage(img, 0, 0, w, h);
        resolve(c.toDataURL('image/jpeg', 0.78));
      };
      img.onerror = () => resolve('');
      img.src = reader.result;
    };
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });

  [0, 1].forEach((idx) => {
    const inp = $(`inp-t${idx}-photo`);
    const clr = $(`btn-clear-photo-${idx}`);
    inp?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const dataUrl = await compressPhoto(file);
      if (dataUrl) {
        state.teams[idx].photo = dataUrl;
        commit(state);
        showToast(`Đã cập nhật ảnh đội hình Đội ${idx + 1}`);
      }
      inp.value = '';
    });
    clr?.addEventListener('click', () => {
      state.teams[idx].photo = '';
      commit(state);
    });
  });

  // Disable iOS Safari double-tap zoom globally on buttons/controls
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

  // Tournament & Lower-Third inputs
  const bindInput = (id, fn) => {
    $(id).addEventListener('input', (e) => { fn(e.target.value); commit(state); });
  };
  bindInput('inp-tourney', (v) => { state.tournament.name = v; });
  bindInput('inp-stage', (v) => { state.tournament.stage = v; });
  bindInput('inp-court', (v) => { state.tournament.courtLabel = v; });
  bindInput('inp-sponsor', (v) => { state.tournament.sponsor = v; });
  bindInput('inp-lt-title', (v) => { state.graphics.lowerThird.title = v; });
  bindInput('inp-lt-sub', (v) => { state.graphics.lowerThird.subtitle = v; });

  document.querySelectorAll('.chip[data-stage]').forEach((c) => {
    c.addEventListener('click', () => {
      state.tournament.stage = c.dataset.stage;
      $('inp-stage').value = c.dataset.stage;
      commit(state);
    });
  });
}

// WYSIWYG Preview Scaling: render overlay at true broadcast resolution (1280x720 or 540x960)
// and scale cleanly inside preview-shell so text & scorebug NEVER collide or truncate!
function scalePreviewIframe() {
  const shell = $('preview-shell');
  const iframe = $('overlay-iframe');
  if (!shell || !iframe) return;
  const isPortrait = state.layout === '9:16';
  const logicalW = isPortrait ? 540 : 1280;
  const logicalH = isPortrait ? 960 : 720;
  const rect = shell.getBoundingClientRect();
  if (!rect.width) return;
  const scale = rect.width / logicalW;
  iframe.style.width = `${logicalW}px`;
  iframe.style.height = `${logicalH}px`;
  iframe.style.transform = `scale(${scale})`;
}

if (typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(() => scalePreviewIframe()).observe($('preview-shell'));
  if ($('blv-preview-box')) {
    new ResizeObserver(() => scaleBlvIframe()).observe($('blv-preview-box'));
  }
}
window.addEventListener('resize', () => {
  scalePreviewIframe();
  scaleBlvIframe();
});

function scaleBlvIframe() {
  if (!blvModeActive) return;
  const box = $('blv-preview-box');
  const iframe = $('blv-iframe');
  if (!box || !iframe) return;
  const isPortrait = state.layout === '9:16';
  const logicalW = isPortrait ? 540 : 1280;
  const logicalH = isPortrait ? 960 : 720;
  const rect = box.getBoundingClientRect();
  if (!rect.width) return;
  const scale = rect.width / logicalW;
  iframe.style.width = `${logicalW}px`;
  iframe.style.height = `${logicalH}px`;
  iframe.style.transform = `scale(${scale})`;
}

function renderBlvComments() {
  const list = $('blv-chat-list');
  if (!list) return;
  list.innerHTML = '';
  blvComments.forEach((c) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'blv-cmt' + (pinnedCommentId === c.id ? ' pinned' : '');
    btn.innerHTML = `<span class="blv-cmt-text"><b>${escapeHtml(c.user)}</b>${escapeHtml(c.text)}</span><span class="blv-cmt-tag">${pinnedCommentId === c.id ? 'ĐANG HIỆN' : 'GHIM LÊN SÓNG'}</span>`;
    btn.addEventListener('click', () => {
      if (pinnedCommentId === c.id) {
        pinnedCommentId = null;
        state.graphics.activeScene = 'live';
      } else {
        pinnedCommentId = c.id;
        state.graphics.lowerThird = {
          title: `KHÁN GIẢ ${c.user.toUpperCase()}`,
          subtitle: c.text,
        };
        state.graphics.activeScene = 'lower_third';
      }
      renderBlvComments();
      commit(state);
    });
    list.appendChild(btn);
  });
}

function setBlvMode(active) {
  blvModeActive = active;
  const el = $('blv-cockpit');
  if (!el) return;
  el.hidden = !active;
  if (active) {
    const iframe = $('blv-iframe');
    if (iframe && !iframe.src) {
      iframe.src = getOverlayUrl('preview=1');
    }
    renderBlvComments();
    requestAnimationFrame(() => scaleBlvIframe());
  }
}

// Init
$('overlay-iframe').src = getOverlayUrl('preview=1');
buildShirtSwatches();
populateFormInputs();
bindEvents();
startFpsMonitor();
startDeviceMonitor();
commit(state);

// Shared state & BWF/Sports scoring logic for Broadcast Live Studio (16:9 & 9:16)

export const SHIRT_PRESETS = [
  { name: 'Xanh Dương', hex: '#0ea5e9' },
  { name: 'Đỏ', hex: '#ef4444' },
  { name: 'Vàng', hex: '#eab308' },
  { name: 'Xanh Lá', hex: '#22c55e' },
  { name: 'Trắng', hex: '#f8fafc' },
  { name: 'Đen', hex: '#1e293b' },
  { name: 'Cam', hex: '#f97316' },
  { name: 'Tím', hex: '#a855f7' },
  { name: 'Hồng', hex: '#ec4899' },
];

export function generateRoomId() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const len = 8;
  let out = '';
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const bytes = new Uint8Array(len);
    crypto.getRandomValues(bytes);
    for (let i = 0; i < len; i++) {
      out += chars[bytes[i] % chars.length];
    }
    return out;
  }
  for (let i = 0; i < len; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function createDefaultLiveState(roomId = generateRoomId()) {
  return {
    version: 1,
    roomId,
    updatedAt: Date.now(),
    sport: 'badminton', // 'badminton' | 'pickleball' | 'tennis'
    mode: 'doubles',    // 'singles' | 'doubles'
    layout: '16:9',     // '16:9' | '9:16'
    tournament: {
      name: 'GIẢI CẦU LÔNG MỞ RỘNG 2026',
      stage: 'CHUNG KẾT ĐÔI NAM',
      courtLabel: 'SÂN SỐ 1',
      sponsor: 'SPORTS HUD AI LIVE',
    },
    rules: {
      targetPoints: 21,
      maxPoints: 30,
      bestOf: 3,
    },
    teams: [
      {
        id: 'A',
        name: 'NGUYỄN AN / TRẦN BÌNH',
        players: ['Nguyễn An', 'Trần Bình'],
        club: 'CLB HÀ NỘI',
        shirtColor: '#0ea5e9',
        photo: '',
        score: 0,
        sets: 0,
        courtSide: 'near', // 'near' | 'far'
        serving: true,
      },
      {
        id: 'B',
        name: 'LÊ CƯỜNG / PHẠM DŨNG',
        players: ['Lê Cường', 'Phạm Dũng'],
        club: 'CLB TP.HCM',
        shirtColor: '#ef4444',
        photo: '',
        score: 0,
        sets: 0,
        courtSide: 'far',
        serving: false,
      },
    ],
    setHistory: [], // Array of [scoreA, scoreB]
    graphics: {
      scoreboardVisible: true,
      hudStyle: 'auto', // 'auto' | 'tiktok_bar' | 'bwf'
      activeScene: 'live', // 'live' | 'intro' | 'lineup' | 'lower_third'
      lowerThird: {
        title: 'PHA ĐẬP CẦU CHÁY SÂN',
        subtitle: 'Tốc độ cao · Phát trực tiếp 1080p',
      },
      replay: {
        active: false,
        label: 'PHA CẦU ĐÁNG CHÚ Ý',
        speed: 0.6,
        durationSec: 8,
        triggeredAt: 0,
      },
      fx: {
        type: 'none', // 'none' | 'point' | 'set_point' | 'match_point' | 'set_won' | 'match_won'
        teamIdx: -1,
        label: '',
        ts: 0,
      },
    },
    highlights: [], // Recent notable rallies
    matchStartTs: Date.now(),
    historyStack: [], // Undo snapshots (capped at 30)
  };
}

export function cloneState(state) {
  return JSON.parse(JSON.stringify(state));
}

export function getDisplayName(team, mode) {
  if (!team) return '';
  if (team.players && team.players.length) {
    const p1 = (team.players[0] || '').trim();
    const p2 = (team.players[1] || '').trim();
    if (mode === 'singles') return (p1 || team.name || 'VĐV').toUpperCase();
    if (p1 && p2) return `${p1} / ${p2}`.toUpperCase();
    if (p1) return p1.toUpperCase();
  }
  return (team.name || 'TEAM').toUpperCase();
}

export function detectPointStatus(state) {
  const { targetPoints = 21, maxPoints = 30, bestOf = 3 } = state.rules || {};
  const setsToWin = Math.ceil(bestOf / 2);
  const a = state.teams[0].score;
  const b = state.teams[1].score;
  const setsA = state.teams[0].sets;
  const setsB = state.teams[1].sets;

  const checkTeam = (myScore, oppScore, mySets) => {
    const oneAway =
      (myScore >= targetPoints - 1 && myScore - oppScore >= 1) ||
      (myScore === maxPoints - 1 && oppScore === maxPoints - 1);
    if (!oneAway) return null;
    return mySets + 1 >= setsToWin ? 'match_point' : 'set_point';
  };

  const statusA = checkTeam(a, b, setsA);
  if (statusA) return { type: statusA, teamIdx: 0 };
  const statusB = checkTeam(b, a, setsB);
  if (statusB) return { type: statusB, teamIdx: 1 };
  return null;
}

export function isSetWon(myScore, oppScore, rules) {
  const { targetPoints = 21, maxPoints = 30 } = rules || {};
  if (myScore >= maxPoints) return true;
  if (myScore >= targetPoints && myScore - oppScore >= 2) return true;
  return false;
}

function pushUndoSnapshot(next) {
  const snap = {
    teams: cloneState(next.teams),
    setHistory: cloneState(next.setHistory),
  };
  if (!Array.isArray(next.historyStack)) next.historyStack = [];
  next.historyStack.push(snap);
  if (next.historyStack.length > 30) next.historyStack.shift();
}

export function formatElapsed(startTs, now = Date.now()) {
  const sec = Math.max(0, Math.floor((now - (startTs || now)) / 1000));
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

export function addHighlight(state, { reason = 'manual', label = '', teamIdx = -1, now = Date.now() } = {}) {
  const next = cloneState(state);
  const scoreSnap = `${next.teams[0].score} - ${next.teams[1].score}`;
  const defaultLabel =
    reason === 'audio'
      ? 'Pha đập cầu / Hò reo lớn'
      : reason === 'score'
        ? `Pha ghi điểm (${scoreSnap})`
        : `Pha cầu đáng chú ý (${scoreSnap})`;

  const item = {
    id: `hl_${now}_${Math.floor(Math.random() * 1000)}`,
    ts: now,
    timeStr: formatElapsed(next.matchStartTs, now),
    scoreSnap,
    reason,
    teamIdx,
    label: label || defaultLabel,
  };
  next.highlights.unshift(item);
  if (next.highlights.length > 15) next.highlights.length = 15;
  next.updatedAt = now;
  return next;
}

export function addPoint(state, teamIdx, now = Date.now()) {
  if (teamIdx !== 0 && teamIdx !== 1) return state;
  const next = cloneState(state);
  pushUndoSnapshot(next);

  const oppIdx = teamIdx === 0 ? 1 : 0;
  next.teams[teamIdx].score += 1;
  next.teams[teamIdx].serving = true;
  next.teams[oppIdx].serving = false;

  const myScore = next.teams[teamIdx].score;
  const oppScore = next.teams[oppIdx].score;
  const setsToWin = Math.ceil((next.rules?.bestOf || 3) / 2);

  // Auto-log rally highlight candidate on every point
  const scoreSnap = `${next.teams[0].score} - ${next.teams[1].score}`;
  next.highlights.unshift({
    id: `hl_${now}_${Math.floor(Math.random() * 1000)}`,
    ts: now,
    timeStr: formatElapsed(next.matchStartTs, now),
    scoreSnap,
    reason: 'score',
    teamIdx,
    label: `Điểm ${scoreSnap} · ${getDisplayName(next.teams[teamIdx], next.mode)}`,
  });
  if (next.highlights.length > 15) next.highlights.length = 15;

  if (isSetWon(myScore, oppScore, next.rules)) {
    next.setHistory.push([next.teams[0].score, next.teams[1].score]);
    next.teams[teamIdx].sets += 1;
    const matchWon = next.teams[teamIdx].sets >= setsToWin;
    next.graphics.fx = {
      type: matchWon ? 'match_won' : 'set_won',
      teamIdx,
      label: matchWon ? 'CHIẾN THẮNG CHUNG CUỘC!' : `THẮNG SET ${next.setHistory.length}!`,
      ts: now,
    };
    if (!matchWon) {
      // Prepare next set & swap court sides automatically per badminton rules
      next.teams[0].score = 0;
      next.teams[1].score = 0;
      const tmp = next.teams[0].courtSide;
      next.teams[0].courtSide = next.teams[1].courtSide;
      next.teams[1].courtSide = tmp;
    }
  } else {
    const status = detectPointStatus(next);
    if (status) {
      next.graphics.fx = {
        type: status.type,
        teamIdx: status.teamIdx,
        label: status.type === 'match_point' ? 'MATCH POINT' : 'SET POINT',
        ts: now,
      };
    } else {
      next.graphics.fx = {
        type: 'point',
        teamIdx,
        label: '+1 ĐIỂM',
        ts: now,
      };
    }
  }

  next.updatedAt = now;
  return next;
}

export function subtractPoint(state, teamIdx, now = Date.now()) {
  if (teamIdx !== 0 && teamIdx !== 1) return state;
  if (state.teams[teamIdx].score <= 0) return state;
  const next = cloneState(state);
  pushUndoSnapshot(next);
  next.teams[teamIdx].score -= 1;
  next.updatedAt = now;
  return next;
}

export function undoPoint(state, now = Date.now()) {
  if (!state.historyStack || state.historyStack.length === 0) return state;
  const next = cloneState(state);
  const last = next.historyStack.pop();
  next.teams = last.teams;
  next.setHistory = last.setHistory;
  next.graphics.fx = { type: 'none', teamIdx: -1, label: '', ts: now };
  next.updatedAt = now;
  return next;
}

export function swapCourtSides(state, now = Date.now()) {
  const next = cloneState(state);
  const tmp = next.teams[0].courtSide;
  next.teams[0].courtSide = next.teams[1].courtSide;
  next.teams[1].courtSide = tmp;
  next.updatedAt = now;
  return next;
}

export function toggleServer(state, now = Date.now()) {
  const next = cloneState(state);
  next.teams[0].serving = !next.teams[0].serving;
  next.teams[1].serving = !next.teams[0].serving;
  next.updatedAt = now;
  return next;
}

export function resetMatch(state, now = Date.now()) {
  const next = cloneState(state);
  next.teams[0].score = 0;
  next.teams[1].score = 0;
  next.teams[0].sets = 0;
  next.teams[1].sets = 0;
  next.teams[0].serving = true;
  next.teams[1].serving = false;
  next.setHistory = [];
  next.highlights = [];
  next.historyStack = [];
  next.matchStartTs = now;
  next.graphics.fx = { type: 'none', teamIdx: -1, label: '', ts: now };
  next.graphics.replay.active = false;
  next.updatedAt = now;
  return next;
}

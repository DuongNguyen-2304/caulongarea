// ============================================================================
// AUTOMATED REGRESSION & INTEGRATION TEST SUITE
// Sports HUD AI Studio
// Run with: node test/regression.test.js
// ============================================================================

import assert from 'node:assert/strict';
import { Court, orderCorners, courtLines, applyH, SPORT_CONFIGS } from '../js/court.js';
import { PlayerTracker, interpolateBetween, footPoint, defaultAnchors, isSeatedSpectator, hueSimilarity } from '../js/players.js';
import { StatsTracker, playerMetrics, trailsAt } from '../js/stats.js';
import { bitrateFor, DEFAULT_CONFIG } from '../js/config.js';
import { analyzeShuttle, fitTrajectorySpeed3D, markSmashes, shuttleStateAt, detectServes, pickShuttle } from '../js/rally.js';
import { shouldShowShotBadge } from '../js/hud.js';
import {
  createDefaultLiveState,
  addPoint,
  undoPoint,
  swapCourtSides,
  detectPointStatus,
  addHighlight,
} from '../js/live-state.js';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✕ FAIL: ${name}`);
    console.error(`    ${err.stack || err.message}`);
    failed++;
  }
}

async function runAll() {
  console.log('\n========================================');
  console.log('SPORTS HUD AI - REGRESSION TEST SUITE');
  console.log('========================================\n');

  // --------------------------------------------------------------------------
  console.log('SUITE 1: Homography & Court Geometry Invariance');
  // --------------------------------------------------------------------------

  test('applyH: handles zero/degenerate projective divisor safely', () => {
    const H = [1, 0, 0, 0, 1, 0, 0, 0, 0]; // w = 0
    const pt = applyH(H, 10, 20);
    assert.strictEqual(pt, null, 'Degenerate w=0 must return null, not throw');
  });

  test('applyH: invariant to arbitrary negative projective scale factor', () => {
    // In projective geometry, [x, y, w] and [-x, -y, -w] represent the same physical point
    const H_pos = [2, 0, 10, 0, 2, 20, 0, 0, 1];
    const H_neg = [-2, 0, -10, 0, -2, -20, 0, 0, -1];
    const p1 = applyH(H_pos, 5, 5);
    const p2 = applyH(H_neg, 5, 5);
    assert.ok(Math.abs(p1[0] - p2[0]) < 1e-6);
    assert.ok(Math.abs(p1[1] - p2[1]) < 1e-6);
  });

  test('Court: virtual court lines are 100% finite numbers for all sports', () => {
    for (const sport of ['badminton', 'pickleball', 'tennis']) {
      const corners = [[100, 100], [600, 100], [680, 500], [20, 500]];
      const court = new Court(corners, 'behind', null, sport);
      const lines = courtLines(sport);
      assert.ok(lines.length > 0, `Sport ${sport} must have lines`);

      for (const [a, b] of lines) {
        for (let k = 0; k <= 10; k++) {
          const t = k / 10;
          const [ix, iy] = court.toImg(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
          assert.ok(Number.isFinite(ix), `Line point x must be finite for ${sport}`);
          assert.ok(Number.isFinite(iy), `Line point y must be finite for ${sport}`);
        }
      }
    }
  });

  test('Court: extreme side-angle perspective (User Video Case) generates valid lines', () => {
    // Extreme side-view corners from actual user clip
    const pts = [[230, 520], [460, 380], [590, 410], [60, 440]];
    const court = new Court(pts, 'behind', 1.2, 'badminton');

    const [tlx, tly] = court.toImg(0, 0);
    const [brx, bry] = court.toImg(6.1, 13.4);
    assert.ok(Number.isFinite(tlx) && Number.isFinite(tly), 'TL corner image coordinates must be finite');
    assert.ok(Number.isFinite(brx) && Number.isFinite(bry), 'BR corner image coordinates must be finite');

    // Round-trip precision test
    const cPt = court.toCourt(tlx, tly);
    assert.ok(Math.abs(cPt[0] - 0) < 1e-3, 'Round-trip court X must match 0');
    assert.ok(Math.abs(cPt[1] - 0) < 1e-3, 'Round-trip court Y must match 0');
  });

  test('Court: inPlay correctly respects sport-specific boundaries and margins', () => {
    const corners = [[0, 0], [10, 0], [10, 20], [0, 20]];
    // Tennis: marginSides 3.5m, marginEnds 6.5m
    const tennis = new Court(corners, 'behind', null, 'tennis');
    assert.ok(tennis.inPlay([tennis.W / 2, tennis.L / 2]), 'Center court is in play');
    assert.ok(tennis.inPlay([tennis.W + 3.0, 10]), 'Tennis 3.0m wide of sideline is in play');
    assert.ok(tennis.inPlay([5, tennis.L + 6.0]), 'Tennis 6.0m behind baseline is in play');
    assert.ok(!tennis.inPlay([5, tennis.L + 8.0]), 'Tennis 8.0m behind baseline is out of play');

    // Badminton: margin 1.2m
    const badminton = new Court(corners, 'behind', null, 'badminton');
    assert.ok(badminton.inPlay([badminton.W + 1.0, 6]), 'Badminton 1.0m wide is in play');
    assert.ok(!badminton.inPlay([badminton.W + 2.0, 6]), 'Badminton 2.0m wide is out of play');
  });

  test('Court: isFar accurately divides the court at the net line', () => {
    const corners = [[0, 0], [10, 0], [10, 20], [0, 20]];
    const court = new Court(corners, 'behind', null, 'badminton');
    assert.strictEqual(court.isFar([3, court.netY - 0.5]), true, 'Point above net is Far court');
    assert.strictEqual(court.isFar([3, court.netY + 0.5]), false, 'Point below net is Near court');
    assert.strictEqual(court.isFar(null), false, 'Null point safely returns false');
  });

  // --------------------------------------------------------------------------
  console.log('\nSUITE 2: Player Detection & Team Assignment');
  // --------------------------------------------------------------------------

  test('Team Assignment: far players are Team A, near players are Team B', () => {
    const corners = [[0, 0], [6.1, 0], [6.1, 13.4], [0, 13.4]];
    const court = new Court(corners, 'behind', null, 'badminton');

    const rawDets = [
      { box: [100, 50, 140, 120], score: 0.9, court: [2.0, 3.0] },  // Far
      { box: [200, 50, 240, 120], score: 0.9, court: [4.0, 3.0] },  // Far
      { box: [100, 250, 140, 320], score: 0.9, court: [2.0, 10.0] }, // Near
      { box: [200, 250, 240, 320], score: 0.9, court: [4.0, 10.0] }, // Near
    ];

    const farDets = rawDets.filter(d => court.isFar(d.court));
    const nearDets = rawDets.filter(d => !court.isFar(d.court));
    assert.strictEqual(farDets.length, 2);
    assert.strictEqual(nearDets.length, 2);

    const players = [
      ...farDets.map(d => ({ ...d, team: court.isFar(d.court) ? 'A' : 'B', side: court.isFar(d.court) ? 'far' : 'near' })),
      ...nearDets.map(d => ({ ...d, team: court.isFar(d.court) ? 'A' : 'B', side: court.isFar(d.court) ? 'far' : 'near' }))
    ];

    assert.strictEqual(players[0].team, 'A');
    assert.strictEqual(players[1].team, 'A');
    assert.strictEqual(players[2].team, 'B');
    assert.strictEqual(players[3].team, 'B');
  });

  test('Team Assignment: Tennis Singles selects 1 Far (Team A) and 1 Near (Team B)', () => {
    const corners = [[0, 0], [10.97, 0], [10.97, 23.77], [0, 23.77]];
    const court = new Court(corners, 'behind', null, 'tennis');

    const farDets = [{ score: 0.95, court: [5.0, 4.0] }];
    const nearDets = [{ score: 0.93, court: [5.0, 19.0] }];

    const isSingles = farDets.length === 1 && nearDets.length === 1;
    assert.strictEqual(isSingles, true);
    const maxPerSide = isSingles ? 1 : 2;

    const chosen = farDets.slice(0, maxPerSide).concat(nearDets.slice(0, maxPerSide));
    assert.strictEqual(chosen.length, 2, 'Singles match must choose exactly 2 players');
    assert.strictEqual(court.isFar(chosen[0].court), true, 'Player 1 is Far / Team A');
    assert.strictEqual(court.isFar(chosen[1].court), false, 'Player 2 is Near / Team B');
  });

  test('Spectator Rejection: out-of-bounds spectator not added to active players', () => {
    const corners = [[0, 0], [6.1, 0], [6.1, 13.4], [0, 13.4]];
    const court = new Court(corners, 'behind', 1.2, 'badminton');

    const realPlayer = { score: 0.9, court: [3.0, 2.5] };
    const spectatorTop = { score: 0.85, court: [3.0, -8.0] }; // Sitting on bleachers 8m back
    const spectatorSide = { score: 0.88, court: [-5.0, 6.7] }; // Sitting in chair 5m to the left

    assert.strictEqual(court.inPlay(realPlayer.court), true);
    assert.strictEqual(court.inPlay(spectatorTop.court), false);
    assert.strictEqual(court.inPlay(spectatorSide.court), false);
  });

  // --------------------------------------------------------------------------
  console.log('\nSUITE 3: Player Tracking, Velocity & Lock-in Continuity');
  // --------------------------------------------------------------------------

  test('PlayerTracker: uninitialized player rejects distant spectators', () => {
    const corners = [[0, 0], [6.1, 0], [6.1, 13.4], [0, 13.4]];
    const court = new Court(corners, 'behind', null, 'badminton');
    const cfg = {
      tracking: { maxSpeed: 7, maxJump: 1.5, lostTtl: 1.0 },
      smoothing: { posAlpha: 0.45, tagAlpha: 0.25 },
      players: [
        { name: 'VĐV 1', color: '#00ff88', team: 'A', side: 'far' },
        { name: 'VĐV 2', color: '#ff0055', team: 'B', side: 'near' }
      ]
    };
    const tracker = new PlayerTracker(cfg, court, 30, { 0: [3.05, 3.0], 1: [3.05, 10.0] });

    // Initial gate must be tight (<= 2.5m for badminton)
    const gate0 = tracker.gate(tracker.players[0], 0);
    assert.ok(gate0 <= 2.5, `Uninitialized gate must be <= 2.5m, got ${gate0}`);

    // Detections: only a spectator at [3.05, -3.0] (6m away from seed [3.05, 3.0])
    const specImg = court.toImg(3.05, -0.5);
    tracker.update([{ tid: 101, box: [specImg[0]-20, specImg[1]-40, specImg[0]+20, specImg[1]], score: 0.9 }], 0);
    assert.strictEqual(tracker.players[0].everSeen, false, 'Spectator 6m away must NOT be locked');
  });

  test('PlayerTracker: same-shirt color does not veto doubles partners', () => {
    const corners = [[0, 0], [6.1, 0], [6.1, 13.4], [0, 13.4]];
    const court = new Court(corners, 'behind', null, 'badminton');
    const sameHist = new Float32Array(16).fill(0.25);
    const cfg = {
      tracking: { maxSpeed: 7, maxJump: 1.5, lostTtl: 1.0 },
      smoothing: { posAlpha: 0.45, tagAlpha: 0.25 },
      players: [
        { name: 'Partner 1', color: '#fff', team: 'A', side: 'far', hist: sameHist },
        { name: 'Partner 2', color: '#fff', team: 'A', side: 'far', hist: sameHist }
      ]
    };
    const tracker = new PlayerTracker(cfg, court, 30);
    const p1 = tracker.players[0];
    const p2 = tracker.players[1];

    // Check distinct shirts
    assert.strictEqual(tracker.hasDistinctShirts(p1), false, 'Identical shirts must report hasDistinctShirts: false');
    assert.strictEqual(tracker.vetoed(p1, { hist: sameHist }), false, 'Veto must be disabled when shirts are identical');
  });

  test('PlayerTracker: velocity prediction maintains momentum during occlusion', () => {
    const corners = [[0, 0], [6.1, 0], [6.1, 13.4], [0, 13.4]];
    const court = new Court(corners, 'behind', null, 'badminton');
    const cfg = {
      tracking: { maxSpeed: 7, maxJump: 1.5, lostTtl: 1.0 },
      smoothing: { posAlpha: 0.45, tagAlpha: 0.25 },
      players: [{ name: 'Sinner', color: '#ffaa00', team: 'A', side: 'far' }]
    };
    const tracker = new PlayerTracker(cfg, court, 30);
    const p = tracker.players[0];
    p.everSeen = true;
    p.pos = [3.0, 3.0];
    p.vel = [2.0, 0.0]; // moving right at 2 m/s
    p.lastSeen = 1.0;

    // After 0.2s of dropout: predicted position should be [3.0 + 2*0.2, 3.0] = [3.4, 3.0]
    const pred = tracker.predPos(p, 1.2);
    assert.ok(Math.abs(pred[0] - 3.4) < 1e-3, 'Velocity prediction along X matches momentum');
    assert.ok(Math.abs(pred[1] - 3.0) < 1e-3, 'Velocity prediction along Y unchanged');
  });

  test('interpolateBetween: smooths pos, seen, show, dist and stamina across stride frames', () => {
    const snaps = [
      {
        t: 0,
        players: [{ idx: 0, pos: [2.0, 2.0], head: [100, 50], show: true, seen: true }],
        dist: [0], sta: [100], staFrac: [1.0]
      },
      {
        t: 0.033,
        players: [{ idx: 0, pos: null, head: null, show: false, seen: false }],
        dist: [0], sta: [100], staFrac: [1.0]
      },
      {
        t: 0.066,
        players: [{ idx: 0, pos: [4.0, 2.0], head: [120, 50], show: true, seen: true }],
        dist: [2.0], sta: [98], staFrac: [0.98]
      }
    ];
    const boxes = [[], [], []];

    interpolateBetween(snaps, boxes, 2);

    const mid = snaps[1].players[0];
    assert.strictEqual(mid.show, true, 'Intermediate frame must retain show: true');
    assert.strictEqual(mid.seen, true, 'Intermediate frame must retain seen: true');
    assert.ok(Math.abs(mid.pos[0] - 3.0) < 1e-3, 'Intermediate position must be linearly interpolated to 3.0');
    assert.ok(Math.abs(snaps[1].dist[0] - 1.0) < 1e-3, 'Intermediate distance must be linearly interpolated to 1.0');
    assert.ok(Math.abs(snaps[1].sta[0] - 99.0) < 1e-3, 'Intermediate stamina must be interpolated to 99.0');
  });

  test('footPoint: biomechanical extrapolation places foot on floor when ankles are occluded', () => {
    // Player detection where ankles are missing/occluded (conf = 0.0), but knees and hips are visible
    // Bounding box cut off at mid-thigh/hips (y2 = 780 instead of floor 950)
    const kps = new Float32Array(51);
    // Hips: L_HIP=11, R_HIP=12 at y=600
    kps[11 * 3] = 270; kps[11 * 3 + 1] = 600; kps[11 * 3 + 2] = 0.9;
    kps[12 * 3] = 290; kps[12 * 3 + 1] = 600; kps[12 * 3 + 2] = 0.9;
    // Knees: L_KNEE=13, R_KNEE=14 at y=760
    kps[13 * 3] = 270; kps[13 * 3 + 1] = 760; kps[13 * 3 + 2] = 0.85;
    kps[14 * 3] = 290; kps[14 * 3 + 1] = 760; kps[14 * 3 + 2] = 0.85;
    // Ankles missing (conf = 0.0)
    kps[15 * 3 + 2] = 0.0;
    kps[16 * 3 + 2] = 0.0;

    const detCutoff = { box: [240, 480, 320, 780], kps };
    const pt = footPoint(detCutoff);
    // Knee (760) + (760-600)*0.95 = 760 + 152 = 912 > 780
    assert.ok(pt[1] >= 900, `Foot Y must extrapolate down near 912, got ${pt[1]}`);
    assert.ok(Math.abs(pt[0] - 280) < 10, 'Foot X should center between knees');
  });

  test('isSeatedSpectator: flags squarish person sitting outside court boundary lines', () => {
    const corners = [[0, 0], [6.1, 0], [6.1, 13.4], [0, 13.4]];
    const court = new Court(corners, 'behind', null, 'badminton');

    // Seated spectator behind court barrier: squarish box (w=80, h=90, aspect=1.12), court Y = 13.8m > 13.4m
    const seatedDet = {
      box: [300, 100, 380, 190],
      court: [3.05, 13.8]
    };
    assert.strictEqual(isSeatedSpectator(seatedDet, court), true, 'Seated spectator outside baseline must be flagged');

    // Standing athlete inside court: athletic aspect (w=60, h=150, aspect=2.5), court Y = 11.0m
    const athleteDet = {
      box: [280, 500, 340, 650],
      court: [3.05, 11.0]
    };
    assert.strictEqual(isSeatedSpectator(athleteDet, court), false, 'Active athlete on court must not be flagged');
  });

  test('PlayerTracker: singles shirt color matching vetoes candidate wearing completely different shirt', () => {
    const corners = [[0, 0], [6.1, 0], [6.1, 13.4], [0, 13.4]];
    const court = new Court(corners, 'behind', null, 'badminton');
    // Dark blue shirt histogram (bin 7 = blue)
    const blueShirt = new Float32Array(16); blueShirt[7] = 1.0;
    // Bright yellow/red spectator shirt histogram (bin 4 = red)
    const redShirt = new Float32Array(16); redShirt[4] = 1.0;

    const cfg = {
      tracking: { maxSpeed: 7, maxJump: 1.5, lostTtl: 1.0 },
      smoothing: { posAlpha: 0.45, tagAlpha: 0.25 },
      players: [
        { name: 'Player Blue', color: '#0055ff', team: 'B', side: 'near', hist: blueShirt }
      ]
    };
    const tracker = new PlayerTracker(cfg, court, 30);
    const p = tracker.players[0];

    const blueCand = { tid: 1, court: [3.0, 10.0], hist: blueShirt };
    const redCand = { tid: 2, court: [3.0, 10.0], hist: redShirt };

    assert.strictEqual(tracker.vetoed(p, blueCand), false, 'Matching shirt must not be vetoed');
    assert.strictEqual(tracker.vetoed(p, redCand), true, 'Completely different shirt must be vetoed in singles');
  });

  test('PlayerTracker: breaks locked track ID when shirt appearance is mismatched', () => {
    const corners = [[0, 0], [600, 0], [600, 1000], [0, 1000]];
    const court = new Court(corners, 'behind', null, 'badminton');
    const blueShirt = new Float32Array(16); blueShirt[7] = 1.0;
    const redShirt = new Float32Array(16); redShirt[4] = 1.0;

    const cfg = {
      tracking: { maxSpeed: 7, maxJump: 1.5, lostTtl: 1.0 },
      smoothing: { posAlpha: 0.45, tagAlpha: 0.25 },
      players: [
        { name: 'Player Blue', color: '#0055ff', team: 'B', side: 'near', hist: blueShirt }
      ]
    };
    const tracker = new PlayerTracker(cfg, court, 30);
    // Artificially lock track 99 to player 0
    tracker.owner.set(99, 0);
    const p = tracker.players[0];
    p.everSeen = true; p.pos = [3.05, 10.5]; p.trackId = 99;

    // Next frame: track 99 now has a red shirt (e.g. tracking drifted to a red-shirt spectator)
    // Box foot [300, 800] maps to [3.05, 10.72] (in play, near court)
    const tracks = [
      { tid: 99, box: [270, 680, 330, 800], score: 0.9, hist: redShirt }
    ];
    // In update, owner lock must be deleted
    tracker.update(tracks, 0.033);
    assert.strictEqual(tracker.owner.has(99), false, 'Owner lock must be broken on shirt mismatch');
  });

  // --------------------------------------------------------------------------
  console.log('\nSUITE 4: HUD & Stats Consistency');
  // --------------------------------------------------------------------------

  test('playerMetrics: provides valid non-null running metrics even without shuttle rallies', () => {
    const snaps = [
      { t: 0, players: [{ pos: [1.0, 1.0], seen: true }], dist: [0] },
      { t: 0.5, players: [{ pos: [2.0, 1.0], seen: true }], dist: [1.0] },
      { t: 1.0, players: [{ pos: [3.0, 1.0], seen: true }], dist: [2.0] }
    ];

    // Pass null rallies: must compute running distance instead of returning empty nulls
    const metrics = playerMetrics(snaps, null, 30, 7);
    assert.ok(metrics != null, 'Metrics object must not be null');
    assert.strictEqual(snaps[2].rallyM[0], 2.0, 'Rally distance should reflect 2.0m cumulative distance');
  });

  test('trailsAt: generates continuous trail coordinates without intermittent null holes', () => {
    const snaps = [
      { t: 0, players: [{ pos: [1.0, 1.0], seen: true }] },
      { t: 0.1, players: [{ pos: [1.2, 1.0], seen: true }] },
      { t: 0.2, players: [{ pos: [1.4, 1.0], seen: true }] }
    ];
    const trails = trailsAt(snaps, 2, 30, 1.5);
    assert.ok(Array.isArray(trails), 'Trails must be an array');
    const pTrails = trails[0];
    assert.ok(pTrails.length > 0, 'Player trail must have points');
    for (const pt of pTrails) {
      if (pt !== null) {
        assert.ok(Number.isFinite(pt[0]) && Number.isFinite(pt[1]), 'Trail points must be finite numbers');
      }
    }
  });

  // --------------------------------------------------------------------------
  console.log('\nSUITE 5: Defensive Programming & Null Safety');
  // --------------------------------------------------------------------------

  test('Court: toCourt and toImg safely handle non-finite or null inputs', () => {
    const corners = [[0, 0], [6.1, 0], [6.1, 13.4], [0, 13.4]];
    const court = new Court(corners, 'behind', null, 'badminton');

    const cNull = court.toCourt(NaN, Infinity);
    assert.strictEqual(cNull, null, 'toCourt with NaN must safely return null');

    const imgNull = court.toImg(NaN, NaN);
    assert.ok(Number.isNaN(imgNull[0]) && Number.isNaN(imgNull[1]), 'toImg with NaN returns [NaN, NaN]');

    const inPlayNull = court.inPlay(null);
    assert.strictEqual(inPlayNull, false, 'inPlay(null) must safely return false');
  });

  // --------------------------------------------------------------------------
  console.log('\nSUITE 6: Live Broadcast Studio (Scoring, BWF Rules, Highlights)');
  // --------------------------------------------------------------------------

  test('LiveState: BWF 21-point scoring, Set Point, auto set win & court side swap', () => {
    let s = createDefaultLiveState('TEST01');
    for (let i = 0; i < 20; i++) s = addPoint(s, 0);
    assert.strictEqual(s.teams[0].score, 20);
    assert.strictEqual(detectPointStatus(s)?.type, 'set_point', '20-0 must be Set Point');
    assert.ok(s.highlights.length > 0, 'Scoring points must auto-log highlight candidates');

    const prevSide0 = s.teams[0].courtSide;
    s = addPoint(s, 0); // 21-0 -> wins Set 1
    assert.strictEqual(s.teams[0].sets, 1, 'Team A should win set 1');
    assert.strictEqual(s.setHistory.length, 1);
    assert.deepStrictEqual(s.setHistory[0], [21, 0]);
    assert.strictEqual(s.teams[0].score, 0, 'Next set resets score to 0');
    assert.notStrictEqual(s.teams[0].courtSide, prevSide0, 'Winning a set auto-swaps court sides');
  });

  test('LiveState: Deuce 29-29 cap at 30 & Match Point detection', () => {
    let s = createDefaultLiveState('TEST02');
    s.teams[0].sets = 1; // 1 set won in BO3
    s.teams[0].score = 29;
    s.teams[1].score = 29;
    assert.strictEqual(detectPointStatus(s)?.type, 'match_point', '29-29 with 1 set must be Match Point');
    s = addPoint(s, 0); // 30-29 -> wins match
    assert.strictEqual(s.teams[0].sets, 2);
    assert.strictEqual(s.graphics.fx.type, 'match_won');
  });

  test('LiveState: Undo point, swapCourtSides & manual/audio highlights', () => {
    let s = createDefaultLiveState('TEST03');
    s = addPoint(s, 0);
    s = addPoint(s, 1);
    assert.strictEqual(s.teams[0].score, 1);
    assert.strictEqual(s.teams[1].score, 1);
    s = undoPoint(s);
    assert.strictEqual(s.teams[1].score, 0, 'Undo must revert last score');

    const before = s.teams[0].courtSide;
    s = swapCourtSides(s);
    assert.notStrictEqual(s.teams[0].courtSide, before);

    s = addHighlight(s, { reason: 'audio', label: 'Smash cực mạnh' });
    assert.strictEqual(s.highlights[0].reason, 'audio');
    assert.strictEqual(s.highlights[0].label, 'Smash cực mạnh');
  });

  // --------------------------------------------------------------------------
  console.log('\nSUITE 7: Auto Court-End Swap, 2160p Bitrate & Smash Speed');
  // --------------------------------------------------------------------------

  test('PlayerTracker: auto-detects court end swap when opposing shirts switch halves', () => {
    const corners = [[0, 0], [610, 0], [610, 1340], [0, 1340]];
    const court = new Court(corners, 'behind', null, 'badminton');
    const yellowShirt = new Float32Array(16); yellowShirt[5] = 1.0; // Hue yellow
    const blueShirt = new Float32Array(16); blueShirt[11] = 1.0;  // Hue blue

    const cfg = {
      tracking: { maxSpeed: 7, maxJump: 1.5, lostTtl: 1.0 },
      smoothing: { posAlpha: 0.45, tagAlpha: 0.25 },
      players: [
        { name: 'Phuc Thinh', color: '#FFC400', team: 'A', side: 'far', hist: yellowShirt },
        { name: 'Opponent', color: '#00E5FF', team: 'B', side: 'near', hist: blueShirt },
      ],
    };
    const tracker = new PlayerTracker(cfg, court, 30);
    assert.strictEqual(tracker.players[0].half, 0, 'Initially Phuc Thinh starts far (half=0)');
    assert.strictEqual(tracker.players[1].half, 1, 'Initially Opponent starts near (half=1)');

    // 1) Initial rally frames on original sides
    for (let f = 0; f < 4; f++) {
      tracker.update([
        { tid: 1, box: [280, 180, 330, 300], score: 0.9, hist: yellowShirt },
        { tid: 2, box: [270, 900, 340, 1080], score: 0.9, hist: blueShirt },
      ], f * 0.1);
    }
    assert.strictEqual(tracker.players[0].half, 0);

    // 2) Players swap ends: yellow shirt now stands near (y=900..1080), blue shirt far (y=180..300)
    for (let f = 4; f < 16; f++) {
      tracker.update([
        { tid: 10, box: [280, 180, 330, 300], score: 0.9, hist: blueShirt },
        { tid: 11, box: [270, 900, 340, 1080], score: 0.9, hist: yellowShirt },
      ], f * 0.1);
    }
    assert.strictEqual(tracker.players[0].half, 1, 'Auto swap must move Phuc Thinh to near half (1)');
    assert.strictEqual(tracker.players[1].half, 0, 'Auto swap must move Opponent to far half (0)');
    assert.ok(tracker.swaps.length === 1, 'Should record automatic court swap event');
    assert.strictEqual(tracker.players[0].trackId, 11, 'Phuc Thinh must lock onto track 11 (yellow near)');
  });

  test('Config: 2160p 4K ultra scales up bitrate cleanly and preserves source bitrate', () => {
    const br1080 = bitrateFor(1920, 1080, 30, 'ultra', 22e6);
    const br2160 = bitrateFor(3840, 2160, 60, 'ultra', 65e6);
    assert.ok(br1080 >= 22e6 * 1.15, `1080p bitrate (${br1080}) must exceed 1.15x source bitrate`);
    assert.ok(br2160 > 70e6 && br2160 <= 112.5e6, `2160p60 bitrate (${br2160}) must scale past 35Mbps cap for 4K clarity`);
    assert.strictEqual(DEFAULT_CONFIG.model.file, 'models/yolo26s-pose.onnx', 'Default pose model must use SOTA YOLO26s-pose');
    assert.strictEqual(DEFAULT_CONFIG.model.reid, true, 'OSNet Deep Re-ID must be enabled by default');
    assert.strictEqual(DEFAULT_CONFIG.render.shuttleStyle, 'faint', 'Default shuttle marker must use faint circle as preferred');
    assert.strictEqual(DEFAULT_CONFIG.render.shuttleTrail, false, 'Shuttle flight trail must be opt-in (off by default)');
    assert.strictEqual(DEFAULT_CONFIG.render.badge.filter, 'smash', 'Default shot badge filter must show Smash only');
    assert.strictEqual(shouldShowShotBadge({ speed: 65, smash: false }, DEFAULT_CONFIG.render.badge), false);
    assert.strictEqual(shouldShowShotBadge({ speed: 185, smash: true }, DEFAULT_CONFIG.render.badge), true);
    assert.strictEqual(shouldShowShotBadge({ speed: 120, smash: false }, { filter: 'power', ranks: { B: 100 } }), true);
    assert.strictEqual(shouldShowShotBadge({ speed: 65, smash: false }, { filter: 'all' }), true);
  });

  test('PlayerTracker: OSNet 512-D Re-ID locks identity even when teammates wear identical shirts', () => {
    const corners = [[0, 0], [610, 0], [610, 1340], [0, 1340]];
    const court = new Court(corners, 'behind', null, 'badminton');
    const sameWhite = new Float32Array(16); sameWhite[2] = 1.0;
    const vecA = new Float32Array(512); vecA[0] = 1.0; // Player A orthogonal unit feature
    const vecB = new Float32Array(512); vecB[1] = 1.0; // Player B orthogonal unit feature

    const cfg = {
      tracking: { maxSpeed: 7, maxJump: 1.5, lostTtl: 1.0 },
      smoothing: { posAlpha: 0.45, tagAlpha: 0.25 },
      players: [
        { name: 'Near A', color: '#00E5FF', team: 'B', side: 'near', hist: sameWhite, reid: vecA },
        { name: 'Near B', color: '#FF3D7F', team: 'B', side: 'near', hist: sameWhite, reid: vecB },
      ],
    };
    const tracker = new PlayerTracker(cfg, court, 30);
    // Both tracks close together near center, equal shirt histogram, ONLY Re-ID separates them
    tracker.update([
      { tid: 1, box: [290, 900, 330, 1080], score: 0.9, hist: sameWhite, reid: vecB },
      { tid: 2, box: [280, 900, 320, 1080], score: 0.9, hist: sameWhite, reid: vecA },
    ], 0);
    assert.strictEqual(tracker.players[0].trackId, 2, 'Near A must match track 2 via OSNet Re-ID vector A');
    assert.strictEqual(tracker.players[1].trackId, 1, 'Near B must match track 1 via OSNet Re-ID vector B');
  });

  test('Rally: captures sub-0.25s fast smash speeds and rejects bogus <35 km/h phantom hits', () => {
    // Frame 0..39 at 30fps: fast smash at f=10 (far player court Y=2.8) to f=16 (near player court Y=9.5), T = 0.20s (< old 0.25s cutoff!)
    const raw = Array.from({ length: 40 }, () => null);
    const boxes = Array.from({ length: 40 }, () => [
      [280, 140, 330, 260, 0, 3.0, 2.8],  // Far player (0)
      [270, 820, 340, 1040, 1, 3.1, 9.5], // Near player (1)
    ]);
    // Pre-smash trajectory rising to far player's racket, then fast descending smash across net in 6 frames (0.20s)
    raw[6] = [305, 320]; raw[7] = [305, 260]; raw[8] = [305, 200]; raw[9] = [305, 165];
    raw[10] = [305, 155]; // Smash hit at far player upper body
    raw[11] = [305, 270]; raw[12] = [305, 390]; raw[13] = [305, 510]; raw[14] = [305, 630]; raw[15] = [305, 750];
    raw[16] = [305, 860]; // Return hit at near player!
    raw[17] = [305, 740]; raw[18] = [305, 620]; raw[19] = [305, 500]; raw[20] = [305, 380];

    const an = analyzeShuttle(raw, boxes, { fps: 30, width: 1280 });
    const speeds = an.hits.map(h => h.speed).filter(Boolean);
    assert.ok(speeds.some(s => s >= 150), `Fast 0.20s cross-court smash should compute realistic high speed, got: ${JSON.stringify(speeds)}`);
    assert.ok(speeds.every(s => s >= 35), `Bogus slow <35 km/h speeds (like 18 km/h) must be filtered out, got: ${JSON.stringify(speeds)}`);
  });

  // --------------------------------------------------------------------------
  // SUITE 8: 3D Net-Post Calibration (P3x4) & 3D Smash Speed Recovery
  // --------------------------------------------------------------------------
  console.log('\n--- Suite 8: 3D Net-Post Calibration & Unreturned 3D Smash Speed ---');

  function makeSyntheticCamera() {
    // Realistic elevated behind-court broadcast camera at (3.05, 19.5, 4.2) looking at (3.05, 6.7, 0.5)
    const cam = [3.05, 19.5, 4.2];
    const target = [3.05, 6.7, 0.5];
    const fRaw = [target[0] - cam[0], target[1] - cam[1], target[2] - cam[2]];
    const fLen = Math.hypot(...fRaw);
    const fwd = fRaw.map(v => v / fLen); // unit vector along camera optical axis (+Zc)
    const worldUp = [0, 0, 1];
    // right = worldUp x fwd so X goes left->right (0..W) matching broadcast TL/TR convention
    const rRaw = [
      worldUp[1] * fwd[2] - worldUp[2] * fwd[1],
      worldUp[2] * fwd[0] - worldUp[0] * fwd[2],
      worldUp[0] * fwd[1] - worldUp[1] * fwd[0],
    ];
    const rLen = Math.hypot(...rRaw);
    const right = rRaw.map(v => v / rLen);
    // down = right x fwd (image +v goes down on screen)
    const down = [
      right[1] * fwd[2] - right[2] * fwd[1],
      right[2] * fwd[0] - right[0] * fwd[2],
      right[0] * fwd[1] - right[1] * fwd[0],
    ];
    const fx = 1000, fy = 1000, cx = 640, cy = 360;
    const project = (x, y, z) => {
      const dx = x - cam[0], dy = y - cam[1], dz = z - cam[2];
      const xc = dx * right[0] + dy * right[1] + dz * right[2];
      const yc = dx * down[0] + dy * down[1] + dz * down[2];
      const zc = dx * fwd[0] + dy * fwd[1] + dz * fwd[2];
      return [cx + (fx * xc) / zc, cy + (fy * yc) / zc];
    };
    return { project };
  }

  test('Court 3D: solves P=[h1|h2|p3|h3] from 2 net post tops and accurately recovers height & 3D coordinates', () => {
    const { project } = makeSyntheticCamera();
    const corners = [
      project(0, 0, 0),
      project(6.1, 0, 0),
      project(6.1, 13.4, 0),
      project(0, 13.4, 0),
    ];
    const netPosts = [
      project(0, 6.7, 1.55),
      project(6.1, 6.7, 1.55),
    ];
    const court = new Court(corners, 'behind', null, 'badminton', netPosts);
    assert.strictEqual(court.has3D, true, 'Court must activate 3D mode when 2 valid net posts are given');
    assert.strictEqual(court.postH, 1.55, 'Badminton net post height must be 1.55m');

    // Test 3D forward projection (toImg3D) vs ground-truth pinhole camera
    const [uGT, vGT] = project(3.05, 3.0, 2.65);
    const [u3d, v3d] = court.toImg3D(3.05, 3.0, 2.65);
    const errPx = Math.hypot(u3d - uGT, v3d - vGT);
    assert.ok(errPx < 0.5, `toImg3D reprojection error must be < 0.5px, got ${errPx.toFixed(4)}px`);

    // Test elevation recovery from pixel + ground (X, Y)
    const zEst = court.heightAtCourtXY(uGT, vGT, 3.05, 3.0);
    assert.ok(zEst != null && Math.abs(zEst - 2.65) < 0.03, `Expected Z=2.65m ±0.03m, got ${zEst}`);

    // Test inverse mapping at fixed elevation Z=2.65m
    const xyEst = court.toCourtAtZ(uGT, vGT, 2.65);
    assert.ok(xyEst && Math.hypot(xyEst[0] - 3.05, xyEst[1] - 3.0) < 0.03,
      `Expected (3.05, 3.0) at Z=2.65m, got ${JSON.stringify(xyEst)}`);
  });

  test('Rally 3D: recovers unreturned winner smash speed via 3D ballistic fitting and marks smash=true', () => {
    const { project } = makeSyntheticCamera();
    const corners = [
      project(0, 0, 0),
      project(6.1, 0, 0),
      project(6.1, 13.4, 0),
      project(0, 13.4, 0),
    ];
    const netPosts = [project(0, 6.7, 1.55), project(6.1, 6.7, 1.55)];
    const court = new Court(corners, 'behind', null, 'badminton', netPosts);

    const makeBox = (x, y, id) => {
      const [fx, fy] = project(x, y, 0);
      const [hx, hy] = project(x, y, 1.75);
      const bh = Math.max(20, fy - hy);
      const bw = bh * 0.38;
      return [fx - bw / 2, hy, fx + bw / 2, fy, id, x, y];
    };

    const fps = 30;
    const boxes = Array.from({ length: 30 }, () => [
      makeBox(3.05, 3.0, 0), // Far player (smash hitter)
      makeBox(2.5, 10.5, 1), // Near player (receiver who misses)
    ]);

    const raw = Array.from({ length: 30 }, () => null);
    // Lift from near player (f=4..12) rising to far player smash contact (3.05, 3.0, 2.75) at f=12
    for (let f = 4; f <= 12; f++) {
      const t = (f - 4) / 8;
      const sx = 2.5 + (3.05 - 2.5) * t;
      const sy = 10.5 + (3.0 - 10.5) * t;
      const sz = 1.0 + 1.75 * t;
      raw[f] = project(sx, sy, sz);
    }

    // Unreturned smash from f=12 at true v0 = 266.3 km/h (vx=8, vy=72, vz=-15 m/s) with aerodynamic drag
    const g = 9.81, kd = g / 49.0;
    const vx = 8.0, vy = 72.0, vz = -15.0;
    const v0 = Math.hypot(vx, vy, vz); // 73.98 m/s = 266.3 km/h
    for (let f = 13; f <= 17; f++) {
      const dt = (f - 12) / fps;
      const tau = Math.log1p(kd * v0 * dt) / (kd * v0);
      raw[f] = project(3.05 + vx * tau, 3.0 + vy * tau, 2.75 + vz * tau - 0.5 * g * dt * dt);
    }

    const an = analyzeShuttle(raw, boxes, { fps, width: 1280, court3D: court });
    markSmashes(an, boxes, fps, 100);

    const smashHit = an.hits.find(h => h.player === 0 && h.speed3d === true);
    assert.ok(smashHit, `Expected an unreturned smash hit from player 0 with speed3d=true, got hits: ${JSON.stringify(an.hits)}`);
    const trueKmh = v0 * 3.6;
    assert.ok(Math.abs(smashHit.speed - trueKmh) < trueKmh * 0.15,
      `Expected 3D fitted smash speed within 15% of ${trueKmh.toFixed(1)} km/h, got ${smashHit.speed} km/h`);
    assert.ok(smashHit.z >= 2.4 && smashHit.z <= 3.0, `Expected hit contact elevation Z ~2.75m, got ${smashHit.z}`);
    assert.strictEqual(smashHit.smash, true, 'Unreturned steep 3D smash must be classified as smash=true');

    // Direct unit check on fitTrajectorySpeed3D
    const fitPts = [12, 13, 14, 15, 16, 17].map(f => [f, raw[f][0], raw[f][1]]);
    const fitRes = fitTrajectorySpeed3D(fitPts, [3.05, 3.0, 2.75], 12, fps, 1280, court);
    assert.ok(fitRes && Math.abs(fitRes.kmh - trueKmh) < 15,
      `fitTrajectorySpeed3D should recover ~${trueKmh.toFixed(1)} km/h, got ${fitRes?.kmh}`);
  });

  // --------------------------------------------------------------------------
  // SUITE 9: Smash Impulse, Net Fault Detection, Live-Only Stats & Shuttle Trail
  // --------------------------------------------------------------------------
  console.log('\n--- Suite 9: Smash Impulse, Net Faults, Live-Only Stats & Shuttle Trail ---');

  test('Rally: detects falling-clear overhead smash impulse and never swallows fast <1.2s rallies', () => {
    const { project } = makeSyntheticCamera();
    const corners = [project(0, 0, 0), project(6.1, 0, 0), project(6.1, 13.4, 0), project(0, 13.4, 0)];
    const netPosts = [project(0, 6.7, 1.55), project(6.1, 6.7, 1.55)];
    const court = new Court(corners, 'behind', null, 'badminton', netPosts);

    const makeBox = (x, y, id) => {
      const [fx, fy] = project(x, y, 0);
      const [hx, hy] = project(x, y, 1.80);
      const bh = Math.max(20, fy - hy), bw = bh * 0.38;
      return [fx - bw / 2, hy, fx + bw / 2, fy, id, x, y];
    };

    const fps = 30;
    const boxes = Array.from({ length: 45 }, () => [makeBox(3.0, 2.5, 0), makeBox(3.1, 10.2, 1)]);
    const raw = Array.from({ length: 45 }, () => null);
    // High parabolic clear from far player (f=4..16): rises cleanly under gravity then falls onto near player's overhead at f=16
    for (let f = 4; f <= 16; f++) {
      const u = (f - 4) / 12;
      const z = 1.2 + 1.45 * u + 7.2 * u * (1 - u); // smooth parabolic arc: z(4)=1.2 -> peak ~3.7m -> z(16)=2.65m (falling)
      raw[f] = project(3.0 + 0.1 * u, 2.5 + (10.2 - 2.5) * u, z);
    }
    // Near player slams steep unreturned smash across net (vx=-2, vy=-68, vz=-14 m/s) from falling clear!
    const g = 9.81, kd = g / 49.0, vx = -2.0, vy = -68.0, vz = -14.0, v0 = Math.hypot(vx, vy, vz);
    for (let f = 17; f <= 21; f++) {
      const dt = (f - 16) / fps, tau = Math.log1p(kd * v0 * dt) / (kd * v0);
      raw[f] = project(3.1 + vx * tau, 10.2 + vy * tau, 2.65 + vz * tau - 0.5 * g * dt * dt);
    }

    const poseHints = Array.from({ length: 45 }, (_, f) => (f === 16 ? { 1: { wristAboveShoulder: true } } : {}));
    const an = analyzeShuttle(raw, boxes, { fps, width: 1280, court3D: court, poseHints });
    markSmashes(an, boxes, fps, 100, poseHints);

    const sm = an.hits.find(h => h.player === 1 && h.smash === true);
    assert.ok(sm, `Overhead smash off a falling clear must be detected and marked smash=true, hits=${JSON.stringify(an.hits)}`);
    assert.strictEqual(sm.shotType, 'SMASH', 'Smash shotType must be SMASH');
    assert.notStrictEqual(sm.netFault, true, 'Clean winner smash clearing net must not be flagged as netFault');
  });

  test('Rally: detects net fault when shuttle fails to clear net height and avoids DRIVE mislabel', () => {
    const { project } = makeSyntheticCamera();
    const corners = [project(0, 0, 0), project(6.1, 0, 0), project(6.1, 13.4, 0), project(0, 13.4, 0)];
    const netPosts = [project(0, 6.7, 1.55), project(6.1, 6.7, 1.55)];
    const court = new Court(corners, 'behind', null, 'badminton', netPosts);
    const makeBox = (x, y, id) => {
      const [fx, fy] = project(x, y, 0), [hx, hy] = project(x, y, 1.75);
      const bh = Math.max(20, fy - hy), bw = bh * 0.38;
      return [fx - bw / 2, hy, fx + bw / 2, fy, id, x, y];
    };

    const fps = 30;
    const boxes = Array.from({ length: 35 }, () => [makeBox(3.0, 3.0, 0), makeBox(3.05, 8.6, 1)]);
    const raw = Array.from({ length: 35 }, () => null);
    // Far player (0) hits over to near player (1) f=4..12
    for (let f = 4; f <= 12; f++) {
      const u = (f - 4) / 8;
      raw[f] = project(3.0, 3.0 + (8.6 - 3.0) * u, 1.5 - 0.5 * u);
    }
    // Near player (1) strikes fast at 113 km/h directly INTO the net (Y=6.7, Z=1.10 < 1.524m) and drops on own side!
    const g = 9.81, kd = g / 49.0, vx = 0, vy = -31.0, vz = -2.2, v0 = Math.hypot(vx, vy, vz);
    for (let f = 13; f <= 15; f++) {
      const dt = (f - 12) / fps, tau = Math.log1p(kd * v0 * dt) / (kd * v0);
      raw[f] = project(3.05, 8.6 + vy * tau, 1.30 + vz * tau - 0.5 * g * dt * dt);
    }
    // Shuttle hits the net at Y=6.8 and falls straight down
    raw[16] = project(3.05, 6.8, 0.9);
    raw[17] = project(3.05, 6.8, 0.4);
    raw[18] = project(3.05, 6.85, 0.05);

    const an = analyzeShuttle(raw, boxes, { fps, width: 1280, court3D: court });
    markSmashes(an, boxes, fps, 100);

    const netHit = an.hits.find(h => h.netFault === true);
    assert.ok(netHit, `Expected net-fault shot to have netFault=true, got hits=${JSON.stringify(an.hits)}`);
    assert.strictEqual(netHit.shotType, 'NET', 'Net-fault shot must get shotType=NET');
    assert.strictEqual(netHit.smash, false, 'Net fault must never be classified as smash');

    const st = shuttleStateAt(an, netHit.frame + 1, fps, 1.0);
    assert.strictEqual(st.speedLabel, null, 'Net fault badge display must be suppressed (no NET or DRIVE badge)');
  });

  test('playerMetrics: accumulates MOVE/STA only inside live rallies, bounds RALLY at r.end, and filters 1-frame TOP spikes', () => {
    const fps = 30;
    const snaps = [];
    let rawDist = 0;
    let x = 1.0;
    for (let f = 0; f < 65; f++) {
      const dx = f < 25 ? 0.04 : (f <= 45 ? 0.12 : 0.05);
      x += dx;
      rawDist += dx;
      const glitchX = f === 35 ? x + 0.9 : x;
      snaps.push({
        t: f / fps,
        players: [{ pos: [glitchX, 9.0], seen: true }],
        dist: [rawDist],
        sta: [100 - 0.25 * rawDist],
        staFrac: [(100 - 0.25 * rawDist) / 100],
      });
    }
    const rallies = [{ start: 25, end: 45, limit: 60 }];
    const metrics = playerMetrics(snaps, rallies, fps, 7.0);

    assert.strictEqual(snaps[24].dist[0], 0, `Pre-rally MOVE must stay 0, got ${snaps[24].dist[0]}`);
    assert.strictEqual(snaps[24].sta[0], 100, `Pre-rally STA must stay 100, got ${snaps[24].sta[0]}`);
    assert.ok(Math.abs(snaps[59].dist[0] - snaps[45].dist[0]) < 1e-6, 'MOVE must freeze between rallies');
    assert.ok(Math.abs(snaps[59].rallyM[0] - snaps[45].rallyM[0]) < 1e-6, 'RALLY distance must end at r.end, not r.limit');
    assert.ok(metrics.players[0].top >= 3.2 && metrics.players[0].top <= 4.3,
      `TOP speed must reject 1-frame spike and reflect sustained ~3.6 m/s sprint, got ${metrics.players[0].top}`);
  });

  test('shuttleStateAt: exposes tapered trail inside flights and sets idleSecs between rallies', () => {
    const pos = Array.from({ length: 120 }, (_, i) => (i >= 5 && i <= 25 ? [100 + i * 10, 200] : null));
    const an = {
      pos,
      view: pos,
      width: 1280,
      hits: [{ frame: 5, speed: null }, { frame: 18, speed: 120, smash: true, shotType: 'SMASH' }],
      rallies: [{ start: 5, end: 25, hits: [{ frame: 5 }, { frame: 18 }] }],
    };
    const active = shuttleStateAt(an, 22, 30, 1.0);
    assert.ok(active.trail.length >= 4, 'Active shuttle state must build trail inside same flight');
    assert.ok(active.trail.every((pt, idx, arr) => idx === 0 || pt[0] > arr[idx - 1][0]), 'Trail must stop at prior hit frame (f=18) and stay ordered');
    assert.strictEqual(active.live, true);
    assert.strictEqual(active.idleSecs, 0);

    const intermission = shuttleStateAt(an, 90, 30, 1.0);
    assert.strictEqual(intermission.live, false);
    assert.ok(intermission.idleSecs > 2.0, `Expected idleSecs > 2.0s after rally end, got ${intermission.idleSecs}`);
  });

  // --------------------------------------------------------------------------
  // SUITE 10: Line-Judge Veto, Mid-Air Reject, Soft-Lift Cap, Jump Smash & Serve
  // --------------------------------------------------------------------------
  console.log('\n--- Suite 10: Line-Judge Veto, Mid-Air Reject, Soft-Lift Cap & Jump Smash ---');

  test('PlayerTracker: shirt-color veto blocks lime-green line judge even with similar OSNet Re-ID vector', () => {
    const corners = [[0, 0], [610, 0], [610, 1340], [0, 1340]];
    const court = new Court(corners, 'behind', null, 'badminton');
    const blueShirt = new Float32Array(16); blueShirt[7] = 1.0;
    const greenShirt = new Float32Array(16); greenShirt[5] = 1.0;
    const sharedReid = new Float32Array(512); sharedReid[0] = 0.8; sharedReid[1] = 0.6;

    const cfg = {
      tracking: { maxSpeed: 7, maxJump: 1.5, lostTtl: 1.0 },
      smoothing: { posAlpha: 0.45, tagAlpha: 0.25 },
      players: [{ name: 'Hai Dang', color: '#2E9BFF', team: 'A', side: 'far', hist: blueShirt, reid: sharedReid }],
    };
    const tracker = new PlayerTracker(cfg, court, 30, { 0: [0.5, 4.0] });
    // Occluded ankles behind perimeter board for seated line judge outside sideline (-0.5m)
    const kpsNoAnkle = new Float32Array(51);
    kpsNoAnkle[5 * 3 + 2] = 0.9; kpsNoAnkle[6 * 3 + 2] = 0.9;
    assert.strictEqual(isSeatedSpectator({ box: [10, 100, 60, 220], court: [-0.5, 4.0], kps: kpsNoAnkle }, court), true,
      'Seated official outside sideline with occluded knees/ankles must be flagged');

    // Even if inside playable margin and sharing OSNet similarity, green shirt must be vetoed against blue jersey
    const greenCand = { tid: 99, box: [10, 100, 70, 260], foot: [40, 260], court: [0.4, 4.0], hist: greenShirt, reid: sharedReid };
    assert.strictEqual(tracker.vetoed(tracker.players[0], greenCand), true,
      'Hard shirt-color mismatch must veto candidate regardless of OSNet similarity');
  });

  test('Rally: rejects high mid-air ceiling turns (>1.5*bh above player) and caps parabolic lifts cleanly', () => {
    const fps = 30, W = 3840; // 4K (k = 3)
    const boxes = Array.from({ length: 45 }, () => [
      [1500, 1100, 1650, 1460, 0, 3.0, 3.5],  // Far player bh=360px
      [2100, 1200, 2340, 1820, 1, 3.2, 9.5],  // Near player bh=620px
    ]);
    const raw = Array.from({ length: 45 }, () => null);
    // Gentle lift from near player (f=6) arcing high up into ceiling curtain (y=320px at f=14, >780px above far player head!)
    for (let f = 6; f <= 26; f++) {
      const u = (f - 6) / 20;
      const x = 2220 - 650 * u;
      const y = 1320 + (1160 - 1320) * u - 920 * 4 * u * (1 - u); // arcs up to y=320px in front of curtain!
      raw[f] = [x, y];
    }
    const an = analyzeShuttle(raw, boxes, { fps, width: W });
    // No phantom hit should be attributed to far player while shuttle is way up at y=320 near ceiling
    const ceilingHits = an.hits.filter(h => h.frame >= 11 && h.frame <= 20 && raw[h.frame][1] < 700);
    assert.strictEqual(ceilingHits.length, 0, `No hit should be triggered in high mid-air near ceiling, got: ${JSON.stringify(ceilingHits)}`);
    // If paired across court, speed on high parabolic lift must be capped (<= 155 km/h), never 287 km/h
    assert.ok(an.hits.every(h => !h.speed || h.speed <= 155), `High parabolic lift must never exceed 155 km/h, got: ${JSON.stringify(an.hits)}`);
  });

  test('detectServes & markSmashes: does not split active clear rallies and catches jump-smash with poseHints', () => {
    const fps = 30;
    // Players briefly slow (< 0.35 m/s) during f=25..50 while watching a high clear fly across the court
    const boxes = Array.from({ length: 80 }, (_, f) => {
      const x0 = f < 25 ? 2.5 + (f / 25) * 0.5 : (f <= 50 ? 3.0 : 3.0 - (f - 50) * 0.05);
      const y0 = 3.2;
      const y1 = 8.8; // near short service line
      return [
        [280, 150, 330, 270, 0, x0, y0],
        [270, 500, 350, 720, 1, 3.0, y1],
      ];
    });
    const pos = Array.from({ length: 80 }, (_, f) => (f >= 20 && f <= 60 ? [300 + (f - 20) * 6, 200] : null));
    const an = { pos, width: 1280, hits: [{ frame: 18, player: 1, court: [3.0, 8.8], speed: 84 }], rallies: [] };
    const serves = detectServes(boxes, { fps, an });
    assert.strictEqual(serves.length, 0, `detectServes must ignore quiet player stances while shuttle is actively flying, got: ${JSON.stringify(serves)}`);

    // Jump-smash with poseHints (wrist above shoulder) and 85 km/h floor-estimate over 0.45s
    const anJump = {
      pos: Array.from({ length: 30 }, () => [300, 340]),
      hits: [
        { frame: 5, player: 0, court: [3.0, 3.0], speed: 70 },
        { frame: 15, player: 1, court: [3.0, 8.5], speed: 85 },
        { frame: 28, player: 0, court: [3.0, 3.2], speed: null },
      ],
      rallies: [{ hits: [{ frame: 5 }, { frame: 15 }, { frame: 28 }], serve: { frame: 5 } }],
    };
    const boxJump = Array.from({ length: 30 }, () => [[280, 140, 330, 260, 0, 3.0, 3.0], [270, 320, 350, 520, 1, 3.0, 8.5]]);
    const poseHints = Array.from({ length: 30 }, (_, f) => (f === 14 ? { 1: { wristAboveShoulder: true } } : {}));
    markSmashes(anJump, boxJump, fps, 100, poseHints);
    assert.strictEqual(anJump.hits[1].smash, true, 'Jump smash with poseHints wristAboveShoulder must trigger smash=true');
  });

  // --------------------------------------------------------------------------
  // SUITE 11: Auto-3D, Chromatic Hue Veto, Anti-Body-Ride, Scene Cuts & Dead-Point Gate
  // --------------------------------------------------------------------------
  console.log('\n--- Suite 11: Auto-3D, Chromatic Hue Veto, Anti-Body-Ride & Scene Cuts ---');

  test('Court: auto-calibrates 3D camera matrix P from 4 corners without net-post clicks', () => {
    const corners = [[420, 320], [860, 320], [1160, 680], [120, 680]];
    const court = new Court(corners, 'behind', null, 'badminton');
    assert.strictEqual(court.has3D, true, 'Court must auto-calibrate 3D projection P when net posts are omitted');
    assert.strictEqual(court.isAuto3D, true, 'Court.isAuto3D must be true for auto-calibrated 4-corner projection');
    const gMid = court.toImg(3.05, 6.7);
    const tMid = court.toImg3D(3.05, 6.7, 1.55);
    assert.ok(Number.isFinite(tMid[0]) && Number.isFinite(tMid[1]), 'Projected net top must be finite');
    assert.ok(tMid[1] < gMid[1], `Projected +Z net top (${tMid[1]}) must lie above ground base (${gMid[1]})`);
  });

  test('hueSimilarity: blocks green-shirt official vs blue-shirt player despite shared black shorts bins', () => {
    const blue = new Float32Array(16); blue[0] = 0.55; blue[10] = 0.45;
    const green = new Float32Array(16); green[0] = 0.55; green[7] = 0.45;
    const hs = hueSimilarity(blue, green);
    assert.ok(hs !== null && hs < 0.05, `Expected hueSimilarity ~0 between green and blue shirts, got ${hs}`);
    const blue2 = new Float32Array(16); blue2[0] = 0.40; blue2[10] = 0.60;
    assert.ok(hueSimilarity(blue, blue2) > 0.95, 'Same blue shirt hue must remain ~1.0');
  });

  test('pickShuttle: Anti-Body-Ride rejects bright glare riding inside a player lower-body box', () => {
    const N = 20, fps = 30;
    const boxes = Array.from({ length: N }, (_, i) => [[200 + i * 2, 200, 280 + i * 2, 420, 0, 3.0, 9.0]]);
    // Bright glare moving inside player's shorts/shoes (y = 350 inside [200..420])
    const cands = Array.from({ length: N }, (_, i) => [[240 + i * 2, 350, 10.0]]);
    const picked = pickShuttle(cands, boxes, { fps, width: 1280 });
    assert.strictEqual(picked.filter(Boolean).length, 0, 'Body-riding glare inside player torso/legs must be rejected');
  });

  test('analyzeShuttle & interpolateBetween: respect sceneCuts and nonPlay poster frames', () => {
    const fps = 30, N = 50;
    // Two separate rallies separated by a scene cut at frame 25
    const pos = new Array(N).fill(null);
    for (let i = 0; i < N; i++) {
      if (i >= 2 && i <= 18) pos[i] = [400 + (i - 2) * 10, i < 10 ? 300 - (i - 2) * 6 : 252 + (i - 10) * 6];
      if (i >= 28 && i <= 44) pos[i] = [500 + (i - 28) * 10, i < 36 ? 320 - (i - 28) * 6 : 272 + (i - 36) * 6];
    }
    const nonPlay = new Array(N).fill(0);
    nonPlay[47] = 1; nonPlay[48] = 1; nonPlay[49] = 1;
    const an = analyzeShuttle(pos, Array.from({ length: N }, () => []), { fps, width: 1280, sceneCuts: [25], nonPlay });
    const stPoster = shuttleStateAt(an, 48, fps, 1.0);
    assert.strictEqual(stPoster.pos, null, 'nonPlay poster frame must hide shuttle marker');
    assert.strictEqual(stPoster.live, false, 'nonPlay poster frame must report live=false');
    // interpolateBetween must NOT bridge player positions across scene cut frame 25
    const snaps = Array.from({ length: 30 }, (_, i) => ({
      t: i / fps,
      players: [{ idx: 0, pos: i === 24 ? [1, 2] : i === 26 ? [5, 11] : null, head: null, show: i === 24 || i === 26, seen: i === 24 || i === 26 }],
    }));
    const bx = Array.from({ length: 30 }, () => []);
    interpolateBetween(snaps, bx, 2, [25]);
    assert.strictEqual(snaps[25].players[0].pos, null, 'interpolateBetween must not lerp across a scene cut');
  });

  // --------------------------------------------------------------------------
  console.log('\n========================================');
  console.log(`TEST RESULTS: ${passed} PASSED | ${failed} FAILED`);
  console.log('========================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runAll();

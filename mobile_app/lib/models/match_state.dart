import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

enum MatchMode { doubles, singles }
enum BroadcastLayout { landscape16x9, portrait9x16 }
enum HudStyle { auto, tiktokBar, bwf }
enum BroadcastScene { live, intro, lineup, lowerThird }
enum StreamPlatform { tiktok, youtube, facebook, custom }

class ShirtPreset {
  final String name;
  final Color color;
  const ShirtPreset(this.name, this.color);
}

const List<ShirtPreset> kShirtPresets = [
  ShirtPreset('Xanh Dương', Color(0xFF0EA5E9)),
  ShirtPreset('Đỏ', Color(0xFFEF4444)),
  ShirtPreset('Vàng', Color(0xFFEAB308)),
  ShirtPreset('Xanh Lá', Color(0xFF22C55E)),
  ShirtPreset('Trắng', Color(0xFFF8FAFC)),
  ShirtPreset('Đen', Color(0xFF1E293B)),
  ShirtPreset('Cam', Color(0xFFF97316)),
  ShirtPreset('Tím', Color(0xFFA855F7)),
  ShirtPreset('Hồng', Color(0xFFEC4899)),
];

class TeamData {
  String id;
  List<String> players;
  String club;
  Color shirtColor;
  int score;
  int sets;
  bool isNearCourt;
  bool serving;

  TeamData({
    required this.id,
    required this.players,
    required this.club,
    required this.shirtColor,
    this.score = 0,
    this.sets = 0,
    required this.isNearCourt,
    required this.serving,
  });

  TeamData copy() => TeamData(
        id: id,
        players: List<String>.from(players),
        club: club,
        shirtColor: shirtColor,
        score: score,
        sets: sets,
        isNearCourt: isNearCourt,
        serving: serving,
      );

  String displayName(MatchMode mode) {
    final p1 = players.isNotEmpty ? players[0].trim() : '';
    final p2 = players.length > 1 ? players[1].trim() : '';
    if (mode == MatchMode.singles || p2.isEmpty) {
      return (p1.isNotEmpty ? p1 : 'VĐV $id').toUpperCase();
    }
    return '${p1.toUpperCase()} / ${p2.toUpperCase()}';
  }
}

class HighlightMarker {
  final String id;
  final DateTime timestamp;
  final String elapsedLabel;
  final String scoreSnap;
  final String reason; // 'score' | 'audio' | 'manual'
  final String label;

  HighlightMarker({
    required this.id,
    required this.timestamp,
    required this.elapsedLabel,
    required this.scoreSnap,
    required this.reason,
    required this.label,
  });
}

class _UndoSnapshot {
  final List<TeamData> teams;
  final List<List<int>> setHistory;
  _UndoSnapshot(this.teams, this.setHistory);
}

class MatchStateController extends ChangeNotifier {
  MatchMode mode = MatchMode.doubles;
  BroadcastLayout layout = BroadcastLayout.portrait9x16;
  HudStyle hudStyle = HudStyle.auto;
  BroadcastScene activeScene = BroadcastScene.live;
  bool scoreboardVisible = true;
  bool showTikTokGuide = true;
  bool cleanCameraMode = false;

  // Tournament & Lower-third metadata
  String tournamentName = 'GIẢI CẦU LÔNG MỞ RỘNG 2026';
  String tournamentStage = 'CHUNG KẾT ĐÔI NAM';
  String courtLabel = 'SÂN SỐ 1';
  String sponsorName = 'SPORTS HUD AI LIVE';
  String lowerThirdTitle = 'PHA ĐẬP CẦU CHÁY SÂN';
  String lowerThirdSubtitle = 'Phát trực tiếp 1080p 60fps · Sports HUD AI';

  // Rules
  int targetPoints = 21;
  int maxPoints = 30;
  int bestOf = 3;

  // Stream config
  StreamPlatform platform = StreamPlatform.tiktok;
  String rtmpUrl = 'rtmps://push.tiktokv.com/live/';
  String streamKey = '';
  int videoBitrateKbps = 4500;
  int targetFps = 60;
  bool use1080p = true;

  // Replay state
  bool replayActive = false;
  double replaySpeed = 0.6;
  String replayLabel = 'PHA CẦU ĐÁNG CHÚ Ý';

  // FX Banner
  String? fxLabel;
  String? fxTeamName;
  Color fxColor = const Color(0xFFF59E0B);

  final DateTime matchStart = DateTime.now();
  List<TeamData> teams = [
    TeamData(
      id: 'A',
      players: ['Nguyễn An', 'Trần Bình'],
      club: 'CLB HÀ NỘI',
      shirtColor: const Color(0xFF0EA5E9),
      isNearCourt: true,
      serving: true,
    ),
    TeamData(
      id: 'B',
      players: ['Lê Cường', 'Phạm Dũng'],
      club: 'CLB TP.HCM',
      shirtColor: const Color(0xFFEF4444),
      isNearCourt: false,
      serving: false,
    ),
  ];

  List<List<int>> setHistory = [];
  List<HighlightMarker> highlights = [];
  final List<_UndoSnapshot> _undoStack = [];

  HudStyle get effectiveHudStyle {
    if (hudStyle != HudStyle.auto) return hudStyle;
    return layout == BroadcastLayout.portrait9x16
        ? HudStyle.tiktokBar
        : HudStyle.bwf;
  }

  String get elapsedFormatted {
    final diff = DateTime.now().difference(matchStart);
    final m = diff.inMinutes.toString().padLeft(2, '0');
    final s = (diff.inSeconds % 60).toString().padLeft(2, '0');
    return '$m:$s';
  }

  String? detectPointStatus() {
    final setsToWin = (bestOf / 2).ceil();
    for (int i = 0; i < 2; i++) {
      final my = teams[i].score;
      final opp = teams[1 - i].score;
      final oneAway = (my >= targetPoints - 1 && my - opp >= 1) ||
          (my == maxPoints - 1 && opp == maxPoints - 1);
      if (oneAway) {
        return (teams[i].sets + 1 >= setsToWin) ? 'MATCH POINT' : 'SET POINT';
      }
    }
    return null;
  }

  bool _isSetWon(int myScore, int oppScore) {
    if (myScore >= maxPoints) return true;
    if (myScore >= targetPoints && myScore - oppScore >= 2) return true;
    return false;
  }

  void _pushUndo() {
    _undoStack.add(_UndoSnapshot(
      teams.map((t) => t.copy()).toList(),
      setHistory.map((pair) => List<int>.from(pair)).toList(),
    ));
    if (_undoStack.length > 30) _undoStack.removeAt(0);
  }

  void addPoint(int teamIdx) {
    if (teamIdx != 0 && teamIdx != 1) return;
    _pushUndo();
    final oppIdx = 1 - teamIdx;
    teams[teamIdx].score += 1;
    teams[teamIdx].serving = true;
    teams[oppIdx].serving = false;

    final scoreSnap = '${teams[0].score} - ${teams[1].score}';
    highlights.insert(
      0,
      HighlightMarker(
        id: 'hl_${DateTime.now().millisecondsSinceEpoch}',
        timestamp: DateTime.now(),
        elapsedLabel: elapsedFormatted,
        scoreSnap: scoreSnap,
        reason: 'score',
        label: 'Điểm $scoreSnap · ${teams[teamIdx].displayName(mode)}',
      ),
    );
    if (highlights.length > 15) highlights.removeLast();

    final setsToWin = (bestOf / 2).ceil();
    if (_isSetWon(teams[teamIdx].score, teams[oppIdx].score)) {
      setHistory.add([teams[0].score, teams[1].score]);
      teams[teamIdx].sets += 1;
      final matchWon = teams[teamIdx].sets >= setsToWin;
      fxLabel = matchWon ? 'CHIẾN THẮNG CHUNG CUỘC!' : 'THẮNG SET ${setHistory.length}!';
      fxTeamName = teams[teamIdx].displayName(mode);
      fxColor = teams[teamIdx].shirtColor;

      if (!matchWon) {
        teams[0].score = 0;
        teams[1].score = 0;
        final tmp = teams[0].isNearCourt;
        teams[0].isNearCourt = teams[1].isNearCourt;
        teams[1].isNearCourt = tmp;
      }
    } else {
      final status = detectPointStatus();
      if (status != null) {
        fxLabel = status;
        fxTeamName = teams[teamIdx].displayName(mode);
        fxColor = const Color(0xFFF59E0B);
      } else {
        fxLabel = null;
      }
    }
    notifyListeners();
  }

  void subtractPoint(int teamIdx) {
    if (teamIdx != 0 && teamIdx != 1) return;
    if (teams[teamIdx].score <= 0) return;
    _pushUndo();
    teams[teamIdx].score -= 1;
    fxLabel = null;
    notifyListeners();
  }

  void undoPoint() {
    if (_undoStack.isEmpty) return;
    final snap = _undoStack.removeLast();
    teams = snap.teams;
    setHistory = snap.setHistory;
    fxLabel = null;
    notifyListeners();
  }

  void swapCourtSides() {
    final tmp = teams[0].isNearCourt;
    teams[0].isNearCourt = teams[1].isNearCourt;
    teams[1].isNearCourt = tmp;
    notifyListeners();
  }

  void toggleServer() {
    teams[0].serving = !teams[0].serving;
    teams[1].serving = !teams[0].serving;
    notifyListeners();
  }

  void addManualHighlight({String reason = 'manual', String? customLabel}) {
    final scoreSnap = '${teams[0].score} - ${teams[1].score}';
    highlights.insert(
      0,
      HighlightMarker(
        id: 'hl_${DateTime.now().millisecondsSinceEpoch}',
        timestamp: DateTime.now(),
        elapsedLabel: elapsedFormatted,
        scoreSnap: scoreSnap,
        reason: reason,
        label: customLabel ??
            (reason == 'audio'
                ? 'Tiếng đập cầu / Hò reo lớn ($scoreSnap)'
                : 'Pha cầu đáng chú ý ($scoreSnap)'),
      ),
    );
    if (highlights.length > 15) highlights.removeLast();
    notifyListeners();
  }

  void resetMatch() {
    teams[0].score = 0;
    teams[1].score = 0;
    teams[0].sets = 0;
    teams[1].sets = 0;
    teams[0].serving = true;
    teams[1].serving = false;
    setHistory.clear();
    highlights.clear();
    _undoStack.clear();
    fxLabel = null;
    replayActive = false;
    notifyListeners();
  }

  void setLayout(BroadcastLayout next) {
    layout = next;
    notifyListeners();
  }

  void setHudStyle(HudStyle next) {
    hudStyle = next;
    notifyListeners();
  }

  void setScene(BroadcastScene next) {
    activeScene = next;
    notifyListeners();
  }

  void toggleScoreboard() {
    scoreboardVisible = !scoreboardVisible;
    notifyListeners();
  }

  void toggleTikTokGuide() {
    showTikTokGuide = !showTikTokGuide;
    notifyListeners();
  }

  void toggleCleanCameraMode() {
    cleanCameraMode = !cleanCameraMode;
    notifyListeners();
  }

  void setReplayState(bool active, {String? label, double? speed}) {
    replayActive = active;
    if (label != null) replayLabel = label;
    if (speed != null) replaySpeed = speed;
    notifyListeners();
  }

  void setPlatform(StreamPlatform p) {
    platform = p;
    switch (p) {
      case StreamPlatform.tiktok:
        rtmpUrl = 'rtmps://push.tiktokv.com/live/';
        layout = BroadcastLayout.portrait9x16;
        break;
      case StreamPlatform.youtube:
        rtmpUrl = 'rtmps://a.rtmps.youtube.com/live2/';
        layout = BroadcastLayout.landscape16x9;
        break;
      case StreamPlatform.facebook:
        rtmpUrl = 'rtmps://live-api-s.facebook.com:443/rtmp/';
        break;
      case StreamPlatform.custom:
        break;
    }
    notifyListeners();
  }

  void notify() => notifyListeners();
}

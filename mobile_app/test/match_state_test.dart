import 'package:flutter_test/flutter_test.dart';
import 'package:sports_hud_live/models/match_state.dart';

void main() {
  group('MatchStateController BWF Scoring & TikTok HUD', () {
    test('defaults to TikTok 9:16 portrait with ultra-slim horizontal bar', () {
      final ctrl = MatchStateController();
      expect(ctrl.layout, BroadcastLayout.portrait9x16);
      expect(ctrl.effectiveHudStyle, HudStyle.tiktokBar);
    });

    test('21-point BWF set win increments sets and swaps court sides', () {
      final ctrl = MatchStateController();
      final initialNear = ctrl.teams[0].isNearCourt;
      for (int i = 0; i < 20; i++) {
        ctrl.addPoint(0);
      }
      expect(ctrl.detectPointStatus(), 'SET POINT');
      ctrl.addPoint(0); // 21-0 wins set 1
      expect(ctrl.teams[0].sets, 1);
      expect(ctrl.teams[0].score, 0);
      expect(ctrl.teams[1].score, 0);
      expect(ctrl.teams[0].isNearCourt, !initialNear);
      expect(ctrl.setHistory.length, 1);
    });

    test('undoPoint restores previous score snapshot cleanly', () {
      final ctrl = MatchStateController();
      ctrl.addPoint(0);
      ctrl.addPoint(1);
      expect(ctrl.teams[0].score, 1);
      expect(ctrl.teams[1].score, 1);
      ctrl.undoPoint();
      expect(ctrl.teams[0].score, 1);
      expect(ctrl.teams[1].score, 0);
    });
  });
}

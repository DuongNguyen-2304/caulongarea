import 'package:flutter/material.dart';
import '../models/match_state.dart';

/// Broadcast-grade HUD rendered directly over the live camera/video feed.
/// - 9:16 TikTok Default: Ultra-slim horizontal bar (~68dp) placed cleanly
///   below TikTok's top UI bar (top: 112dp) with zero court obstruction.
/// - 16:9 Landscape Default: Compact BWF 2-row scorebug tucked top-left.
class BroadcastHudOverlay extends StatelessWidget {
  final MatchStateController state;
  final bool showGuideOverlay;

  const BroadcastHudOverlay({
    super.key,
    required this.state,
    this.showGuideOverlay = false,
  });

  @override
  Widget build(BuildContext context) {
    final isPortrait = state.layout == BroadcastLayout.portrait9x16;
    final useBar = state.effectiveHudStyle == HudStyle.tiktokBar;
    final topOffset = isPortrait ? 108.0 : 16.0;

    return Stack(
      fit: StackFit.expand,
      children: [
        // Optional preview-only TikTok Safe Zone visual guide
        if (showGuideOverlay && isPortrait && !state.cleanCameraMode)
          const _TikTokSafeZoneGuide(),

        // Top-right LIVE pill (only on 16:9 BWF mode)
        if (!isPortrait && !useBar && !state.replayActive)
          Positioned(
            top: 16,
            right: 16,
            child: _LivePill(
              stage: state.tournamentStage,
              clock: state.elapsedFormatted,
            ),
          ),

        // Scoreboard (Ultra-slim Horizontal Bar OR Compact BWF 2-Row)
        if (state.scoreboardVisible)
          Positioned(
            top: topOffset,
            left: isPortrait ? 12 : 16,
            right: isPortrait ? 12 : (useBar ? 16 : null),
            child: useBar
                ? _HorizontalScorebar(state: state)
                : _CompactBwfScorebug(
                    state: state,
                    isPortrait: isPortrait,
                  ),
          ),

        // Replay Bug (0.6x)
        if (state.replayActive)
          Positioned(
            top: isPortrait ? null : 16,
            bottom: isPortrait ? 220 : null,
            right: 16,
            left: isPortrait ? 16 : null,
            child: _ReplayBug(
              speed: state.replaySpeed,
              label: state.replayLabel,
            ),
          ),

        // Lower-Third Chyron
        if (state.activeScene == BroadcastScene.lowerThird)
          Positioned(
            left: 14,
            right: isPortrait ? 14 : null,
            bottom: isPortrait ? 216 : 20,
            child: _LowerThird(
              title: state.lowerThirdTitle,
              subtitle: state.lowerThirdSubtitle,
            ),
          ),

        // FX Banner (Match Point / Set Point / Set Won)
        if (state.fxLabel != null && state.activeScene == BroadcastScene.live)
          Positioned(
            left: 20,
            right: 20,
            bottom: isPortrait ? 224 : 24,
            child: Center(
              child: _FxBanner(
                label: state.fxLabel!,
                teamName: state.fxTeamName ?? '',
                accent: state.fxColor,
              ),
            ),
          ),

        // Intro Slate
        if (state.activeScene == BroadcastScene.intro)
          _IntroSlate(state: state),

        // Lineup Slate
        if (state.activeScene == BroadcastScene.lineup)
          _LineupSlate(state: state),
      ],
    );
  }
}

class _LivePill extends StatelessWidget {
  final String stage;
  final String clock;
  const _LivePill({required this.stage, required this.clock});

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 30,
      padding: const EdgeInsets.only(left: 5, right: 10),
      decoration: BoxDecoration(
        color: const Color(0xE00B0D12),
        borderRadius: BorderRadius.circular(7),
        border: Border.all(color: Colors.white12),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
            decoration: BoxDecoration(
              color: const Color(0xFFE11D48),
              borderRadius: BorderRadius.circular(4),
            ),
            child: const Text(
              'LIVE',
              style: TextStyle(
                fontSize: 10,
                fontWeight: FontWeight.w800,
                letterSpacing: 0.8,
                color: Colors.white,
              ),
            ),
          ),
          const SizedBox(width: 8),
          Text(
            stage.toUpperCase(),
            style: const TextStyle(
              fontSize: 10.5,
              fontWeight: FontWeight.w700,
              color: Colors.white,
            ),
          ),
          const SizedBox(width: 8),
          Text(
            clock,
            style: const TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w700,
              color: Color(0xFFCBD5E1),
              fontFeatures: [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
    );
  }
}

class _HorizontalScorebar extends StatelessWidget {
  final MatchStateController state;
  const _HorizontalScorebar({required this.state});

  @override
  Widget build(BuildContext context) {
    final t0 = state.teams[0];
    final t1 = state.teams[1];
    final status = state.detectPointStatus();

    return Container(
      decoration: BoxDecoration(
        color: const Color(0xEE0D1016),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: Colors.white12),
        boxShadow: const [
          BoxShadow(color: Colors.black54, blurRadius: 18, offset: Offset(0, 6)),
        ],
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          // Top micro-strip (22dp)
          Container(
            height: 22,
            padding: const EdgeInsets.symmetric(horizontal: 8),
            color: Colors.white.withOpacity(0.05),
            child: Row(
              children: [
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                  decoration: BoxDecoration(
                    color: const Color(0xFFE11D48),
                    borderRadius: BorderRadius.circular(3),
                  ),
                  child: const Text(
                    'LIVE',
                    style: TextStyle(
                      fontSize: 8.5,
                      fontWeight: FontWeight.w800,
                      color: Colors.white,
                    ),
                  ),
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    state.tournamentStage.toUpperCase(),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 9.5,
                      fontWeight: FontWeight.w700,
                      color: Color(0xFFCBD5E1),
                    ),
                  ),
                ),
                if (status != null) ...[
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                    decoration: BoxDecoration(
                      color: const Color(0xFFF59E0B),
                      borderRadius: BorderRadius.circular(3),
                    ),
                    child: Text(
                      status,
                      style: const TextStyle(
                        fontSize: 8.5,
                        fontWeight: FontWeight.w900,
                        color: Color(0xFF090B0E),
                      ),
                    ),
                  ),
                  const SizedBox(width: 6),
                ],
                Text(
                  state.elapsedFormatted,
                  style: const TextStyle(
                    fontSize: 10.5,
                    fontWeight: FontWeight.w700,
                    color: Color(0xFF8B95A5),
                    fontFeatures: [FontFeature.tabularFigures()],
                  ),
                ),
              ],
            ),
          ),

          // Main 46dp single-row score dock
          IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                // Team A (Left)
                Expanded(
                  child: _ScorebarTeamSide(
                    team: t0,
                    mode: state.mode,
                    alignRight: false,
                  ),
                ),

                // Center Score Cluster
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                  color: Colors.white.withOpacity(0.06),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        '${t0.sets}',
                        style: const TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w700,
                          color: Color(0xFF8B95A5),
                        ),
                      ),
                      const SizedBox(width: 5),
                      Text(
                        '${t0.score}',
                        style: const TextStyle(
                          fontSize: 24,
                          fontWeight: FontWeight.w900,
                          color: Colors.white,
                          fontFeatures: [FontFeature.tabularFigures()],
                        ),
                      ),
                      const Padding(
                        padding: EdgeInsets.symmetric(horizontal: 4),
                        child: Text(
                          '-',
                          style: TextStyle(fontSize: 16, color: Colors.white24),
                        ),
                      ),
                      Text(
                        '${t1.score}',
                        style: const TextStyle(
                          fontSize: 24,
                          fontWeight: FontWeight.w900,
                          color: Colors.white,
                          fontFeatures: [FontFeature.tabularFigures()],
                        ),
                      ),
                      const SizedBox(width: 5),
                      Text(
                        '${t1.sets}',
                        style: const TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w700,
                          color: Color(0xFF8B95A5),
                        ),
                      ),
                    ],
                  ),
                ),

                // Team B (Right)
                Expanded(
                  child: _ScorebarTeamSide(
                    team: t1,
                    mode: state.mode,
                    alignRight: true,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _ScorebarTeamSide extends StatelessWidget {
  final TeamData team;
  final MatchMode mode;
  final bool alignRight;

  const _ScorebarTeamSide({
    required this.team,
    required this.mode,
    required this.alignRight,
  });

  @override
  Widget build(BuildContext context) {
    final p1 = team.players.isNotEmpty ? team.players[0].trim().toUpperCase() : '';
    final p2 = (mode == MatchMode.doubles && team.players.length > 1)
        ? team.players[1].trim().toUpperCase()
        : '';

    final colorBar = Container(width: 4, color: team.shirtColor);
    final serveDot = team.serving
        ? Container(
            width: 7,
            height: 7,
            margin: const EdgeInsets.symmetric(horizontal: 5),
            decoration: const BoxDecoration(
              color: Color(0xFFF59E0B),
              shape: BoxShape.circle,
            ),
          )
        : const SizedBox(width: 4);

    final names = Expanded(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 5),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          crossAxisAlignment:
              alignRight ? CrossAxisAlignment.end : CrossAxisAlignment.start,
          children: [
            Text(
              p1,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(
                fontSize: 11,
                fontWeight: FontWeight.w800,
                height: 1.35,
                color: Colors.white,
              ),
            ),
            if (p2.isNotEmpty)
              Text(
                p2,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w800,
                  height: 1.35,
                  color: Colors.white,
                ),
              ),
          ],
        ),
      ),
    );

    return Container(
      color: team.serving ? Colors.white.withOpacity(0.03) : Colors.transparent,
      child: Row(
        children: alignRight
            ? [serveDot, names, colorBar]
            : [colorBar, names, serveDot],
      ),
    );
  }
}

class _CompactBwfScorebug extends StatelessWidget {
  final MatchStateController state;
  final bool isPortrait;
  const _CompactBwfScorebug({required this.state, required this.isPortrait});

  @override
  Widget build(BuildContext context) {
    return Container(
      width: isPortrait ? null : 316,
      decoration: BoxDecoration(
        color: const Color(0xEE0D1016),
        borderRadius: BorderRadius.circular(9),
        border: Border.all(color: Colors.white12),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            height: 24,
            padding: const EdgeInsets.symmetric(horizontal: 10),
            color: Colors.white.withOpacity(0.05),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Expanded(
                  child: Text(
                    state.tournamentName.toUpperCase(),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 9.5,
                      fontWeight: FontWeight.w700,
                      color: Color(0xFFCBD5E1),
                    ),
                  ),
                ),
                Text(
                  isPortrait ? state.elapsedFormatted : state.courtLabel,
                  style: const TextStyle(
                    fontSize: 9.5,
                    fontWeight: FontWeight.w700,
                    color: Color(0xFF8B95A5),
                  ),
                ),
              ],
            ),
          ),
          _bwfRow(state.teams[0]),
          const Divider(height: 1, color: Colors.white10),
          _bwfRow(state.teams[1]),
        ],
      ),
    );
  }

  Widget _bwfRow(TeamData t) {
    return IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(width: 4, color: t.shirtColor),
          Expanded(
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 6),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          t.displayName(state.mode),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w800,
                            height: 1.4,
                            color: Colors.white,
                          ),
                        ),
                      ),
                      if (t.serving)
                        Container(
                          width: 7,
                          height: 7,
                          margin: const EdgeInsets.only(left: 5),
                          decoration: const BoxDecoration(
                            color: Color(0xFFF59E0B),
                            shape: BoxShape.circle,
                          ),
                        ),
                    ],
                  ),
                  Text(
                    '${t.isNearCourt ? "GẦN" : "XA"} · ${t.club}',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 9.5,
                      fontWeight: FontWeight.w600,
                      color: Color(0xFF8B95A5),
                    ),
                  ),
                ],
              ),
            ),
          ),
          Container(
            width: 32,
            alignment: Alignment.center,
            decoration: const BoxDecoration(
              border: Border(left: BorderSide(color: Colors.white10)),
            ),
            child: Text(
              '${t.sets}',
              style: const TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.w700,
                color: Color(0xFF8B95A5),
              ),
            ),
          ),
          Container(
            width: 46,
            alignment: Alignment.center,
            color: Colors.white.withOpacity(0.06),
            child: Text(
              '${t.score}',
              style: const TextStyle(
                fontSize: 23,
                fontWeight: FontWeight.w900,
                color: Colors.white,
                fontFeatures: [FontFeature.tabularFigures()],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _TikTokSafeZoneGuide extends StatelessWidget {
  const _TikTokSafeZoneGuide();

  @override
  Widget build(BuildContext context) {
    return IgnorePointer(
      child: Column(
        children: [
          Container(
            height: 102,
            width: double.infinity,
            padding: const EdgeInsets.only(top: 34, left: 12, right: 12, bottom: 8),
            decoration: BoxDecoration(
              color: const Color(0xFFE11D48).withOpacity(0.14),
              border: const Border(
                bottom: BorderSide(color: Color(0x88FB7185), width: 1),
              ),
            ),
            child: const Align(
              alignment: Alignment.bottomLeft,
              child: Text(
                'Vùng Avatar & Lượt xem TikTok (Tránh đặt chữ)',
                style: TextStyle(
                  fontSize: 10,
                  fontWeight: FontWeight.w700,
                  color: Color(0xFFFDA4AF),
                ),
              ),
            ),
          ),
          const Spacer(),
          Container(
            height: 205,
            width: double.infinity,
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: const Color(0xFFE11D48).withOpacity(0.14),
              border: const Border(
                top: BorderSide(color: Color(0x88FB7185), width: 1),
              ),
            ),
            child: const Align(
              alignment: Alignment.topLeft,
              child: Text(
                'Vùng Bình luận & Quà tặng TikTok',
                style: TextStyle(
                  fontSize: 10,
                  fontWeight: FontWeight.w700,
                  color: Color(0xFFFDA4AF),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _ReplayBug extends StatelessWidget {
  final double speed;
  final String label;
  const _ReplayBug({required this.speed, required this.label});

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 32,
      padding: const EdgeInsets.symmetric(horizontal: 12),
      decoration: BoxDecoration(
        color: const Color(0xFFE11D48),
        borderRadius: BorderRadius.circular(7),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          const Icon(Icons.replay, size: 15, color: Colors.white),
          const SizedBox(width: 6),
          Text(
            'REPLAY ${speed}x · $label',
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
              fontSize: 11,
              fontWeight: FontWeight.w800,
              color: Colors.white,
            ),
          ),
        ],
      ),
    );
  }
}

class _LowerThird extends StatelessWidget {
  final String title;
  final String subtitle;
  const _LowerThird({required this.title, required this.subtitle});

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        color: const Color(0xEE0D1016),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: Colors.white12),
      ),
      clipBehavior: Clip.antiAlias,
      child: IntrinsicHeight(
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(width: 4, color: const Color(0xFFE11D48)),
            Flexible(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title.toUpperCase(),
                      style: const TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w800,
                        color: Colors.white,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      subtitle,
                      style: const TextStyle(
                        fontSize: 10.5,
                        color: Color(0xFFCBD5E1),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _FxBanner extends StatelessWidget {
  final String label;
  final String teamName;
  final Color accent;
  const _FxBanner({
    required this.label,
    required this.teamName,
    required this.accent,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        color: const Color(0xF00D1016),
        borderRadius: BorderRadius.circular(9),
        border: Border.all(color: accent.withOpacity(0.6)),
      ),
      clipBehavior: Clip.antiAlias,
      child: IntrinsicHeight(
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(width: 5, color: accent),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    label,
                    style: TextStyle(
                      fontSize: 10.5,
                      fontWeight: FontWeight.w900,
                      letterSpacing: 1.1,
                      color: accent,
                    ),
                  ),
                  Text(
                    teamName,
                    style: const TextStyle(
                      fontSize: 13.5,
                      fontWeight: FontWeight.w800,
                      color: Colors.white,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _IntroSlate extends StatelessWidget {
  final MatchStateController state;
  const _IntroSlate({required this.state});

  @override
  Widget build(BuildContext context) {
    return Container(
      color: Colors.black.withOpacity(0.78),
      alignment: Alignment.center,
      padding: const EdgeInsets.all(20),
      child: Container(
        padding: const EdgeInsets.all(18),
        decoration: BoxDecoration(
          color: const Color(0xFF11141A),
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: Colors.white12),
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              state.tournamentStage.toUpperCase(),
              style: const TextStyle(
                fontSize: 11,
                fontWeight: FontWeight.w800,
                color: Color(0xFFE11D48),
                letterSpacing: 1,
              ),
            ),
            const SizedBox(height: 6),
            Text(
              state.tournamentName.toUpperCase(),
              textAlign: TextAlign.center,
              style: const TextStyle(
                fontSize: 17,
                fontWeight: FontWeight.w800,
                color: Colors.white,
              ),
            ),
            const SizedBox(height: 14),
            Text(
              state.teams[0].displayName(state.mode),
              style: TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w800,
                color: state.teams[0].shirtColor,
              ),
            ),
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 6),
              child: Text(
                'VS',
                style: TextStyle(fontSize: 12, fontWeight: FontWeight.w900),
              ),
            ),
            Text(
              state.teams[1].displayName(state.mode),
              style: TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w800,
                color: state.teams[1].shirtColor,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _LineupSlate extends StatelessWidget {
  final MatchStateController state;
  const _LineupSlate({required this.state});

  @override
  Widget build(BuildContext context) {
    return Container(
      color: Colors.black.withOpacity(0.78),
      alignment: Alignment.center,
      padding: const EdgeInsets.all(20),
      child: Container(
        padding: const EdgeInsets.all(18),
        decoration: BoxDecoration(
          color: const Color(0xFF11141A),
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: Colors.white12),
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Text(
              'ĐỘI HÌNH RA SÂN',
              style: TextStyle(
                fontSize: 13,
                fontWeight: FontWeight.w800,
                letterSpacing: 1,
              ),
            ),
            const SizedBox(height: 12),
            ...state.teams.map((t) => Padding(
                  padding: const EdgeInsets.symmetric(vertical: 5),
                  child: Row(
                    children: [
                      Container(
                        width: 4,
                        height: 30,
                        color: t.shirtColor,
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              t.displayName(state.mode),
                              style: const TextStyle(
                                fontSize: 13,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                            Text(
                              '${t.isNearCourt ? "SÂN GẦN" : "SÂN XA"} · ${t.club}',
                              style: const TextStyle(
                                fontSize: 10.5,
                                color: Color(0xFF8B95A5),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                )),
          ],
        ),
      ),
    );
  }
}

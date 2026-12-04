import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../models/match_state.dart';
import '../services/broadcast_engine.dart';
import '../widgets/broadcast_hud_overlay.dart';

class StudioScreen extends StatefulWidget {
  const StudioScreen({super.key});

  @override
  State<StudioScreen> createState() => _StudioScreenState();
}

class _StudioScreenState extends State<StudioScreen> {
  final MatchStateController _state = MatchStateController();
  final BroadcastEngine _engine = BroadcastEngine();
  StreamTelemetry _telemetry = const StreamTelemetry();
  Timer? _clockTimer;
  String? _pinnedCommentId;
  final List<Map<String, String>> _liveComments = [
    {'id': 'c1', 'user': '@minh_badminton', 'text': 'Pha đập cầu chéo sân cháy quá BLV ơi!'},
    {'id': 'c2', 'user': '@clb_hanoi', 'text': 'Đội áo xanh đang dẫn set, cố lên anh em!'},
    {'id': 'c3', 'user': '@lan_anh', 'text': 'Cặp đôi sân xa đánh hay quá!'},
  ];

  @override
  void initState() {
    super.initState();
    _state.addListener(_onStateChanged);
    _engine.startListening();
    _engine.telemetryStream.listen((t) {
      if (mounted) setState(() => _telemetry = t);
    });
    _clockTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() {});
    });
  }

  void _onStateChanged() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _clockTimer?.cancel();
    _state.removeListener(_onStateChanged);
    _state.dispose();
    _engine.dispose();
    super.dispose();
  }

  Future<void> _toggleLiveStream() async {
    if (_engine.isLive) {
      await _engine.stopStream();
      return;
    }
    if (_state.streamKey.trim().isEmpty) {
      _openStreamSetupSheet();
      return;
    }
    await _engine.startStream(
      rtmpUrl: _state.rtmpUrl,
      streamKey: _state.streamKey.trim(),
      isPortrait: _state.layout == BroadcastLayout.portrait9x16,
      use1080p: _state.use1080p,
      fps: _state.targetFps,
      bitrateKbps: _state.videoBitrateKbps,
    );
  }

  Future<void> _triggerReplay(String label) async {
    _state.setReplayState(true, label: label, speed: _state.replaySpeed);
    await _engine.triggerInstantReplay(speed: _state.replaySpeed, durationSec: 8);
    Future.delayed(const Duration(seconds: 10), () {
      if (mounted && _state.replayActive) {
        _state.setReplayState(false);
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    // Clean Camera Mode: 100% full-screen Camera + Broadcast HUD for TikTok Screen Broadcast
    if (_state.cleanCameraMode) {
      return Scaffold(
        backgroundColor: Colors.black,
        body: GestureDetector(
          onDoubleTap: _state.toggleCleanCameraMode,
          child: Stack(
            fit: StackFit.expand,
            children: [
              _buildCameraBackdrop(),
              BroadcastHudOverlay(state: _state, showGuideOverlay: false),
              Positioned(
                bottom: 24,
                right: 16,
                child: SafeArea(
                  child: Opacity(
                    opacity: 0.45,
                    child: IconButton.filledTonal(
                      onPressed: _state.toggleCleanCameraMode,
                      icon: const Icon(Icons.close_fullscreen, size: 18),
                      tooltip: 'Thoát chế độ Camera sạch',
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      );
    }

    return Scaffold(
      backgroundColor: const Color(0xFF090B0E),
      body: SafeArea(
        child: Column(
          children: [
            _buildTopBar(),
            _buildTelemetryBar(),
            // Live Camera + HUD Preview Stage
            Expanded(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(12, 6, 12, 6),
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(14),
                  child: Stack(
                    fit: StackFit.expand,
                    children: [
                      _buildCameraBackdrop(),
                      BroadcastHudOverlay(
                        state: _state,
                        showGuideOverlay: _state.showTikTokGuide,
                      ),
                    ],
                  ),
                ),
              ),
            ),
            // Live Comments Strip (1-tap pin to Lower-Third on screen)
            _buildCommentStrip(),
            // Thumb-friendly Bottom Operator Dock (All 1-tap controls on 1 screen)
            _buildOperatorDock(),
          ],
        ),
      ),
    );
  }

  Widget _buildCameraBackdrop() {
    // Mount real native hardware camera PlatformView on iOS & Android
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.iOS) {
      return const UiKitView(
        viewType: 'com.caulongarea.hud/camera_preview',
        creationParamsCodec: StandardMessageCodec(),
      );
    }
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) {
      return const AndroidView(
        viewType: 'com.caulongarea.hud/camera_preview',
        creationParamsCodec: StandardMessageCodec(),
      );
    }
    return Container(
      decoration: const BoxDecoration(
        gradient: RadialGradient(
          center: Alignment(0, 0.2),
          radius: 0.9,
          colors: [Color(0xFF0E4D3B), Color(0xFF0B0F16)],
        ),
      ),
      child: Center(
        child: Text(
          _telemetry.isLive ? 'CAMERA 1080p60 LIVE' : 'CAMERA PREVIEW (1080p60)',
          style: TextStyle(
            fontSize: 11,
            fontWeight: FontWeight.w700,
            letterSpacing: 1.4,
            color: Colors.white.withOpacity(0.18),
          ),
        ),
      ),
    );
  }

  Widget _buildTopBar() {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
      child: Row(
        children: [
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),
            decoration: BoxDecoration(
              color: const Color(0xFFE11D48).withOpacity(0.16),
              borderRadius: BorderRadius.circular(6),
              border: Border.all(color: const Color(0xFFE11D48).withOpacity(0.4)),
            ),
            child: Row(
              children: [
                Container(
                  width: 6,
                  height: 6,
                  decoration: const BoxDecoration(
                    color: Color(0xFFE11D48),
                    shape: BoxShape.circle,
                  ),
                ),
                const SizedBox(width: 6),
                const Text(
                  'LIVE STUDIO',
                  style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w800,
                    color: Color(0xFFFDA4AF),
                  ),
                ),
              ],
            ),
          ),
          const Spacer(),
          IconButton(
            onPressed: _engine.switchCamera,
            icon: const Icon(Icons.cameraswitch_outlined, size: 20),
            tooltip: 'Đổi Camera Trước / Sau',
          ),
          IconButton(
            onPressed: _state.toggleCleanCameraMode,
            icon: const Icon(Icons.fullscreen, size: 20),
            tooltip: 'Chế độ Camera Sạch (TikTok Screen)',
          ),
          IconButton(
            onPressed: _openTeamsSheet,
            icon: const Icon(Icons.groups_2_outlined, size: 20),
            tooltip: 'VĐV & Màu áo',
          ),
          IconButton(
            onPressed: _openStreamSetupSheet,
            icon: const Icon(Icons.tune, size: 20),
            tooltip: 'Cài đặt RTMP & Tỷ lệ',
          ),
          const SizedBox(width: 4),
          FilledButton(
            onPressed: _toggleLiveStream,
            style: FilledButton.styleFrom(
              backgroundColor: _telemetry.isLive
                  ? const Color(0xFFE11D48)
                  : const Color(0xFFF8FAFC),
              foregroundColor:
                  _telemetry.isLive ? Colors.white : const Color(0xFF090B0E),
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 0),
              minimumSize: const Size(0, 34),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(8),
              ),
            ),
            child: Text(
              _telemetry.isLive ? 'DỪNG LIVE' : 'PHÁT LIVE',
              style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildTelemetryBar() {
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 2),
      child: Row(
        children: [
          _telChip(
            _telemetry.isLive ? 'LIVE' : 'READY',
            _telemetry.statusText,
            _telemetry.isLive ? const Color(0xFF10B981) : const Color(0xFFF59E0B),
          ),
          const SizedBox(width: 6),
          _telChip('FPS', '${_telemetry.fps}', const Color(0xFF10B981)),
          const SizedBox(width: 6),
          _telChip(
            'NET',
            _telemetry.bitrateKbps > 0 ? '${_telemetry.bitrateKbps} kbps' : '0 kbps',
            const Color(0xFF10B981),
          ),
          const SizedBox(width: 6),
          _telChip(
            'DROP',
            '${_telemetry.droppedFrames}',
            _telemetry.droppedFrames == 0
                ? const Color(0xFF10B981)
                : const Color(0xFFE11D48),
          ),
          const SizedBox(width: 6),
          _telChip(
            'BUFFER',
            _telemetry.ringBufferReady ? '14s Sẵn sàng' : 'Đang nạp',
            const Color(0xFF10B981),
          ),
        ],
      ),
    );
  }

  Widget _telChip(String k, String v, Color dot) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(
        color: const Color(0xFF11141A),
        borderRadius: BorderRadius.circular(6),
        border: Border.all(color: Colors.white10),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 6,
            height: 6,
            decoration: BoxDecoration(color: dot, shape: BoxShape.circle),
          ),
          const SizedBox(width: 5),
          Text(
            '$k ',
            style: const TextStyle(
              fontSize: 9.5,
              fontWeight: FontWeight.w800,
              color: Color(0xFF7C8798),
            ),
          ),
          Text(
            v,
            style: const TextStyle(
              fontSize: 10.5,
              fontWeight: FontWeight.w700,
              color: Color(0xFFCBD5E1),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildCommentStrip() {
    return Container(
      height: 76,
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
      decoration: const BoxDecoration(
        color: Color(0xFF0D1016),
        border: Border(top: BorderSide(color: Colors.white10)),
      ),
      child: ListView.separated(
        itemCount: _liveComments.length,
        separatorBuilder: (_, __) => const SizedBox(height: 4),
        itemBuilder: (ctx, i) {
          final c = _liveComments[i];
          final pinned = _pinnedCommentId == c['id'];
          return GestureDetector(
            onTap: () {
              setState(() {
                if (pinned) {
                  _pinnedCommentId = null;
                  _state.setScene(BroadcastScene.live);
                } else {
                  _pinnedCommentId = c['id'];
                  _state.lowerThirdTitle = 'KHÁN GIẢ ${c['user']!.toUpperCase()}';
                  _state.lowerThirdSubtitle = c['text']!;
                  _state.setScene(BroadcastScene.lowerThird);
                }
              });
            },
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
              decoration: BoxDecoration(
                color: pinned
                    ? const Color(0xFFF59E0B).withOpacity(0.16)
                    : const Color(0xFF181C24),
                borderRadius: BorderRadius.circular(6),
                border: Border.all(
                  color: pinned ? const Color(0xFFF59E0B) : Colors.white10,
                ),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      '${c['user']}: ${c['text']}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 11, color: Colors.white),
                    ),
                  ),
                  const SizedBox(width: 6),
                  Text(
                    pinned ? 'ĐANG HIỆN' : 'GHIM',
                    style: TextStyle(
                      fontSize: 9.5,
                      fontWeight: FontWeight.w800,
                      color: pinned
                          ? const Color(0xFFFCD34D)
                          : const Color(0xFF7C8798),
                    ),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }

  Widget _buildOperatorDock() {
    return Container(
      padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
      decoration: const BoxDecoration(
        color: Color(0xFF11141A),
        border: Border(top: BorderSide(color: Colors.white10)),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          // Team A & Team B Score Cards
          Row(
            children: [
              Expanded(child: _scoreCard(0)),
              const SizedBox(width: 10),
              Expanded(child: _scoreCard(1)),
            ],
          ),
          const SizedBox(height: 8),
          // Quick Match & Replay Actions
          Row(
            children: [
              Expanded(
                child: _miniAction(Icons.undo, 'Hoàn tác', _state.undoPoint),
              ),
              const SizedBox(width: 6),
              Expanded(
                child: _miniAction(
                    Icons.swap_horiz, 'Đổi sân', _state.swapCourtSides),
              ),
              const SizedBox(width: 6),
              Expanded(
                child: _miniAction(
                  Icons.replay,
                  'Replay 0.6x',
                  () => _triggerReplay('Pha cầu vừa diễn ra'),
                  highlight: true,
                ),
              ),
              const SizedBox(width: 6),
              Expanded(
                child: _miniAction(
                  Icons.layers_outlined,
                  'Cảnh',
                  _openScenesSheet,
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _scoreCard(int idx) {
    final t = _state.teams[idx];
    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: const Color(0xFF181C24),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(
          color: t.serving ? t.shirtColor : Colors.white10,
          width: t.serving ? 1.5 : 1,
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Container(
                width: 8,
                height: 8,
                decoration: BoxDecoration(
                  color: t.shirtColor,
                  shape: BoxShape.circle,
                ),
              ),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  t.displayName(_state.mode),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontSize: 11.5,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              Text(
                'S${t.sets}',
                style: const TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w800,
                  color: Color(0xFF7C8798),
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              SizedBox(
                width: 36,
                height: 40,
                child: OutlinedButton(
                  onPressed: () => _state.subtractPoint(idx),
                  style: OutlinedButton.styleFrom(
                    padding: EdgeInsets.zero,
                    side: const BorderSide(color: Colors.white12),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(7),
                    ),
                  ),
                  child: const Text('−', style: TextStyle(fontSize: 18)),
                ),
              ),
              Expanded(
                child: Text(
                  '${t.score}',
                  textAlign: TextAlign.center,
                  style: const TextStyle(
                    fontSize: 32,
                    fontWeight: FontWeight.w900,
                    fontFeatures: [FontFeature.tabularFigures()],
                  ),
                ),
              ),
              SizedBox(
                width: 56,
                height: 44,
                child: FilledButton(
                  onPressed: () => _state.addPoint(idx),
                  style: FilledButton.styleFrom(
                    backgroundColor: const Color(0xFFF8FAFC),
                    foregroundColor: const Color(0xFF090B0E),
                    padding: EdgeInsets.zero,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(8),
                    ),
                  ),
                  child: const Text(
                    '+1',
                    style: TextStyle(fontSize: 18, fontWeight: FontWeight.w900),
                  ),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _miniAction(
    IconData icon,
    String label,
    VoidCallback onTap, {
    bool highlight = false,
  }) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(8),
      child: Container(
        height: 38,
        decoration: BoxDecoration(
          color: highlight
              ? const Color(0xFFF59E0B).withOpacity(0.16)
              : const Color(0xFF181C24),
          borderRadius: BorderRadius.circular(8),
          border: Border.all(
            color: highlight
                ? const Color(0xFFF59E0B).withOpacity(0.45)
                : Colors.white10,
          ),
        ),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(
              icon,
              size: 14,
              color: highlight ? const Color(0xFFFCD34D) : Colors.white70,
            ),
            const SizedBox(width: 4),
            Flexible(
              child: Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w700,
                  color: highlight ? const Color(0xFFFCD34D) : Colors.white,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  void _openStreamSetupSheet() {
    final urlCtrl = TextEditingController(text: _state.rtmpUrl);
    final keyCtrl = TextEditingController(text: _state.streamKey);

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: const Color(0xFF11141A),
      builder: (ctx) => Padding(
        padding: EdgeInsets.fromLTRB(
          16,
          16,
          16,
          MediaQuery.of(ctx).viewInsets.bottom + 20,
        ),
        child: StatefulBuilder(
          builder: (ctx, setSheet) => Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'Cài đặt Luồng Live & Tỷ lệ khung hình',
                style: TextStyle(fontSize: 15, fontWeight: FontWeight.w800),
              ),
              const SizedBox(height: 12),
              Wrap(
                spacing: 8,
                children: [
                  ChoiceChip(
                    label: const Text('TikTok 9:16'),
                    selected: _state.platform == StreamPlatform.tiktok,
                    onSelected: (_) {
                      _state.setPlatform(StreamPlatform.tiktok);
                      urlCtrl.text = _state.rtmpUrl;
                      setSheet(() {});
                    },
                  ),
                  ChoiceChip(
                    label: const Text('YouTube 16:9'),
                    selected: _state.platform == StreamPlatform.youtube,
                    onSelected: (_) {
                      _state.setPlatform(StreamPlatform.youtube);
                      urlCtrl.text = _state.rtmpUrl;
                      setSheet(() {});
                    },
                  ),
                  ChoiceChip(
                    label: const Text('Facebook'),
                    selected: _state.platform == StreamPlatform.facebook,
                    onSelected: (_) {
                      _state.setPlatform(StreamPlatform.facebook);
                      urlCtrl.text = _state.rtmpUrl;
                      setSheet(() {});
                    },
                  ),
                ],
              ),
              const SizedBox(height: 10),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                title: const Text('Hiển thị khung vùng an toàn TikTok'),
                value: _state.showTikTokGuide,
                onChanged: (_) {
                  _state.toggleTikTokGuide();
                  setSheet(() {});
                },
              ),
              TextField(
                controller: urlCtrl,
                decoration: const InputDecoration(
                  labelText: 'RTMPS Server URL',
                  border: OutlineInputBorder(),
                ),
                onChanged: (v) => _state.rtmpUrl = v,
              ),
              const SizedBox(height: 10),
              TextField(
                controller: keyCtrl,
                obscureText: true,
                decoration: const InputDecoration(
                  labelText: 'Stream Key',
                  border: OutlineInputBorder(),
                ),
                onChanged: (v) => _state.streamKey = v,
              ),
              const SizedBox(height: 14),
              SizedBox(
                width: double.infinity,
                child: FilledButton(
                  onPressed: () {
                    Navigator.pop(ctx);
                    _state.notify();
                  },
                  child: const Text('Lưu cấu hình'),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  void _openTeamsSheet() {
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: const Color(0xFF11141A),
      builder: (ctx) => Padding(
        padding: EdgeInsets.fromLTRB(
          16,
          16,
          16,
          MediaQuery.of(ctx).viewInsets.bottom + 20,
        ),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'Đội thi đấu & Màu áo',
                style: TextStyle(fontSize: 15, fontWeight: FontWeight.w800),
              ),
              const SizedBox(height: 12),
              for (int i = 0; i < 2; i++) ...[
                Text(
                  'Đội ${i + 1}',
                  style: const TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w700,
                    color: Color(0xFF8B95A5),
                  ),
                ),
                const SizedBox(height: 6),
                TextFormField(
                  initialValue: _state.teams[i].players[0],
                  decoration: const InputDecoration(
                    labelText: 'Tên VĐV 1',
                    border: OutlineInputBorder(),
                  ),
                  onChanged: (v) {
                    _state.teams[i].players[0] = v;
                    _state.notify();
                  },
                ),
                const SizedBox(height: 8),
                TextFormField(
                  initialValue: _state.teams[i].players.length > 1
                      ? _state.teams[i].players[1]
                      : '',
                  decoration: const InputDecoration(
                    labelText: 'Tên VĐV 2 (Bỏ trống nếu đánh đơn)',
                    border: OutlineInputBorder(),
                  ),
                  onChanged: (v) {
                    if (_state.teams[i].players.length < 2) {
                      _state.teams[i].players.add(v);
                    } else {
                      _state.teams[i].players[1] = v;
                    }
                    _state.notify();
                  },
                ),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 6,
                  children: kShirtPresets
                      .map((p) => GestureDetector(
                            onTap: () {
                              _state.teams[i].shirtColor = p.color;
                              _state.notify();
                            },
                            child: Container(
                              width: 26,
                              height: 26,
                              decoration: BoxDecoration(
                                color: p.color,
                                borderRadius: BorderRadius.circular(6),
                                border: Border.all(
                                  color: _state.teams[i].shirtColor == p.color
                                      ? Colors.white
                                      : Colors.white24,
                                  width: 2,
                                ),
                              ),
                            ),
                          ))
                      .toList(),
                ),
                const SizedBox(height: 14),
              ],
            ],
          ),
        ),
      ),
    );
  }

  void _openScenesSheet() {
    showModalBottomSheet(
      context: context,
      backgroundColor: const Color(0xFF11141A),
      builder: (ctx) => Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Chuyển Cảnh Phát Sóng & Kiểu Bảng Điểm',
              style: TextStyle(fontSize: 15, fontWeight: FontWeight.w800),
            ),
            const SizedBox(height: 12),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                ChoiceChip(
                  label: const Text('Trực tiếp'),
                  selected: _state.activeScene == BroadcastScene.live,
                  onSelected: (_) {
                    _state.setScene(BroadcastScene.live);
                    Navigator.pop(ctx);
                  },
                ),
                ChoiceChip(
                  label: const Text('Intro Giải'),
                  selected: _state.activeScene == BroadcastScene.intro,
                  onSelected: (_) {
                    _state.setScene(BroadcastScene.intro);
                    Navigator.pop(ctx);
                  },
                ),
                ChoiceChip(
                  label: const Text('Đội hình'),
                  selected: _state.activeScene == BroadcastScene.lineup,
                  onSelected: (_) {
                    _state.setScene(BroadcastScene.lineup);
                    Navigator.pop(ctx);
                  },
                ),
                ChoiceChip(
                  label: const Text('Chạy chữ'),
                  selected: _state.activeScene == BroadcastScene.lowerThird,
                  onSelected: (_) {
                    _state.setScene(BroadcastScene.lowerThird);
                    Navigator.pop(ctx);
                  },
                ),
                ActionChip(
                  label: Text(
                    _state.scoreboardVisible ? 'Ẩn bảng điểm' : 'Hiện bảng điểm',
                  ),
                  onPressed: () {
                    _state.toggleScoreboard();
                    Navigator.pop(ctx);
                  },
                ),
                ActionChip(
                  label: const Text('Đặt lại tỷ số'),
                  onPressed: () {
                    _state.resetMatch();
                    Navigator.pop(ctx);
                  },
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

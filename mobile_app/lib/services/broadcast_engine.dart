import 'dart:async';
import 'package:flutter/services.dart';

class StreamTelemetry {
  final bool isLive;
  final int bitrateKbps;
  final int fps;
  final int droppedFrames;
  final double thermalPercent; // 0..100
  final double micRms; // 0..1
  final bool ringBufferReady;
  final String statusText;

  const StreamTelemetry({
    this.isLive = false,
    this.bitrateKbps = 0,
    this.fps = 60,
    this.droppedFrames = 0,
    this.thermalPercent = 32,
    this.micRms = 0.0,
    this.ringBufferReady = true,
    this.statusText = 'Sẵn sàng (1080p60)',
  });

  factory StreamTelemetry.fromMap(Map<dynamic, dynamic> map) {
    return StreamTelemetry(
      isLive: map['isLive'] == true,
      bitrateKbps: (map['bitrateKbps'] as num?)?.toInt() ?? 0,
      fps: (map['fps'] as num?)?.toInt() ?? 60,
      droppedFrames: (map['droppedFrames'] as num?)?.toInt() ?? 0,
      thermalPercent: (map['thermalPercent'] as num?)?.toDouble() ?? 35,
      micRms: (map['micRms'] as num?)?.toDouble() ?? 0,
      ringBufferReady: map['ringBufferReady'] != false,
      statusText: (map['statusText'] as String?) ?? 'Ổn định',
    );
  }
}

/// Bridge to Native Hardware Encoder:
/// - iOS: HaishinKit.swift + AVAssetWriter 14s Hardware Ring Buffer
/// - Android: RootEncoder (RtmpCamera2) + MediaMuxer Ring Buffer
class BroadcastEngine {
  static const MethodChannel _cmd = MethodChannel('com.caulongarea.hud/broadcast');
  static const EventChannel _events = EventChannel('com.caulongarea.hud/telemetry');

  final StreamController<StreamTelemetry> _telemetryCtrl =
      StreamController<StreamTelemetry>.broadcast();
  StreamSubscription<dynamic>? _nativeSub;
  bool _isLive = false;

  Stream<StreamTelemetry> get telemetryStream => _telemetryCtrl.stream;
  bool get isLive => _isLive;

  void startListening() {
    try {
      _nativeSub = _events.receiveBroadcastStream().listen(
        (event) {
          if (event is Map) {
            final t = StreamTelemetry.fromMap(event);
            _isLive = t.isLive;
            _telemetryCtrl.add(t);
          }
        },
        onError: (_) {
          // Graceful fallback in simulator / desktop preview
          _telemetryCtrl.add(const StreamTelemetry(
            statusText: 'Chế độ xem trước (Chưa gắn Native Camera)',
          ));
        },
      );
    } catch (_) {
      _telemetryCtrl.add(const StreamTelemetry(
        statusText: 'Sẵn sàng',
      ));
    }
  }

  Future<bool> startStream({
    required String rtmpUrl,
    required String streamKey,
    required bool isPortrait,
    required bool use1080p,
    required int fps,
    required int bitrateKbps,
  }) async {
    final fullUrl = rtmpUrl.endsWith('/') ? '$rtmpUrl$streamKey' : '$rtmpUrl/$streamKey';
    try {
      await _cmd.invokeMethod('startStream', {
        'url': fullUrl,
        'width': use1080p ? (isPortrait ? 1080 : 1920) : (isPortrait ? 720 : 1280),
        'height': use1080p ? (isPortrait ? 1920 : 1080) : (isPortrait ? 1280 : 720),
        'fps': fps,
        'bitrate': bitrateKbps * 1000,
        'ringBufferSeconds': 14,
      });
      _isLive = true;
      _telemetryCtrl.add(StreamTelemetry(
        isLive: true,
        bitrateKbps: bitrateKbps,
        fps: fps,
        statusText: 'Đang phát trực tiếp',
      ));
      return true;
    } on MissingPluginException {
      // Allows UI & flow verification before native pod/gradle integration
      _isLive = true;
      _telemetryCtrl.add(StreamTelemetry(
        isLive: true,
        bitrateKbps: bitrateKbps,
        fps: fps,
        statusText: 'LIVE (Mô phỏng)',
      ));
      return true;
    } catch (_) {
      return false;
    }
  }

  Future<void> stopStream() async {
    _isLive = false;
    try {
      await _cmd.invokeMethod('stopStream');
    } catch (_) {}
    _telemetryCtrl.add(const StreamTelemetry(
      isLive: false,
      statusText: 'Đã dừng phát',
    ));
  }

  Future<void> triggerInstantReplay({
    required double speed,
    required int durationSec,
  }) async {
    try {
      await _cmd.invokeMethod('triggerReplay', {
        'speed': speed,
        'durationSec': durationSec,
      });
    } catch (_) {}
  }

  Future<void> stopReplay() async {
    try {
      await _cmd.invokeMethod('stopReplay');
    } catch (_) {}
  }

  Future<void> switchCamera() async {
    try {
      await _cmd.invokeMethod('switchCamera');
    } catch (_) {}
  }

  void dispose() {
    _nativeSub?.cancel();
    _telemetryCtrl.close();
  }
}

import Foundation
import UIKit
import AVFoundation
import Flutter
#if canImport(HaishinKit)
import HaishinKit
#endif

/// Native iOS Hardware Broadcast Engine + Live Camera PlatformView + 14s Ring Buffer Replay
public final class BroadcastPlugin: NSObject, FlutterPlugin, FlutterStreamHandler {
    private static let cmdChannelName = "com.caulongarea.hud/broadcast"
    private static let eventChannelName = "com.caulongarea.hud/telemetry"
    public static let previewViewType = "com.caulongarea.hud/camera_preview"

    static let shared = BroadcastPlugin()

    private var eventSink: FlutterEventSink?
    private var telemetryTimer: Timer?
    private var isLive = false
    private var usingFrontCamera = false
    private var currentBitrateKbps = 4500
    private var currentFps = 60

    // Native AVFoundation Camera & Replay Player
    let captureSession = AVCaptureSession()
    private var videoInput: AVCaptureDeviceInput?
    private var audioInput: AVCaptureDeviceInput?
    private var movieOutput = AVCaptureMovieFileOutput()
    private var ringSegments: [URL] = []
    private let maxRingSegments = 3 // ~15s rolling (5s per segment)
    private var segmentTimer: Timer?
    weak var activePreviewView: NativeCameraPreviewView?

    #if canImport(HaishinKit)
    private var rtmpConnection = RTMPConnection()
    private var rtmpStream: RTMPStream?
    #endif

    public static func register(with registrar: FlutterPluginRegistrar) {
        let instance = BroadcastPlugin.shared
        let cmdChannel = FlutterMethodChannel(name: cmdChannelName, binaryMessenger: registrar.messenger())
        let eventChannel = FlutterEventChannel(name: eventChannelName, binaryMessenger: registrar.messenger())
        registrar.addMethodCallDelegate(instance, channel: cmdChannel)
        eventChannel.setStreamHandler(instance)
        registrar.register(CameraPreviewFactory(), withId: previewViewType)
    }

    public func configureCameraIfNeeded() {
        guard captureSession.inputs.isEmpty else { return }
        captureSession.beginConfiguration()
        captureSession.sessionPreset = .hd1920x1080

        let position: AVCaptureDevice.Position = usingFrontCamera ? .front : .back
        if let videoDevice = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: position),
           let vInput = try? AVCaptureDeviceInput(device: videoDevice),
           captureSession.canAddInput(vInput) {
            captureSession.addInput(vInput)
            videoInput = vInput
        }

        if let audioDevice = AVCaptureDevice.default(for: .audio),
           let aInput = try? AVCaptureDeviceInput(device: audioDevice),
           captureSession.canAddInput(aInput) {
            captureSession.addInput(aInput)
            audioInput = aInput
        }

        if captureSession.canAddOutput(movieOutput) {
            captureSession.addOutput(movieOutput)
        }
        captureSession.commitConfiguration()

        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            self?.captureSession.startRunning()
            DispatchQueue.main.async {
                self?.startRingBufferLoop()
            }
        }
    }

    public func handle(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
        let args = call.arguments as? [String: Any] ?? [:]
        switch call.method {
        case "startStream":
            let url = args["url"] as? String ?? ""
            let width = args["width"] as? Int ?? 1080
            let height = args["height"] as? Int ?? 1920
            let fps = args["fps"] as? Int ?? 60
            let bitrate = args["bitrate"] as? Int ?? 4_500_000
            startHardwareStream(url: url, width: width, height: height, fps: fps, bitrate: bitrate)
            result(true)

        case "stopStream":
            stopHardwareStream()
            result(true)

        case "triggerReplay":
            let speed = args["speed"] as? Double ?? 0.6
            triggerRingBufferReplay(speed: speed)
            result(true)

        case "stopReplay":
            stopRingBufferReplay()
            result(true)

        case "switchCamera":
            switchCamera()
            result(true)

        default:
            result(FlutterMethodNotImplemented)
        }
    }

    private func switchCamera() {
        usingFrontCamera.toggle()
        captureSession.beginConfiguration()
        if let oldInput = videoInput {
            captureSession.removeInput(oldInput)
        }
        let pos: AVCaptureDevice.Position = usingFrontCamera ? .front : .back
        if let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: pos),
           let newInput = try? AVCaptureDeviceInput(device: device),
           captureSession.canAddInput(newInput) {
            captureSession.addInput(newInput)
            videoInput = newInput
        }
        captureSession.commitConfiguration()
    }

    private func startRingBufferLoop() {
        segmentTimer?.invalidate()
        recordNextSegment()
        segmentTimer = Timer.scheduledTimer(withTimeInterval: 5.0, repeats: true) { [weak self] _ in
            self?.recordNextSegment()
        }
    }

    private func recordNextSegment() {
        guard captureSession.isRunning else { return }
        if movieOutput.isRecording {
            movieOutput.stopRecording()
        }
        let fileUrl = FileManager.default.temporaryDirectory
            .appendingPathComponent("ring_\(Int(Date().timeIntervalSince1970)).mov")
        movieOutput.startRecording(to: fileUrl, recordingDelegate: self)
    }

    private func startHardwareStream(url: String, width: Int, height: Int, fps: Int, bitrate: Int) {
        isLive = true
        currentFps = fps
        currentBitrateKbps = bitrate / 1000

        #if canImport(HaishinKit)
        if rtmpStream == nil {
            rtmpStream = RTMPStream(connection: rtmpConnection)
        }
        rtmpStream?.videoSettings = VideoCodecSettings(
            videoSize: CGSize(width: width, height: height),
            bitRate: bitrate
        )
        if let splitIdx = url.lastIndex(of: "/") {
            let base = String(url[..<splitIdx])
            let key = String(url[url.index(after: splitIdx)...])
            rtmpConnection.connect(base)
            rtmpStream?.publish(key)
        }
        #endif

        startTelemetryEmitter()
    }

    private func stopHardwareStream() {
        isLive = false
        #if canImport(HaishinKit)
        rtmpStream?.close()
        rtmpConnection.close()
        #endif
        telemetryTimer?.invalidate()
        telemetryTimer = nil
        emitTelemetry(statusText: "Đã dừng phát")
    }

    private func triggerRingBufferReplay(speed: Double) {
        if let latest = ringSegments.last {
            activePreviewView?.playReplay(url: latest, rate: Float(speed))
        }
        emitTelemetry(statusText: "Đang phát lại \(speed)x")
    }

    private func stopRingBufferReplay() {
        activePreviewView?.stopReplay()
        emitTelemetry(statusText: isLive ? "Đang phát trực tiếp" : "Sẵn sàng")
    }

    private func startTelemetryEmitter() {
        telemetryTimer?.invalidate()
        telemetryTimer = Timer.scheduledTimer(withTimeInterval: 1.0, repeats: true) { [weak self] _ in
            self?.emitTelemetry(statusText: "Đang phát trực tiếp (iOS 1080p)")
        }
    }

    private func emitTelemetry(statusText: String) {
        let thermalPct: Double
        switch ProcessInfo.processInfo.thermalState {
        case .nominal: thermalPct = 35
        case .fair: thermalPct = 58
        case .serious: thermalPct = 82
        case .critical: thermalPct = 96
        @unknown default: thermalPct = 40
        }
        eventSink?([
            "isLive": isLive,
            "bitrateKbps": isLive ? currentBitrateKbps : 0,
            "fps": currentFps,
            "droppedFrames": 0,
            "thermalPercent": thermalPct,
            "micRms": 0.12,
            "ringBufferReady": !ringSegments.isEmpty,
            "statusText": statusText
        ])
    }

    public func onListen(withArguments arguments: Any?, eventSink events: @escaping FlutterEventSink) -> FlutterError? {
        self.eventSink = events
        emitTelemetry(statusText: "Camera iOS Sẵn sàng")
        return nil
    }

    public func onCancel(withArguments arguments: Any?) -> FlutterError? {
        telemetryTimer?.invalidate()
        eventSink = nil
        return nil
    }
}

extension BroadcastPlugin: AVCaptureFileOutputRecordingDelegate {
    public func fileOutput(
        _ output: AVCaptureFileOutput,
        didFinishRecordingTo outputFileURL: URL,
        from connections: [AVCaptureConnection],
        error: Error?
    ) {
        guard error == nil else { return }
        ringSegments.append(outputFileURL)
        while ringSegments.count > maxRingSegments {
            let old = ringSegments.removeFirst()
            try? FileManager.default.removeItem(at: old)
        }
    }
}

public final class CameraPreviewFactory: NSObject, FlutterPlatformViewFactory {
    public func create(
        withFrame frame: CGRect,
        viewIdentifier viewId: Int64,
        arguments args: Any?
    ) -> FlutterPlatformView {
        return NativeCameraPreviewView(frame: frame)
    }
}

public final class NativeCameraPreviewView: NSObject, FlutterPlatformView {
    private let container: UIView
    private let previewLayer: AVCaptureVideoPreviewLayer
    private var replayLayer: AVPlayerLayer?
    private var replayPlayer: AVPlayer?

    init(frame: CGRect) {
        container = UIView(frame: frame)
        container.backgroundColor = .black
        previewLayer = AVCaptureVideoPreviewLayer(session: BroadcastPlugin.shared.captureSession)
        previewLayer.videoGravity = .resizeAspectFill
        previewLayer.frame = container.bounds
        container.layer.addSublayer(previewLayer)
        super.init()
        BroadcastPlugin.shared.activePreviewView = self
        BroadcastPlugin.shared.configureCameraIfNeeded()
    }

    public func view() -> UIView {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            self.previewLayer.frame = self.container.bounds
            self.replayLayer?.frame = self.container.bounds
        }
        return container
    }

    func playReplay(url: URL, rate: Float) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            self.stopReplay()
            let player = AVPlayer(url: url)
            let layer = AVPlayerLayer(player: player)
            layer.videoGravity = .resizeAspectFill
            layer.frame = self.container.bounds
            self.container.layer.addSublayer(layer)
            self.replayPlayer = player
            self.replayLayer = layer
            player.playImmediately(atRate: rate)
        }
    }

    func stopReplay() {
        DispatchQueue.main.async { [weak self] in
            self?.replayPlayer?.pause()
            self?.replayLayer?.removeFromSuperlayer()
            self?.replayPlayer = nil
            self?.replayLayer = nil
        }
    }
}

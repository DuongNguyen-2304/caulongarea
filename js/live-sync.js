// Zero-cost real-time sync between Live Controller and Broadcast Overlay
// Layer 1: BroadcastChannel + localStorage (instant same-device sync)
// Layer 2: PeerJS WebRTC DataChannel (cross-device internet sync, 0 VND)

const STORAGE_PREFIX = 'shud_live_state_';

export class LiveSync {
  /**
   * @param {Object} opts
   * @param {'controller'|'overlay'} opts.role
   * @param {string} opts.roomId
   * @param {(state: Object) => void} [opts.onState]
   * @param {(status: { mode: string, peers: number, text: string }) => void} [opts.onStatus]
   */
  constructor({ role, roomId, onState, onStatus, onRemoteStream }) {
    this.role = role;
    this.roomId = (roomId || 'DEMO01').toUpperCase().replace(/[^A-Z0-9]/g, '');
    this.onState = onState || (() => {});
    this.onStatus = onStatus || (() => {});
    this.onRemoteStream = onRemoteStream || (() => {});
    this.lastState = null;
    this.localStream = null;
    this.activeCall = null;
    this.retryTimer = null;
    this.bc = null;
    this.peer = null;
    this.conns = new Set();
    this.destroyed = false;

    this._initLocalSync();
    this._initPeerSync();
  }

  attachLocalStream(stream) {
    this.localStream = stream;
    if (this.role === 'controller' && this.conns.size > 0 && this.peer && !this.peer.destroyed) {
      this._callOverlayWithStream(`shud-ov-${this.roomId}`);
    }
  }

  _callOverlayWithStream(overlayPeerId) {
    if (!this.localStream || !this.peer || this.peer.destroyed) return;
    try {
      if (this.activeCall) {
        try { this.activeCall.close(); } catch (_) {}
      }
      this.activeCall = this.peer.call(overlayPeerId, this.localStream);
    } catch (_) {}
  }

  _storageKey() {
    return `${STORAGE_PREFIX}${this.roomId}`;
  }

  _emitStatus(mode, text) {
    this.onStatus({ mode, peers: this.conns.size, text });
  }

  _initLocalSync() {
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        this.bc = new BroadcastChannel(`shud-live-${this.roomId}`);
        this.bc.onmessage = (ev) => {
          if (ev.data?.type === 'state' && ev.data.payload) {
            this._receiveState(ev.data.payload);
          } else if (ev.data?.type === 'request_state' && this.lastState) {
            this.bc.postMessage({ type: 'state', payload: this.lastState });
          }
        };
      }
    } catch (_) {}

    window.addEventListener('storage', this._onStorageEvent);

    // Load cached state immediately if available (for BOTH overlay and controller/camera)
    try {
      const cached = localStorage.getItem(this._storageKey());
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed && parsed.roomId === this.roomId) {
          this.lastState = parsed;
          this.onState(parsed);
        }
      }
    } catch (_) {}

    if (this.bc) {
      this.bc.postMessage({ type: 'request_state' });
    }
    this._emitStatus('local', 'Đang kết nối P2P...');
  }

  _onStorageEvent = (ev) => {
    if (ev.key === this._storageKey() && ev.newValue) {
      try {
        const parsed = JSON.parse(ev.newValue);
        this._receiveState(parsed);
      } catch (_) {}
    }
  };

  _receiveState(state) {
    if (!state || typeof state !== 'object') return;
    if (this.lastState && state.updatedAt && this.lastState.updatedAt && state.updatedAt < this.lastState.updatedAt) {
      return;
    }
    this.lastState = state;
    this.onState(state);
  }

  async _initPeerSync() {
    try {
      // Load PeerJS dynamically from CDN (graceful fallback to local-only if offline)
      const mod = await import('https://esm.sh/peerjs@1.5.4');
      if (this.destroyed) return;
      const Peer = mod.Peer || mod.default;
      if (!Peer) return;

      const overlayPeerId = `shud-ov-${this.roomId}`;

      if (this.role === 'overlay') {
        this.peer = new Peer(overlayPeerId, { debug: 0 });
        this.peer.on('open', () => {
          if (this.destroyed) return;
          this._emitStatus('ready', `Sẵn sàng nhận từ xa (${this.roomId})`);
        });
        this.peer.on('connection', (conn) => {
          this.conns.add(conn);
          this._emitStatus('connected', `Đã kết nối điều khiển từ xa (${this.conns.size})`);
          conn.on('data', (msg) => {
            if (msg?.type === 'state' && msg.payload) {
              this._receiveState(msg.payload);
            }
          });
          conn.on('close', () => {
            this.conns.delete(conn);
            this._emitStatus(
              this.conns.size > 0 ? 'connected' : 'ready',
              this.conns.size > 0 ? `Đã kết nối (${this.conns.size})` : `Chờ kết nối (${this.roomId})`
            );
          });
        });
        this.peer.on('call', (call) => {
          try {
            call.answer();
            call.on('stream', (remoteStream) => {
              this.onRemoteStream(remoteStream);
            });
          } catch (_) {}
        });
        this.peer.on('error', () => {
          if (!this.destroyed) {
            this._emitStatus('local', 'Đồng bộ nội bộ (Same-device)');
          }
        });
      } else {
        // Controller connects to Overlay Peer and auto-retries every 2.5s until Viewer opens
        this.peer = new Peer(undefined, { debug: 0 });
        this.peer.on('open', () => {
          if (this.destroyed) return;
          this._connectToOverlay(overlayPeerId);
          this._startRetryLoop(overlayPeerId);
        });
        this.peer.on('error', () => {
          if (!this.destroyed && this.conns.size === 0) {
            this._emitStatus('local', `Đang chờ màn hình khán giả (${this.roomId})...`);
          }
        });
      }
    } catch (_) {
      if (!this.destroyed) {
        this._emitStatus('local', 'Đồng bộ nội bộ (Offline/Local)');
      }
    }
  }

  _startRetryLoop(overlayPeerId) {
    clearInterval(this.retryTimer);
    this.retryTimer = setInterval(() => {
      if (this.destroyed || !this.peer || this.peer.destroyed) return;
      if (this.conns.size === 0) {
        this._connectToOverlay(overlayPeerId);
      }
    }, 2800);
  }

  _connectToOverlay(overlayPeerId) {
    if (!this.peer || this.destroyed || this.peer.destroyed) return;
    let conn;
    try {
      conn = this.peer.connect(overlayPeerId, { reliable: true });
    } catch (_) {
      return;
    }
    conn.on('open', () => {
      this.conns.add(conn);
      this._emitStatus('connected', `Đã đồng bộ Overlay (${this.roomId})`);
      if (this.lastState) {
        conn.send({ type: 'state', payload: this.lastState });
      }
      if (this.localStream) {
        this._callOverlayWithStream(overlayPeerId);
      }
    });
    conn.on('close', () => {
      this.conns.delete(conn);
      this._emitStatus('local', 'Overlay đã ngắt · Tự thử nối lại...');
    });
    conn.on('error', () => {
      this.conns.delete(conn);
    });
  }

  reconnect() {
    if (this.role === 'controller' && this.peer && !this.peer.destroyed) {
      this._connectToOverlay(`shud-ov-${this.roomId}`);
    }
  }

  publish(state) {
    this.lastState = state;
    try {
      localStorage.setItem(this._storageKey(), JSON.stringify(state));
    } catch (_) {}
    if (this.bc) {
      try {
        this.bc.postMessage({ type: 'state', payload: state });
      } catch (_) {}
    }
    for (const conn of this.conns) {
      if (conn.open) {
        try {
          conn.send({ type: 'state', payload: state });
        } catch (_) {}
      }
    }
  }

  destroy() {
    this.destroyed = true;
    clearInterval(this.retryTimer);
    if (this.activeCall) {
      try { this.activeCall.close(); } catch (_) {}
    }
    window.removeEventListener('storage', this._onStorageEvent);
    if (this.bc) {
      try { this.bc.close(); } catch (_) {}
    }
    for (const conn of this.conns) {
      try { conn.close(); } catch (_) {}
    }
    this.conns.clear();
    if (this.peer) {
      try { this.peer.destroy(); } catch (_) {}
    }
  }
}

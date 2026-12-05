// Zero-cost real-time sync between Live Controller and Broadcast Overlay
// Layer 1: BroadcastChannel + localStorage (instant same-device sync)
// Layer 2: PeerJS WebRTC DataChannel (cross-device internet sync, 0 VND)

const STORAGE_PREFIX = 'shud_live_state_';

export class LiveSync {
  /**
   * @param {Object} opts
   * @param {'host'|'controller'|'overlay'} opts.role
   *   - 'host': Camera BLV phone — owns fixed Peer ID `shud-host-${roomId}`, accepts unlimited viewers, pushes state + video stream.
   *   - 'overlay': Clean Viewer / OBS — uses random Peer ID, connects to `shud-host-${roomId}` (and falls back to `shud-ctrl-${roomId}`), supports unlimited simultaneous viewers with ZERO unavailable-id collisions.
   *   - 'controller': Live Studio (`live.html`) — owns `shud-ctrl-${roomId}` and also connects to `shud-host-${roomId}` if present.
   * @param {string} opts.roomId
   * @param {boolean} [opts.localOnly] - true for same-page preview iframes so they NEVER steal PeerJS IDs.
   * @param {(state: Object) => void} [opts.onState]
   * @param {(status: { mode: string, peers: number, text: string }) => void} [opts.onStatus]
   * @param {(stream: MediaStream) => void} [opts.onRemoteStream]
   */
  constructor({ role, roomId, localOnly = false, onState, onStatus, onRemoteStream }) {
    this.role = role;
    this.roomId = (roomId || 'DEMO01').toUpperCase().replace(/[^A-Z0-9]/g, '');
    this.localOnly = !!localOnly;
    this.onState = onState || (() => {});
    this.onStatus = onStatus || (() => {});
    this.onRemoteStream = onRemoteStream || (() => {});
    this.lastState = null;
    this.localStream = null;
    this.activeCalls = new Map(); // peerId -> MediaConnection
    this.retryTimer = null;
    this.bc = null;
    this.peer = null;
    this.conns = new Set();
    this.destroyed = false;

    this._initLocalSync();
    if (!this.localOnly) {
      this._initPeerSync();
    } else {
      this._emitStatus('local', 'Xem trước nội bộ');
    }
  }

  attachLocalStream(stream) {
    this.localStream = stream;
    if (this.role === 'host' && this.peer && !this.peer.destroyed) {
      for (const conn of this.conns) {
        if (conn.open && conn.peer) {
          this._callPeerWithStream(conn.peer);
        }
      }
    }
  }

  _callPeerWithStream(remotePeerId) {
    if (!this.localStream || !this.peer || this.peer.destroyed || !remotePeerId) return;
    try {
      const prev = this.activeCalls.get(remotePeerId);
      if (prev) {
        try { prev.close(); } catch (_) {}
      }
      const call = this.peer.call(remotePeerId, this.localStream);
      if (call) {
        this.activeCalls.set(remotePeerId, call);
        call.on('close', () => this.activeCalls.delete(remotePeerId));
      }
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

  async _loadPeerClass() {
    if (typeof window !== 'undefined' && window.Peer) return window.Peer;
    try {
      const mod = await import('https://esm.sh/peerjs@1.5.4');
      return mod.Peer || mod.default || null;
    } catch (_) {
      return null;
    }
  }

  async _initPeerSync() {
    try {
      const Peer = await this._loadPeerClass();
      if (this.destroyed || !Peer) {
        if (!this.destroyed) this._emitStatus('local', 'Không tải được thư viện P2P');
        return;
      }

      const peerOpts = {
        debug: 0,
        config: {
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
            { urls: 'stun:stun.cloudflare.com:3478' },
          ],
        },
      };

      const hostPeerId = `shud-host-${this.roomId}`;
      const ctrlPeerId = `shud-ctrl-${this.roomId}`;

      if (this.role === 'host' || this.role === 'controller') {
        const myId = this.role === 'host' ? hostPeerId : ctrlPeerId;
        this.peer = new Peer(myId, peerOpts);

        this.peer.on('open', () => {
          if (this.destroyed) return;
          this._emitStatus('ready', `Sẵn sàng phát (${this.roomId})`);
        });

        this.peer.on('disconnected', () => {
          if (!this.destroyed && this.peer && !this.peer.destroyed) {
            setTimeout(() => {
              try { this.peer.reconnect(); } catch (_) {}
            }, 1200);
          }
        });

        this.peer.on('connection', (conn) => {
          this.conns.add(conn);
          const notifyConnected = () => {
            this._emitStatus('connected', `Đã nối ${this.conns.size} màn hình (${this.roomId})`);
            if (this.lastState && conn.open) {
              try { conn.send({ type: 'state', payload: this.lastState }); } catch (_) {}
            }
            if (this.role === 'host' && this.localStream && conn.peer) {
              this._callPeerWithStream(conn.peer);
            }
          };
          if (conn.open) {
            notifyConnected();
          } else {
            conn.on('open', notifyConnected);
          }
          conn.on('data', (msg) => {
            if (msg?.type === 'state' && msg.payload) {
              this._receiveState(msg.payload);
            } else if (msg?.type === 'request_state' && conn.open) {
              if (this.lastState) {
                try { conn.send({ type: 'state', payload: this.lastState }); } catch (_) {}
              }
              if (this.role === 'host' && this.localStream && conn.peer) {
                this._callPeerWithStream(conn.peer);
              }
            }
          });
          conn.on('close', () => {
            this.conns.delete(conn);
            const c = this.activeCalls.get(conn.peer);
            if (c) {
              try { c.close(); } catch (_) {}
              this.activeCalls.delete(conn.peer);
            }
            this._emitStatus(
              this.conns.size > 0 ? 'connected' : 'ready',
              this.conns.size > 0 ? `Đã nối ${this.conns.size} màn hình` : `Chờ khán giả (${this.roomId})`
            );
          });
        });

        this.peer.on('error', (err) => {
          if (this.destroyed) return;
          const code = err?.type || 'error';
          this._emitStatus('local', `Đang chờ P2P (${code})`);
        });

        this._onVisibility = () => {
          if (document.visibilityState === 'visible' && !this.destroyed && this.peer && !this.peer.destroyed) {
            if (this.peer.disconnected) {
              try { this.peer.reconnect(); } catch (_) {}
            }
          }
        };
        document.addEventListener('visibilitychange', this._onVisibility);
      } else {
        // VIEWER ('overlay'): random unique Peer ID -> connects to Host (`shud-host-${roomId}`) or Studio (`shud-ctrl-${roomId}`)
        // Supports unlimited simultaneous viewers with ZERO `unavailable-id` errors!
        this.peer = new Peer(undefined, peerOpts);
        this.peer.on('open', () => {
          if (this.destroyed) return;
          this._emitStatus('local', `Đang tìm máy BLV (${this.roomId})...`);
          this._connectViewerTo(hostPeerId);
          this._connectViewerTo(ctrlPeerId);
          this._startViewerRetryLoop(hostPeerId, ctrlPeerId);
        });
        this.peer.on('disconnected', () => {
          if (!this.destroyed && this.peer && !this.peer.destroyed) {
            setTimeout(() => {
              try { this.peer.reconnect(); } catch (_) {}
            }, 1200);
          }
        });
        this.peer.on('call', (call) => {
          try {
            call.answer();
            call.on('stream', (remoteStream) => {
              this.onRemoteStream(remoteStream);
            });
          } catch (_) {}
        });
        this.peer.on('error', (err) => {
          if (!this.destroyed && this.conns.size === 0) {
            const code = err?.type || '';
            this._emitStatus(
              'local',
              code === 'peer-unavailable'
                ? `Đang chờ máy BLV mở Camera (${this.roomId})...`
                : `Đang thử nối lại (${code})...`
            );
          }
        });
      }
    } catch (_) {
      if (!this.destroyed) {
        this._emitStatus('local', 'Đồng bộ nội bộ (Offline/Local)');
      }
    }
  }

  _startViewerRetryLoop(hostPeerId, ctrlPeerId) {
    clearInterval(this.retryTimer);
    this.retryTimer = setInterval(() => {
      if (this.destroyed || !this.peer || this.peer.destroyed) return;
      if (this.peer.disconnected) {
        try { this.peer.reconnect(); } catch (_) {}
        return;
      }
      if (this.conns.size === 0) {
        this._connectViewerTo(hostPeerId);
        this._connectViewerTo(ctrlPeerId);
      }
    }, 2600);
  }

  _connectViewerTo(targetPeerId) {
    if (!this.peer || this.destroyed || this.peer.destroyed || this.peer.disconnected) return;
    for (const existing of this.conns) {
      if (existing.peer === targetPeerId && existing.open) return;
    }
    let conn;
    try {
      conn = this.peer.connect(targetPeerId, { reliable: true });
    } catch (_) {
      return;
    }
    conn.on('open', () => {
      this.conns.add(conn);
      this._emitStatus('connected', `Đã kết nối phòng ${this.roomId}`);
      try { conn.send({ type: 'request_state' }); } catch (_) {}
    });
    conn.on('data', (msg) => {
      if (msg?.type === 'state' && msg.payload) {
        this._receiveState(msg.payload);
      }
    });
    conn.on('close', () => {
      this.conns.delete(conn);
      if (this.conns.size === 0) {
        this._emitStatus('local', `Mất kết nối máy BLV · Đang tự nối lại (${this.roomId})...`);
      }
    });
    conn.on('error', () => {
      this.conns.delete(conn);
    });
  }

  reconnect() {
    if (this.peer && !this.peer.destroyed && this.peer.disconnected) {
      try { this.peer.reconnect(); } catch (_) {}
    }
    if (this.role === 'overlay') {
      this._connectViewerTo(`shud-host-${this.roomId}`);
      this._connectViewerTo(`shud-ctrl-${this.roomId}`);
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
    if (this._onVisibility) {
      document.removeEventListener('visibilitychange', this._onVisibility);
    }
    for (const call of this.activeCalls.values()) {
      try { call.close(); } catch (_) {}
    }
    this.activeCalls.clear();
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

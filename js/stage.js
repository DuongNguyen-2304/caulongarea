// Interactive frame view: court calibration (click/drag 4 corners) and player assignment (click a box).
import { Court, orderCorners } from './court.js';
import { t } from './i18n.js';

const MAX_PX = 2560 * 1440;   // display canvas cap: a 4K frame + border was ~16 M px (WebKit/iOS canvas memory limit)

export class Stage {
  constructor(canvas, { onChange } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onChange = onChange;
    this.mode = 'calibrate';
    this.sport = 'badminton';
    this.frame = null;
    this.points = [];
    this.netPosts = [];          // optional 2 clicked net-post tops for full 3D camera calibration
    this.pickPosts = false;
    this.dragPost = -1;
    this.orientation = 'behind';
    this.dets = [];
    this.labels = new Map();     // det index -> {name, color}
    this.onPickDet = null;
    this.onManualBox = null;
    this.onZoomChange = null;
    this.drag = -1;
    this._padX = 0;
    this._padY = 0;
    this.k = 1;                  // canvas px per frame px (< 1 for big frames, see MAX_PX)
    this.showGuidelines = true;  // Tia dóng mô phỏng kéo dài
    this.manualAdd = false;      // Chế độ thêm thủ công
    this.dragBox = null;         // [x1, y1, x2, y2] khi đang kéo chuột khoanh vùng

    // Tỷ lệ màn hình (Zoom & Pan)
    this.zoom = 1.0;
    this.panX = 0;
    this.panY = 0;
    this.isPanning = false;
    this.panStartX = 0;
    this.panStartY = 0;
    this.spaceDown = false;

    canvas.addEventListener('pointerdown', e => this.down(e));
    canvas.addEventListener('pointermove', e => this.move(e));
    window.addEventListener('pointerup', e => this.up(e));

    // Cuộn chuột để phóng to / thu nhỏ khung hình trực quan
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      const rect = this.canvas.getBoundingClientRect();
      const cx = e.clientX - rect.left - rect.width / 2;
      const cy = e.clientY - rect.top - rect.height / 2;
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      this.setZoom(this.zoom * factor, cx, cy);
    }, { passive: false });

    // Giữ phím Cách (Space) để chuyển sang chế độ bàn tay kéo canvas (Pan)
    window.addEventListener('keydown', e => {
      if (e.code === 'Space' && !['INPUT', 'TEXTAREA'].includes(e.target.tagName)) {
        this.spaceDown = true;
        this.canvas.style.cursor = 'grab';
      }
    });
    window.addEventListener('keyup', e => {
      if (e.code === 'Space') {
        this.spaceDown = false;
        this.canvas.style.cursor = '';
      }
    });

    // Nhấp đúp chuột để đặt lại tỷ lệ vừa màn hình
    canvas.addEventListener('dblclick', () => {
      this.zoomFit();
    });
  }

  get padX() { return this.mode === 'calibrate' ? (this._padX || 0) : 0; }
  set padX(v) { this._padX = v; }
  get padY() { return this.mode === 'calibrate' ? (this._padY || 0) : 0; }
  set padY(v) { this._padY = v; }
  get pad() { return Math.max(this.padX, this.padY); }

  // Tự động tối ưu vùng đệm quanh video:
  // Video dọc (9:16) giữ đệm ngang gọn (12%) để video hiển thị to rõ, không bị co nhỏ lọt thỏm.
  fitPad() {
    const f = this.frame;
    if (!f) return;
    const isPortrait = f.height > f.width;
    let needX = Math.round((isPortrait ? 0.12 : 0.16) * f.width);
    let needY = Math.round((isPortrait ? 0.10 : 0.16) * f.height);
    for (const [x, y] of this.points) {
      if (x < 0) needX = Math.max(needX, Math.round(-x + 35));
      if (x > f.width) needX = Math.max(needX, Math.round(x - f.width + 35));
      if (y < 0) needY = Math.max(needY, Math.round(-y + 35));
      if (y > f.height) needY = Math.max(needY, Math.round(y - f.height + 35));
    }
    this.padX = needX;
    this.padY = needY;
  }

  // Điều khiển Tỷ lệ màn hình (Zoom & Pan)
  setZoom(z, cx = 0, cy = 0) {
    const oldZ = this.zoom;
    const newZ = Math.min(Math.max(+z || 1, 0.4), 4.5);
    if (Math.abs(newZ - oldZ) < 0.005) return;
    if (cx !== 0 || cy !== 0) {
      const factor = newZ / oldZ;
      this.panX = cx - (cx - this.panX) * factor;
      this.panY = cy - (cy - this.panY) * factor;
    } else if (newZ === 1.0) {
      this.panX = 0; this.panY = 0;
    }
    this.zoom = newZ;
    this.applyTransform();
  }

  zoomIn() { this.setZoom(this.zoom * 1.25); }
  zoomOut() { this.setZoom(this.zoom / 1.25); }
  zoomReset() { this.setZoom(1.0); this.panX = 0; this.panY = 0; this.applyTransform(); }
  zoomFit() { this.zoomReset(); }

  applyTransform() {
    this.canvas.style.transformOrigin = 'center center';
    this.canvas.style.transform = `translate(${Math.round(this.panX)}px, ${Math.round(this.panY)}px) scale(${this.zoom.toFixed(3)})`;
    this.onZoomChange?.(this.zoom);
  }

  setFrame(frame) {
    this.frame = frame;
    this.fitPad();
    this.draw();
  }
  setMode(mode) { this.mode = mode; this.fitPad(); this.draw(); }
  setSport(sport) { this.sport = sport; this.draw(); }

  toImage(e) {
    const r = this.canvas.getBoundingClientRect(), k = this.canvas.width / this.k / r.width;
    return [(e.clientX - r.left) * k - this.padX, (e.clientY - r.top) * k - this.padY];
  }
  // image px per CSS px, so handles stay the same on-screen size on a phone and a desktop
  unit() { const w = this.canvas.getBoundingClientRect().width; return w ? this.canvas.width / this.k / w : 1; }
  hitRadius(e) { return (e.pointerType === 'touch' ? 28 : 14) * this.unit(); }

  down(e) {
    if (!this.frame) return;
    // Nhấp chuột giữa (button 1) hoặc đang giữ phím Space: di chuyển camera (pan)
    if (e.button === 1 || this.spaceDown) {
      this.isPanning = true;
      this.panStartX = e.clientX - this.panX;
      this.panStartY = e.clientY - this.panY;
      this.canvas.setPointerCapture(e.pointerId);
      this.canvas.style.cursor = 'grabbing';
      return;
    }

    const [x, y] = this.toImage(e);
    if (this.mode === 'calibrate') {
      // Allow dragging an existing net-post handle anytime, or clicking to place when pickPosts mode is active
      if (this.netPosts.length > 0) {
        const pi = this.netPosts.findIndex(p => Math.hypot(p[0] - x, p[1] - y) < this.hitRadius(e));
        if (pi >= 0) { this.dragPost = pi; this.canvas.setPointerCapture(e.pointerId); this.draw(); return; }
      }
      if (this.pickPosts) {
        if (this.netPosts.length < 2) {
          this.netPosts.push([x, y]);
          this.dragPost = this.netPosts.length - 1;
          this.canvas.setPointerCapture(e.pointerId);
          this.draw(); this.onChange?.(); return;
        }
        const nearP = Math.hypot(this.netPosts[0][0] - x, this.netPosts[0][1] - y) <= Math.hypot(this.netPosts[1][0] - x, this.netPosts[1][1] - y) ? 0 : 1;
        this.netPosts[nearP] = [x, y];
        this.dragPost = nearP;
        this.canvas.setPointerCapture(e.pointerId);
        this.draw(); return;
      }
      const i = this.points.findIndex(p => Math.hypot(p[0] - x, p[1] - y) < this.hitRadius(e));
      if (i >= 0) { this.drag = i; this.canvas.setPointerCapture(e.pointerId); this.draw(); return; }
      if (this.points.length < 4) {
        // keep dragging the new corner too: on touch the finger covers it, the loupe shows where it lands
        this.points.push([x, y]); this.drag = this.points.length - 1; this.canvas.setPointerCapture(e.pointerId);
        this.draw(); this.onChange?.(); return;
      }
      // all 4 set: snap the nearest corner to the click and keep dragging it
      let near = 0;
      this.points.forEach((p, j) => { if (Math.hypot(p[0] - x, p[1] - y) < Math.hypot(this.points[near][0] - x, this.points[near][1] - y)) near = j; });
      this.points[near] = [x, y]; this.drag = near; this.canvas.setPointerCapture(e.pointerId); this.draw();
    } else if (this.mode === 'assign') {
      let best = -1, area = Infinity;
      if (!this.manualAdd) {
        this.dets.forEach((d, i) => {
          const [x1, y1, x2, y2] = d.box, a = (x2 - x1) * (y2 - y1);
          if (x >= x1 && x <= x2 && y >= y1 && y <= y2 && a < area) { best = i; area = a; }
        });
      }
      if (best >= 0) {
        this.onPickDet?.(best);
      } else {
        // Chế độ thêm thủ công hoặc kéo thả khoanh vùng trên video
        this.dragBox = [x, y, x, y];
        this.canvas.setPointerCapture(e.pointerId);
        this.draw();
      }
    }
  }

  move(e) {
    if (this.isPanning) {
      this.panX = e.clientX - this.panStartX;
      this.panY = e.clientY - this.panStartY;
      this.applyTransform();
      return;
    }

    const [x, y] = this.toImage(e);
    if (this.mode === 'calibrate' && this.dragPost >= 0) {
      this.netPosts[this.dragPost] = [x, y];
      this.draw();
    } else if (this.mode === 'calibrate' && this.drag >= 0) {
      this.points[this.drag] = [x, y];
      this.draw();
    } else if (this.mode === 'assign' && this.dragBox) {
      this.dragBox[2] = x;
      this.dragBox[3] = y;
      this.draw();
    }
  }

  up(e) {
    if (this.isPanning) {
      this.isPanning = false;
      this.canvas.style.cursor = this.spaceDown ? 'grab' : '';
      return;
    }

    if (this.dragPost >= 0) {
      this.dragPost = -1;
      this.draw();
      this.onChange?.();
    }
    if (this.drag >= 0) {
      this.drag = -1;
      this.points = orderCorners(this.points); // any click order; saved as TL, TR, BR, BL
      this.draw();
      this.onChange?.();
    }
    if (this.dragBox) {
      const f = this.frame;
      const [x1, y1, x2, y2] = this.dragBox;
      this.dragBox = null;
      const minX = Math.min(x1, x2), maxX = Math.max(x1, x2);
      const minY = Math.min(y1, y2), maxY = Math.max(y1, y2);
      const bw = maxX - minX, bh = maxY - minY;
      const s = (f?.height || 720) / 720;
      let finalBox = null;

      if (bw >= 15 && bh >= 25 && f) {
        // Người dùng kéo thả chuột khoanh vùng cầu thủ
        const bx1 = Math.max(0, Math.min(minX, f.width));
        const by1 = Math.max(0, Math.min(minY, f.height));
        const bx2 = Math.max(0, Math.min(maxX, f.width));
        const by2 = Math.min(f.height, by1 + bh);
        if (bx2 - bx1 >= 10 && by2 - by1 >= 20) {
          finalBox = [bx1, by1, bx2, by2];
        }
      } else if (f && (this.manualAdd || this.mode === 'assign')) {
        // Nhấp chuột 1 điểm: tạo khung kích thước chuẩn quanh vị trí nhấp (chân tại y1)
        const defW = Math.round(50 * s), defH = Math.round(120 * s);
        const bx1 = Math.max(0, Math.min(x1 - defW / 2, f.width - defW));
        const by1 = Math.max(0, Math.min(y1 - defH, f.height - defH));
        const bx2 = Math.min(f.width, bx1 + defW);
        const by2 = Math.min(f.height, by1 + defH);
        finalBox = [bx1, by1, bx2, by2];
      }

      if (finalBox) {
        this.onManualBox?.(finalBox);
      }
      this.draw();
    }
  }

  undo() {
    if (this.pickPosts && this.netPosts.length) { this.netPosts.pop(); this.draw(); this.onChange?.(); return; }
    this.points.pop(); this.draw(); this.onChange?.();
  }
  reset() { this.points = []; this.netPosts = []; this.pickPosts = false; this.fitPad(); this.draw(); this.onChange?.(); }

  court() {
    if (this.points.length !== 4) return null;
    try { return new Court(this.points, this.orientation, null, this.sport, this.netPosts.length === 2 ? this.netPosts : null); } catch { return null; }
  }

  draw() {
    const f = this.frame, ctx = this.ctx;
    if (!f) return;
    const padX = this.padX, padY = this.padY;
    const W = f.width + padX * 2, H = f.height + padY * 2;
    this.k = Math.min(1, Math.sqrt(MAX_PX / (W * H)));   // drawing stays in frame px, scaled down to the canvas
    const cw = Math.round(W * this.k), ch = Math.round(H * this.k);
    if (this.canvas.width !== cw || this.canvas.height !== ch) { this.canvas.width = cw; this.canvas.height = ch; }
    ctx.setTransform(this.k, 0, 0, this.k, 0, 0);
    ctx.fillStyle = '#050810'; ctx.fillRect(0, 0, W, H);
    // Draw subtle border guides around the real video frame
    ctx.strokeStyle = 'rgba(212, 248, 44, 0.35)'; ctx.lineWidth = Math.max(1, 1.5 * this.unit());
    ctx.strokeRect(padX, padY, f.width, f.height);
    ctx.drawImage(f, padX, padY);
    const s = f.height / 720;
    ctx.save();
    ctx.translate(padX, padY);
    if (this.mode === 'calibrate') {
      const court = this.court(), u = this.unit();
      if (court) {
        court.drawLines(ctx, '#00ff66', Math.max(2.5 * s, 2 * u));
        if (court.has3D) {
          court.drawNet3D(ctx, '#00E5FF', Math.max(2.5 * s, 2 * u));
        } else if (this.pickPosts) {
          // Highlight the 2 ground net-post bases so the user knows where to mark the tops above them
          for (const [bx, by] of court.postBases()) {
            const [gx, gy] = court.toImg(bx, by);
            if (!Number.isFinite(gx)) continue;
            ctx.save();
            ctx.strokeStyle = 'rgba(0, 229, 255, 0.85)';
            ctx.lineWidth = 2 * u;
            ctx.setLineDash([5 * u, 4 * u]);
            ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx, Math.max(0, gy - 110 * s)); ctx.stroke();
            ctx.fillStyle = '#00E5FF';
            ctx.beginPath(); ctx.arc(gx, gy, 5 * u, 0, Math.PI * 2); ctx.fill();
            ctx.restore();
          }
        }
        if (this.showGuidelines) {
          court.drawExtendedGuidelines(ctx, Math.max(1.5 * s, 1.2 * u));
        }
      } else if (this.showGuidelines) {
        // Tia dóng mô phỏng trung gian khi mới chấm 2 hoặc 3 điểm
        if (this.points.length === 2) {
          const [p0, p1] = this.points;
          const dx = p1[0] - p0[0], dy = p1[1] - p0[1], len = Math.hypot(dx, dy) || 1;
          const ex0 = [p0[0] - (dx / len) * 2000, p0[1] - (dy / len) * 2000];
          const ex1 = [p1[0] + (dx / len) * 2000, p1[1] + (dy / len) * 2000];
          ctx.save();
          ctx.strokeStyle = 'rgba(212, 248, 44, 0.85)';
          ctx.lineWidth = Math.max(1.5 * s, 1.2 * u);
          ctx.setLineDash([10 * s, 6 * s]);
          ctx.beginPath(); ctx.moveTo(ex0[0], ex0[1]); ctx.lineTo(ex1[0], ex1[1]); ctx.stroke();
          ctx.restore();
        } else if (this.points.length === 3) {
          const [p0, p1, p2] = this.points;
          ctx.save();
          ctx.strokeStyle = 'rgba(212, 248, 44, 0.85)';
          ctx.lineWidth = Math.max(1.5 * s, 1.2 * u);
          ctx.setLineDash([10 * s, 6 * s]);
          ctx.beginPath();
          ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]);
          ctx.stroke();
          // Dự đoán góc 4 theo hình bình hành phối cảnh
          const p3 = [p0[0] + p2[0] - p1[0], p0[1] + p2[1] - p1[1]];
          ctx.strokeStyle = 'rgba(255, 196, 0, 0.8)';
          ctx.beginPath();
          ctx.moveTo(p2[0], p2[1]); ctx.lineTo(p3[0], p3[1]); ctx.lineTo(p0[0], p0[1]);
          ctx.stroke();
          ctx.fillStyle = 'rgba(255, 196, 0, 0.25)';
          ctx.beginPath(); ctx.arc(p3[0], p3[1], 12 * u, 0, Math.PI * 2); ctx.fill();
          ctx.beginPath(); ctx.arc(p3[0], p3[1], 12 * u, 0, Math.PI * 2); ctx.stroke();
          ctx.font = `bold ${Math.round(12 * u)}px "Be Vietnam Pro", sans-serif`;
          ctx.fillStyle = '#ffc400';
          ctx.fillText('📐 Góc 4 (Gợi ý mô phỏng)', p3[0] + 16 * u, p3[1] + 4 * u);
          ctx.restore();
        }
      }
      ctx.font = `bold ${Math.round(13 * u)}px "Be Vietnam Pro", sans-serif`;
      const ord = orderCorners(this.points);   // corner names only once all 4 are set (click order is free)
      this.points.forEach(([x, y], i) => {
        ctx.fillStyle = i === this.drag ? '#FF5A36' : '#D4F82C'; ctx.strokeStyle = '#050810'; ctx.lineWidth = 2.5 * u;
        ctx.beginPath(); ctx.arc(x, y, 7.5 * u, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#fff'; ctx.strokeStyle = 'rgba(0,0,0,0.85)'; ctx.lineWidth = 3 * u;
        const label = ord.length === 4 ? t(`corner.${ord.indexOf(this.points[i])}`) : String(i + 1);
        ctx.strokeText(label, x + 10 * u, y - 9 * u); ctx.fillText(label, x + 10 * u, y - 9 * u);
      });
      // Render 2 net-post top handles
      this.netPosts.forEach(([px, py], i) => {
        ctx.fillStyle = i === this.dragPost ? '#FF5A36' : '#00E5FF'; ctx.strokeStyle = '#050810'; ctx.lineWidth = 2.5 * u;
        ctx.beginPath(); ctx.arc(px, py, 7 * u, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#00E5FF'; ctx.strokeStyle = 'rgba(0,0,0,0.85)'; ctx.lineWidth = 3 * u;
        const lbl = `Cột ${i + 1}`;
        ctx.strokeText(lbl, px + 10 * u, py - 8 * u); ctx.fillText(lbl, px + 10 * u, py - 8 * u);
      });
    } else if (this.mode === 'assign') {
      ctx.font = `${Math.round(22 * s)}px "Be Vietnam Pro", sans-serif`;
      this.dets.forEach((d, i) => {
        const [x1, y1, x2, y2] = d.box, lab = this.labels.get(i);
        ctx.lineWidth = 3 * s; ctx.strokeStyle = lab ? lab.color : 'rgba(255,255,255,0.7)';
        ctx.setLineDash(lab ? [] : [8 * s, 6 * s]); ctx.strokeRect(x1, y1, x2 - x1, y2 - y1); ctx.setLineDash([]);
        if (lab) {
          const tw = ctx.measureText(lab.name).width + 16 * s;
          ctx.fillStyle = lab.color; ctx.fillRect(x1, y1 - 32 * s, tw, 30 * s);
          ctx.fillStyle = '#04121f'; ctx.fillText(lab.name, x1 + 8 * s, y1 - 10 * s);
        }
      });
      // Vẽ khung đang kéo chuột khoanh vùng thủ công
      if (this.dragBox) {
        ctx.save();
        const [x1, y1, x2, y2] = this.dragBox;
        const rx = Math.min(x1, x2), ry = Math.min(y1, y2);
        const rw = Math.abs(x2 - x1), rh = Math.abs(y2 - y1);
        ctx.fillStyle = 'rgba(212, 248, 44, 0.2)';
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeStyle = '#D4F82C';
        ctx.lineWidth = Math.max(2.5 * s, 2);
        ctx.setLineDash([8 * s, 4 * s]);
        ctx.strokeRect(rx, ry, rw, rh);
        ctx.font = `bold ${Math.round(13 * s)}px "Be Vietnam Pro", sans-serif`;
        ctx.fillStyle = '#D4F82C';
        ctx.fillText(`🎯 ${Math.round(rw)} × ${Math.round(rh)} px`, rx + 4, ry - 6);
        ctx.restore();
      }
    }
    ctx.restore();
    if (this.mode === 'calibrate' && (this.drag >= 0 || this.dragPost >= 0)) {
      this.drawLoupe(this.dragPost >= 0 ? this.netPosts[this.dragPost] : this.points[this.drag]);
    }
    if (this.mode === 'assign' && this.manualAdd) {
      // Thanh thông báo hướng dẫn thêm thủ công nổi trên góc canvas
      ctx.save();
      ctx.fillStyle = 'rgba(7, 11, 18, 0.9)';
      ctx.strokeStyle = '#D4F82C';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') ctx.roundRect(16, 16, 460, 36, 8);
      else ctx.rect(16, 16, 460, 36);
      ctx.fill(); ctx.stroke();
      ctx.font = 'bold 13px "Be Vietnam Pro", sans-serif';
      ctx.fillStyle = '#D4F82C';
      ctx.fillText('🎯 Kéo thả chuột để khoanh vùng người chơi trên video', 30, 39);
      ctx.restore();
    }
  }

  // magnified view of the dragged corner, in the top corner away from it
  drawLoupe([x, y]) {
    const ctx = this.ctx, u = this.unit(), D = 120 * u, zoom = 3, r = D / 2 / zoom, m = 8 * u;
    const CW = this.canvas.width / this.k;
    const cx = x + this.padX < CW / 2 ? CW - m - D / 2 : m + D / 2, cy = m + D / 2;
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, D / 2, 0, Math.PI * 2); ctx.fillStyle = '#0b1220'; ctx.fill(); ctx.clip();
    ctx.drawImage(this.frame, x - r, y - r, 2 * r, 2 * r, cx - D / 2, cy - D / 2, D, D);   // raw frame: the dot would hide the target
    ctx.restore();
    ctx.strokeStyle = '#ffc400'; ctx.lineWidth = 1.5 * u;
    ctx.beginPath(); ctx.moveTo(cx - D / 2, cy); ctx.lineTo(cx + D / 2, cy); ctx.moveTo(cx, cy - D / 2); ctx.lineTo(cx, cy + D / 2); ctx.stroke();
    ctx.strokeStyle = '#00e5ff'; ctx.lineWidth = 2 * u;
    ctx.beginPath(); ctx.arc(cx, cy, D / 2, 0, Math.PI * 2); ctx.stroke();
  }
}

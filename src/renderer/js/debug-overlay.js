// Spatial Coordinate Alignment Debug Overlay (strictly click-through: pointer-events: none)
// Draws thin colored bounding frames for:
//   1. Active window bounds & highlighted top perch edge (`window.y`)
//   2. Filtered targetable UI elements (`t1`, `t2`, ...)
//   3. Currently targeted element (`capri.targetElement`) & standing spot
//   4. Pet footprint & spatial telemetry HUD

const C_GREEN = '#36ff7a';
const C_GREEN_DIM = 'rgba(54, 255, 122, 0.42)';
const C_RED = '#ff2152';
const C_AMBER = '#ffd166';
const C_VIOLET = 'rgba(155, 107, 255, 0.55)';
const C_CYAN = 'rgba(61, 214, 255, 0.72)';
const C_BG = 'rgba(16, 12, 24, 0.82)';
const C_TEXT = '#fff4f6';

export class DebugOverlay {
  constructor(canvas, { capri, host } = {}) {
    this.canvas = canvas;
    this.ctx = canvas?.getContext?.('2d') || null;
    this.capri = capri;
    this.host = host;
    this.enabled = false;
    this.size = { w: window.innerWidth || 1920, h: window.innerHeight || 1080 };
    this.windowsData = null;
    this.observation = null;
    this.autonomyMode = 'confirm-all';
    this.actionLog = [];
    this.lastAction = null;
    this._raf = 0;

    if (this.canvas) {
      this.resize(this.size.w, this.size.h);
    }
  }

  resize(width, height) {
    if (!this.canvas || !this.ctx) return;
    const dpr = window.devicePixelRatio || 1;
    this.size = { w: width, h: height, dpr };
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.enabled) this.scheduleDraw();
  }

  setEnabled(on) {
    const next = Boolean(on);
    if (next === this.enabled) return;
    this.enabled = next;
    if (!this.canvas) return;
    this.canvas.hidden = !next;
    if (!next) {
      if (this._raf) {
        cancelAnimationFrame(this._raf);
        this._raf = 0;
      }
      this.ctx?.clearRect(0, 0, this.size.w, this.size.h);
      return;
    }
    // Fetch fresh spatial observation when toggled on if none cached yet
    if (!this.observation && this.host?.observeDesktop) {
      this.host.observeDesktop({ scope: 'auto', maxDepth: 16, maxElements: 350, timeoutMs: 3200 })
        .then((obs) => {
          if (obs) this.setObservation(obs);
        })
        .catch(() => {});
    }
    this.scheduleDraw();
  }

  toggle() {
    this.setEnabled(!this.enabled);
    return this.enabled;
  }

  setWindows(data) {
    this.windowsData = data;
    if (this.enabled) this.scheduleDraw();
  }

  setObservation(obs) {
    this.observation = obs;
    if (this.enabled) this.scheduleDraw();
  }

  setAutonomyMode(mode) {
    this.autonomyMode = String(mode || 'confirm-all');
    if (this.enabled) this.scheduleDraw();
  }

  setActionLog(log = [], latest = null) {
    this.actionLog = Array.isArray(log) ? log.slice(0, 8) : [];
    this.lastAction = latest || this.actionLog[0] || null;
    if (this.enabled) this.scheduleDraw();
  }

  scheduleDraw() {
    if (!this.enabled || !this.ctx || this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = 0;
      if (this.enabled) this.draw();
    });
  }

  resolveActiveWindow() {
    const wins = this.windowsData?.wins || [];
    const fg = this.windowsData?.fg || 0;
    const fromWatch = wins.find((w) => w.id === fg) || this.windowsData?.activeWindow || wins[0] || null;
    if (fromWatch) {
      return {
        id: fromWatch.id,
        title: fromWatch.title || '',
        x: fromWatch.x,
        y: fromWatch.y,
        w: fromWatch.w ?? fromWatch.bounds?.width ?? 0,
        h: fromWatch.h ?? fromWatch.bounds?.height ?? 0,
        isFullscreen: Boolean(fromWatch.isFullscreen || fromWatch.fullscreen),
        isMinimized: Boolean(fromWatch.isMinimized),
      };
    }
    const obsWin = this.observation?.spatial?.activeWindow || this.observation?.activeWindow;
    if (obsWin) {
      const b = obsWin.overlayBounds || obsWin.bounds || { x: 0, y: 0, width: 0, height: 0 };
      return {
        id: obsWin.windowId || obsWin.hwnd || 0,
        title: obsWin.title || '',
        x: b.x,
        y: b.y,
        w: b.width,
        h: b.height,
        isFullscreen: Boolean(obsWin.isFullscreen),
        isMinimized: Boolean(obsWin.isMinimized),
      };
    }
    return null;
  }

  drawPill(x, y, text, borderColor = C_GREEN) {
    const { ctx } = this;
    ctx.save();
    ctx.font = '600 10px "JetBrains Mono", Consolas, monospace';
    const padX = 6;
    const h = 17;
    const w = Math.ceil(ctx.measureText(text).width) + padX * 2;
    const cx = Math.max(4, Math.min(this.size.w - w - 4, Math.round(x)));
    const cy = Math.max(4, Math.min(this.size.h - h - 4, Math.round(y)));

    ctx.fillStyle = C_BG;
    ctx.fillRect(cx, cy, w, h);
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1;
    ctx.strokeRect(cx + 0.5, cy + 0.5, w - 1, h - 1);

    ctx.fillStyle = C_TEXT;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, cx + padX, cy + h * 0.5 + 0.5);
    ctx.restore();
  }

  draw() {
    const { ctx, capri } = this;
    if (!ctx) return;
    ctx.clearRect(0, 0, this.size.w, this.size.h);

    const activeWin = this.resolveActiveWindow();

    // 1. Active Window Outline & Top Perch Edge
    if (activeWin && activeWin.w > 0 && activeWin.h > 0 && !activeWin.isMinimized) {
      const wx = Math.round(activeWin.x) + 0.5;
      const wy = Math.round(activeWin.y) + 0.5;
      const ww = Math.round(activeWin.w);
      const wh = Math.round(activeWin.h);

      ctx.save();
      ctx.strokeStyle = C_GREEN_DIM;
      ctx.lineWidth = 1;
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(wx, wy, ww, wh);
      ctx.setLineDash([]);

      // Highlighted top perch ledge (`window.y`)
      ctx.strokeStyle = C_GREEN;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(wx, wy);
      ctx.lineTo(wx + ww, wy);
      ctx.stroke();

      // Sitable range end-ticks along top edge
      if (ww > 100) {
        const leftLedge = wx + 40;
        const rightLedge = wx + ww - 45;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(leftLedge, wy - 5);
        ctx.lineTo(leftLedge, wy + 5);
        ctx.moveTo(rightLedge, wy - 5);
        ctx.lineTo(rightLedge, wy + 5);
        ctx.stroke();
      }
      ctx.restore();

      const isPerched = capri?.attachedWindowId && capri.attachedWindowId === activeWin.id;
      const shortTitle = (activeWin.title || 'Window').slice(0, 32);
      const winLabel = `WIN #${activeWin.id} "${shortTitle}" [${Math.round(activeWin.x)},${Math.round(activeWin.y)} ${ww}×${wh}]${isPerched ? ' · PERCHED' : ''}`;
      this.drawPill(wx, wy > 24 ? wy - 20 : wy + 4, winLabel, C_GREEN);
    }

    // 2. Targetable UI Elements (thin violet dotted boxes with short IDs)
    const rawTargets = this.observation?.targetableElements || [];
    const obsWin = this.observation?.spatial?.activeWindow;
    let shiftX = 0;
    let shiftY = 0;
    if (activeWin && obsWin && obsWin.windowId === activeWin.id && obsWin.bounds) {
      shiftX = activeWin.x - obsWin.bounds.x;
      shiftY = activeWin.y - obsWin.bounds.y;
    }

    for (const el of rawTargets) {
      if (!el?.bounds) continue;
      if (capri?.targetElement?.id === el.id) continue; // drawn prominently in step 3
      const bx = Math.round(el.bounds.x + shiftX) + 0.5;
      const by = Math.round(el.bounds.y + shiftY) + 0.5;
      const bw = Math.round(el.bounds.width);
      const bh = Math.round(el.bounds.height);
      if (bw <= 0 || bh <= 0) continue;

      ctx.save();
      ctx.strokeStyle = C_VIOLET;
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 3]);
      ctx.strokeRect(bx, by, bw, bh);
      ctx.setLineDash([]);
      ctx.font = '600 9px "JetBrains Mono", Consolas, monospace';
      ctx.fillStyle = C_BG;
      const tag = `${el.id}:${el.role}`;
      const tw = Math.ceil(ctx.measureText(tag).width) + 6;
      ctx.fillRect(bx, Math.max(2, by - 13), tw, 12);
      ctx.fillStyle = '#c8b6ff';
      ctx.fillText(tag, bx + 3, Math.max(11, by - 4));
      ctx.restore();
    }

    // 3. Currently Targeted Element (`capri.targetElement`)
    const target = capri?.targetElement;
    if (target?.bounds) {
      const tx = Math.round(target.bounds.x) + 0.5;
      const ty = Math.round(target.bounds.y) + 0.5;
      const tw = Math.round(target.bounds.w ?? target.bounds.width ?? 0);
      const th = Math.round(target.bounds.h ?? target.bounds.height ?? 0);
      if (tw > 0 && th > 0) {
        ctx.save();
        ctx.strokeStyle = C_RED;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(tx, ty, tw, th);

        // Corner brackets in amber
        const arm = Math.min(10, tw * 0.35, th * 0.35);
        ctx.strokeStyle = C_AMBER;
        ctx.lineWidth = 2;
        const corners = [
          [tx, ty, 1, 1],
          [tx + tw, ty, -1, 1],
          [tx, ty + th, 1, -1],
          [tx + tw, ty + th, -1, -1],
        ];
        for (const [cx, cy, sx, sy] of corners) {
          ctx.beginPath();
          ctx.moveTo(cx, cy + sy * arm);
          ctx.lineTo(cx, cy);
          ctx.lineTo(cx + sx * arm, cy);
          ctx.stroke();
        }

        // Connector line to Capri's feet/spot
        if (capri?.pos) {
          ctx.strokeStyle = 'rgba(255, 33, 82, 0.55)';
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(tx + tw * 0.5, ty + th * 0.5);
          ctx.lineTo(capri.pos.x, capri.pos.y - 90 * (capri.scale || 0.6));
          ctx.stroke();
          ctx.setLineDash([]);
        }
        ctx.restore();

        const tLabel = `TARGET ${target.id || ''} [${target.reaction}] "${target.label || ''}" (${Math.round(tx)},${Math.round(ty)} ${tw}×${th})`;
        this.drawPill(tx, ty > 24 ? ty - 20 : ty + th + 4, tLabel, C_RED);
      }
    }

    // 4. Last Executed Action Highlight (Target Box + Exact Click Point Crosshair + Approval Badge)
    if (this.lastAction) {
      const act = this.lastAction;
      const statusColor = act.status === 'ok'
        ? C_GREEN
        : (act.status === 'blocked' || act.approval === 'killswitch' ? C_RED : C_AMBER);

      if (act.targetBounds && act.targetBounds.width > 0 && act.targetBounds.height > 0) {
        const ax = Math.round(act.targetBounds.x) + 0.5;
        const ay = Math.round(act.targetBounds.y) + 0.5;
        const aw = Math.round(act.targetBounds.width);
        const ah = Math.round(act.targetBounds.height);
        ctx.save();
        ctx.strokeStyle = statusColor;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 3]);
        ctx.strokeRect(ax, ay, aw, ah);
        ctx.setLineDash([]);
        ctx.restore();
      }

      if (act.clickPoint && Number.isFinite(act.clickPoint.x) && Number.isFinite(act.clickPoint.y)) {
        const cx = Math.round(act.clickPoint.x);
        const cy = Math.round(act.clickPoint.y);
        ctx.save();
        ctx.strokeStyle = statusColor;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(cx, cy, 8, 0, Math.PI * 2);
        ctx.moveTo(cx - 12, cy + 0.5);
        ctx.lineTo(cx + 12, cy + 0.5);
        ctx.moveTo(cx + 0.5, cy - 12);
        ctx.lineTo(cx + 0.5, cy + 12);
        ctx.stroke();
        ctx.restore();
        const badge = `LAST ACTION [${String(act.status || '').toUpperCase()} · ${String(act.approval || '').toUpperCase()}] @(${cx},${cy})`;
        this.drawPill(cx + 12, cy - 22, badge, statusColor);
      }
    }

    // 5. Pet Body Footprint & Foot Anchor Crosshair
    if (capri?.pos && !capri.stowed) {
      const s = capri.scale || 0.6;
      const halfW = Math.round(58 * s);
      const bodyH = Math.round(255 * s);
      const px = Math.round(capri.pos.x);
      const py = Math.round(capri.pos.y);

      ctx.save();
      ctx.strokeStyle = C_CYAN;
      ctx.lineWidth = 1;
      ctx.strokeRect(px - halfW + 0.5, py - bodyH + 0.5, halfW * 2, bodyH);

      ctx.beginPath();
      ctx.moveTo(px - 7, py + 0.5);
      ctx.lineTo(px + 7, py + 0.5);
      ctx.moveTo(px + 0.5, py - 7);
      ctx.lineTo(px + 0.5, py + 7);
      ctx.stroke();
      ctx.restore();
    }

    // 6. Compact Top-Left Telemetry HUD
    const dpr = (window.devicePixelRatio || 1).toFixed(2);
    const stance = capri?.stance || 'stand';
    const attached = capri?.attachedWindowId || 'none';
    const fsFlag = capri?.fullscreenPassive ? ' · FULLSCREEN-PASSIVE' : '';
    const hud = `DEBUG [Ctrl+Alt+D] · Mode:${this.autonomyMode} · DPI:${dpr}x · Stance:${stance} · Attached:${attached} · Targets:${rawTargets.length}${fsFlag}`;
    this.drawPill(12, 12, hud, C_CYAN);

    // 7. Compact Bottom-Left Action Log Panel (strictly non-interactive click-through)
    if (this.actionLog.length > 0) {
      const entries = this.actionLog.slice(0, 5);
      const panelW = Math.min(540, this.size.w - 24);
      const lineH = 16;
      const pad = 8;
      const panelH = pad * 2 + 16 + entries.length * lineH;
      const px = 12;
      const py = Math.max(40, this.size.h - panelH - 18);

      ctx.save();
      ctx.fillStyle = C_BG;
      ctx.fillRect(px, py, panelW, panelH);
      ctx.strokeStyle = C_CYAN;
      ctx.lineWidth = 1;
      ctx.strokeRect(px + 0.5, py + 0.5, panelW - 1, panelH - 1);

      ctx.font = '600 10px "JetBrains Mono", Consolas, monospace';
      ctx.fillStyle = C_CYAN;
      ctx.textBaseline = 'top';
      ctx.fillText(`ACTION LOG (${this.actionLog.length})`, px + pad, py + pad);

      ctx.font = '400 10px "JetBrains Mono", Consolas, monospace';
      entries.forEach((it, idx) => {
        const y = py + pad + 16 + idx * lineH;
        const timeStr = it.timestamp ? new Date(it.timestamp).toLocaleTimeString([], { hour12: false }) : '--:--:--';
        const st = String(it.status || 'ok').toUpperCase();
        const ap = String(it.approval || 'auto').toUpperCase();
        const color = it.status === 'ok' ? C_GREEN : (it.status === 'blocked' || it.approval === 'killswitch' ? C_RED : C_AMBER);
        ctx.fillStyle = color;
        const text = `[${timeStr}] ${st}/${ap} · ${String(it.summary || it.type || '').slice(0, 58)}`;
        ctx.fillText(text, px + pad, y);
      });
      ctx.restore();
    }
  }
}

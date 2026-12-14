'use strict';

// Feeds the overlay with real-time positions & states of top-level windows and the active
// foreground window (Windows, 120ms lightweight Win32 watcher). Converts OS physical pixels
// (Per-Monitor V2 DPI, negative multi-monitor coords) into overlay logical CSS coordinates.

const path = require('node:path');
const readline = require('node:readline');
const { spawn } = require('node:child_process');
const { screen } = require('electron');
const spatial = require('./spatial');

const SCRIPT = path.join(__dirname, 'windows.ps1').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);

function startWindowWatch({ overlay, onUpdate }) {
  if (process.platform !== 'win32') return { stop() {} };

  let child = null;
  let stopped = false;
  let restarts = 0;

  const handle = overlay.getNativeWindowHandle();
  const self = handle.length >= 8 ? handle.readBigUInt64LE(0) : BigInt(handle.readUInt32LE(0));

  const toOverlay = (win, overlayBounds) => {
    const norm = spatial.physicalToOverlayRect(
      { x: win.x, y: win.y, width: win.w, height: win.h },
      overlayBounds,
      { screenApi: screen },
    );
    return {
      id: win.id,
      windowId: win.id,
      title: String(win.title || ''),
      x: norm.x,
      y: norm.y,
      w: norm.width,
      h: norm.height,
      bounds: { x: norm.x, y: norm.y, width: norm.width, height: norm.height },
      isMinimized: Boolean(win.min),
      isMaximized: Boolean(win.max),
      isFullscreen: Boolean(win.fullscreen),
      max: Boolean(win.max),
      fullscreen: Boolean(win.fullscreen),
      intersectsOverlay: norm.intersectsOverlay,
      scaleFactor: norm.scaleFactor,
    };
  };

  const start = () => {
    try {
      child = spawn('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        '-File', SCRIPT, String(self), String(process.pid),
      ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      console.error('[capri] failed to spawn window watch:', err.message);
      return;
    }

    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      let snap;
      try {
        snap = JSON.parse(line);
      } catch {
        return;
      }
      if (!overlay || overlay.isDestroyed()) return;
      const bounds = overlay.getBounds();
      const rawWins = Array.isArray(snap.wins) ? snap.wins : [];
      const wins = rawWins
        .map((w) => toOverlay(w, bounds))
        .filter((w) => w.intersectsOverlay);

      const activeWindow = snap.fgWin ? toOverlay(snap.fgWin, bounds) : (wins.find((w) => w.id === snap.fg) || null);
      const isFullscreenOnDisplay = Boolean(
        (activeWindow && activeWindow.isFullscreen && activeWindow.intersectsOverlay) ||
        (wins[0] && wins[0].id === snap.fg && wins[0].isFullscreen && wins[0].intersectsOverlay)
      );

      onUpdate({
        fg: snap.fg || activeWindow?.id || 0,
        taskbar: Boolean(snap.taskbar),
        fullscreen: isFullscreenOnDisplay,
        activeWindow,
        wins,
      });
    });
    child.stderr.on('data', (d) => {
      const msg = String(d).trim();
      if (msg) console.error('[capri] window watch:', msg);
    });
    child.on('exit', () => {
      child = null;
      if (!stopped && restarts++ < 5) setTimeout(start, 2500);
    });
  };

  start();
  return {
    stop() {
      stopped = true;
      try { child?.kill(); } catch {}
    },
  };
}

module.exports = { startWindowWatch };

'use strict';

// OS Action Executor (Hybrid Native UIA + Physical Coordinate SendInput)
// Enforces Safety Policy, Stale Element Validation, Self-Click Guard,
// Unicode Text Injection (with safe clipboard backup/restore fallback),
// Global Kill-Switch (ESC / manual mouse move), Post-Action Verification, and Action Audit Log.

const spatial = require('./spatial');
const safety = require('./safety');

const KILL_SWITCH_POLL_MS = 60;
const KILL_SWITCH_MOUSE_PX = 95;
const POST_ACTION_VERIFY_WAIT_MS = 240;
const MAX_ACTION_LOG = 14;
const CLIPBOARD_PASTE_THRESHOLD = 140;

class ActionExecutor {
  constructor({
    observer,
    getConfig = () => ({ autonomyMode: 'confirm-all' }),
    getOverlayBounds = () => ({ x: 0, y: 0, width: 1920, height: 1080 }),
    getScreenApi = () => null,
    getDisplays = () => [],
    beforeOsPointerInput = () => {},
    afterOsPointerInput = () => {},
    clipboardApi = null,
    onActionLog = null,
    onKillSwitch = null,
  } = {}) {
    this.observer = observer;
    this.getConfig = getConfig;
    this.getOverlayBounds = getOverlayBounds;
    this.getScreenApi = getScreenApi;
    this.getDisplays = getDisplays;
    this.beforeOsPointerInput = beforeOsPointerInput;
    this.afterOsPointerInput = afterOsPointerInput;
    this.clipboardApi = clipboardApi;
    this.onActionLog = onActionLog;
    this.onKillSwitch = onKillSwitch;

    this.running = false;
    this.aborted = false;
    this.abortReason = null;
    this.petDragging = false;
    this._petDragReleasedAt = 0;
    this._killTimer = null;
    this._expectedCursorPhys = null;
    this._lastCursorPhys = null;
    this.actionLog = [];
  }

  setPetDragging(dragging) {
    const next = Boolean(dragging);
    if (this.petDragging && !next) {
      this._petDragReleasedAt = Date.now();
    }
    this.petDragging = next;
    if (next) {
      this._lastCursorPhys = null;
    }
  }

  getActionLog() {
    return [...this.actionLog];
  }

  recordLog(entry) {
    const item = {
      id: `act_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      timestamp: new Date().toISOString(),
      ...entry,
    };
    this.actionLog.unshift(item);
    if (this.actionLog.length > MAX_ACTION_LOG) this.actionLog.length = MAX_ACTION_LOG;
    try { this.onActionLog?.(item, this.getActionLog()); } catch {}
    return item;
  }

  /**
   * Emergency Kill-Switch: immediately aborts any in-flight or queued action.
   */
  triggerKillSwitch(reason = 'user_abort') {
    this.aborted = true;
    this.abortReason = reason;
    this.stopKillSwitchWatch();
    const info = { reason, at: new Date().toISOString() };
    this.recordLog({
      type: 'killswitch',
      status: 'cancelled',
      approval: 'killswitch',
      risk: 'high',
      summary: `Kill-Switch tetiklendi (${reason})`,
    });
    try { this.onKillSwitch?.(info); } catch {}
    return info;
  }

  startKillSwitchWatch(initialPhysPt = null) {
    this.stopKillSwitchWatch();
    this._expectedCursorPhys = initialPhysPt ? { ...initialPhysPt } : null;
    this._lastCursorPhys = null;

    if (!this.observer?.pollInputState) return;

    this._killTimer = setInterval(async () => {
      if (!this.running || this.aborted) {
        this.stopKillSwitchWatch();
        return;
      }
      const state = await this.observer.pollInputState().catch(() => null);
      if (!state || !this.running || this.aborted) return;

      if (state.escPressed) {
        this.triggerKillSwitch('escape_key');
        return;
      }

      const cur = { x: Number(state.cursorX), y: Number(state.cursorY) };
      if (!Number.isFinite(cur.x) || !Number.isFinite(cur.y)) return;

      // User grabbing/flinging the desktop pet is intentional pet play, NOT a Kill-Switch abort
      // (ESC key above still always aborts immediately).
      if (this.petDragging || (Date.now() - this._petDragReleasedAt) < 550) {
        this._lastCursorPhys = cur;
        return;
      }

      if (this._expectedCursorPhys) {
        // Once pointer reaches expected target (within 35px), monitor manual user displacement away from it
        const distFromTarget = Math.hypot(cur.x - this._expectedCursorPhys.x, cur.y - this._expectedCursorPhys.y);
        if (this._lastCursorPhys) {
          const prevDist = Math.hypot(this._lastCursorPhys.x - this._expectedCursorPhys.x, this._lastCursorPhys.y - this._expectedCursorPhys.y);
          const stepMove = Math.hypot(cur.x - this._lastCursorPhys.x, cur.y - this._lastCursorPhys.y);
          if (prevDist < 40 && distFromTarget > KILL_SWITCH_MOUSE_PX && stepMove > 45) {
            this.triggerKillSwitch('manual_mouse_move');
            return;
          }
        }
      } else if (this._lastCursorPhys) {
        const stepMove = Math.hypot(cur.x - this._lastCursorPhys.x, cur.y - this._lastCursorPhys.y);
        if (stepMove > KILL_SWITCH_MOUSE_PX) {
          this.triggerKillSwitch('manual_mouse_move');
          return;
        }
      }
      this._lastCursorPhys = cur;
    }, KILL_SWITCH_POLL_MS);
    this._killTimer.unref?.();
  }

  stopKillSwitchWatch() {
    if (this._killTimer) {
      clearInterval(this._killTimer);
      this._killTimer = null;
    }
  }

  resolvePhysicalCenter(element) {
    const overlayBounds = this.getOverlayBounds();
    const logicalCenter = element?.bounds
      ? {
        x: Math.round(element.bounds.x + element.bounds.width * 0.5),
        y: Math.round(element.bounds.y + element.bounds.height * 0.5),
      }
      : null;

    if (element?.physicalBounds && element.physicalBounds.width > 0 && element.physicalBounds.height > 0) {
      return {
        physical: {
          x: Math.round(element.physicalBounds.x + element.physicalBounds.width * 0.5),
          y: Math.round(element.physicalBounds.y + element.physicalBounds.height * 0.5),
        },
        logical: logicalCenter,
      };
    }

    if (logicalCenter) {
      const phys = spatial.overlayToPhysicalPoint(logicalCenter, overlayBounds, {
        screenApi: this.getScreenApi(),
        displays: this.getDisplays(),
      });
      return { physical: { x: phys.x, y: phys.y }, logical: logicalCenter };
    }

    return { physical: null, logical: null };
  }

  /**
   * Pre-flight policy + freshness check (used by UI before showing approval prompt).
   */
  async evaluate(action, { element = null, expectedWindowId = 0, activeWindow = null } = {}) {
    const cfg = this.getConfig() || {};
    const liveFg = await this.observer?.getForegroundInfo?.().catch(() => null);
    const effectiveWin = liveFg || activeWindow || this.observer?.getLatestObservation?.()?.activeWindow || null;

    const policy = safety.evaluateActionPolicy(action, {
      element,
      activeWindow: effectiveWin,
      autonomyMode: cfg.autonomyMode || 'confirm-all',
    });

    const needsElement = action.type === 'click_element' || action.type === 'type_text' || (action.type === 'scroll_at' && Boolean(action.elementId));
    let freshness = { fresh: true, reason: null };
    if (needsElement) {
      freshness = safety.checkElementFreshness({
        element,
        expectedWindowId,
        liveActiveWindow: liveFg,
        overlayBounds: this.getOverlayBounds(),
      });
    }

    return { policy, freshness, liveActiveWindow: liveFg || effectiveWin };
  }

  /**
   * Executes an OS action with full safety validation, self-click guard, kill-switch, and post-action verification.
   */
  async execute(action, {
    element = null,
    expectedWindowId = 0,
    activeWindow = null,
    approved = false,
    skipVerify = false,
  } = {}) {
    this.aborted = false;
    this.abortReason = null;

    const { policy, freshness, liveActiveWindow } = await this.evaluate(action, {
      element,
      expectedWindowId,
      activeWindow,
    });

    const targetBounds = element?.bounds ? { ...element.bounds } : null;
    const coords = this.resolvePhysicalCenter(element);

    // 1. Hard block or Read-Only mode
    if (policy.blocked) {
      const res = {
        status: 'blocked',
        method: null,
        action,
        risk: policy.risk,
        approval: 'blocked',
        reason: policy.blockReason,
        summary: policy.summary,
        clickPoint: coords.logical,
        targetBounds,
      };
      this.recordLog(res);
      return res;
    }

    // 2. Stale element check before execution
    if (!freshness.fresh) {
      const res = {
        status: 'stale_element',
        method: null,
        action,
        risk: policy.risk,
        approval: approved ? 'approved' : 'auto',
        reason: freshness.reason,
        summary: policy.summary,
        clickPoint: coords.logical,
        targetBounds,
        message: 'Active window or target element changed; re-observe screen before retrying.',
      };
      this.recordLog(res);
      return res;
    }

    // 3. Explicit confirmation gate check
    if (policy.requiresConfirmation && !approved) {
      return {
        status: 'needs_confirmation',
        policy,
        action,
        risk: policy.risk,
        summary: policy.summary,
        clickPoint: coords.logical,
        targetBounds,
      };
    }

    const approvalLabel = approved ? 'approved' : 'auto';
    const targetHwnd = Number(liveActiveWindow?.windowId ?? liveActiveWindow?.hwnd ?? expectedWindowId ?? 0);

    this.running = true;
    let pointerGuarded = false;
    let nativeResult = null;

    try {
      this.startKillSwitchWatch(coords.physical);

      // Self-Click Guard: ensure transparent overlay cannot swallow OS clicks/scrolls
      if (action.type === 'click_element' || action.type === 'type_text' || action.type === 'scroll_at') {
        this.beforeOsPointerInput(coords.logical);
        pointerGuarded = true;
        await new Promise((r) => setTimeout(r, 30));
      }

      if (this.aborted) {
        return {
          status: 'cancelled',
          method: null,
          action,
          risk: policy.risk,
          approval: 'killswitch',
          reason: this.abortReason || 'killswitch',
          summary: policy.summary,
          clickPoint: coords.logical,
          targetBounds,
        };
      }

      if (action.type === 'click_element') {
        if (!coords.physical) {
          throw new Error('missing_target_coordinates');
        }
        // Always move the real OS mouse cursor and dispatch physical SendInput click for on-screen targets
        // so hover menus/dropdowns, JS mouse handlers, and visual cursor tracking work reliably in browsers.
        nativeResult = await this.observer.sendAction('act_click', {
          rawId: element?.rawId || '',
          x: coords.physical.x,
          y: coords.physical.y,
          button: action.button || 'left',
          double: Boolean(action.double),
          preferNative: false,
          hwnd: targetHwnd,
        });
      } else if (action.type === 'type_text') {
        const text = String(action.text || '');
        const textB64 = Buffer.from(text, 'utf8').toString('base64');
        const useClipboardPaste = Boolean(this.clipboardApi && text.length > CLIPBOARD_PASTE_THRESHOLD);
        let prevClipboard = null;

        if (useClipboardPaste) {
          try { prevClipboard = this.clipboardApi.readText(); } catch { prevClipboard = null; }
          this.clipboardApi.writeText(text);
        }

        try {
          nativeResult = await this.observer.sendAction('act_type', {
            rawId: element?.rawId || '',
            x: coords.physical ? coords.physical.x : -2147483648,
            y: coords.physical ? coords.physical.y : -2147483648,
            textB64,
            clearFirst: Boolean(action.clearFirst),
            pressEnter: Boolean(action.pressEnter),
            usePaste: useClipboardPaste,
            hwnd: targetHwnd,
          }, Math.max(4500, text.length * 25 + 2500));
        } finally {
          if (useClipboardPaste && prevClipboard !== null) {
            await new Promise((r) => setTimeout(r, 50));
            try { this.clipboardApi.writeText(prevClipboard); } catch {}
          }
        }
      } else if (action.type === 'press_hotkey') {
        const hk = safety.validateHotkey(action.keys);
        nativeResult = await this.observer.sendAction('act_hotkey', {
          keys: hk.normalized,
        });
      } else if (action.type === 'scroll_at') {
        const scrollPhys = coords.physical || (() => {
          const ob = this.getOverlayBounds();
          const mid = { x: Math.round(ob.width * 0.5), y: Math.round(ob.height * 0.5) };
          const p = spatial.overlayToPhysicalPoint(mid, ob, {
            screenApi: this.getScreenApi(),
            displays: this.getDisplays(),
          });
          return { x: p.x, y: p.y };
        })();
        nativeResult = await this.observer.sendAction('act_scroll', {
          x: scrollPhys.x,
          y: scrollPhys.y,
          direction: action.direction || 'down',
          amount: Math.max(1, Math.min(20, Number(action.amount) || 3)),
        });
      }

      if (this.aborted) {
        return {
          status: 'cancelled',
          method: nativeResult?.method || null,
          action,
          risk: policy.risk,
          approval: 'killswitch',
          reason: this.abortReason || 'killswitch',
          summary: policy.summary,
          clickPoint: coords.logical,
          targetBounds,
        };
      }

      // Post-action verification (wait ~240ms and re-read active window / focus state)
      let verification = null;
      if (!skipVerify && this.observer?.observe) {
        await new Promise((r) => setTimeout(r, POST_ACTION_VERIFY_WAIT_MS));
        if (!this.aborted) {
          const postObs = await this.observer.observe({
            scope: 'auto',
            maxDepth: 14,
            maxElements: 240,
            timeoutMs: 2200,
          }).catch(() => null);
          if (postObs) {
            const focused = (postObs.targetableElements || []).find((e) => e.isFocused) || null;
            verification = {
              activeWindowTitle: postObs.activeWindow?.title || '',
              activeWindowId: postObs.activeWindow?.windowId || 0,
              focusedElement: focused ? { id: focused.id, role: focused.role, text: focused.text } : null,
              targetableElements: postObs.targetableElements || [],
              spatialSummary: postObs.spatialSummary || '',
              summary: focused
                ? `Odak: [${focused.role}] "${focused.text}" (${postObs.activeWindow?.title || ''})`
                : `Aktif pencere: "${postObs.activeWindow?.title || ''}"`,
            };
          }
        }
      }

      const finalRes = {
        status: 'ok',
        method: nativeResult?.method || 'os-sendinput',
        action,
        risk: policy.risk,
        approval: approvalLabel,
        summary: policy.summary,
        clickPoint: coords.logical,
        targetBounds,
        verification,
      };
      this.recordLog(finalRes);
      return finalRes;
    } catch (err) {
      const msg = String(err?.message || 'action_failed');
      const status = msg.includes('blocked_') ? 'blocked' : msg.includes('aborted_') ? 'cancelled' : 'failed';
      const failRes = {
        status,
        method: null,
        action,
        risk: policy.risk,
        approval: status === 'blocked' ? 'blocked' : status === 'cancelled' ? 'killswitch' : approvalLabel,
        reason: msg,
        summary: policy.summary,
        clickPoint: coords.logical,
        targetBounds,
      };
      this.recordLog(failRes);
      return failRes;
    } finally {
      this.running = false;
      this.stopKillSwitchWatch();
      if (pointerGuarded) {
        try { this.afterOsPointerInput(); } catch {}
      }
    }
  }
}

module.exports = { ActionExecutor, KILL_SWITCH_MOUSE_PX };

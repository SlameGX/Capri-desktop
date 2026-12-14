'use strict';

// Safety Policy, Risk Classification, Hard Blocklists & Stale Element Validation
// Governs all OS-level UI interactions (click, type, hotkey, scroll).

const AUTONOMY_MODES = ['read-only', 'confirm-all', 'safe-auto'];

const SAFE_HOTKEYS_LOW = new Set([
  'ctrl+c',
  'ctrl+a',
  'ctrl+f',
  'ctrl+l',
  'ctrl+t',
  'ctrl+z',
  'ctrl+y',
  'ctrl+shift+z',
  'tab',
  'shift+tab',
  'escape',
  'esc',
  'home',
  'end',
  'pageup',
  'pagedown',
  'up',
  'down',
  'left',
  'right',
  'ctrl+left',
  'ctrl+right',
  'ctrl+home',
  'ctrl+end',
  'f2',
  'f5',
]);

const SAFE_HOTKEYS_HIGH = new Set([
  'ctrl+v',
  'ctrl+x',
  'ctrl+s',
  'enter',
  'backspace',
]);

const PASSWORD_FIELD_RE = /(password|passcode|parola|[şs]ifre|pin\s*code|secret\s*key|api\s*key|private\s*key|seed\s*phrase|cvv|cvc|card\s*number|kart\s*numara)/i;

const BLOCKED_PROCESSES = new Set([
  'consent',
  'credentialuibroker',
  'taskmgr',
  'regedit',
  'mmc',
  'secpol',
  'gpedit',
  '1password',
  'bitwarden',
  'keepass',
  'keepassxc',
  'lastpass',
  'dashlane',
  'enpass',
  'nordpass',
  'protonpass',
  'roboform',
  'authy',
]);

const BLOCKED_WINDOW_TITLE_RE = /(user account control|kullanıcı hesabı denetimi|windows security|windows güvenliği|1password|bitwarden|keepass|lastpass|dashlane|proton\s*pass|internet\s*bankac[ıi]l[ıi][ğg][ıi]|online\s*banking|garanti\s*bbva|akbank|i[şs]\s*bankas[ıi]|ziraat\s*bankas[ıi]|yap[ıi]\s*kredi|enpara|papara|paypal|stripe\s*dashboard|binance|coinbase|metamask|chase\s*bank|wells\s*fargo|hsbc|kapital\s*bank|birbank|abb\s*mobile|vault\s*unlock)/i;

const HIGH_RISK_ELEMENT_RE = /\b(send|submit|delete|remove|erase|purge|pay|checkout|purchase|buy|order|confirm|publish|post|share|install|uninstall|format|reset|shutdown|reboot|restart|apply|save|merge|push|deploy|execute|run|transfer|withdraw|approve|grant|allow|logout|sign\s*out|close|quit|exit|gönder|gonder|sil|kald[ıi]r|öde|ode|sat[ıi]n\s*al|onayla|yay[ıi]nla|payla[şs]|yükle|yukle|s[ıi]f[ıi]rla|kapat|yeniden\s*ba[şs]lat|uygula|kaydet|çal[ıi][şs]t[ıi]r|ç[ıi]k[ıi][şs])\b/i;

const TERMINAL_OR_SYSTEM_PROC_RE = /^(cmd|powershell|pwsh|windowsterminal|wt|bash|wsl|mintty|conhost|systemsettings|control|controlpanel)$/i;
const MESSAGING_WINDOW_RE = /(whatsapp|telegram|discord|slack|outlook|gmail|mail|teams|messenger|signal|messages)/i;

function normalizeAutonomyMode(mode) {
  const m = String(mode || '').trim().toLowerCase();
  return AUTONOMY_MODES.includes(m) ? m : 'confirm-all';
}

function normalizeHotkeyString(rawKeys) {
  if (Array.isArray(rawKeys)) {
    rawKeys = rawKeys.join('+');
  }
  const tokens = String(rawKeys || '')
    .trim()
    .toLowerCase()
    .split(/[+\s]+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => {
      if (t === 'control') return 'ctrl';
      if (t === 'return') return 'enter';
      if (t === 'esc') return 'escape';
      if (t === 'del') return 'delete';
      if (t === 'pgup') return 'pageup';
      if (t === 'pgdn') return 'pagedown';
      return t;
    });

  if (!tokens.length) return '';

  // Canonicalize modifier order: ctrl -> alt -> shift -> key
  const mods = [];
  const rest = [];
  for (const t of tokens) {
    if (t === 'ctrl' || t === 'alt' || t === 'shift' || t === 'win' || t === 'meta' || t === 'super' || t === 'cmd') {
      if (!mods.includes(t)) mods.push(t);
    } else {
      rest.push(t);
    }
  }
  const order = { ctrl: 0, alt: 1, shift: 2, win: 3, meta: 4, super: 5, cmd: 6 };
  mods.sort((a, b) => (order[a] ?? 9) - (order[b] ?? 9));
  return [...mods, ...rest].join('+');
}

function validateHotkey(rawKeys) {
  const normalized = normalizeHotkeyString(rawKeys);
  if (!normalized) {
    return { allowed: false, blocked: true, risk: 'high', normalized: '', reason: 'empty_hotkey' };
  }

  // Hard block destructive system shortcuts
  if (/(^|\+)(win|meta|super|cmd)(\+|$)/.test(normalized)) {
    return { allowed: false, blocked: true, risk: 'high', normalized, reason: 'blocked_system_hotkey' };
  }
  if (normalized === 'alt+f4' || normalized === 'ctrl+alt+delete' || normalized === 'ctrl+shift+escape' || normalized === 'alt+tab') {
    return { allowed: false, blocked: true, risk: 'high', normalized, reason: 'blocked_system_hotkey' };
  }

  if (SAFE_HOTKEYS_LOW.has(normalized)) {
    return { allowed: true, blocked: false, risk: 'low', normalized, reason: 'safe_read_or_nav_hotkey' };
  }
  if (SAFE_HOTKEYS_HIGH.has(normalized)) {
    return { allowed: true, blocked: false, risk: 'high', normalized, reason: 'mutating_hotkey' };
  }

  return { allowed: false, blocked: true, risk: 'high', normalized, reason: 'hotkey_not_in_allowlist' };
}

function isPasswordElement(element) {
  if (!element || typeof element !== 'object') return false;
  if (element.isPassword) return true;
  const hay = `${element.text || ''} ${element.name || ''} ${element.automationId || ''} ${element.className || ''}`;
  return PASSWORD_FIELD_RE.test(hay);
}

function isBlockedWindow(activeWindow) {
  if (!activeWindow || typeof activeWindow !== 'object') return { blocked: false, reason: null };
  if (activeWindow.isElevated) {
    return { blocked: true, reason: 'blocked_elevated_uac_window' };
  }
  const proc = String(activeWindow.processName || '').trim().toLowerCase().replace(/\.exe$/i, '');
  if (proc && BLOCKED_PROCESSES.has(proc)) {
    return { blocked: true, reason: `blocked_sensitive_app:${proc}` };
  }
  const title = String(activeWindow.title || '').trim();
  if (title && BLOCKED_WINDOW_TITLE_RE.test(title)) {
    return { blocked: true, reason: 'blocked_sensitive_window_title' };
  }
  return { blocked: false, reason: null };
}

function describeActionForUser(action, element) {
  const elDesc = element ? `[${element.id}] "${String(element.text || element.role || '').slice(0, 48)}"` : (action.elementId || '');
  switch (action.type) {
    case 'click_element': {
      const btn = action.button && action.button !== 'left' ? `${action.button} ` : '';
      const dbl = action.double ? 'çift tıkla' : 'tıkla';
      return `${elDesc} (${btn}${dbl})`.trim();
    }
    case 'type_text': {
      const snippet = String(action.text || '').replace(/\s+/g, ' ').slice(0, 40);
      const suffix = action.pressEnter ? ' + Enter' : '';
      return `${elDesc} içine "${snippet}" yaz${suffix}`;
    }
    case 'press_hotkey':
      return `Kısayol bas: ${normalizeHotkeyString(action.keys).toUpperCase()}`;
    case 'scroll_at':
      return `${elDesc || 'Aktif alan'} üzerinde ${action.direction || 'down'} (${action.amount || 3}) kaydır`;
    default:
      return String(action.type || 'action');
  }
}

/**
 * Evaluates hard blocklists, risk level, and autonomy mode policy for an OS action.
 */
function evaluateActionPolicy(action, { element = null, activeWindow = null, autonomyMode = 'confirm-all' } = {}) {
  const mode = normalizeAutonomyMode(autonomyMode);
  const summary = describeActionForUser(action, element);

  // 1. Read-Only autonomy mode disables all OS execution
  if (mode === 'read-only') {
    return {
      allowed: false,
      blocked: true,
      blockReason: 'read_only_mode',
      risk: 'high',
      riskReason: 'Read-Only mode is active',
      requiresConfirmation: false,
      autonomyMode: mode,
      summary,
    };
  }

  // 2. Hard-blocked windows (UAC / elevated / banking / password managers)
  const winBlock = isBlockedWindow(activeWindow);
  if (winBlock.blocked) {
    return {
      allowed: false,
      blocked: true,
      blockReason: winBlock.reason,
      risk: 'high',
      riskReason: winBlock.reason,
      requiresConfirmation: false,
      autonomyMode: mode,
      summary,
    };
  }

  // 3. Hard-blocked password fields
  if (element && isPasswordElement(element)) {
    return {
      allowed: false,
      blocked: true,
      blockReason: 'blocked_password_field',
      risk: 'high',
      riskReason: 'Password / secret input fields are strictly blocked',
      requiresConfirmation: false,
      autonomyMode: mode,
      summary,
    };
  }

  const proc = String(activeWindow?.processName || '').trim().replace(/\.exe$/i, '');
  const title = String(activeWindow?.title || '');
  const isTerminalOrSystem = TERMINAL_OR_SYSTEM_PROC_RE.test(proc) || /powershell|command prompt|terminal|settings|ayarlar/i.test(title);
  const isMessaging = MESSAGING_WINDOW_RE.test(`${proc} ${title}`);

  // 4. Per-action risk classification & hotkey allowlist
  let risk = 'low';
  let riskReason = 'low_risk_interaction';

  if (action.type === 'press_hotkey') {
    const hk = validateHotkey(action.keys);
    if (hk.blocked) {
      return {
        allowed: false,
        blocked: true,
        blockReason: hk.reason,
        risk: 'high',
        riskReason: hk.reason,
        requiresConfirmation: false,
        autonomyMode: mode,
        summary,
      };
    }
    risk = hk.risk;
    riskReason = hk.reason;
    if (isTerminalOrSystem && hk.normalized === 'ctrl+v') {
      risk = 'high';
      riskReason = 'terminal_paste';
    }
  } else if (action.type === 'type_text') {
    if (element && element.role === 'item') {
      return {
        allowed: false,
        blocked: true,
        blockReason: 'not_an_input_element',
        risk: 'high',
        riskReason: 'type_text_on_desktop_or_list_item',
        requiresConfirmation: false,
        autonomyMode: mode,
        summary,
      };
    }
    if (action.pressEnter) {
      risk = 'high';
      riskReason = isTerminalOrSystem ? 'terminal_command_execute' : 'form_submit_enter';
    } else if (element && element.role && element.role !== 'input') {
      risk = 'high';
      riskReason = 'non_input_type_target';
    } else if (isTerminalOrSystem) {
      risk = 'high';
      riskReason = 'terminal_input';
    } else if (isMessaging) {
      risk = 'high';
      riskReason = 'external_messaging_form';
    } else {
      risk = 'low';
      riskReason = 'text_input_no_submit';
    }
  } else if (action.type === 'click_element') {
    const elHay = `${element?.text || ''} ${element?.automationId || ''} ${element?.role || ''}`;
    if (HIGH_RISK_ELEMENT_RE.test(elHay)) {
      risk = 'high';
      riskReason = 'high_risk_button_or_action';
    } else if (isTerminalOrSystem || isMessaging) {
      risk = 'high';
      riskReason = isTerminalOrSystem ? 'system_or_terminal_click' : 'messaging_click';
    } else if (action.button === 'right' || action.double) {
      risk = 'high';
      riskReason = 'non_standard_click';
    } else {
      risk = 'low';
      riskReason = 'focus_or_readonly_click';
    }
  } else if (action.type === 'scroll_at') {
    risk = 'low';
    riskReason = 'readonly_scroll';
  } else {
    return {
      allowed: false,
      blocked: true,
      blockReason: 'unknown_action_type',
      risk: 'high',
      riskReason: 'unknown_action_type',
      requiresConfirmation: false,
      autonomyMode: mode,
      summary,
    };
  }

  const requiresConfirmation = mode === 'confirm-all' ? true : (risk === 'high');

  return {
    allowed: true,
    blocked: false,
    blockReason: null,
    risk,
    riskReason,
    requiresConfirmation,
    autonomyMode: mode,
    summary,
  };
}

/**
 * Stale Element Check: validates that an element still belongs to the live foreground window
 * and lies within visible screen/overlay bounds before dispatching OS input.
 */
function checkElementFreshness({ element, expectedWindowId = 0, liveActiveWindow = null, overlayBounds = null } = {}) {
  if (!element || !element.bounds) {
    return { fresh: false, reason: 'element_missing' };
  }

  const b = element.bounds;
  if (!Number.isFinite(b.x) || !Number.isFinite(b.y) || !Number.isFinite(b.width) || !Number.isFinite(b.height) || b.width < 4 || b.height < 4) {
    return { fresh: false, reason: 'invalid_element_bounds' };
  }

  if (liveActiveWindow) {
    if (liveActiveWindow.isMinimized) {
      return { fresh: false, reason: 'active_window_minimized' };
    }
    const liveId = Number(liveActiveWindow.windowId ?? liveActiveWindow.hwnd ?? 0);
    const expId = Number(expectedWindowId || 0);
    if (expId && liveId && liveId !== expId) {
      return { fresh: false, reason: 'active_window_changed', liveWindowId: liveId, expectedWindowId: expId };
    }
  }

  if (overlayBounds && overlayBounds.width > 0 && overlayBounds.height > 0) {
    const cx = b.x + b.width * 0.5;
    const cy = b.y + b.height * 0.5;
    if (cx < 2 || cy < 2 || cx > overlayBounds.width - 2 || cy > overlayBounds.height - 2) {
      return { fresh: false, reason: 'element_outside_visible_bounds' };
    }
  }

  return { fresh: true, reason: null };
}

module.exports = {
  AUTONOMY_MODES,
  normalizeAutonomyMode,
  normalizeHotkeyString,
  validateHotkey,
  isPasswordElement,
  isBlockedWindow,
  describeActionForUser,
  evaluateActionPolicy,
  checkElementFreshness,
};

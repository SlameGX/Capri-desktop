'use strict';

// Spatial Screen Reader & Coordinate Normalization Module
// - Normalizes Windows physical pixels (Per-Monitor V2 DPI, negative multi-monitor coords)
//   into logical Electron DIP and overlay-local CSS coordinates.
// - Filters raw UI Automation trees into a compact, deterministic set of targetable UI elements
//   with short IDs (`t1`, `t2`, ...), semantic `role`, `text`, and `bounds`.
// - Abstracts spatial regions for LLM consumption so raw pixels never pollute prompts.

const ERROR_RE = /(?:[a-z0-9_]+(?:error|exception)|\b(?:error|err|exception|traceback|fatal|failed|failure|invalid|denied|crash|warning|warn|deprecated|timeout|unreachable|hata|uyar[ıi]|ba[sş]ar[ıi]s[ıi]z|ge[çc]ersiz|reddedildi|çöktü|kritik))\b/i;

const GENERIC_CHROME_NAMES = new Set([
  'minimize', 'maximize', 'restore', 'close', 'system',
  'simge durumuna küçült', 'ekranı kapla', 'geri yükle', 'kapat',
  'minimizar', 'maximizar', 'cerrar', 'réduire', 'agrandir', 'fermer',
]);

function toFiniteNumber(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function sanitizeRect(rect) {
  if (!rect || typeof rect !== 'object') {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  const x = toFiniteNumber(rect.x, 0);
  const y = toFiniteNumber(rect.y, 0);
  const width = Math.max(0, toFiniteNumber(rect.width ?? rect.w, 0));
  const height = Math.max(0, toFiniteNumber(rect.height ?? rect.h, 0));
  return { x, y, width, height };
}

/**
 * Finds the best matching display for a physical-pixel rectangle when Electron's
 * native `screen.screenToDipRect` is unavailable (e.g. headless unit tests) or as fallback.
 * Each display in `displays` has logical `bounds: { x, y, width, height }` and `scaleFactor`.
 */
function findDisplayForPhysicalRect(physRect, displays = []) {
  if (!Array.isArray(displays) || displays.length === 0) return null;
  const cx = physRect.x + physRect.width * 0.5;
  const cy = physRect.y + physRect.height * 0.5;

  let best = null;
  let bestDist = Infinity;

  for (const d of displays) {
    const sf = toFiniteNumber(d?.scaleFactor, 1) || 1;
    const b = sanitizeRect(d?.bounds);
    // Physical bounds estimate for display:
    // On Windows Per-Monitor DPI, primary display starts at (0,0); secondary displays' physical
    // origin is provided by `physicalBounds` if available, else scaled from DIP bounds.
    const pb = d?.physicalBounds
      ? sanitizeRect(d.physicalBounds)
      : {
        x: Math.round(b.x * sf),
        y: Math.round(b.y * sf),
        width: Math.round(b.width * sf),
        height: Math.round(b.height * sf),
      };

    const insideX = cx >= pb.x && cx <= pb.x + pb.width;
    const insideY = cy >= pb.y && cy <= pb.y + pb.height;
    if (insideX && insideY) {
      return { display: d, scaleFactor: sf, dipBounds: b, physBounds: pb };
    }

    const dx = cx < pb.x ? pb.x - cx : cx > pb.x + pb.width ? cx - (pb.x + pb.width) : 0;
    const dy = cy < pb.y ? pb.y - cy : cy > pb.y + pb.height ? cy - (pb.y + pb.height) : 0;
    const dist = Math.hypot(dx, dy);
    if (dist < bestDist) {
      bestDist = dist;
      best = { display: d, scaleFactor: sf, dipBounds: b, physBounds: pb };
    }
  }

  return best;
}

/**
 * Converts OS physical screen pixels into logical DIP screen coordinates.
 * Handles Per-Monitor V2 DPI scaleFactors (1.0, 1.25, 1.5, 2.0, etc.) and
 * negative-coordinate multi-monitor layouts cleanly.
 */
function physicalToDipRect(physRect, { screenApi = null, displays = [], fallbackScaleFactor = 1 } = {}) {
  const clean = sanitizeRect(physRect);
  if (clean.width <= 0 && clean.height <= 0 && clean.x === 0 && clean.y === 0) {
    return { x: 0, y: 0, width: 0, height: 0, scaleFactor: fallbackScaleFactor || 1 };
  }

  if (screenApi && typeof screenApi.screenToDipRect === 'function') {
    try {
      const dip = screenApi.screenToDipRect(null, {
        x: Math.round(clean.x),
        y: Math.round(clean.y),
        width: Math.round(clean.width),
        height: Math.round(clean.height),
      });
      let sf = fallbackScaleFactor || 1;
      if (typeof screenApi.getDisplayMatching === 'function') {
        const matched = screenApi.getDisplayMatching(dip);
        if (matched?.scaleFactor) sf = matched.scaleFactor;
      } else if (clean.width > 0 && dip.width > 0) {
        sf = Number((clean.width / dip.width).toFixed(4)) || 1;
      }
      return {
        x: Math.round(dip.x),
        y: Math.round(dip.y),
        width: Math.max(0, Math.round(dip.width)),
        height: Math.max(0, Math.round(dip.height)),
        scaleFactor: sf,
      };
    } catch {
      // Fall through to deterministic math conversion
    }
  }

  const allDisplays = displays.length > 0
    ? displays
    : (screenApi && typeof screenApi.getAllDisplays === 'function' ? screenApi.getAllDisplays() : []);

  const match = findDisplayForPhysicalRect(clean, allDisplays);
  if (match) {
    const { scaleFactor: sf, dipBounds, physBounds } = match;
    return {
      x: Math.round(dipBounds.x + (clean.x - physBounds.x) / sf),
      y: Math.round(dipBounds.y + (clean.y - physBounds.y) / sf),
      width: Math.max(0, Math.round(clean.width / sf)),
      height: Math.max(0, Math.round(clean.height / sf)),
      scaleFactor: sf,
    };
  }

  const sf = toFiniteNumber(fallbackScaleFactor, 1) || 1;
  return {
    x: Math.round(clean.x / sf),
    y: Math.round(clean.y / sf),
    width: Math.max(0, Math.round(clean.width / sf)),
    height: Math.max(0, Math.round(clean.height / sf)),
    scaleFactor: sf,
  };
}

/**
 * Converts OS physical screen pixels directly into overlay-local CSS coordinates
 * relative to `overlayBounds` ({ x, y, width, height } in DIP).
 */
function physicalToOverlayRect(physRect, overlayBounds, options = {}) {
  const dip = physicalToDipRect(physRect, options);
  const ob = sanitizeRect(overlayBounds);
  const x = dip.x - ob.x;
  const y = dip.y - ob.y;
  const intersectsOverlay = ob.width > 0 && ob.height > 0
    ? (x < ob.width && x + dip.width > 0 && y < ob.height && y + dip.height > 0)
    : true;

  return {
    x,
    y,
    width: dip.width,
    height: dip.height,
    dipX: dip.x,
    dipY: dip.y,
    scaleFactor: dip.scaleFactor,
    intersectsOverlay,
  };
}

/**
 * Converts an overlay-local logical CSS point `{ x, y }` back into OS physical screen pixels
 * (inverse of `physicalToOverlayRect`) for Per-Monitor V2 DPI and negative-coordinate monitors.
 */
function overlayToPhysicalPoint(overlayPt, overlayBounds, { screenApi = null, displays = [], fallbackScaleFactor = 1 } = {}) {
  const ob = sanitizeRect(overlayBounds);
  const dipX = Math.round(toFiniteNumber(overlayPt?.x, 0) + ob.x);
  const dipY = Math.round(toFiniteNumber(overlayPt?.y, 0) + ob.y);

  if (screenApi && typeof screenApi.dipToScreenPoint === 'function') {
    try {
      const phys = screenApi.dipToScreenPoint({ x: dipX, y: dipY });
      return { x: Math.round(phys.x), y: Math.round(phys.y), dipX, dipY };
    } catch {
      // Fall through to deterministic display math
    }
  }

  const allDisplays = displays.length > 0
    ? displays
    : (screenApi && typeof screenApi.getAllDisplays === 'function' ? screenApi.getAllDisplays() : []);

  let matched = null;
  let bestDist = Infinity;
  for (const d of allDisplays) {
    const sf = toFiniteNumber(d?.scaleFactor, 1) || 1;
    const b = sanitizeRect(d?.bounds);
    const pb = d?.physicalBounds
      ? sanitizeRect(d.physicalBounds)
      : {
        x: Math.round(b.x * sf),
        y: Math.round(b.y * sf),
        width: Math.round(b.width * sf),
        height: Math.round(b.height * sf),
      };
    if (dipX >= b.x && dipX <= b.x + b.width && dipY >= b.y && dipY <= b.y + b.height) {
      matched = { sf, b, pb };
      break;
    }
    const dx = dipX < b.x ? b.x - dipX : dipX > b.x + b.width ? dipX - (b.x + b.width) : 0;
    const dy = dipY < b.y ? b.y - dipY : dipY > b.y + b.height ? dipY - (b.y + b.height) : 0;
    const dist = Math.hypot(dx, dy);
    if (dist < bestDist) {
      bestDist = dist;
      matched = { sf, b, pb };
    }
  }

  if (matched) {
    return {
      x: Math.round(matched.pb.x + (dipX - matched.b.x) * matched.sf),
      y: Math.round(matched.pb.y + (dipY - matched.b.y) * matched.sf),
      dipX,
      dipY,
      scaleFactor: matched.sf,
    };
  }

  const sf = toFiniteNumber(fallbackScaleFactor, 1) || 1;
  return {
    x: Math.round(dipX * sf),
    y: Math.round(dipY * sf),
    dipX,
    dipY,
    scaleFactor: sf,
  };
}

/**
 * Maps an element to a semantic targetable role, or null if not meaningful/targetable.
 */
function classifyElementRole(el, windowArea = 0) {
  if (!el || typeof el !== 'object') return null;
  if (el.isOffscreen) return null;

  const pb = sanitizeRect(el.bounds);
  // Filter out degenerate invisible/1px elements
  if (pb.width < 8 || pb.height < 8) return null;

  const type = String(el.type || '');
  const rawName = String(el.name || '').trim();
  const rawVal = el.value != null ? String(el.value).trim() : '';
  const combined = `${rawName} ${rawVal} ${el.className || ''} ${el.automationId || ''}`;

  // Skip oversized root containers covering nearly the entire window (unless focused small input)
  const area = pb.width * pb.height;
  if (windowArea > 0 && area > windowArea * 0.72 && type !== 'Edit') {
    return null;
  }

  // Skip standard top-right window caption buttons so we don't spam Close/Minimize
  if (type === 'Button' && GENERIC_CHROME_NAMES.has(rawName.toLowerCase())) {
    return null;
  }

  // 1. Error / Warning / Alert messages (highest value for debugging & assistant guidance)
  const textSample = (rawName || rawVal).slice(0, 240);
  if (textSample && ERROR_RE.test(combined) && pb.height <= 260) {
    return 'alert';
  }

  // 2. Active / visible Input fields
  if (type === 'Edit' || type === 'ComboBox') {
    if (el.isFocused || !el.isReadOnly || rawName || rawVal) {
      return 'input';
    }
  }

  // 3. Headings & selected tabs
  if (type === 'Heading') {
    return rawName.length >= 2 ? 'heading' : null;
  }
  if (type === 'TabItem') {
    return (rawName.length >= 2 && (el.isSelected || el.isFocused)) ? 'heading' : (rawName.length >= 2 ? 'tab' : null);
  }

  // 4. Actionable Buttons & Links
  if (type === 'Button' || type === 'SplitButton' || type === 'CheckBox' || type === 'RadioButton' || type === 'MenuItem') {
    if (el.isEnabled === false) return null;
    return rawName.length >= 2 ? 'button' : null;
  }
  if (type === 'Hyperlink') {
    return rawName.length >= 3 ? 'link' : null;
  }

  // 4b. Desktop icons, file explorer / sidebar ListItems & TreeItems
  if (type === 'ListItem' || type === 'TreeItem') {
    if (el.isEnabled === false) return null;
    if (el.category === 'desktop-icon' || (rawName.length >= 2 && rawName.length <= 72 && pb.height <= 120)) {
      return 'item';
    }
  }

  // 5. Focused element of any other control type
  if (el.isFocused && (rawName || rawVal)) {
    return 'input';
  }

  // 6. Concise meaningful status/warning/header Text nodes (avoid bloating with generic text)
  if (type === 'Text' && rawName.length >= 4 && rawName.length <= 140) {
    if (ERROR_RE.test(rawName)) return 'alert';
    if (pb.height >= 16 && pb.height <= 64 && /^[A-ZÇĞİÖŞÜ0-9#⚠❌✓]/.test(rawName) && rawName.split(/\s+/).length <= 12) {
      return 'heading';
    }
  }

  return null;
}

function buildTargetText(el, role) {
  const name = String(el.name || '').trim();
  const val = el.value != null ? String(el.value).trim() : '';

  let label = name || val;
  if (role === 'input') {
    if (name && val && name !== val && val.length <= 60) {
      label = `${name}: "${val}"`;
    } else if (name && !val) {
      label = name;
    } else if (!name && val) {
      label = val;
    } else if (!label) {
      label = 'Input field';
    }
  }
  label = label.replace(/\s+/g, ' ').trim();
  if (label.length > 84) label = `${label.slice(0, 81)}...`;
  return label;
}

function scoreTargetElement(item) {
  let score = 0;
  if (item.isFocused) score += 100;
  switch (item.role) {
    case 'alert': score += 85; break;
    case 'input': score += 70; break;
    case 'heading': score += 55; break;
    case 'button': score += 45; break;
    case 'item': score += 40; break;
    case 'tab': score += 35; break;
    case 'link': score += 25; break;
    default: score += 10; break;
  }
  if (!item.intersectsOverlay) score -= 60;
  return score;
}

/**
 * Abstracts an overlay-relative rectangle into a human/LLM-readable screen region
 * (e.g. "top-left", "center", "bottom-right") without leaking raw pixel guesses.
 */
function describeSpatialRegion(bounds, viewSize = { width: 1920, height: 1080 }) {
  const w = Math.max(1, toFiniteNumber(viewSize?.width ?? viewSize?.w, 1920));
  const h = Math.max(1, toFiniteNumber(viewSize?.height ?? viewSize?.h, 1080));
  const cx = (bounds.x + bounds.width * 0.5) / w;
  const cy = (bounds.y + bounds.height * 0.5) / h;

  const col = cx < 0.34 ? 'left' : cx > 0.66 ? 'right' : 'center';
  const row = cy < 0.34 ? 'top' : cy > 0.68 ? 'bottom' : 'middle';
  if (row === 'middle' && col === 'center') return 'center';
  if (row === 'middle') return col;
  if (col === 'center') return row;
  return `${row}-${col}`;
}

/**
 * Extracts normalized activeWindow info + compact list of targetable UI elements.
 */
function extractSpatialContext(rawObservation, {
  overlayBounds = null,
  screenApi = null,
  displays = [],
  fallbackScaleFactor = 1,
  maxTargets = 30,
} = {}) {
  const rawWin = rawObservation?.activeWindow || {};
  const physWinBounds = sanitizeRect(rawWin.bounds);
  const ob = overlayBounds
    ? sanitizeRect(overlayBounds)
    : { x: 0, y: 0, width: Math.max(1920, physWinBounds.width), height: Math.max(1080, physWinBounds.height) };

  const normWinRect = physicalToOverlayRect(physWinBounds, ob, {
    screenApi,
    displays,
    fallbackScaleFactor,
  });

  const windowId = rawWin.windowId ?? rawWin.hwnd ?? 0;
  const isMinimized = Boolean(rawWin.isMinimized);
  const isMaximized = Boolean(rawWin.isMaximized);
  // Fullscreen check: explicit flag from native observer, or covers display bounds while not desktop/explorer
  const isDesktopProc = String(rawWin.processName || '').toLowerCase() === 'explorer' &&
    /desktop|program manager/i.test(String(rawWin.title || ''));
  const coversOverlay = ob.width > 0 && ob.height > 0 &&
    normWinRect.x <= 2 && normWinRect.y <= 2 &&
    normWinRect.width >= ob.width - 4 && normWinRect.height >= ob.height - 2 &&
    !isMaximized && !isDesktopProc;
  const isFullscreen = Boolean(rawWin.isFullscreen) || coversOverlay;

  const activeWindow = {
    windowId,
    hwnd: Number(windowId) || 0,
    title: String(rawWin.title || '').trim() || 'Untitled Window',
    processName: String(rawWin.processName || 'Unknown'),
    processId: Number(rawWin.processId) || 0,
    isMinimized,
    isMaximized,
    isFullscreen,
    isElevated: Boolean(rawWin.isElevated),
    isVisible: rawWin.isVisible !== false && !isMinimized,
    scaleFactor: normWinRect.scaleFactor,
    physicalBounds: physWinBounds,
    bounds: {
      x: normWinRect.x,
      y: normWinRect.y,
      width: normWinRect.width,
      height: normWinRect.height,
    },
  };

  const rawElements = Array.isArray(rawObservation?.elements) ? rawObservation.elements : [];
  const windowArea = physWinBounds.width * physWinBounds.height;
  const candidates = [];
  const seenKey = new Set();

  for (const el of rawElements) {
    if (el?.category === 'taskbar') continue;
    const role = classifyElementRole(el, windowArea);
    if (!role) continue;

    const text = buildTargetText(el, role);
    if (!text) continue;

    const physBounds = sanitizeRect(el.bounds);
    const norm = physicalToOverlayRect(physBounds, ob, {
      screenApi,
      displays,
      fallbackScaleFactor: normWinRect.scaleFactor,
    });

    if (norm.width < 6 || norm.height < 6) continue;
    // Must at least partially lie within or near visible screen area
    if (ob.width > 0 && ob.height > 0) {
      if (norm.x + norm.width < 4 || norm.y + norm.height < 4 || norm.x > ob.width - 4 || norm.y > ob.height - 4) {
        continue;
      }
    }

    // Deduplicate overlapping identical items
    const dedupeKey = `${role}:${text.toLowerCase()}:${Math.round(norm.x / 12)}:${Math.round(norm.y / 12)}`;
    if (seenKey.has(dedupeKey)) continue;
    seenKey.add(dedupeKey);

    candidates.push({
      rawId: String(el.id || ''),
      role,
      text,
      isFocused: Boolean(el.isFocused),
      isPassword: Boolean(el.isPassword),
      automationId: String(el.automationId || ''),
      className: String(el.className || ''),
      patterns: Array.isArray(el.patterns) ? el.patterns : [],
      intersectsOverlay: norm.intersectsOverlay,
      physicalBounds: physBounds,
      bounds: {
        x: norm.x,
        y: norm.y,
        width: norm.width,
        height: norm.height,
      },
      region: describeSpatialRegion(norm, ob),
    });
  }

  // Sort by semantic priority (focused > alerts/errors > inputs > headings > buttons), preserving top-to-bottom order on ties
  candidates.sort((a, b) => {
    const diff = scoreTargetElement(b) - scoreTargetElement(a);
    if (diff !== 0) return diff;
    return (a.bounds.y - b.bounds.y) || (a.bounds.x - b.bounds.x);
  });

  const selected = candidates.slice(0, maxTargets);
  const targetableElements = selected.map((item, idx) => ({
    id: `t${idx + 1}`,
    rawId: item.rawId,
    role: item.role,
    text: item.text,
    isFocused: item.isFocused,
    isPassword: item.isPassword,
    automationId: item.automationId,
    className: item.className,
    patterns: item.patterns,
    region: item.region,
    bounds: item.bounds,
    physicalBounds: item.physicalBounds,
  }));

  return {
    activeWindow,
    targetableElements,
    overlayBounds: ob,
    scaleFactor: normWinRect.scaleFactor,
  };
}

/**
 * Shifts cached targetable elements when their parent active window moves by (dx, dy)
 * so local target tracking stays aligned between throttled deep UIA scans.
 */
function shiftSpatialTargets(targetableElements, dx, dy) {
  if (!Array.isArray(targetableElements) || (!dx && !dy)) return targetableElements || [];
  return targetableElements.map((el) => ({
    ...el,
    bounds: {
      ...el.bounds,
      x: Math.round(el.bounds.x + dx),
      y: Math.round(el.bounds.y + dy),
    },
  }));
}

/**
 * Formats a token-efficient, pixel-free spatial context block for LLM tool usage.
 */
function formatSpatialContextForAI(spatial) {
  if (!spatial || !spatial.activeWindow) return '';
  const { activeWindow, targetableElements = [] } = spatial;
  const stateFlags = [];
  if (activeWindow.isFullscreen) stateFlags.push('fullscreen');
  else if (activeWindow.isMaximized) stateFlags.push('maximized');
  else if (activeWindow.isMinimized) stateFlags.push('minimized');
  else stateFlags.push('windowed');

  const lines = [
    `[Spatial Window]: "${activeWindow.title}" (${activeWindow.processName}, state: ${stateFlags.join(', ')})`,
  ];

  if (targetableElements.length > 0) {
    lines.push('[Targetable UI Elements (id | role | text | screen-zone)]:');
    for (const el of targetableElements) {
      const focusTag = el.isFocused ? ', focused' : '';
      lines.push(`- ${el.id} [${el.role}${focusTag}] "${el.text}" (@${el.region})`);
    }
  } else {
    lines.push('[Targetable UI Elements]: (none currently exposed)');
  }

  return lines.join('\n');
}

/**
 * Resolves a targetable element deterministically by short id (`t1`), raw UIA id (`el_12`),
 * or exact/substring text match fallback.
 */
function resolveTargetElement(targetableElements, elementIdOrQuery) {
  if (!Array.isArray(targetableElements) || !targetableElements.length || !elementIdOrQuery) return null;
  const q = String(elementIdOrQuery).trim().replace(/^['"\[\]]+|['"\[\]]+$/g, '');
  if (!q) return null;
  const lower = q.toLowerCase();

  return (
    targetableElements.find((e) => e.id.toLowerCase() === lower) ||
    targetableElements.find((e) => e.rawId && e.rawId.toLowerCase() === lower) ||
    targetableElements.find((e) => e.text.toLowerCase() === lower) ||
    targetableElements.find((e) => e.text.toLowerCase().includes(lower)) ||
    null
  );
}

module.exports = {
  sanitizeRect,
  physicalToDipRect,
  physicalToOverlayRect,
  overlayToPhysicalPoint,
  classifyElementRole,
  describeSpatialRegion,
  extractSpatialContext,
  shiftSpatialTargets,
  formatSpatialContextForAI,
  resolveTargetElement,
};

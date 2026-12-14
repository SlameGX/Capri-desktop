// Deterministic AI Spatial Navigation & OS Action Tool Binding Layer
// Keeps raw pixel coordinates out of LLM prompts and binds LLM tool invocations safely to:
//   - Navigation tools: perch_on_active_window(), move_to_element(element_id, reaction), return_to_ground()
//   - OS Action tools:  click_element(element_id, button, double), type_text(element_id, text, clear_first, press_enter),
//                       press_hotkey(keys), scroll_at(element_id, direction, amount)

export const NAV_TOOL_NAMES = new Set([
  'perch_on_active_window',
  'move_to_element',
  'return_to_ground',
]);

export const OS_ACTION_TOOL_NAMES = new Set([
  'click_element',
  'type_text',
  'press_hotkey',
  'scroll_at',
]);

export const SPATIAL_TOOL_NAMES = new Set([
  ...NAV_TOOL_NAMES,
  ...OS_ACTION_TOOL_NAMES,
]);

export const VALID_REACTIONS = new Set(['point', 'curious', 'alert']);
export const VALID_BUTTONS = new Set(['left', 'right', 'middle']);
export const VALID_SCROLL_DIRS = new Set(['up', 'down', 'left', 'right']);

const SPATIAL_ACTION_RE = /(?:üstüne|pencereye|pencerenin üstüne|tepesine|kenar[ıi]na)\s*(?:otur|çık|tüne|kon|gel|git)|perch|sit on (?:the |this |my )?(?:active )?window|(?:yere|tabana|aşağ[ıi]|zemine)\s*(?:in|dön|gel)|return to (?:the )?(?:ground|floor)|come down|get off|hop down|(?:işaret et|göster|yan[ıi]na git|yan[ıi]na gel|point at|point to|show me where|highlight|go to|move to)\b|(?:t[ıi]kla|click|bas|yaz|doldur|type|enter|kayd[ıi]r|scroll|k[ıi]sayol|hotkey|ctrl\+|shift\+|alt\+|kopyala|yap[ıi][şs]t[ıi]r|copy|paste|se[çc]|odaklan|temizle|hata|uyar[ıi]|error|warning|buton|button|input|alan|başl[ıi]k|heading|simge|ikon)/i;

export function isSpatialActionAsk(text) {
  return SPATIAL_ACTION_RE.test(String(text || ''));
}

export function normalizeReaction(raw) {
  const r = String(raw || '').trim().toLowerCase().replace(/^['"]+|['"]+$/g, '');
  if (VALID_REACTIONS.has(r)) return r;
  if (/^(alarm|warn|warning|error|danger|urgent)$/.test(r)) return 'alert';
  if (/^(look|wonder|question|inspect|hmm)$/.test(r)) return 'curious';
  return 'point';
}

function unquote(val) {
  const s = String(val ?? '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")) || (s.startsWith('`') && s.endsWith('`'))) {
    return s.slice(1, -1).replace(/\\(["'`\\])/g, '$1').replace(/\\n/g, '\n');
  }
  return s;
}

function parseBool(val, fallback = false) {
  if (typeof val === 'boolean') return val;
  const s = unquote(val).toLowerCase();
  if (s === 'true' || s === '1' || s === 'yes') return true;
  if (s === 'false' || s === '0' || s === 'no') return false;
  return fallback;
}

function parseNum(val, fallback = 3) {
  const n = Number(unquote(val));
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Quote-aware comma argument splitter supporting positional and `key=value` arguments.
 * Preserves commas, spaces, and Unicode characters inside quoted strings.
 */
export function parseBalancedArgs(rawArgs) {
  const s = String(rawArgs || '').trim();
  if (!s) return { positional: [], named: {} };

  const tokens = [];
  let cur = '';
  let quote = null;
  let escape = false;

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (escape) {
      cur += '\\' + ch;
      escape = false;
      continue;
    }
    if (ch === '\\' && quote) {
      escape = true;
      continue;
    }
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === ',') {
      tokens.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim().length > 0) tokens.push(cur.trim());

  const positional = [];
  const named = {};

  for (const tok of tokens) {
    const eqMatch = /^([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*([\s\S]+)$/.exec(tok);
    if (eqMatch) {
      const k = eqMatch[1].toLowerCase();
      const v = unquote(eqMatch[2]);
      named[k] = v;
      positional.push(v);
    } else {
      positional.push(unquote(tok));
    }
  }

  return { positional, named };
}

function buildParsedCall(name, positional, named) {
  if (name === 'perch_on_active_window' || name === 'return_to_ground') {
    return { name, args: {} };
  }
  if (name === 'move_to_element') {
    const elementId = named.element_id ?? named.elementid ?? named.id ?? positional[0] ?? '';
    if (!elementId) return null;
    const reaction = normalizeReaction(named.reaction ?? positional[1] ?? 'point');
    return { name, args: { element_id: elementId, reaction } };
  }
  if (name === 'click_element') {
    const elementId = named.element_id ?? named.elementid ?? named.id ?? positional[0] ?? '';
    if (!elementId) return null;
    const rawBtn = String(named.button ?? positional[1] ?? 'left').toLowerCase();
    const button = VALID_BUTTONS.has(rawBtn) ? rawBtn : 'left';
    const doubleClick = parseBool(named.double ?? named.double_click ?? positional[2], false);
    return { name, args: { element_id: elementId, button, double: doubleClick } };
  }
  if (name === 'type_text') {
    const elementId = named.element_id ?? named.elementid ?? named.id ?? positional[0] ?? '';
    const text = named.text ?? named.value ?? positional[1] ?? '';
    if (!elementId || text === '') return null;
    const clearFirst = parseBool(named.clear_first ?? named.clearfirst ?? named.clear ?? positional[2], false);
    const pressEnter = parseBool(named.press_enter ?? named.pressenter ?? named.enter ?? positional[3], false);
    return {
      name,
      args: {
        element_id: elementId,
        text: String(text),
        clear_first: clearFirst,
        press_enter: pressEnter,
      },
    };
  }
  if (name === 'press_hotkey') {
    const keys = named.keys ?? named.combo ?? named.key ?? positional[0] ?? '';
    if (!keys) return null;
    return { name, args: { keys: String(keys).trim() } };
  }
  if (name === 'scroll_at') {
    const elementId = named.element_id ?? named.elementid ?? named.id ?? positional[0] ?? '';
    const rawDir = String(named.direction ?? named.dir ?? positional[1] ?? 'down').toLowerCase();
    const direction = VALID_SCROLL_DIRS.has(rawDir) ? rawDir : 'down';
    const amount = Math.max(1, Math.min(20, Math.round(parseNum(named.amount ?? positional[2], 3))));
    return { name, args: { element_id: elementId, direction, amount } };
  }
  return null;
}

/**
 * Parses deterministic navigation & OS action tool calls from LLM output.
 */
export function parseSpatialToolCalls(rawText) {
  if (!rawText || typeof rawText !== 'string') return [];
  const calls = [];

  const namesAlt = [...SPATIAL_TOOL_NAMES].join('|');
  const bracketRe = new RegExp(`\\[\\[\\s*(${namesAlt})\\s*(?:\\(([\\s\\S]*?)\\)|:\\s*([^\\]]*))?\\s*\\]\\]`, 'gi');
  let m;
  while ((m = bracketRe.exec(rawText)) !== null) {
    const name = m[1].toLowerCase();
    const argStr = m[2] !== undefined ? m[2] : (m[3] || '');
    const { positional, named } = parseBalancedArgs(argStr);
    const call = buildParsedCall(name, positional, named);
    if (call) calls.push(call);
  }

  // Structured JSON <tool_call>{...}</tool_call> blocks
  const jsonToolRe = /<tool_call>\s*(\{[\s\S]*?\})\s*<\/tool_call>/gi;
  while ((m = jsonToolRe.exec(rawText)) !== null) {
    try {
      const parsed = JSON.parse(m[1]);
      const name = String(parsed.name || parsed.tool || '').toLowerCase();
      if (!SPATIAL_TOOL_NAMES.has(name)) continue;
      const rawArgs = typeof parsed.arguments === 'string'
        ? JSON.parse(parsed.arguments)
        : (parsed.arguments || parsed.args || {});
      const named = {};
      for (const [k, v] of Object.entries(rawArgs || {})) {
        named[k.toLowerCase()] = v;
      }
      const call = buildParsedCall(name, [], named);
      if (call) calls.push(call);
    } catch {
      // Ignore malformed JSON block safely
    }
  }

  return calls;
}

/**
 * Strips internal tool call markup so speech bubbles stay clean during streaming and after completion.
 */
export function stripToolMarkup(text) {
  return String(text || '')
    .replace(/<tool_call>[\s\S]*?(<\/tool_call>|$)/gi, '')
    .replace(/\[\[[^\]]*(\]\]|$)/g, '');
}

/**
 * Resolves a targetable element by short ID (`t1`), raw UIA ID (`el_5`), or text fallback.
 */
export function findTargetableElement(targetableElements, elementId) {
  if (!Array.isArray(targetableElements) || !targetableElements.length || !elementId) return null;
  const needle = unquote(elementId).replace(/^\[|\]$/g, '');
  if (!needle) return null;
  const lower = needle.toLowerCase();

  return (
    targetableElements.find((el) => String(el.id || '').toLowerCase() === lower) ||
    targetableElements.find((el) => String(el.rawId || '').toLowerCase() === lower) ||
    targetableElements.find((el) => String(el.text || '').toLowerCase() === lower) ||
    targetableElements.find((el) => String(el.text || '').toLowerCase().includes(lower)) ||
    null
  );
}

/**
 * Builds concise prompt instructions teaching the LLM how to invoke spatial pet & UI action tools
 * deterministically using short element IDs (never raw pixels).
 */
export function buildSpatialToolsPrompt(spatialSummary = '', autonomyMode = 'confirm-all') {
  const modeNote = autonomyMode === 'read-only'
    ? 'Action autonomy is currently READ-ONLY: OS click/type/hotkey/scroll tools are disabled; only navigation/pointing tools work.'
    : autonomyMode === 'safe-auto'
      ? 'Action autonomy is SAFE-AUTO: low-risk actions run automatically, high-risk actions show an Approve/Cancel confirmation bubble to the user.'
      : 'Action autonomy is CONFIRM-ALL: every OS click/type/hotkey/scroll action asks the user for Approve/Cancel confirmation before running.';

  const lines = [
    'Spatial Pet & UI Action Tools: You can move physically on the desktop and interact with visible UI elements using ONLY these deterministic tags at the end of your reply (NEVER invent or output raw pixel coordinates):',
    '- [[perch_on_active_window()]] : Sit/perch on the top edge of the active foreground window.',
    '- [[move_to_element(element_id, reaction)]] : Walk/jump beside a visible element (id like t1) and react (point, curious, alert).',
    '- [[return_to_ground()]] : Hop off the window ledge and return to the bottom of the screen.',
    '- [[click_element(element_id, button, double)]] : Click a visible element (button: "left"|"right"|"middle", double: true|false).',
    '- [[type_text(element_id, "text", clear_first, press_enter)]] : ONLY for visible [input] elements (NEVER desktop [item] icons or Recycle Bin!). Focuses input, types Unicode text, optionally presses Enter.',
    '- [[press_hotkey("ctrl+c")]] : Press an allowed safe hotkey (e.g. ctrl+c, ctrl+v, ctrl+a, ctrl+z, tab, escape).',
    '- [[scroll_at(element_id, direction, amount)]] : Scroll over an element (direction: "up"|"down"|"left"|"right", amount: 1..10).',
    'For Google/YouTube/web searches, ALWAYS use [[site: https://www.google.com/search?q=...]] (or youtube.com/results?search_query=...) instead of typing into unrelated windows or desktop icons.',
    modeNote,
    'Never say an action is already done if confirmation is required. Never touch password fields, banking apps, or UAC/admin prompts.',
  ];
  if (spatialSummary) {
    lines.push(spatialSummary);
  }
  return lines.join('\n');
}

function toExecutorAction(call) {
  if (call.name === 'click_element') {
    return {
      type: 'click_element',
      elementId: call.args.element_id,
      button: call.args.button || 'left',
      double: Boolean(call.args.double),
    };
  }
  if (call.name === 'type_text') {
    return {
      type: 'type_text',
      elementId: call.args.element_id,
      text: call.args.text || '',
      clearFirst: Boolean(call.args.clear_first),
      pressEnter: Boolean(call.args.press_enter),
    };
  }
  if (call.name === 'press_hotkey') {
    return {
      type: 'press_hotkey',
      keys: call.args.keys || '',
    };
  }
  if (call.name === 'scroll_at') {
    return {
      type: 'scroll_at',
      elementId: call.args.element_id || '',
      direction: call.args.direction || 'down',
      amount: Number(call.args.amount) || 3,
    };
  }
  return null;
}

/**
 * Executes a parsed navigation or OS action tool call deterministically with choreography,
 * safety policy evaluation, user approval gate, and post-action verification.
 */
export async function executeSpatialToolCall(call, {
  capri,
  host = null,
  getObservation = null,
  setObservation = null,
  getTargetableElements = () => [],
  refreshObservation = null,
  requestConfirmation = null,
} = {}) {
  if (!call || !capri) return { ok: false, status: 'failed', reason: 'no_call_or_pet' };

  try {
    // 1. Pure Pet Navigation Tools (always safe & local)
    if (call.name === 'perch_on_active_window') {
      return await capri.perchOnActiveWindow();
    }
    if (call.name === 'return_to_ground') {
      return await capri.returnToGround();
    }
    if (call.name === 'move_to_element') {
      const elementId = call.args?.element_id;
      const reaction = normalizeReaction(call.args?.reaction);
      let elements = getTargetableElements() || [];
      let target = findTargetableElement(elements, elementId);

      if (!target && typeof refreshObservation === 'function') {
        const freshObs = await refreshObservation().catch(() => null);
        elements = freshObs?.targetableElements || getTargetableElements() || [];
        target = findTargetableElement(elements, elementId);
      }

      if (!target || !target.bounds) {
        await capri.playActionFailed?.('stale_element');
        return { ok: false, status: 'stale_element', reason: 'element_not_found', elementId };
      }

      return await capri.moveToElement(target.bounds, {
        reaction,
        label: target.text,
        elementId: target.id,
      });
    }

    // 2. OS Action Tools (click_element, type_text, press_hotkey, scroll_at)
    if (!OS_ACTION_TOOL_NAMES.has(call.name)) {
      return { ok: false, status: 'failed', reason: 'unknown_tool' };
    }
    if (!host?.actionEvaluate || !host?.actionExecute) {
      return { ok: false, status: 'failed', reason: 'action_executor_unavailable' };
    }

    const action = toExecutorAction(call);
    const obs = typeof getObservation === 'function' ? getObservation() : null;
    const expectedWindowId = obs?.activeWindow?.windowId || obs?.activeWindow?.hwnd || capri.windows?.fg || 0;
    const activeWindow = obs?.activeWindow || capri.windows?.activeWindow || null;

    let target = null;
    if (action.elementId) {
      const elements = obs?.targetableElements || getTargetableElements() || [];
      target = findTargetableElement(elements, action.elementId);
      if (!target && typeof refreshObservation === 'function') {
        const freshObs = await refreshObservation().catch(() => null);
        target = findTargetableElement(freshObs?.targetableElements || [], action.elementId);
      }
      if (!target) {
        await capri.playActionFailed?.('stale_element');
        return {
          ok: false,
          status: 'stale_element',
          reason: 'element_not_found',
          action,
          message: `Element "${action.elementId}" not found; re-observe screen.`,
        };
      }
    }

    // Pre-flight policy + stale check in Main process
    let curExpectedWindowId = expectedWindowId;
    let curActiveWindow = activeWindow;
    let evalRes = await host.actionEvaluate({
      action,
      element: target,
      expectedWindowId: curExpectedWindowId,
      activeWindow: curActiveWindow,
    });
    let policy = evalRes?.policy || { blocked: true, blockReason: 'policy_error' };
    let freshness = evalRes?.freshness || { fresh: true };

    // If cached observation was stale (e.g. user switched window right before chatting), refresh once and retry lookup
    if (!policy.blocked && !freshness.fresh && typeof refreshObservation === 'function' && action.elementId) {
      const freshObs = await refreshObservation().catch(() => null);
      if (freshObs) {
        const retried = findTargetableElement(freshObs.targetableElements || [], action.elementId);
        if (retried) {
          target = retried;
          curExpectedWindowId = freshObs.activeWindow?.windowId || freshObs.activeWindow?.hwnd || 0;
          curActiveWindow = freshObs.activeWindow || curActiveWindow;
          evalRes = await host.actionEvaluate({
            action,
            element: target,
            expectedWindowId: curExpectedWindowId,
            activeWindow: curActiveWindow,
          });
          policy = evalRes?.policy || policy;
          freshness = evalRes?.freshness || freshness;
        }
      }
    }

    if (policy.blocked) {
      await capri.playActionFailed?.('blocked');
      const blockedRes = await host.actionExecute({
        action,
        element: target,
        expectedWindowId: curExpectedWindowId,
        activeWindow: curActiveWindow,
        approved: false,
      });
      return { ok: false, ...blockedRes };
    }

    if (!freshness.fresh) {
      await capri.playActionFailed?.('stale_element');
      const staleRes = await host.actionExecute({
        action,
        element: target,
        expectedWindowId: curExpectedWindowId,
        activeWindow: curActiveWindow,
        approved: false,
      });
      return { ok: false, ...staleRes };
    }

    // Choreography Step 1 ("Önce Git"): Move next to target bounding box without covering it
    if (target?.bounds) {
      await capri.prepareForAction?.(target.bounds, { elementId: target.id, label: target.text });
    }

    // Confirmation Gate (Confirm-All, or High-Risk in Safe-Auto)
    let approved = false;
    if (policy.requiresConfirmation) {
      if (typeof requestConfirmation !== 'function') {
        return { ok: false, status: 'cancelled', approval: 'rejected', reason: 'no_confirmation_handler', action };
      }
      approved = await requestConfirmation({ policy, action, element: target });
      if (!approved) {
        capri.stopPointing?.({ clearTarget: true });
        return {
          ok: false,
          status: 'cancelled',
          approval: 'rejected',
          risk: policy.risk,
          summary: policy.summary,
          action,
        };
      }
    }

    // Choreography Step 2 ("Sonra Uygula"): Trigger visual animation & OS input together
    const clickPt = target?.bounds
      ? { x: Math.round(target.bounds.x + target.bounds.width * 0.5), y: Math.round(target.bounds.y + target.bounds.height * 0.5) }
      : null;

    if (action.type === 'click_element') {
      capri.playActionTap?.(clickPt);
      // Let her arm wind-up & heavy electric lightning surge slam into target right as OS click fires
      if (clickPt) await new Promise((r) => setTimeout(r, 175));
    } else if (action.type === 'type_text') {
      capri.playActionTyping?.(clickPt);
    } else if (action.type === 'scroll_at') {
      capri.playActionScroll?.(clickPt);
    } else if (action.type === 'press_hotkey') {
      capri.playActionTyping?.(null);
    }

    const execRes = await host.actionExecute({
      action,
      element: target,
      expectedWindowId: curExpectedWindowId,
      activeWindow: curActiveWindow,
      approved,
    });

    if (execRes?.status === 'ok') {
      if (execRes.verification?.targetableElements && typeof setObservation === 'function') {
        const prevObs = (typeof getObservation === 'function' ? getObservation() : null) || {};
        setObservation({
          ...prevObs,
          observedAt: new Date().toISOString(),
          targetableElements: execRes.verification.targetableElements,
          spatialSummary: execRes.verification.spatialSummary || prevObs.spatialSummary,
        });
      }
      return { ok: true, ...execRes };
    }

    await capri.playActionFailed?.(execRes?.status || 'failed');
    return { ok: false, ...execRes };
  } catch {
    capri.fallToSafeGround?.();
    return { ok: false, status: 'failed', reason: 'execution_error' };
  }
}

// Multi-Step Agentic Task Session (Observe -> Focus-Guard -> Reason -> Act -> Verify -> Repeat)
// Features:
//   - Native Win32 window focus management (`focus_window`) + automatic focus recovery when Windows drops
//     foreground focus onto Taskbar/Desktop between steps (zero wasted LLM tokens!)
//   - Duplicate app/URL launch guard: redirects redundant open_app/open_url to `focus_window` when the
//     app/tab is already open in `openWindows`
//   - Token-efficient lean step prompts (compact Open Windows + Screen Summary + Targetable UI Elements)
//   - Hybrid execution (direct URL/deep-link/app shortcuts first, manual Screen Reader UI Automation fallback)
//   - Anti-hallucination verification guard (ignores premature `goal_done` paired with unverified actions)
//   - Full compliance with autonomyMode, session-scoped low-risk approval, hard blocklists & Kill-Switch

import {
  parseSpatialToolCalls,
  parseBalancedArgs,
  stripToolMarkup,
  OS_ACTION_TOOL_NAMES,
} from './ai-tools.js';

const DEFAULT_MAX_STEPS = 8;
const MAX_ALLOWED_STEPS = 12;

// Patterns that indicate a multi-step or in-app navigation goal rather than a single-shot chat/open.
const MULTI_STEP_CONNECTOR_RE = /(?:\b(?:and\s+then|then|after\s+that|step\s+by\s+step|until|make\s+sure|verify)\b|(?:a[çc](?:[ıi]p)?|gir(?:ip)?|t[ıi]kla(?:y[ıi]p)?|bul(?:up)?|yaz(?:[ıi]p)?|ara(?:[şs]t[ıi]r(?:[ıi]p)?|y[ıi]p)?)\s+(?:ve\s+|sonra\s+)?(?:.*?)(?:a[çc]|gir|t[ıi]kla|yaz|ara|git|se[çc]|indir|oyna|çal|bas|kayd[ıi]r|göster)|(?:ve\s+sonra|ard[ıi]ndan|sonras[ıi]nda|ad[ıi]m\s+ad[ıi]m|do[ğg]rula|emin\s+ol|bitene\s+kadar|oturum))/iu;

const IN_APP_NAV_TARGET_RE = /(?:ma[ğg]aza|store|sayfa(?:s[ıi]n[ae]|ya)|sekme(?:sine|ye)|kanal(?:[ıi]na|a)|ayarlar[ıi]na|profil(?:ine|e)|k[üu]t[üu]phane(?:sine|ye)|arama\s*(?:çubu[ğg]u|kutusu)|playlist|çalma\s+listesi|b[öo]l[üu]m[üu]ne|men[üu]s[üu]ne|i[çc]inde(?:ki)?|üzerinden|page|tab|channel|settings|store\s+page|library|profile|section)/iu;

const SOURCE_APP_RE = /(?:steam|spotify|discord|chrome|edge|firefox|brave|epic|youtube|vscode|vs\s*code|cursor|notion|slack|telegram|whatsapp|excel|word|explorer|dosya\s+gezgin|ayarlar|settings)(?:'?[a-zçğıöşü]{0,6})?/iu;

const GOAL_ACTION_VERB_RE = /(?:gir(?:er|sene)?|git(?:sene)?|a[çc](?:ar|sana)?|bul(?:sana)?|t[ıi]kla|yaz|ara(?:[şs]t[ıi]r)?|se[çc]|ba[şs]lat|g[öo]ster|open|go\s+to|navigate|click|type|find|search|select|launch)/iu;

const SIMPLE_GOOGLE_SEARCH_ONLY_RE = /^\s*(?:google(?:'?d[ae]n?|'?d[ae]|la)?|youtube(?:'?d[ae]n?|'?d[ae])?)\s+.+?(?:ara[şs]t[ıi]r(?:ma\s+yap)?|ara(?:ma\s+yap)?|bul)\s*[.!?]*\s*$/iu;

const BROWSER_PROC_RE = /^(chrome|msedge|firefox|brave|opera|vivaldi|arc)$/i;

/**
 * Determines whether a user message describes a multi-step / in-app navigation goal that
 * benefits from a verified Observe -> Act -> Verify TaskSession.
 */
export function isMultiStepGoal(text) {
  const raw = String(text || '').trim();
  if (!raw || raw.length < 8) return false;
  if (SIMPLE_GOOGLE_SEARCH_ONLY_RE.test(raw) && !MULTI_STEP_CONNECTOR_RE.test(raw) && !IN_APP_NAV_TARGET_RE.test(raw)) {
    return false;
  }
  if (MULTI_STEP_CONNECTOR_RE.test(raw) && GOAL_ACTION_VERB_RE.test(raw)) return true;
  if (SOURCE_APP_RE.test(raw) && IN_APP_NAV_TARGET_RE.test(raw) && GOAL_ACTION_VERB_RE.test(raw)) return true;
  return false;
}

const SESSION_DIRECTIVE_NAMES = new Set([
  'open_app',
  'open_url',
  'focus_window',
  'wait',
  'goal_done',
  'goal_blocked',
]);

/**
 * Parses session-specific directives plus spatial/OS tool calls from a single LLM step reply.
 */
export function parseSessionDirectives(rawText) {
  const raw = String(rawText || '');
  const directives = [];

  const namesAlt = [...SESSION_DIRECTIVE_NAMES].join('|');
  const re = new RegExp(`\\[\\[\\s*(${namesAlt})\\s*(?:\\(([\\s\\S]*?)\\)|:\\s*([^\\]]*))?\\s*\\]\\]`, 'gi');
  let m;
  while ((m = re.exec(raw)) !== null) {
    const name = m[1].toLowerCase();
    const argStr = m[2] !== undefined ? m[2] : (m[3] || '');
    const { positional, named } = parseBalancedArgs(argStr);

    if (name === 'open_app') {
      const app = named.app ?? named.name ?? positional[0] ?? '';
      if (app) directives.push({ name, args: { app: String(app).trim() } });
    } else if (name === 'open_url') {
      const url = named.url ?? named.address ?? positional[0] ?? '';
      if (url) directives.push({ name, args: { url: String(url).trim() } });
    } else if (name === 'focus_window') {
      const rawTarget = named.window_id ?? named.hwnd ?? named.query ?? named.title ?? named.app ?? positional[0] ?? '';
      const strTarget = String(rawTarget).trim();
      if (strTarget) {
        const num = Number(strTarget);
        if (Number.isInteger(num) && num > 0 && /^\d+$/.test(strTarget)) {
          directives.push({ name, args: { targetHwnd: num, query: '' } });
        } else {
          directives.push({ name, args: { targetHwnd: 0, query: strTarget } });
        }
      }
    } else if (name === 'wait') {
      const ms = Number(named.ms ?? named.duration ?? positional[0] ?? 1200);
      directives.push({ name, args: { ms: Math.max(300, Math.min(5000, Number.isFinite(ms) ? Math.round(ms) : 1200)) } });
    } else if (name === 'goal_done') {
      const summary = named.summary ?? named.reason ?? positional[0] ?? 'Hedef ekranda doğrulandı.';
      directives.push({ name, args: { summary: String(summary).trim() } });
    } else if (name === 'goal_blocked') {
      const reason = named.reason ?? named.summary ?? positional[0] ?? 'Hedefe otomatik ulaşılamadı.';
      directives.push({ name, args: { reason: String(reason).trim() } });
    }
  }

  // Also accept legacy [[open: X]] and [[site: URL]] tags inside a session
  const legacyRe = /\[\[\s*(open|site)\s*:\s*([^\]]+)\]\]/gi;
  while ((m = legacyRe.exec(raw)) !== null) {
    const kind = m[1].toLowerCase();
    const val = m[2].trim();
    if (!val) continue;
    if (kind === 'open') directives.push({ name: 'open_app', args: { app: val } });
    else if (kind === 'site') directives.push({ name: 'open_url', args: { url: val } });
  }

  const spatialCalls = parseSpatialToolCalls(raw);

  const actions = [];
  let done = null;
  let blocked = null;

  for (const d of directives) {
    if (d.name === 'goal_done') {
      done = d.args;
    } else if (d.name === 'goal_blocked') {
      blocked = d.args;
    } else {
      actions.push(d);
    }
  }
  for (const c of spatialCalls) {
    actions.push(c);
  }

  return {
    actions,
    done,
    blocked,
    cleanText: stripToolMarkup(raw).replace(/<think>[\s\S]*?(<\/think>|$)/g, '').replace(/[*_`#]+/g, '').trim(),
  };
}

function isDesktopOrShellWindow(win) {
  if (!win) return true;
  const proc = String(win.processName || '').toLowerCase();
  const title = String(win.title || '').toLowerCase();
  if (!title || title === 'untitled window' || title === 'windows desktop' || title === 'program manager') return true;
  if (proc === 'explorer' && /(desktop|program manager|taskbar|görev çubuğu|shell_traywnd)/i.test(title)) return true;
  if (/^(shellexperiencehost|searchhost|startmenuexperiencehost)$/i.test(proc)) return true;
  return false;
}

function findMatchingOpenWindow(openWindows, appOrQuery) {
  if (!Array.isArray(openWindows) || !openWindows.length || !appOrQuery) return null;
  const tokens = String(appOrQuery)
    .toLowerCase()
    .replace(/google\s+chrome/i, 'chrome')
    .replace(/microsoft\s+edge/i, 'msedge')
    .split(/[^a-z0-9çğıöşü]+/iu)
    .filter((t) => t.length >= 3 && !['the', 'app', 'uygulama'].includes(t));
  if (!tokens.length) return null;

  let best = null;
  for (const w of openWindows) {
    const proc = String(w.processName || '').toLowerCase();
    const title = String(w.title || '').toLowerCase();
    let score = 0;
    for (const tok of tokens) {
      if (proc === tok) score += 100;
      else if (proc.includes(tok)) score += 60;
      if (title.includes(tok)) score += 50;
    }
    if (score > 0 && !w.isMinimized) score += 10;
    if (score > 0 && (!best || score > best.score)) {
      best = { win: w, score };
    }
  }
  return best?.win || null;
}

function findOpenBrowserWindow(openWindows) {
  if (!Array.isArray(openWindows) || !openWindows.length) return null;
  return openWindows.find((w) => BROWSER_PROC_RE.test(String(w.processName || '')) && !w.isMinimized)
    || openWindows.find((w) => BROWSER_PROC_RE.test(String(w.processName || '')))
    || null;
}

function observationFingerprint(obs) {
  if (!obs) return 'none';
  const win = obs.activeWindow || {};
  const targets = (obs.targetableElements || [])
    .slice(0, 12)
    .map((el) => `${el.role}:${String(el.text || '').slice(0, 28)}`)
    .join('|');
  const summaryHead = String(obs.summary || '').slice(0, 180);
  return `${win.windowId || 0}::${win.processName || ''}::${win.title || ''}::${targets}::${summaryHead}`;
}

function actionSignature(act) {
  if (!act) return '';
  return `${act.name}:${JSON.stringify(act.args || {})}`;
}

function formatOpenWindowsCompact(openWindows) {
  if (!Array.isArray(openWindows) || openWindows.length === 0) return '(none)';
  return openWindows
    .slice(0, 8)
    .map((w) => {
      const flags = [w.isActive ? 'active' : '', w.isMinimized ? 'min' : ''].filter(Boolean).join(',');
      return `[hwnd:${w.windowId} ${w.processName}] "${String(w.title || '').slice(0, 56)}"${flags ? ` (${flags})` : ''}`;
    })
    .join(' | ');
}

/**
 * Token-efficient step prompt giving the LLM only what it needs: Goal, History, Open Windows,
 * Live Screen Reader Snapshot, and deterministic tools.
 */
export function buildSessionSystemPrompt({
  goal,
  step,
  maxSteps,
  autonomyMode,
  observation,
  stepLog,
  stallHint = '',
}) {
  const win = observation?.activeWindow;
  const winLine = win
    ? `"${win.title || 'Unknown'}" (proc:${win.processName || '?'}, hwnd:${win.windowId || 0})`
    : '(unavailable)';

  const openWinsLine = formatOpenWindowsCompact(observation?.openWindows);
  const screenText = observation?.summary ? String(observation.summary).slice(0, 950) : '(empty)';
  const spatialText = observation?.spatialSummary ? String(observation.spatialSummary).slice(0, 1200) : '(none)';

  const historyLines = stepLog.length > 0
    ? stepLog.slice(-6).map((e, i) => `${i + 1}. ${e.action} -> ${e.status}${e.detail ? ` (${String(e.detail).slice(0, 80)})` : ''}`).join('\n')
    : '(none)';

  const lines = [
    `TASK SESSION (${step}/${maxSteps}) | Mode: ${autonomyMode}`,
    `GOAL: ${goal}`,
    'RULES:',
    '1. Verify goal completion ONLY from LIVE SCREEN below; NEVER emit [[goal_done(...)]] in the same turn as an action.',
    '2. Minimize steps/tokens: go straight to the target URL in ONE step when possible (e.g. [[open_url("https://www.youtube.com/results?search_query=rick+roll")]] instead of opening Chrome, then YouTube, then searching separately).',
    '3. FOCUS MANAGEMENT: Check OPEN WINDOWS first! NEVER call open_app or open_url again if that app/site is ALREADY open — call [[focus_window("chrome")]] or [[focus_window(hwnd)]] instead!',
    '4. If a shortcut opened the wrong page (e.g. Steam Home), navigate manually using [Targetable UI] (t1..tN): click_element, type_text (ONLY on [input], never [item]), press_hotkey, scroll_at.',
    '5. When LIVE SCREEN proves the goal is achieved, emit ONLY [[goal_done("kısa doğrulama")]]. If truly blocked, emit [[goal_blocked("neden")]].',
    'TOOLS: [[focus_window("name_or_hwnd")]], [[open_app("App")]], [[open_url("https://...|steam://...")]], [[click_element(t1,"left",false)]], [[type_text(t1,"text",false,true)]], [[press_hotkey("ctrl+l")]], [[scroll_at(t1,"down",4)]], [[wait(1200)]], [[goal_done("...")]], [[goal_blocked("...")]]',
    `HISTORY:\n${historyLines}`,
    ...(stallHint ? [`WARN: ${stallHint}`] : []),
    `OPEN WINDOWS: ${openWinsLine}`,
    `ACTIVE WINDOW: ${winLine}`,
    `SCREEN:\n${screenText}`,
    `UI TARGETS:\n${spatialText}`,
  ];

  return lines.join('\n');
}

export class TaskSession {
  constructor({
    goal,
    maxSteps = DEFAULT_MAX_STEPS,
    autonomyMode = 'confirm-all',
    observe,
    askModel,
    runAppOpen,
    runUrlOpen,
    runFocusWindow = null,
    runSpatialTool,
    onProgress = null,
    sleepFn = (ms) => new Promise((r) => setTimeout(r, ms)),
  }) {
    this.goal = String(goal || '').trim();
    this.maxSteps = Math.max(1, Math.min(MAX_ALLOWED_STEPS, Number(maxSteps) || DEFAULT_MAX_STEPS));
    this.autonomyMode = autonomyMode;
    this.observe = observe;
    this.askModel = askModel;
    this.runAppOpen = runAppOpen;
    this.runUrlOpen = runUrlOpen;
    this.runFocusWindow = runFocusWindow;
    this.runSpatialTool = runSpatialTool;
    this.onProgress = onProgress;
    this.sleep = sleepFn;

    this.aborted = false;
    this.abortReason = null;
    this.currentStep = 0;
    this.stepLog = [];
    this.lastObservation = null;

    // Smart window-focus tracking & duplicate-open prevention
    this.targetWindowId = 0;
    this.targetProcess = '';
    this.openedApps = new Set();
    this.openedUrls = new Set();
  }

  stop(reason = 'user_stopped') {
    this.aborted = true;
    this.abortReason = reason;
  }

  rememberTargetWindow(win) {
    if (!win || isDesktopOrShellWindow(win)) return;
    if (win.windowId) this.targetWindowId = Number(win.windowId) || this.targetWindowId;
    if (win.processName) this.targetProcess = String(win.processName);
  }

  async run() {
    if (this.autonomyMode === 'read-only') {
      return {
        status: 'blocked',
        reason: 'read_only_mode',
        summary: '⛔ Read-Only (Salt Okunur) modundayım; çok adımlı görev çalıştırılamaz.',
        steps: 0,
        stepLog: [],
      };
    }

    let prevFingerprint = '';
    let prevActionSig = '';
    let sameActionCount = 0;
    let stallHint = '';

    for (let step = 1; step <= this.maxSteps; step++) {
      this.currentStep = step;
      if (this.aborted) {
        return {
          status: 'cancelled',
          reason: this.abortReason || 'user_stopped',
          summary: `⏹ Oturum durduruldu (${this.stepLog.length} adım tamamlandı).`,
          steps: this.stepLog.length,
          stepLog: [...this.stepLog],
        };
      }

      // 1. OBSERVE: Read live screen state via UI Automation
      this.onProgress?.({ phase: 'observing', step, maxSteps: this.maxSteps, text: `Adım ${step}/${this.maxSteps} · Ekran okunuyor...` });
      let obs = await this.observe({
        scope: 'auto',
        maxDepth: 24,
        maxElements: 650,
        timeoutMs: 5000,
      }).catch(() => null);

      // Automatic Focus Recovery (zero LLM tokens!): if focus drifted to Desktop/Taskbar after
      // clicking Approve or launching a tab, silently re-focus our remembered target app window!
      if (
        !this.aborted &&
        step > 1 &&
        typeof this.runFocusWindow === 'function' &&
        isDesktopOrShellWindow(obs?.activeWindow) &&
        (this.targetWindowId || this.targetProcess)
      ) {
        const focusReq = this.targetWindowId
          ? { targetHwnd: this.targetWindowId, query: this.targetProcess }
          : { targetHwnd: 0, query: this.targetProcess };
        const refocused = await this.runFocusWindow(focusReq, { autoRecovery: true }).catch(() => null);
        if (refocused?.focused) {
          this.rememberTargetWindow(refocused.activeWindow);
          await this.sleep(160);
          const fresh = await this.observe({
            hwnd: refocused.activeWindow?.windowId || this.targetWindowId || 0,
            scope: 'auto',
            maxDepth: 24,
            maxElements: 650,
            timeoutMs: 5000,
          }).catch(() => null);
          if (fresh) obs = fresh;
        }
      }

      this.lastObservation = obs || this.lastObservation;
      if (this.lastObservation?.activeWindow && !isDesktopOrShellWindow(this.lastObservation.activeWindow)) {
        this.rememberTargetWindow(this.lastObservation.activeWindow);
      }

      if (this.aborted) {
        return {
          status: 'cancelled',
          reason: this.abortReason || 'user_stopped',
          summary: `⏹ Oturum durduruldu (${this.stepLog.length} adım tamamlandı).`,
          steps: this.stepLog.length,
          stepLog: [...this.stepLog],
        };
      }

      const curFingerprint = observationFingerprint(this.lastObservation);
      if (step > 1 && prevFingerprint && curFingerprint === prevFingerprint) {
        stallHint = 'Son adımdan sonra ekran değişmedi. Uygulama zaten açıksa [[focus_window(...)]] kullan veya ekran okuyucudaki farklı bir UI elementini seç.';
      } else {
        stallHint = '';
      }

      // 2. REASON: Ask the LLM for the next verified step
      this.onProgress?.({ phase: 'thinking', step, maxSteps: this.maxSteps, text: `Adım ${step}/${this.maxSteps} · Planlanıyor...` });
      const prompt = buildSessionSystemPrompt({
        goal: this.goal,
        step,
        maxSteps: this.maxSteps,
        autonomyMode: this.autonomyMode,
        observation: this.lastObservation,
        stepLog: this.stepLog,
        stallHint,
      });

      const modelRes = await this.askModel({ step, maxSteps: this.maxSteps, prompt, observation: this.lastObservation });
      if (this.aborted) {
        return {
          status: 'cancelled',
          reason: this.abortReason || 'user_stopped',
          summary: `⏹ Oturum durduruldu (${this.stepLog.length} adım tamamlandı).`,
          steps: this.stepLog.length,
          stepLog: [...this.stepLog],
        };
      }
      if (!modelRes?.ok) {
        return {
          status: 'failed',
          reason: modelRes?.error || 'model_error',
          summary: `✕ Oturum model hatası nedeniyle durdu: ${modelRes?.error || 'yanıt alınamadı'}`,
          steps: this.stepLog.length,
          stepLog: [...this.stepLog],
        };
      }

      const parsed = parseSessionDirectives(modelRes.text || '');

      // 3. VERIFIED COMPLETION OR BLOCKED CHECK
      // Anti-hallucination guard: only accept `goal_done` if NO unverified actions are emitted in the same turn!
      if (parsed.done && parsed.actions.length === 0) {
        const finalSummary = parsed.cleanText || parsed.done.summary || 'Hedef ekranda doğrulandı.';
        return {
          status: 'done',
          summary: finalSummary,
          verifiedNote: parsed.done.summary,
          steps: this.stepLog.length,
          stepLog: [...this.stepLog],
        };
      }

      if (parsed.blocked && parsed.actions.length === 0) {
        return {
          status: 'blocked',
          reason: parsed.blocked.reason,
          summary: parsed.cleanText || `⚠ Hedef tamamlanamadı: ${parsed.blocked.reason}`,
          steps: this.stepLog.length,
          stepLog: [...this.stepLog],
        };
      }

      if (parsed.actions.length === 0) {
        if (step === 1 && this.maxSteps > 1) {
          this.stepLog.push({ action: 'plan', status: 'no_action', detail: 'Model henüz araç etiketi üretmedi' });
          prevFingerprint = curFingerprint;
          continue;
        }
        return {
          status: 'blocked',
          reason: 'no_further_actions',
          summary: parsed.cleanText || 'Oturum için başka eylem üretilmedi.',
          steps: this.stepLog.length,
          stepLog: [...this.stepLog],
        };
      }

      // 4. ACT: Execute at most 2 actions per step so we re-observe & verify frequently
      const stepActions = parsed.actions.slice(0, 2);
      let postDelayMs = 450;

      for (const act of stepActions) {
        if (this.aborted) break;

        const sig = actionSignature(act);
        if (sig === prevActionSig) {
          sameActionCount += 1;
        } else {
          prevActionSig = sig;
          sameActionCount = 1;
        }

        if (sameActionCount >= 3) {
          this.stepLog.push({ action: act.name, status: 'skipped', detail: 'Aynı eylem 3 kez tekrarlandı' });
          stallHint = `Aynı eylem (${act.name}) tekrarlandı. Bunu tekrarlama; farklı element seç veya [[goal_blocked(...)]] dön.`;
          break;
        }

        this.onProgress?.({
          phase: 'acting',
          step,
          maxSteps: this.maxSteps,
          text: parsed.cleanText
            ? `Adım ${step}/${this.maxSteps} · ${parsed.cleanText}`
            : `Adım ${step}/${this.maxSteps} · ${act.name} uygulanıyor...`,
        });

        let res;
        let effectiveName = act.name;
        const openWins = this.lastObservation?.openWindows || [];

        if (act.name === 'focus_window') {
          if (typeof this.runFocusWindow !== 'function') {
            res = { status: 'failed', reason: 'focus_window_unavailable' };
          } else {
            const fRes = await this.runFocusWindow(act.args, { autoRecovery: false });
            if (fRes?.focused) {
              this.rememberTargetWindow(fRes.activeWindow);
              res = { status: 'ok', detail: `Odaklandı: ${fRes.activeWindow?.title || act.args.query || act.args.targetHwnd}` };
            } else {
              res = { status: fRes?.status || 'failed', reason: fRes?.reason || 'window_not_found' };
            }
          }
          postDelayMs = Math.max(postDelayMs, 350);
        } else if (act.name === 'open_app') {
          const appKey = String(act.args.app || '').toLowerCase().trim();
          const alreadyOpen = findMatchingOpenWindow(openWins, appKey);
          // Duplicate-open guard: if this app is ALREADY open (either visible in openWindows or launched earlier),
          // focus the existing window instead of spawning a duplicate Chrome/Steam window!
          if (alreadyOpen && typeof this.runFocusWindow === 'function') {
            effectiveName = 'focus_window';
            const fRes = await this.runFocusWindow({ targetHwnd: alreadyOpen.windowId, query: alreadyOpen.processName }, { autoRecovery: false });
            if (fRes?.focused) {
              this.rememberTargetWindow(fRes.activeWindow || alreadyOpen);
              res = { status: 'ok', detail: `Zaten açık olan pencereye odaklanıldı: ${alreadyOpen.title}` };
            } else {
              res = await this.runAppOpen(act.args.app);
            }
            postDelayMs = Math.max(postDelayMs, 400);
          } else {
            res = await this.runAppOpen(act.args.app);
            if (res?.status === 'ok') {
              this.openedApps.add(appKey);
              this.targetProcess = appKey.includes('chrome') ? 'chrome' : appKey.includes('steam') ? 'steam' : appKey;
            }
            postDelayMs = Math.max(postDelayMs, 1500);
          }
        } else if (act.name === 'open_url') {
          const normUrl = String(act.args.url || '').trim().toLowerCase().replace(/\/+$/, '');
          const openBrowser = findOpenBrowserWindow(openWins);
          // Duplicate-URL guard: never open the exact same URL a second time; refocus browser instead!
          if (this.openedUrls.has(normUrl) && openBrowser && typeof this.runFocusWindow === 'function') {
            effectiveName = 'focus_window';
            const fRes = await this.runFocusWindow({ targetHwnd: openBrowser.windowId, query: openBrowser.processName }, { autoRecovery: false });
            if (fRes?.focused) {
              this.rememberTargetWindow(fRes.activeWindow || openBrowser);
              res = { status: 'ok', detail: `URL zaten açılmıştı; tarayıcıya odaklanıldı: ${openBrowser.title}` };
            } else {
              res = { status: 'failed', reason: 'browser_focus_failed' };
            }
            postDelayMs = Math.max(postDelayMs, 400);
          } else {
            res = await this.runUrlOpen(act.args.url);
            if (res?.status === 'ok') {
              this.openedUrls.add(normUrl);
              if (/^https?:/i.test(normUrl) && openBrowser) {
                this.rememberTargetWindow(openBrowser);
              }
            }
            postDelayMs = Math.max(postDelayMs, 1600);
          }
        } else if (act.name === 'wait') {
          await this.sleep(act.args.ms);
          res = { status: 'ok', detail: `${act.args.ms}ms beklendi` };
          postDelayMs = 0;
        } else {
          res = await this.runSpatialTool(act);
          if (OS_ACTION_TOOL_NAMES.has(act.name)) {
            postDelayMs = Math.max(postDelayMs, 550);
          }
        }

        const status = res?.status || (res?.ok ? 'ok' : 'failed');
        const detail = res?.verification?.summary || res?.detail || res?.reason || '';
        this.stepLog.push({ action: `${effectiveName}(${JSON.stringify(act.args || {})})`, status, detail });

        // Kill-Switch or explicit user cancellation immediately aborts the entire session!
        if (status === 'cancelled' || res?.approval === 'killswitch') {
          const isKill = res?.approval === 'killswitch';
          return {
            status: 'cancelled',
            reason: isKill ? 'killswitch' : 'user_cancelled',
            summary: isKill
              ? '🛑 Acil durdurma (Kill-Switch) tetiklendi; oturum iptal edildi.'
              : '✕ Eylem iptal edildi; oturum durduruldu.',
            steps: this.stepLog.length,
            stepLog: [...this.stepLog],
          };
        }

        // Hard security block stops immediately
        if (status === 'blocked' && res?.reason && /read_only|password|uac|elevated|sensitive/i.test(res.reason)) {
          return {
            status: 'blocked',
            reason: res.reason,
            summary: `⛔ Güvenlik kuralı nedeniyle durduruldu (${res.reason}).`,
            steps: this.stepLog.length,
            stepLog: [...this.stepLog],
          };
        }

        if (status === 'stale_element' || status === 'blocked' || status === 'failed') {
          break;
        }
      }

      prevFingerprint = curFingerprint;

      if (!this.aborted && postDelayMs > 0 && step < this.maxSteps) {
        this.onProgress?.({
          phase: 'verifying',
          step,
          maxSteps: this.maxSteps,
          text: `Adım ${step}/${this.maxSteps} · Ekran okuyucu ile doğrulanıyor...`,
        });
        await this.sleep(postDelayMs);
      }
    }

    return {
      status: 'max_steps',
      reason: 'max_steps_reached',
      summary: `⏱ Maksimum adım sınırına (${this.maxSteps}) ulaşıldı. Hedef tamamen doğrulanamadı; kaldığım yerden devam etmemi isteyebilirsin.`,
      steps: this.stepLog.length,
      stepLog: [...this.stepLog],
    };
  }
}

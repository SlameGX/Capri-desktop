'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const launch = require('../src/main/launch');
const safety = require('../src/main/safety');

const moduleUrl = (rel) => pathToFileURL(path.join(__dirname, rel)).href;

test('isMultiStepGoal & parseSessionDirectives: detects Steam/in-app multi-step goals without hijacking simple chats', async () => {
  const { isMultiStepGoal, parseSessionDirectives } = await import(moduleUrl('../src/renderer/js/task-session.js'));

  assert.equal(isMultiStepGoal('Steamdan path of exile mağaza sayfasına gir'), true);
  assert.equal(isMultiStepGoal("Chrome'u aç ve YouTube'da ilk videoya tıkla"), true);
  assert.equal(isMultiStepGoal("Spotify'da Chill Mix çalma listesine git"), true);
  assert.equal(isMultiStepGoal("Discord'da genel kanalına gir"), true);
  assert.equal(isMultiStepGoal('Googleden ndu araştır ve ilk sonuca tıkla'), true);

  // Simple greetings / single-shot opens / plain Google searches should stay fast single-turn
  assert.equal(isMultiStepGoal('selam'), false);
  assert.equal(isMultiStepGoal('Googleyi aç'), false);
  assert.equal(isMultiStepGoal('Google chromeye gir'), false);
  assert.equal(isMultiStepGoal('Googleden ndu hakkında araştırma yap'), false);

  const parsed = parseSessionDirectives(
    'Önce Steam uygulamasını açıyorum. [[open_app("Steam")]] [[wait(1500)]] [[goal_done("premature")]]',
  );
  assert.equal(parsed.actions.length, 2);
  assert.equal(parsed.actions[0].name, 'open_app');
  assert.equal(parsed.actions[0].args.app, 'Steam');
  assert.equal(parsed.actions[1].name, 'wait');
  assert.equal(parsed.actions[1].args.ms, 1500);
  assert.ok(parsed.done, 'done directive parsed (TaskSession will ignore it when paired with unverified actions)');
  assert.equal(parsed.cleanText, 'Önce Steam uygulamasını açıyorum.');
});

test('launch.siteUrl & safety hotkeys: allowlists safe Steam/Spotify browse deep-links and blocks unsafe schemes', () => {
  assert.ok(launch.siteUrl('https://store.steampowered.com/app/238960/Path_of_Exile/'));
  assert.ok(launch.siteUrl('steam://store/238960'));
  assert.ok(launch.siteUrl('steam://openurl/https://store.steampowered.com/search/?term=Path+of+Exile'));
  assert.ok(launch.siteUrl('steam://open/main'));
  assert.ok(launch.siteUrl('spotify:search:synthwave'));

  // Unsafe schemes or arbitrary execution links must remain strictly rejected
  assert.equal(launch.siteUrl('steam://rungameid/238960'), null);
  assert.equal(launch.siteUrl('file:///C:/Windows/System32/cmd.exe'), null);
  assert.equal(launch.siteUrl('javascript:alert(1)'), null);
  assert.equal(launch.siteUrl('powershell://evil'), null);

  // Safe browser navigation hotkeys
  assert.equal(safety.validateHotkey('ctrl+l').allowed, true);
  assert.equal(safety.validateHotkey('ctrl+l').risk, 'low');
  assert.equal(safety.validateHotkey('ctrl+t').allowed, true);
  assert.equal(safety.validateHotkey('alt+f4').blocked, true);
});

test('TaskSession E2E (Steam -> Path of Exile): rejects premature goal_done, sees Home via Screen Reader, falls back to manual UI Automation, verifies Store page', async () => {
  const { TaskSession } = await import(moduleUrl('../src/renderer/js/task-session.js'));

  // Simulated evolving desktop/Steam screen states read by UI Automation
  const screenStates = [
    {
      activeWindow: { windowId: 10, processName: 'explorer', title: 'Windows Desktop' },
      summary: 'Desktop with shortcuts',
      spatialSummary: '[t1] item "Steam"',
      targetableElements: [{ id: 't1', role: 'item', text: 'Steam', bounds: { x: 40, y: 40, width: 70, height: 80 } }],
    },
    {
      // After open_app("Steam"), Steam landed on Home / Library instead of Path of Exile!
      activeWindow: { windowId: 20, processName: 'steamwebhelper', title: 'Steam' },
      summary: 'Steam Ana Sayfa / Kütüphane görünümü',
      spatialSummary: '[t1] tab "MAĞAZA" | [t2] tab "KÜTÜPHANE"',
      targetableElements: [
        { id: 't1', role: 'tab', text: 'MAĞAZA', bounds: { x: 100, y: 50, width: 80, height: 30 } },
        { id: 't2', role: 'tab', text: 'KÜTÜPHANE', bounds: { x: 200, y: 50, width: 100, height: 30 } },
      ],
    },
    {
      // After clicking MAĞAZA, Steam Store shows Search box
      activeWindow: { windowId: 20, processName: 'steamwebhelper', title: 'Steam Mağaza' },
      summary: 'Steam Mağaza ana ekranı, arama kutusu hazır',
      spatialSummary: '[t1] input "Mağazada ara"',
      targetableElements: [
        { id: 't1', role: 'input', text: 'Mağazada ara', bounds: { x: 800, y: 120, width: 220, height: 32 } },
      ],
    },
    {
      // After typing "Path of Exile" + Enter, search results appear
      activeWindow: { windowId: 20, processName: 'steamwebhelper', title: 'Steam Arama' },
      summary: 'Arama sonuçları: Path of Exile (Ücretsiz Oynamak İçin)',
      spatialSummary: '[t1] link "Path of Exile"',
      targetableElements: [
        { id: 't1', role: 'link', text: 'Path of Exile', bounds: { x: 400, y: 260, width: 320, height: 48 } },
      ],
    },
    {
      // After clicking Path of Exile result, actual store page is verified on screen!
      activeWindow: { windowId: 20, processName: 'steamwebhelper', title: 'Path of Exile on Steam' },
      summary: 'Path of Exile Steam Mağaza Sayfası - Grinding Gear Games',
      spatialSummary: '[t1] heading "Path of Exile"',
      targetableElements: [
        { id: 't1', role: 'heading', text: 'Path of Exile', bounds: { x: 300, y: 180, width: 300, height: 40 } },
      ],
    },
  ];

  let stateIdx = 0;
  const executed = [];
  const promptsSeen = [];

  const modelScript = [
    // Step 1: Model launches Steam AND prematurely tries to claim goal_done -> guard must ignore premature goal_done!
    'Steam açılıyor. [[open_app("Steam")]] [[goal_done("Açıldı")]]',
    // Step 2: Screen reader shows Steam Home, NOT Path of Exile -> clicks MAĞAZA tab manually
    'Steam ana sayfa açılmış, MAĞAZA sekmesine tıklıyorum. [[click_element(t1, "left", false)]]',
    // Step 3: Screen reader shows Store search box -> types Path of Exile + Enter
    'Arama kutusuna Path of Exile yazıyorum. [[type_text(t1, "Path of Exile", false, true)]]',
    // Step 4: Screen reader shows search result -> clicks Path of Exile
    'Path of Exile sonucuna tıklıyorum. [[click_element(t1, "left", false)]]',
    // Step 5: Screen reader confirms "Path of Exile on Steam" -> emits verified goal_done!
    'Path of Exile mağaza sayfası açıldı ve ekranda doğrulandı! [[goal_done("Path of Exile Steam mağaza sayfası doğrulandı")]]',
  ];

  const session = new TaskSession({
    goal: 'Steamdan path of exile mağaza sayfasına gir',
    maxSteps: 8,
    autonomyMode: 'safe-auto',
    sleepFn: async () => {},
    observe: async () => screenStates[Math.min(stateIdx, screenStates.length - 1)],
    askModel: async ({ step, prompt }) => {
      promptsSeen.push(prompt);
      return { ok: true, text: modelScript[step - 1] };
    },
    runAppOpen: async (app) => {
      executed.push(['open_app', app]);
      stateIdx = 1; // Steam opens to Home (not PoE!)
      return { status: 'ok', detail: 'Steam başlatıldı' };
    },
    runUrlOpen: async (url) => {
      executed.push(['open_url', url]);
      return { status: 'ok' };
    },
    runSpatialTool: async (call) => {
      executed.push([call.name, call.args]);
      stateIdx = Math.min(stateIdx + 1, screenStates.length - 1);
      return { status: 'ok', verification: { summary: 'Ekran güncellendi' } };
    },
  });

  const result = await session.run();
  assert.equal(result.status, 'done');
  assert.equal(result.steps, 4);
  assert.equal(promptsSeen.length, 5, 'Must take 5 observe-reason cycles (4 actions + 1 final verification step)');
  assert.ok(promptsSeen[1].includes('Steam Ana Sayfa'), 'Step 2 prompt must include live Screen Reader observation showing Steam Home');
  assert.ok(promptsSeen[4].includes('Path of Exile Steam Mağaza Sayfası'), 'Final step prompt must verify Path of Exile page on screen');
  assert.deepEqual(executed, [
    ['open_app', 'Steam'],
    ['click_element', { element_id: 't1', button: 'left', double: false }],
    ['type_text', { element_id: 't1', text: 'Path of Exile', clear_first: false, press_enter: true }],
    ['click_element', { element_id: 't1', button: 'left', double: false }],
  ]);
});

test('TaskSession safety: read-only blocks immediately, Kill-Switch & Stop abort cleanly, stall warning injected', async () => {
  const { TaskSession } = await import(moduleUrl('../src/renderer/js/task-session.js'));

  // 1. Read-Only mode refuses to start session
  const ro = new TaskSession({
    goal: 'Steamdan path of exile mağaza sayfasına gir',
    autonomyMode: 'read-only',
    observe: async () => null,
    askModel: async () => ({ ok: true, text: '' }),
    runAppOpen: async () => ({ status: 'ok' }),
    runUrlOpen: async () => ({ status: 'ok' }),
    runSpatialTool: async () => ({ status: 'ok' }),
  });
  const roRes = await ro.run();
  assert.equal(roRes.status, 'blocked');
  assert.equal(roRes.reason, 'read_only_mode');

  // 2. Kill-Switch aborts entire session immediately
  const ks = new TaskSession({
    goal: 'Steamdan path of exile mağaza sayfasına gir',
    autonomyMode: 'safe-auto',
    sleepFn: async () => {},
    observe: async () => ({ activeWindow: { windowId: 1, title: 'Steam' }, summary: 'Steam', targetableElements: [] }),
    askModel: async () => ({ ok: true, text: '[[click_element(t1, "left", false)]]' }),
    runAppOpen: async () => ({ status: 'ok' }),
    runUrlOpen: async () => ({ status: 'ok' }),
    runSpatialTool: async () => ({ status: 'cancelled', approval: 'killswitch', reason: 'esc_pressed' }),
  });
  const ksRes = await ks.run();
  assert.equal(ksRes.status, 'cancelled');
  assert.equal(ksRes.reason, 'killswitch');

  // 3. Stall detection warns model when screen fingerprint does not change
  const prompts = [];
  const staticObs = { activeWindow: { windowId: 1, title: 'Steam' }, summary: 'Steam Home', targetableElements: [] };
  const stall = new TaskSession({
    goal: 'Steamdan path of exile mağaza sayfasına gir',
    maxSteps: 3,
    autonomyMode: 'safe-auto',
    sleepFn: async () => {},
    observe: async () => staticObs,
    askModel: async ({ step, prompt }) => {
      prompts.push(prompt);
      if (step === 1) return { ok: true, text: '[[open_app("Steam")]]' };
      return { ok: true, text: '[[goal_blocked("Steam yanıt vermiyor")]]' };
    },
    runAppOpen: async () => ({ status: 'ok' }),
    runUrlOpen: async () => ({ status: 'ok' }),
    runSpatialTool: async () => ({ status: 'ok' }),
  });
  const stallRes = await stall.run();
  assert.equal(stallRes.status, 'blocked');
  assert.ok(prompts[1].includes('ekran değişmedi'), 'Step 2 prompt must warn LLM when screen did not change');
});

test('Chat integration: multi-step Steam goal enters TaskSession, respects confirm-all via "onaylıyorum", and verifies completion', async () => {
  globalThis.matchMedia = () => ({ matches: false, addEventListener: () => {} });
  const { Chat } = await import(moduleUrl('../src/renderer/js/chat.js'));

  const launched = [];
  const streamed = [];
  let currentActions = [];
  let actionHandler = null;
  let stepCall = 0;

  const panel = {
    chatInput: { focus: () => {}, value: '' },
    setChatBusy: () => {},
    setActions: (actions, handler) => {
      currentActions = actions || [];
      actionHandler = handler || null;
    },
    chatTurn: () => {},
    setQuote: () => {},
    setFace: () => {},
    stream: (txt) => streamed.push(txt),
  };

  const host = {
    onDesktopObservation: () => {},
    onChatDelta: () => {},
    chatRemember: () => {},
    chatStop: () => {},
    openApps: async () => [],
    findLaunch: async (q) => (/steam/i.test(q) ? { name: 'Steam', kind: 'app', id: 'Steam' } : null),
    launch: async (item) => { launched.push(item.name); return { ok: true }; },
    openSite: async () => true,
    observeDesktop: async () => ({
      observedAt: new Date().toISOString(),
      activeWindow: { windowId: 20, processName: 'steamwebhelper', title: launched.length ? 'Path of Exile on Steam' : 'Desktop' },
      summary: launched.length ? 'Path of Exile Mağaza Sayfası' : 'Desktop',
      spatialSummary: '',
      targetableElements: [],
    }),
    chatSend: async () => {
      stepCall++;
      if (stepCall === 1) return { ok: true, text: 'Steam başlatıyorum. [[open_app("Steam")]]' };
      return { ok: true, text: 'Path of Exile mağaza sayfası ekranda doğrulandı! [[goal_done("Doğrulandı")]]' };
    },
  };

  const chat = new Chat({
    capri: { handshake: () => {}, pulse: () => {}, head: () => ({ x: 400, y: 400 }), towardCenter: () => 1, zap: () => {}, perform: () => {}, windows: {} },
    panel,
    voice: { play: () => {} },
    host,
    brain: {
      lang: 'tr',
      custom: {},
      t: { chat: { openIt: '{app} aç', opened: '{app} açıldı.', siteIt: '{site} aç', siteOpened: '{site} açıldı.', failed: 'Hata:' }, custom: {} },
    },
  });
  chat.open = true;
  chat.autonomyMode = 'confirm-all';

  // Start multi-step goal in confirm-all (don't await yet because Step 1 pauses for user approval)
  const sessionPromise = chat.send('Steamdan path of exile mağaza sayfasına gir');
  await new Promise((r) => setTimeout(r, 40));

  // Step 1 must pause and show confirmation buttons (including "✓ Tüm Oturumu Onayla") before launching Steam
  assert.equal(launched.length, 0, 'confirm-all must wait for approval before launching Steam');
  assert.equal(currentActions.length, 3, 'confirm-all TaskSession must show Approve + Approve Session + Cancel/Stop buttons');
  assert.equal(currentActions[0].id, 'approve_action');
  assert.equal(currentActions[1].id, 'approve_session');

  // Approve by typing "onaylıyorum" in chat while TaskSession is running!
  await chat.send('onaylıyorum');
  await sessionPromise;

  assert.deepEqual(launched, ['Steam']);
  assert.ok(streamed.some((s) => s.includes('✓ Doğrulandı (1 adım)')), 'Final chat message should report verified completion');
  assert.equal(chat.activeSession, null, 'activeSession must be cleaned up after completion');
});

test('TaskSession focus management: auto-recovers Taskbar focus drift, prevents duplicate Chrome/URL opens, supports focus_window', async () => {
  const { TaskSession, parseSessionDirectives } = await import(moduleUrl('../src/renderer/js/task-session.js'));

  // Verify focus_window directive parsing (both process/title query and numeric hwnd)
  const f1 = parseSessionDirectives('Chrome penceresine geçiyorum. [[focus_window("chrome")]]');
  assert.deepEqual(f1.actions[0], { name: 'focus_window', args: { targetHwnd: 0, query: 'chrome' } });
  const f2 = parseSessionDirectives('[[focus_window(99887)]]');
  assert.deepEqual(f2.actions[0], { name: 'focus_window', args: { targetHwnd: 99887, query: '' } });

  let appOpens = 0;
  let urlOpens = 0;
  const focusCalls = [];
  let observeCount = 0;
  let chromeFocused = true;

  const chromeWin = { windowId: 5555, processName: 'chrome', title: 'rick roll - YouTube - Google Chrome', isMinimized: false, isActive: true };
  const taskbarWin = { windowId: 99, processName: 'explorer', title: 'Windows Desktop' };

  const modelSteps = [
    // Step 1: opens YouTube search directly
    'YouTube aramasını açıyorum. [[open_url("https://www.youtube.com/results?search_query=rick+roll")]]',
    // Step 2: even if LLM mistakenly tries open_app("Google Chrome") when Chrome is ALREADY in openWindows,
    // duplicate-open guard must redirect it to focus_window instead of spawning a second Chrome!
    'Chrome açıyorum. [[open_app("Google Chrome")]]',
    // Step 3: even if LLM tries opening the EXACT same URL again, duplicate-URL guard redirects to focus_window!
    'Tekrar açıyorum. [[open_url("https://www.youtube.com/results?search_query=rick+roll")]]',
    // Step 4: completes cleanly
    'Doğrulandı. [[goal_done("Rick roll sayfası açık")]]',
  ];

  const session = new TaskSession({
    goal: 'Googleyi aç ve youtubeye gir rick roll arat',
    maxSteps: 6,
    autonomyMode: 'safe-auto',
    sleepFn: async () => {},
    observe: async () => {
      observeCount++;
      // Simulate focus drifting to Taskbar right after Step 1 (on observe #2)
      if (observeCount === 2) {
        chromeFocused = false;
        return {
          activeWindow: taskbarWin,
          openWindows: [{ ...chromeWin, isActive: false }],
          summary: 'Windows Desktop',
          spatialSummary: '',
          targetableElements: [],
        };
      }
      return {
        activeWindow: chromeFocused ? chromeWin : taskbarWin,
        openWindows: [{ ...chromeWin, isActive: chromeFocused }],
        summary: 'YouTube - rick roll arama sonuçları',
        spatialSummary: '[t1] link "Rick Astley - Never Gonna Give You Up"',
        targetableElements: [{ id: 't1', role: 'link', text: 'Rick Astley - Never Gonna Give You Up', bounds: { x: 200, y: 200, width: 300, height: 40 } }],
      };
    },
    askModel: async ({ step, prompt }) => {
      // On Step 2, auto-focus recovery should have ALREADY restored Chrome BEFORE calling the LLM!
      if (step === 2) {
        assert.ok(prompt.includes('rick roll - YouTube - Google Chrome'), 'Auto-focus recovery must restore Chrome before LLM sees Step 2');
        assert.ok(prompt.includes('OPEN WINDOWS:'), 'Prompt must list OPEN WINDOWS');
      }
      return { ok: true, text: modelSteps[step - 1] };
    },
    runFocusWindow: async (req, meta) => {
      focusCalls.push({ req, autoRecovery: Boolean(meta?.autoRecovery) });
      chromeFocused = true;
      return { focused: true, activeWindow: chromeWin };
    },
    runAppOpen: async () => { appOpens++; return { status: 'ok' }; },
    runUrlOpen: async () => { urlOpens++; return { status: 'ok' }; },
    runSpatialTool: async () => ({ status: 'ok' }),
  });

  const res = await session.run();
  assert.equal(res.status, 'done');
  assert.equal(urlOpens, 1, 'URL must only be opened ONCE (duplicate URL blocked & redirected to focus)');
  assert.equal(appOpens, 0, 'Duplicate Chrome launch must be blocked & redirected to focus_window');
  assert.ok(focusCalls.some((c) => c.autoRecovery), 'Auto-focus recovery must trigger silently when focus drifts to Taskbar');
  assert.ok(focusCalls.some((c) => !c.autoRecovery && c.req.targetHwnd === 5555), 'Duplicate open_app/open_url must redirect to existing Chrome hwnd 5555');
});

test('Chat TaskSession session-scoped approval ("✓ Tüm Oturumu Onayla") + lean prompt tokens', async () => {
  globalThis.matchMedia = () => ({ matches: false, addEventListener: () => {} });
  const { Chat } = await import(moduleUrl('../src/renderer/js/chat.js'));

  const openedUrls = [];
  const clicked = [];
  const promptMessageCounts = [];
  const minimizeLog = [];
  const focusOverlayLog = [];
  let confirmPromptsShown = 0;
  let currentActions = [];
  let actionHandler = null;
  let stepCall = 0;
  let badge = 'CHAT';

  const panel = {
    minimized: false,
    onMinimizeChange: null,
    chatInput: { focus: () => {}, value: '' },
    setChatBusy: () => {},
    setBadge: (b) => { badge = b; },
    setMinimized: function setMinimized(on, meta = {}) {
      if (this.minimized === Boolean(on)) return;
      this.minimized = Boolean(on);
      minimizeLog.push(this.minimized);
      this.onMinimizeChange?.(this.minimized, meta);
    },
    setActions: (actions, handler) => {
      currentActions = actions || [];
      actionHandler = handler || null;
      if (actions?.some((a) => a.id === 'approve_action')) confirmPromptsShown++;
    },
    chatTurn: () => {},
    setQuote: () => {},
    setFace: () => {},
    stream: () => {},
  };

  const host = {
    onDesktopObservation: () => {},
    onChatDelta: () => {},
    chatRemember: () => {},
    chatStop: () => {},
    focusOverlay: (on) => focusOverlayLog.push(Boolean(on)),
    openApps: async () => [],
    findLaunch: async () => null,
    openSite: async (u) => { openedUrls.push(u); return true; },
    focusWindow: async () => ({ focused: true, activeWindow: { windowId: 77, processName: 'chrome', title: 'YouTube' } }),
    observeDesktop: async () => ({
      observedAt: new Date().toISOString(),
      activeWindow: { windowId: 77, processName: 'chrome', title: 'rick roll - YouTube' },
      openWindows: [{ windowId: 77, processName: 'chrome', title: 'rick roll - YouTube', isMinimized: false, isActive: true }],
      summary: 'YouTube rick roll',
      spatialSummary: '[t1] link "Rick Astley"',
      targetableElements: [{ id: 't1', role: 'link', text: 'Rick Astley', bounds: { x: 200, y: 200, width: 200, height: 40 } }],
    }),
    actionEvaluate: async () => ({
      policy: { allowed: true, blocked: false, risk: 'low', requiresConfirmation: true, summary: '[t1] "Rick Astley" (tıkla)' },
      freshness: { fresh: true },
    }),
    actionExecute: async (req) => {
      clicked.push(req.action.elementId);
      return { status: 'ok', method: 'os-sendinput', approval: 'approved', verification: { summary: 'Video açıldı' } };
    },
    chatSend: async ({ messages }) => {
      promptMessageCounts.push(messages.length);
      stepCall++;
      if (stepCall === 1) return { ok: true, text: 'YouTube açıyorum. [[open_url("https://www.youtube.com/results?search_query=rick+roll")]]' };
      if (stepCall === 2) return { ok: true, text: 'İlk videoya tıklıyorum. [[click_element(t1, "left", false)]]' };
      return { ok: true, text: 'Video açıldı! [[goal_done("Rick Astley açıldı")]]' };
    },
  };

  const chat = new Chat({
    capri: {
      handshake: () => {},
      pulse: () => {},
      head: () => ({ x: 400, y: 400 }),
      towardCenter: () => 1,
      zap: () => {},
      perform: () => {},
      prepareForAction: async () => {},
      playActionTap: () => {},
      windows: {},
    },
    panel,
    voice: { play: () => {} },
    host,
    brain: { lang: 'tr', custom: { userName: 'SlameG' }, t: { chat: { badge: 'CHAT', openIt: '{app} aç', siteIt: '{site} aç', failed: 'Hata:' }, custom: {} } },
  });
  chat.open = true;
  chat.autonomyMode = 'confirm-all';

  const p = chat.send('Googleyi aç ve youtubeye gir rick roll arat ve ilk videoya tıkla');
  await new Promise((r) => setTimeout(r, 40));

  // Step 1 in confirm-all MUST offer 3 buttons including "✓ Tüm Oturumu Onayla"
  assert.equal(currentActions.length, 3);
  assert.equal(currentActions[1].id, 'approve_session');

  // Clicking "✓ Tüm Oturumu Onayla" approves Step 1 AND auto-approves Step 2 (low-risk click) WITHOUT prompting a second time!
  actionHandler('approve_session');
  await p;

  assert.equal(confirmPromptsShown, 1, 'Should ask confirmation ONLY ONCE after clicking "✓ Tüm Oturumu Onayla"');
  assert.deepEqual(openedUrls, ['https://www.youtube.com/results?search_query=rick+roll']);
  assert.deepEqual(clicked, ['t1']);
  assert.ok(promptMessageCounts.every((n) => n === 2), 'TaskSession must use lean 2-message prompts to minimize token usage');
  assert.ok(minimizeLog.includes(true), 'Speech bubble must auto-minimize during auto-running session actions');
  assert.equal(panel.minimized, false, 'Speech bubble must auto-restore when session finishes');
  assert.equal(badge, 'CHAT', 'Badge must reset after session finishes');
  assert.ok(focusOverlayLog.includes(false) && focusOverlayLog.at(-1) === true, 'Overlay focus must release while minimized and restore on completion');
});

test('Panel wall-hit OUCH alert preserves open chat and running TaskSession (preserveChat)', async () => {
  globalThis.matchMedia = () => ({ matches: false, addEventListener: () => {} });
  globalThis.innerWidth = 1920;
  globalThis.innerHeight = 1080;
  globalThis.requestAnimationFrame = () => 0;

  const makeNode = () => {
    const classSet = new Set();
    const attrs = {};
    return {
      hidden: false,
      textContent: '',
      value: '',
      disabled: false,
      dataset: {},
      style: { setProperty: () => {} },
      offsetWidth: 320,
      offsetHeight: 140,
      scrollTop: 0,
      scrollHeight: 100,
      classList: {
        add: (...c) => c.forEach((x) => classSet.add(x)),
        remove: (...c) => c.forEach((x) => classSet.delete(x)),
        toggle: (c, force) => (force ? classSet.add(c) : classSet.delete(c)),
        contains: (c) => classSet.has(c),
      },
      addEventListener: () => {},
      setAttribute: (k, v) => { attrs[k] = String(v); },
      getAttribute: (k) => attrs[k] ?? null,
      replaceChildren: () => {},
      focus: () => {},
      querySelector: () => makeNode(),
    };
  };

  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement: () => makeNode(),
    documentElement: { lang: 'tr' },
  };
  try {
    const { Panel } = await import(moduleUrl('../src/renderer/js/panel.js'));
    const panelEl = makeNode();
    const tickerEl = makeNode();
    const panel = new Panel({
      panel: panelEl,
      ticker: tickerEl,
      labels: { state: { chat: 'CHAT', alert: 'ALERT' }, report: { title: 'REPORT' } },
    });

    let leftChat = false;
    const shown = panel.say({
      kind: 'chat',
      badge: 'CHAT',
      line: 'Çalışıyorum...',
      chat: { placeholder: '...', send: 'Gönder', close: 'Kapat' },
      onLeave: () => { leftChat = true; },
      hold: null,
    });
    assert.equal(shown, true);

    // Ouch~ alert with preserveChat: true must NOT evict open chat!
    const ouchShown = panel.say({
      kind: 'alert',
      face: 'wide',
      badge: 'OUCH',
      line: 'Ouch~ Ouch~',
      hold: 2400,
      preserveChat: true,
    });
    assert.equal(ouchShown, false, 'OUCH alert must NOT replace an active chat panel');
    assert.equal(leftChat, false, 'onLeave (chat.close -> stopActiveSession) must NEVER be called');
    assert.equal(panel.current?.kind, 'chat', 'Panel must stay on active chat');
  } finally {
    globalThis.document = prevDoc;
  }
});

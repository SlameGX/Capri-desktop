'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const spatial = require('../src/main/spatial');
const safety = require('../src/main/safety');
const { ActionExecutor } = require('../src/main/action-executor');

function moduleUrl(file, overrides = {}) {
  let source = fs.readFileSync(file, 'utf8');
  if (overrides[path.basename(file)]) {
    source = overrides[path.basename(file)];
  }
  source = source.replace(/from '(\.\/[^']+)'/g,
    (_, relative) => `from '${moduleUrl(path.resolve(path.dirname(file), relative), overrides)}'`);
  return `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
}

test('DPI round-trip: overlayToPhysicalPoint accurately inverts multi-monitor negative coordinates and 125%/150% DPI', () => {
  const displays = [
    {
      id: 1,
      scaleFactor: 1.5,
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      physicalBounds: { x: 0, y: 0, width: 2880, height: 1620 },
    },
    {
      id: 2,
      scaleFactor: 1.25,
      bounds: { x: -1536, y: 0, width: 1536, height: 864 },
      physicalBounds: { x: -1920, y: 0, width: 1920, height: 1080 },
    },
  ];

  // Primary 150% monitor: logical overlay (400, 200) -> physical (600, 300)
  const phys1 = spatial.overlayToPhysicalPoint({ x: 400, y: 200 }, { x: 0, y: 0, width: 1920, height: 1040 }, { displays });
  assert.equal(phys1.x, 600);
  assert.equal(phys1.y, 300);

  // Negative-coordinate secondary 125% monitor: overlay-local (96, 200) -> DIP (-1440, 200) -> physical (-1800, 250)
  const phys2 = spatial.overlayToPhysicalPoint({ x: 96, y: 200 }, { x: -1536, y: 0, width: 1536, height: 824 }, { displays });
  assert.equal(phys2.x, -1800);
  assert.equal(phys2.y, 250);
});

test('Safety Policy: hard blocklist rejects password fields, UAC/elevated windows, banking/password apps, and destructive hotkeys', () => {
  const normalWin = { windowId: 10, title: 'Notes - Notepad', processName: 'notepad', isElevated: false };
  const normalEl = { id: 't1', role: 'input', text: 'Search', isPassword: false, bounds: { x: 100, y: 100, width: 200, height: 32 } };

  // 1. Password field (flag or name) is strictly blocked even in safe-auto
  const pwFlag = safety.evaluateActionPolicy(
    { type: 'type_text', elementId: 't1', text: 'secret', pressEnter: false },
    { element: { ...normalEl, isPassword: true }, activeWindow: normalWin, autonomyMode: 'safe-auto' },
  );
  assert.equal(pwFlag.blocked, true);
  assert.equal(pwFlag.blockReason, 'blocked_password_field');

  const pwName = safety.evaluateActionPolicy(
    { type: 'type_text', elementId: 't1', text: '1234', pressEnter: false },
    { element: { ...normalEl, text: 'Şifre / Password' }, activeWindow: normalWin, autonomyMode: 'safe-auto' },
  );
  assert.equal(pwName.blocked, true);

  // 2. Elevated / UAC window is hard-blocked
  const uacRes = safety.evaluateActionPolicy(
    { type: 'click_element', elementId: 't1', button: 'left' },
    { element: normalEl, activeWindow: { ...normalWin, isElevated: true }, autonomyMode: 'safe-auto' },
  );
  assert.equal(uacRes.blocked, true);
  assert.equal(uacRes.blockReason, 'blocked_elevated_uac_window');

  // 3. Password manager & banking windows are hard-blocked
  const bwRes = safety.evaluateActionPolicy(
    { type: 'click_element', elementId: 't1', button: 'left' },
    { element: normalEl, activeWindow: { windowId: 11, title: 'Bitwarden Vault', processName: 'Bitwarden', isElevated: false }, autonomyMode: 'safe-auto' },
  );
  assert.equal(bwRes.blocked, true);

  const bankRes = safety.evaluateActionPolicy(
    { type: 'click_element', elementId: 't1', button: 'left' },
    { element: normalEl, activeWindow: { windowId: 12, title: 'Garanti BBVA İnternet Bankacılığı - Chrome', processName: 'chrome', isElevated: false }, autonomyMode: 'safe-auto' },
  );
  assert.equal(bankRes.blocked, true);

  // 4. Destructive system hotkeys are hard-blocked; safe allowlist hotkeys pass
  for (const bad of ['alt+f4', 'win+r', 'ctrl+alt+del', 'ctrl+shift+escape', 'alt+tab']) {
    const res = safety.validateHotkey(bad);
    assert.equal(res.blocked, true, `${bad} must be hard-blocked`);
  }
  assert.equal(safety.validateHotkey('ctrl+c').blocked, false);
  assert.equal(safety.validateHotkey('ctrl+c').risk, 'low');
  assert.equal(safety.validateHotkey('ctrl+v').blocked, false);
  assert.equal(safety.validateHotkey('ctrl+v').risk, 'high');
});

test('Safety Policy: risk classification and 3 autonomy modes (read-only, confirm-all, safe-auto)', () => {
  const editorWin = { windowId: 20, title: 'README.md - Visual Studio Code', processName: 'Code', isElevated: false };
  const termWin = { windowId: 21, title: 'Windows PowerShell', processName: 'powershell', isElevated: false };
  const tabEl = { id: 't1', role: 'tab', text: 'README.md', bounds: { x: 100, y: 60, width: 120, height: 28 } };
  const deleteBtn = { id: 't2', role: 'button', text: 'Sil / Delete File', bounds: { x: 400, y: 300, width: 120, height: 32 } };
  const sendBtn = { id: 't3', role: 'button', text: 'Gönder', bounds: { x: 500, y: 400, width: 90, height: 32 } };
  const inputEl = { id: 't4', role: 'input', text: 'Search', bounds: { x: 200, y: 120, width: 240, height: 32 } };

  // Read-Only blocks even low-risk scroll
  const ro = safety.evaluateActionPolicy({ type: 'scroll_at', direction: 'down', amount: 3 }, { activeWindow: editorWin, autonomyMode: 'read-only' });
  assert.equal(ro.blocked, true);
  assert.equal(ro.blockReason, 'read_only_mode');

  // Confirm-All requires confirmation on low-risk tab click
  const ca = safety.evaluateActionPolicy({ type: 'click_element', elementId: 't1', button: 'left' }, { element: tabEl, activeWindow: editorWin, autonomyMode: 'confirm-all' });
  assert.equal(ca.blocked, false);
  assert.equal(ca.risk, 'low');
  assert.equal(ca.requiresConfirmation, true);

  // Safe-Auto auto-runs low-risk tab click & scroll
  const saLow = safety.evaluateActionPolicy({ type: 'click_element', elementId: 't1', button: 'left' }, { element: tabEl, activeWindow: editorWin, autonomyMode: 'safe-auto' });
  assert.equal(saLow.risk, 'low');
  assert.equal(saLow.requiresConfirmation, false);

  // Safe-Auto requires confirmation for Delete, Send, and pressEnter=true / terminal
  const saDel = safety.evaluateActionPolicy({ type: 'click_element', elementId: 't2', button: 'left' }, { element: deleteBtn, activeWindow: editorWin, autonomyMode: 'safe-auto' });
  assert.equal(saDel.risk, 'high');
  assert.equal(saDel.requiresConfirmation, true);

  const saSend = safety.evaluateActionPolicy({ type: 'click_element', elementId: 't3', button: 'left' }, { element: sendBtn, activeWindow: editorWin, autonomyMode: 'safe-auto' });
  assert.equal(saSend.risk, 'high');
  assert.equal(saSend.requiresConfirmation, true);

  const saTerm = safety.evaluateActionPolicy({ type: 'type_text', elementId: 't4', text: 'rm -rf test', pressEnter: true }, { element: inputEl, activeWindow: termWin, autonomyMode: 'safe-auto' });
  assert.equal(saTerm.risk, 'high');
  assert.equal(saTerm.requiresConfirmation, true);
});

test('ActionExecutor: Self-Click Guard, Stale Element Check, Unicode text + clipboard restore, Post-Action Verification, Kill-Switch', async () => {
  const sentActions = [];
  const guardEvents = [];
  const logs = [];
  let liveFg = { windowId: 500, hwnd: 500, title: 'Editor', processName: 'Code', isMinimized: false, isElevated: false };
  let clipboardBuf = 'ORIGINAL_CLIPBOARD_DATA';

  const mockObserver = {
    getForegroundInfo: async () => liveFg,
    sendAction: async (cmd, payload) => {
      sentActions.push({ cmd, payload });
      return { ok: true, method: cmd === 'act_click' ? 'uia-native' : (payload.usePaste ? 'clipboard-paste' : 'os-unicode-sendinput') };
    },
    observe: async () => ({
      activeWindow: { windowId: 500, title: 'Editor — Updated' },
      targetableElements: [{ id: 't1', role: 'input', text: 'Search: "ğüşiöçə"', isFocused: true, bounds: { x: 200, y: 150, width: 220, height: 32 } }],
      spatialSummary: '[Spatial Window]: "Editor — Updated"',
    }),
    pollInputState: async () => ({ cursorX: 310, cursorY: 166, escPressed: false }),
  };

  const executor = new ActionExecutor({
    observer: mockObserver,
    getConfig: () => ({ autonomyMode: 'safe-auto' }),
    getOverlayBounds: () => ({ x: 0, y: 0, width: 1920, height: 1040 }),
    beforeOsPointerInput: () => guardEvents.push('before'),
    afterOsPointerInput: () => guardEvents.push('after'),
    clipboardApi: {
      readText: () => clipboardBuf,
      writeText: (val) => { clipboardBuf = val; },
    },
    onActionLog: (entry) => logs.push(entry),
  });

  const el = {
    id: 't1',
    rawId: 'el_42',
    role: 'input',
    text: 'Search Box',
    isPassword: false,
    bounds: { x: 200, y: 150, width: 220, height: 32 },
    physicalBounds: { x: 250, y: 188, width: 275, height: 40 },
  };

  // 1. Low-risk Unicode type_text (Turkish/Azerbaijani chars) -> lossless Base64 + Self-Click Guard + Verification
  const uniText = 'Merhaba dünya! ğüşiöçə — 123';
  const typeRes = await executor.execute(
    { type: 'type_text', elementId: 't1', text: uniText, clearFirst: true, pressEnter: false },
    { element: el, expectedWindowId: 500, activeWindow: liveFg },
  );
  assert.equal(typeRes.status, 'ok');
  assert.equal(typeRes.method, 'os-unicode-sendinput');
  assert.deepEqual(guardEvents, ['before', 'after'], 'Self-Click Guard must toggle before and restore after OS input');
  assert.equal(Buffer.from(sentActions[0].payload.textB64, 'base64').toString('utf8'), uniText);
  assert.equal(typeRes.verification.activeWindowTitle, 'Editor — Updated');
  assert.equal(typeRes.verification.focusedElement.id, 't1');

  // 2. Long Unicode text (>140 chars) uses clipboard paste fallback AND restores original clipboard text!
  const longText = 'Türkçe ve Azərbaycan karakter testi: ğüşıöçə '.repeat(5);
  const longRes = await executor.execute(
    { type: 'type_text', elementId: 't1', text: longText, clearFirst: false, pressEnter: false },
    { element: el, expectedWindowId: 500, activeWindow: liveFg, skipVerify: true },
  );
  assert.equal(longRes.status, 'ok');
  assert.equal(longRes.method, 'clipboard-paste');
  assert.equal(clipboardBuf, 'ORIGINAL_CLIPBOARD_DATA', 'Original clipboard contents must be restored after paste');

  // 3. Stale element check catches foreground window change and aborts before sending OS input
  const prevCount = sentActions.length;
  liveFg = { windowId: 999, hwnd: 999, title: 'Different App', processName: 'other', isMinimized: false, isElevated: false };
  const staleRes = await executor.execute(
    { type: 'click_element', elementId: 't1', button: 'left' },
    { element: el, expectedWindowId: 500 },
  );
  assert.equal(staleRes.status, 'stale_element');
  assert.equal(staleRes.reason, 'active_window_changed');
  assert.equal(sentActions.length, prevCount, 'Must NOT dispatch OS click when element is stale');

  // 4. Kill-Switch triggers cleanly and records audit log
  let killInfo = null;
  executor.onKillSwitch = (info) => { killInfo = info; };
  executor.triggerKillSwitch('escape_key');
  assert.equal(executor.aborted, true);
  assert.equal(killInfo.reason, 'escape_key');
  assert.equal(logs[logs.length - 1].approval, 'killswitch');
});

test('AI Action Tools: parses all 4 action tools, enforces Move->Confirm->Act choreography, and handles rejection safely', async () => {
  const aiTools = await import(moduleUrl(path.join(__dirname, '../src/renderer/js/ai-tools.js')));

  // 1. Parse all 4 action tools with commas, quotes, Unicode, booleans, and JSON format
  const multi = [
    'Hemen yapıyorum choom!',
    '[[click_element(t1, "right", true)]]',
    '[[type_text(t2, "Merhaba, dünya! ğüşiöçə", true, true)]]',
    '[[press_hotkey("ctrl+c")]]',
    '[[scroll_at(t3, "up", 5)]]',
  ].join(' ');
  const parsed = aiTools.parseSpatialToolCalls(multi);
  assert.equal(parsed.length, 4);
  assert.deepEqual(parsed[0], { name: 'click_element', args: { element_id: 't1', button: 'right', double: true } });
  assert.deepEqual(parsed[1], { name: 'type_text', args: { element_id: 't2', text: 'Merhaba, dünya! ğüşiöçə', clear_first: true, press_enter: true } });
  assert.deepEqual(parsed[2], { name: 'press_hotkey', args: { keys: 'ctrl+c' } });
  assert.deepEqual(parsed[3], { name: 'scroll_at', args: { element_id: 't3', direction: 'up', amount: 5 } });
  assert.equal(aiTools.stripToolMarkup(multi).trim(), 'Hemen yapıyorum choom!');

  // 2. Choreography order: prepareForAction ("Önce Git") -> confirmation -> playActionTap + actionExecute ("Sonra Uygula")
  const sequence = [];
  const mockCapri = {
    windows: { fg: 77 },
    prepareForAction: async (bounds) => { sequence.push(['move', bounds.x]); return { ok: true }; },
    playActionTap: () => sequence.push(['tap']),
    playActionFailed: (r) => sequence.push(['failed', r]),
    stopPointing: () => sequence.push(['stopPointing']),
    fallToSafeGround: () => sequence.push(['fallback']),
  };
  const mockObs = {
    activeWindow: { windowId: 77, title: 'App' },
    targetableElements: [{ id: 't1', rawId: 'el_1', role: 'button', text: 'Gönder', bounds: { x: 300, y: 200, width: 100, height: 34 } }],
  };
  const mockHost = {
    actionEvaluate: async () => ({
      policy: { allowed: true, blocked: false, risk: 'high', requiresConfirmation: true, summary: '[t1] "Gönder" (tıkla)' },
      freshness: { fresh: true },
    }),
    actionExecute: async (req) => {
      sequence.push(['execute', req.approved]);
      return { status: 'ok', method: 'uia-native', approval: 'approved', verification: { summary: 'Odak değişti' } };
    },
  };

  // Case A: User rejects confirmation -> execute must NEVER be called!
  const rejected = await aiTools.executeSpatialToolCall(
    { name: 'click_element', args: { element_id: 't1', button: 'left', double: false } },
    {
      capri: mockCapri,
      host: mockHost,
      getObservation: () => mockObs,
      requestConfirmation: async () => { sequence.push(['confirm_reject']); return false; },
    },
  );
  assert.equal(rejected.status, 'cancelled');
  assert.equal(rejected.approval, 'rejected');
  assert.deepEqual(sequence, [['move', 300], ['confirm_reject'], ['stopPointing']]);

  // Case B: User approves -> Move -> Confirm -> Tap -> Execute!
  sequence.length = 0;
  const approved = await aiTools.executeSpatialToolCall(
    { name: 'click_element', args: { element_id: 't1', button: 'left', double: false } },
    {
      capri: mockCapri,
      host: mockHost,
      getObservation: () => mockObs,
      requestConfirmation: async () => { sequence.push(['confirm_approve']); return true; },
    },
  );
  assert.equal(approved.status, 'ok');
  assert.deepEqual(sequence, [['move', 300], ['confirm_approve'], ['tap'], ['execute', true]]);
});

test('Acting & DebugOverlay: tap, typing, confused acts exist and DebugOverlay renders action log + click crosshair', async () => {
  globalThis.window = { innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 1.25 };
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  const { ACTS } = await import(moduleUrl(path.join(__dirname, '../src/renderer/js/acting.js')));
  assert.ok(ACTS.tap, 'ACTS.tap must exist');
  assert.ok(ACTS.typing, 'ACTS.typing must exist');
  assert.ok(ACTS.confused, 'ACTS.confused must exist');

  const { DebugOverlay } = await import(moduleUrl(path.join(__dirname, '../src/renderer/js/debug-overlay.js')));
  const texts = [];
  let arcCalls = 0;
  const mockCtx = {
    setTransform: () => {},
    clearRect: () => {},
    save: () => {},
    restore: () => {},
    strokeRect: () => {},
    fillRect: () => {},
    fillText: (t) => texts.push(String(t)),
    measureText: (s) => ({ width: String(s).length * 6 }),
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    arc: () => { arcCalls++; },
    stroke: () => {},
    setLineDash: () => {},
  };
  const dbg = new DebugOverlay({ hidden: true, width: 0, height: 0, style: {}, getContext: () => mockCtx }, {
    capri: { pos: { x: 400, y: 900 }, scale: 0.6, stance: 'stand', attachedWindowId: null },
  });
  dbg.setAutonomyMode('safe-auto');
  dbg.setActionLog([
    {
      timestamp: new Date().toISOString(),
      status: 'ok',
      approval: 'approved',
      summary: '[t1] "Gönder" (tıkla)',
      clickPoint: { x: 350, y: 217 },
      targetBounds: { x: 300, y: 200, width: 100, height: 34 },
    },
  ]);
  dbg.setEnabled(true);
  dbg.draw();

  assert.ok(arcCalls >= 1, 'DebugOverlay should draw click crosshair circle');
  assert.ok(texts.some((t) => t.includes('ACTION LOG (1)')), 'DebugOverlay should render Action Log panel');
  assert.ok(texts.some((t) => t.includes('LAST ACTION [OK · APPROVED]')), 'DebugOverlay should render last action approval badge');
  assert.ok(texts.some((t) => t.includes('Mode:safe-auto')), 'DebugOverlay HUD should display active autonomy mode');
});

test('Chat autonomy & Turkish confirmation regression: confirm-all vs safe-auto vs read-only', async () => {
  globalThis.matchMedia = () => ({ matches: false, addEventListener: () => {} });
  const { Chat } = await import(moduleUrl(path.join(__dirname, '../src/renderer/js/chat.js')));
  const launchMod = require('../src/main/launch');
  const { extractSpatialContext } = require('../src/main/spatial');

  // Verify launch.match handles Turkish phrasing & agglutinative suffixes
  const mockApps = [
    { name: 'Google Chrome', kind: 'app', id: 'Chrome' },
    { name: 'Microsoft Edge', kind: 'app', id: 'MSEdge' },
  ];
  assert.equal(launchMod.match(mockApps, 'Google chromeye gir')?.name, 'Google Chrome');
  assert.equal(launchMod.match(mockApps, 'google chrome uygulamasını aç')?.name, 'Google Chrome');
  assert.equal(launchMod.match(mockApps, 'Edgeyi aç')?.name, 'Microsoft Edge');

  // Verify Desktop ListItem icons (e.g. Google Chrome shortcut) are targetable in spatial.js
  const spatial = extractSpatialContext({
    activeWindow: { hwnd: 55, title: 'Program Manager', bounds: { x: 0, y: 0, width: 1920, height: 1080 } },
    elements: [
      { id: 'el_10', type: 'ListItem', name: 'Google Chrome', value: '', bounds: { x: 20, y: 40, width: 76, height: 84 } },
    ],
  }, {
    displays: [{ bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 }],
    overlayBounds: { x: 0, y: 0, width: 1920, height: 1080 },
  });
  assert.equal(spatial.targetableElements.length, 1);
  assert.equal(spatial.targetableElements[0].role, 'item');
  assert.equal(spatial.targetableElements[0].text, 'Google Chrome');

  function makeHarness(autonomyMode) {
    const launched = [];
    const openedSites = [];
    const closedApps = [];
    let currentActions = [];
    let actionHandler = null;
    const streamed = [];
    let quote = '';

    const panel = {
      chatInput: { focus: () => {}, value: '' },
      setChatBusy: () => {},
      setActions: (actions, handler) => {
        currentActions = actions || [];
        actionHandler = handler || null;
      },
      chatTurn: ({ quote: q }) => { quote = q; },
      setQuote: (q) => { quote = q; },
      setFace: () => {},
      stream: (text) => { streamed.push(text); },
    };
    const host = {
      onDesktopObservation: () => {},
      onChatDelta: () => {},
      chatRemember: () => {},
      openApps: async () => [{ name: 'Google Chrome', label: 'Google Chrome' }],
      findLaunch: async (txt) => launchMod.match(mockApps, txt),
      findApp: async (name) => ({ name }),
      launch: async (item) => { launched.push(item.name); return { ok: true }; },
      openSite: async (url) => { openedSites.push(url); return true; },
      closeApp: async (name) => { closedApps.push(name); return { running: false }; },
      chatSend: async () => ({ ok: true, text: 'Google Chrome hazır! [[open: Google Chrome]]' }),
    };
    const capri = {
      handshake: () => {},
      pulse: () => {},
      head: () => ({ x: 500, y: 500 }),
      towardCenter: () => 1,
      zap: () => {},
      windows: {},
    };
    const brain = {
      lang: 'tr',
      custom: {},
      t: {
        chat: {
          openIt: '{app} aç',
          opened: '{app} açıldı.',
          closeIt: '{app} kapat',
          closed: '{app} kapatıldı.',
          siteIt: '{site} aç',
          siteOpened: '{site} açıldı.',
          notInstalled: '{app} kurulu değil.',
          notFound: '{app} bulunamadı.',
          failed: 'Hata:',
        },
        custom: { named: 'Tamam {name}', remembered: 'Not aldım' },
      },
    };
    const chat = new Chat({ capri, panel, voice: { play: () => {} }, host, brain });
    chat.open = true;
    chat.apps = [{ name: 'Google Chrome', label: 'Google Chrome' }];
    chat.autonomyMode = autonomyMode;
    return {
      chat,
      launched,
      openedSites,
      closedApps,
      streamed,
      getActions: () => currentActions,
      clickAction: (id) => actionHandler?.(id),
      getQuote: () => quote,
    };
  }

  // 1. Confirm-All: "google chrome uygulamasını aç" MUST show confirmation button, NOT auto-launch, NOT open google.com
  const confirmAll = makeHarness('confirm-all');
  const powersText = confirmAll.chat.powers().join('\n');
  assert.ok(!powersText.includes('there are no other tags'), 'powers() must not forbid OS action tags');
  assert.ok(powersText.includes('click_element'), 'powers() must expose click_element');

  await confirmAll.chat.send('google chrome uygulamasını aç');
  // Wait a microtask tick for async `after()` -> `findLaunch` -> `requestActionConfirmation`
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(confirmAll.launched.length, 0, 'confirm-all must NOT auto-launch Chrome before confirmation');
  assert.equal(confirmAll.openedSites.length, 0, 'Google Chrome must NOT be hijacked as google.com');
  assert.equal(confirmAll.getActions().length, 2, 'confirm-all MUST display Approve/Cancel buttons');
  assert.equal(confirmAll.getActions()[0].id, 'approve_action');

  // Typing "onaylıyorum" in chat approves pending confirmation directly and launches Chrome!
  await confirmAll.chat.send('onaylıyorum');
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(confirmAll.launched, ['Google Chrome']);
  assert.equal(confirmAll.getActions().length, 0);

  // 2. Safe-Auto: "Google chromeye gir" MUST auto-launch Chrome WITHOUT asking confirmation
  const safeAuto = makeHarness('safe-auto');
  await safeAuto.chat.send('Google chromeye gir');
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(safeAuto.launched, ['Google Chrome'], 'safe-auto MUST auto-launch Chrome');
  assert.equal(safeAuto.openedSites.length, 0, 'safe-auto must NOT open google.com instead of Chrome');
  assert.equal(safeAuto.getActions().length, 0, 'safe-auto must NOT show confirmation for low-risk app open');

  // Safe-Auto: high-risk app close MUST still ask confirmation!
  await safeAuto.chat.send('Google Chrome kapat');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(safeAuto.closedApps.length, 0, 'safe-auto must NOT auto-close app without confirmation');
  assert.equal(safeAuto.getActions().length, 2, 'safe-auto MUST show confirmation for closing an app');
  safeAuto.clickAction('approve_action');
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(safeAuto.closedApps, ['Google Chrome']);

  // 3. Read-Only: blocks opening Chrome completely
  const readOnly = makeHarness('read-only');
  await readOnly.chat.send('google chrome uygulamasını aç');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(readOnly.launched.length, 0, 'read-only MUST block launching apps');
  assert.ok(readOnly.streamed.some((s) => s.includes('Read-Only')), 'read-only should inform user actions are disabled');

  // 4. Web search regression ("Googleden ndu hakkında araştırma yap"):
  //    - Must NOT hijack "Google chromeye gir" or "Googleyi aç"
  //    - Must NOT execute hallucinated type_text onto Desktop Recycle Bin
  //    - In confirm-all: shows confirmation button & opens google.com/search?q=ndu on approve
  //    - In safe-auto: opens google.com/search?q=ndu automatically
  const { parseWebSearch } = await import(moduleUrl(path.join(__dirname, '../src/renderer/js/chat.js')));
  assert.equal(parseWebSearch('Google chromeye gir'), null);
  assert.equal(parseWebSearch('Googleyi aç'), null);
  assert.deepEqual(parseWebSearch('Googleden ndu hakkında araştırma yap'), {
    kind: 'search',
    engine: 'Google',
    query: 'ndu',
    url: 'https://www.google.com/search?q=ndu',
  });

  // Safety policy must also block type_text directly on Desktop ListItem ("Geri Dönüşüm Kutusu")
  const desktopItemType = safety.evaluateActionPolicy(
    { type: 'type_text', elementId: 't1', text: 'ndu', pressEnter: true },
    { element: { id: 't1', role: 'item', text: 'Geri Dönüşüm Kutusu' }, autonomyMode: 'safe-auto' },
  );
  assert.equal(desktopItemType.blocked, true);
  assert.equal(desktopItemType.blockReason, 'not_an_input_element');

  // Confirm-all web search even when LLM hallucinates type_text on t1
  const searchConfirm = makeHarness('confirm-all');
  searchConfirm.chat.host.chatSend = async () => ({
    ok: true,
    text: 'Hemen Google üzerinden ndu hakkında arama başlatıyorum! [[type_text(t1, "ndu", false, true)]]',
  });
  await searchConfirm.chat.send('Googleden ndu hakkında araştırma yap');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(searchConfirm.openedSites.length, 0, 'confirm-all must ask confirmation before opening Google search');
  assert.equal(searchConfirm.getActions().length, 2, 'confirm-all must show Approve/Cancel buttons for Google search');
  await searchConfirm.chat.send('onaylıyorum');
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(searchConfirm.openedSites, ['https://www.google.com/search?q=ndu']);

  // Safe-auto web search runs automatically without confirmation
  const searchAuto = makeHarness('safe-auto');
  await searchAuto.chat.send('googleden ndu hakkında araştırma yap');
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(searchAuto.openedSites, ['https://www.google.com/search?q=ndu']);
  assert.equal(searchAuto.getActions().length, 0);
});

test('ActionExecutor Kill-Switch ignores pet drag/fling mouse motion while keeping ESC abort active', async () => {
  let cursor = { x: 400, y: 300, escPressed: false };
  const killEvents = [];
  const executor = new ActionExecutor({
    observer: {
      pollInputState: async () => ({ cursorX: cursor.x, cursorY: cursor.y, escPressed: cursor.escPressed }),
      sendAction: async () => {
        await new Promise((r) => setTimeout(r, 140));
        return { ok: true, method: 'os-sendinput' };
      },
      getForegroundInfo: async () => ({ hwnd: 42, title: 'Chrome', processName: 'chrome' }),
      observe: async () => ({ activeWindow: { windowId: 42, title: 'Chrome' }, targetableElements: [] }),
    },
    getConfig: () => ({ autonomyMode: 'safe-auto' }),
    getOverlayBounds: () => ({ x: 0, y: 0, width: 1920, height: 1080 }),
    getDisplays: () => [{ bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 }],
    onKillSwitch: (info) => killEvents.push(info),
  });

  // Grab & fling Capri rapidly across the screen while action is executing -> must NOT trigger Kill-Switch!
  executor.setPetDragging(true);
  const p = executor.execute(
    { type: 'click_element', elementId: 't1', button: 'left', double: false },
    {
      element: { id: 't1', role: 'link', text: 'Rick Astley', bounds: { x: 350, y: 280, width: 100, height: 40 } },
      expectedWindowId: 42,
      activeWindow: { windowId: 42, title: 'Chrome', processName: 'chrome' },
      approved: true,
    },
  );
  await new Promise((r) => setTimeout(r, 50));
  cursor = { x: 1400, y: 120, escPressed: false }; // huge fling movement (> 1000px)
  await new Promise((r) => setTimeout(r, 70));
  executor.setPetDragging(false);
  const res = await p;
  assert.equal(res.status, 'ok', 'Dragging/flinging pet must NOT abort running action');
  assert.equal(killEvents.length, 0);

  // ESC key MUST still trigger Kill-Switch even if petDragging is true!
  executor.setPetDragging(true);
  cursor = { x: 400, y: 300, escPressed: true };
  const p2 = executor.execute(
    { type: 'click_element', elementId: 't1', button: 'left', double: false },
    {
      element: { id: 't1', role: 'link', text: 'Rick Astley', bounds: { x: 350, y: 280, width: 100, height: 40 } },
      expectedWindowId: 42,
      activeWindow: { windowId: 42, title: 'Chrome', processName: 'chrome' },
      approved: true,
    },
  );
  const res2 = await p2;
  executor.setPetDragging(false);
  assert.equal(res2.status, 'cancelled');
  assert.equal(res2.approval, 'killswitch');
  assert.equal(killEvents.at(-1)?.reason, 'escape_key');
});

test('click_element dispatches physical pointer move (preferNative: false) and CapriObserver moves cursor reliably', async () => {
  const sent = [];
  const executor = new ActionExecutor({
    observer: {
      getForegroundInfo: async () => ({ hwnd: 88, windowId: 88, title: 'NDU - Google Chrome', processName: 'chrome', isMinimized: false, isElevated: false }),
      sendAction: async (cmd, payload) => {
        sent.push({ cmd, payload });
        return { ok: true, method: 'os-sendinput', x: payload.x, y: payload.y };
      },
      observe: async () => ({ activeWindow: { windowId: 88, title: 'NDU Haqqında - Google Chrome' }, targetableElements: [] }),
      pollInputState: async () => ({ cursorX: 120, cursorY: 140, escPressed: false }),
    },
    getConfig: () => ({ autonomyMode: 'safe-auto' }),
    getOverlayBounds: () => ({ x: 0, y: 0, width: 1920, height: 1080 }),
    getDisplays: () => [{ bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 }],
  });

  const navLink = {
    id: 't2',
    rawId: 'el_15',
    role: 'link',
    text: 'NDU haqqında',
    bounds: { x: 80, y: 120, width: 100, height: 32 },
    physicalBounds: { x: 80, y: 120, width: 100, height: 32 },
  };

  const res = await executor.execute(
    { type: 'click_element', elementId: 't2', button: 'left', double: false },
    { element: navLink, expectedWindowId: 88, activeWindow: { windowId: 88, title: 'NDU - Google Chrome', processName: 'chrome' }, skipVerify: true },
  );

  assert.equal(res.status, 'ok');
  assert.equal(res.method, 'os-sendinput');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].cmd, 'act_click');
  assert.equal(sent[0].payload.preferNative, false, 'on-screen click_element must move physical cursor instead of silent UIA Invoke');
  assert.equal(sent[0].payload.x, 130);
  assert.equal(sent[0].payload.y, 136);

  const observerCs = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'observer', 'CapriObserver.cs'), 'utf8');
  assert.match(observerCs, /ExtractBool\(json,\s*"preferNative",\s*false\)/);
  assert.match(observerCs, /SetCursorPos\(physX,\s*physY\)/);
  assert.match(observerCs, /MovePointerSmooth\(physX,\s*physY\)/);

  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'main.js'), 'utf8');
  assert.match(mainSrc, /if\s*\(\s*osPointerGuarded\s*\)\s*return;/);
});

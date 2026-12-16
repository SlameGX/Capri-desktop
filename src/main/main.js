'use strict';

const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const {
  app, BrowserWindow, Tray, Menu, ipcMain, screen, protocol, net, shell, globalShortcut, nativeImage,
  clipboard, ClipboardItem, dialog, powerMonitor, desktopCapturer, session,
} = require('electron');

const config = require('./config');
const { TRAY, LANGS } = require('./labels');
const { createBridge } = require('./bridge');
const { startWindowWatch } = require('./windows');
const observer = require('./observer');
const { ActionExecutor } = require('./action-executor');
const safety = require('./safety');
const llm = require('./llm');
const setup = require('./setup');
const apps = require('./apps');
const launch = require('./launch');
const telegram = require('./telegram');
const skins = require('./skins');
const poseAi = require('./pose-ai');
const { ASSISTANTS, assistant } = require('./assistants');
const activeAssistant = () => assistant(config.load().assistant); // Claude Code or Codex
const activeHooks = () => activeAssistant().hooks;
const demoSteps = require('../../scripts/demo-sequence');

const ROOT = path.resolve(__dirname, '..', '..');
const DEV = process.argv.includes('--dev');
const PORT = Number(process.env.MIYORI_PORT || process.env.CAPRI_PORT) || 47823;
const SOUND_EXT = /\.(mp3|wav|ogg|m4a)$/i;

const OLLAMA_SITE = 'https://ollama.com';

protocol.registerSchemesAsPrivileged([
  { scheme: 'miyori', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

let overlay = null;
let skinsWin = null;
let tray = null;
let trayMenu = null; // also what she opens when you right-click her
let demoTimer = null;
let windowWatch = null;
let actionExecutor = null;
// the watcher only speaks when something changes: the overlay asks for this when it (re)loads
let lastWindows = null;
const MODELS_CACHE_TTL_MS = 5 * 60 * 1000;
let chatModels = null; // the provider's models, as last seen (null: not reached)
let chatModelsKey = null; // config signature matching chatModels
let chatModelsAt = 0; // timestamp of last successful model refresh
let refreshModelsInFlight = null; // { key, promise } to deduplicate concurrent refreshes
let chatError = null;  // why not, when the provider said
let chatErrorCode = null; // 'nokey' or 'nourl': what her setup should ask for
let osPointerGuarded = false; // blocks renderer overlay:interactive from re-capturing mouse during OS pointer input
const chats = new Map(); // id -> AbortController of an answer being streamed

const userSoundsDir = () => path.join(app.getPath('userData'), 'sounds');

// Her memory of your chats, across restarts: { history: [{ role, content }], claude: Claude Code's session }
const memoryFile = () => path.join(app.getPath('userData'), 'memory.json');
function readMemory() {
  try {
    return JSON.parse(fs.readFileSync(memoryFile(), 'utf8'));
  } catch {
    return {};
  }
}
function saveMemory(patch) {
  try {
    fs.writeFileSync(memoryFile(), JSON.stringify({ ...readMemory(), ...patch }));
  } catch (err) {
    console.error('[miyori] could not save her memory:', err.message);
  }
}
function forgetChats() {
  llm.resetClaude();
  saveMemory({ history: [], claude: null });
  sendCommand('forget');
}

// miyori://app/...                 -> files of this repo
// miyori://app/__userskins__/...   -> the user's custom character skins (same-origin for WebGL & Canvas!)
// miyori://usersounds/...          -> the user's own sound overrides
function serveProtocol() {
  protocol.handle('miyori', (request) => {
    const url = new URL(request.url);
    const decodedPath = decodeURIComponent(url.pathname);
    let base = ROOT;
    let relPath = decodedPath;
    if (url.host === 'usersounds') {
      base = userSoundsDir();
    } else if (url.host === 'userskins') {
      base = skins.userSkinsDir();
    } else if (decodedPath.startsWith('/__userskins__/')) {
      base = skins.userSkinsDir();
      relPath = decodedPath.slice('/__userskins__'.length);
    }
    const target = path.resolve(base, '.' + relPath);
    if (target !== base && !target.startsWith(base + path.sep)) {
      return new Response('forbidden', { status: 403 });
    }
    return net.fetch(pathToFileURL(target).toString());
  });
}

function targetDisplay() {
  const { displayId } = config.load();
  return screen.getAllDisplays().find((d) => d.id === displayId) || screen.getPrimaryDisplay();
}

// Her window: the work area, or the whole screen while she rests on the taskbar (her legs hang
// over it), less its top row of pixels: a window on top covering the whole screen is a fullscreen
// app to Windows (animated wallpapers pause, notifications wait). `gap`: how much of her window is
// below the top of the taskbar (0, or its height).
function overlayArea() {
  const { workArea, bounds } = targetDisplay();
  const area = config.load().rest === 'taskbar' ? { ...bounds, y: bounds.y + 1, height: bounds.height - 1 } : workArea;
  return { area, gap: area.y + area.height - (workArea.y + workArea.height) };
}

function fitOverlay() {
  if (!overlay) return;
  const { area, gap } = overlayArea();
  overlay.setBounds(area);
  overlay.webContents.send('overlay:resize', { width: area.width, height: area.height, gap });
}

// The pointer reaches her click-through window through a mouse hook, and Windows drops a hook that
// doesn't answer in time without a word (waking from sleep, a locked screen, a stall): she can't be
// clicked anymore. Off then on puts in a new one; her place on top and her size are set again too.
function rearmOverlay() {
  if (!overlay || overlay.isDestroyed()) return;
  overlay.setIgnoreMouseEvents(false);
  overlay.setIgnoreMouseEvents(true, { forward: true });
  overlay.setAlwaysOnTop(true, 'screen-saver');
  fitOverlay();
  sendCommand('rearmed'); // click-through again: she waits for the pointer to be on her
  console.log('[miyori] mouse hook set up again');
}

// Back on top of everything, the taskbar included (it comes up over her when it's clicked). Twice:
// the taskbar can come up again a moment later, as its menus and previews open.
function raiseOverlay() {
  for (const wait of [0, 400]) {
    setTimeout(() => {
      if (!overlay || overlay.isDestroyed()) return;
      overlay.setAlwaysOnTop(true, 'screen-saver');
      overlay.moveTop();
    }, wait);
  }
}

function createOverlay() {
  overlay = new BrowserWindow({
    ...overlayArea().area,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
    alwaysOnTop: true,
    type: process.platform === 'win32' ? 'toolbar' : undefined,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });

  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.setIgnoreMouseEvents(true, { forward: true });
  overlay.loadURL('miyori://app/src/renderer/index.html');
  // always shown: put away, she's still there as her biochip in the corner. Sized again first:
  // Windows keeps a new window inside the work area, and resting on the taskbar it covers it too.
  overlay.once('ready-to-show', () => {
    fitOverlay();
    overlay.showInactive();
  });
  overlay.webContents.on('render-process-gone', (_e, details) => {
    console.error('[miyori] renderer gone:', details.reason);
  });
  if (DEV) {
    overlay.webContents.on('console-message', (e) => {
      const { level, message, lineNumber, sourceId } = e;
      console.log(`[renderer:${level}] ${message} (${String(sourceId).split('/').pop()}:${lineNumber})`);
    });
    if (process.env.MIYORI_DEVTOOLS || process.env.CAPRI_DEVTOOLS) overlay.webContents.openDevTools({ mode: 'detach' });
  }
}

function sendCommand(name, payload = {}) {
  overlay?.webContents.send('capri:command', { name, ...payload });
}

// Ctrl+Alt+C: she folds herself away into her biochip in the corner, or comes back out of it.
function toggleVisible(force) {
  const visible = typeof force === 'boolean' ? force : !config.load().visible;
  config.save({ visible });
  sendCommand('stow', { on: !visible });
  rebuildTray();
}

// Ctrl+Alt+D: toggle click-through spatial Debug Overlay (active window top edge & target bounding boxes).
function toggleDebugOverlay(force) {
  const debugOverlay = typeof force === 'boolean' ? force : !config.load().debugOverlay;
  updateConfig({ debugOverlay });
  sendCommand('debugOverlay', { on: debugOverlay });
}

function playDemo() {
  clearTimeout(demoTimer);
  const steps = demoSteps(resolveLang(config.load().lang)); // in her language
  let i = 0;
  const next = () => {
    if (i >= steps.length) return;
    const [delay, evt] = steps[i++];
    demoTimer = setTimeout(() => {
      overlay?.webContents.send('claude:event', evt);
      next();
    }, delay);
  };
  next();
}

// During the demo, a little fake terminal for her to sit on and take over (window tracking is
// Windows only, so only there). Opened without stealing focus; closing it drops her off it.
let demoWin = null;
const DEMO_TERMINAL = `<body style="margin:0;background:#161419;color:#b0a392;font:13px/1.7 Consolas,monospace;padding:14px 18px">
<div style="color:#f0b94a">PS C:\\miyori-workspace&gt; npm test -- starlight</div>
<div>&nbsp;&nbsp;GET /starlight</div><div style="color:#ffe394">&nbsp;&nbsp;&nbsp;&nbsp;✓ returns 20 items per page</div>
<div style="color:#ffe394">&nbsp;&nbsp;&nbsp;&nbsp;✓ paginates with a cursor</div><div style="color:#ffe394">&nbsp;&nbsp;&nbsp;&nbsp;✓ rejects a bad cursor</div>
<div>&nbsp;&nbsp;6 passing (212ms)</div><div style="color:#f0b94a">PS C:\\miyori-workspace&gt; _</div></body>`;

function demoWindow(open) {
  demoWin?.destroy();
  demoWin = null;
  if (!open || process.platform !== 'win32') return false;
  const b = overlay.getBounds();
  demoWin = new BrowserWindow({
    x: Math.round(b.x + b.width * 0.5 - 310), y: Math.round(b.y + b.height * 0.42), width: 620, height: 300,
    show: false, alwaysOnTop: true, title: 'miyori-workspace — npm test', backgroundColor: '#161419', autoHideMenuBar: true,
  });
  demoWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(DEMO_TERMINAL)}`);
  demoWin.once('ready-to-show', () => demoWin?.showInactive());
  demoWin.on('closed', () => { demoWin = null; });
  return true;
}

// 'auto' -> the first system language Capri speaks, English otherwise.
function resolveLang(setting) {
  if (LANGS.includes(setting)) return setting;
  const preferred = [...app.getPreferredSystemLanguages(), app.getSystemLocale(), app.getLocale()];
  for (const tag of preferred) {
    const base = String(tag || '').toLowerCase().split(/[-_]/)[0];
    if (LANGS.includes(base)) return base;
  }
  return 'en';
}

// What the overlay gets: `lang` is the resolved one, `langSetting` what the user picked.
function rendererConfig() {
  const { apiKeys, ...cfg } = config.load(); // the keys stay here: the overlay only learns which ones are set
  return { ...cfg, keys: Object.keys(apiKeys || {}), assistant: activeAssistant().id, lang: resolveLang(cfg.lang), langSetting: cfg.lang, floorGap: overlayArea().gap, dev: DEV };
}

function updateConfig(patch) {
  config.save(patch);
  if (patch.chatModel && Array.isArray(chatModels) && !chatModels.includes(patch.chatModel)) {
    chatModels = [patch.chatModel, ...chatModels];
  }
  if ('rest' in patch) fitOverlay(); // the taskbar in her window or not
  if ('telegram' in patch) telegram.reload();
  const cfg = rendererConfig();
  overlay?.webContents.send('capri:config', cfg);
  if (skinsWin && !skinsWin.isDestroyed()) skinsWin.webContents.send('capri:config', cfg);
  rebuildTray();
  return cfg;
}

function openSkinsManager() {
  if (skinsWin && !skinsWin.isDestroyed()) {
    if (skinsWin.isMinimized()) skinsWin.restore();
    skinsWin.focus();
    return;
  }
  skinsWin = new BrowserWindow({
    width: 1140,
    height: 780,
    minWidth: 860,
    minHeight: 600,
    title: 'Miyori // Karakter & Skin Stüdyosu',
    backgroundColor: '#121015',
    autoHideMenuBar: true,
    icon: path.join(ROOT, 'assets', 'icons', 'miyori.png'),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  skinsWin.loadURL('miyori://app/src/renderer/skins.html');
  skinsWin.on('closed', () => { skinsWin = null; });
}

function rebuildTray() {
  if (!tray) return;
  const cfg = config.load();
  const hookState = activeHooks().status();
  const watched = activeAssistant();
  const t = Object.fromEntries(Object.entries(TRAY[resolveLang(cfg.lang)]).map(([key, value]) =>
    [key, typeof value === 'string' && watched.id !== 'claude' ? value.replaceAll('Claude Code', watched.name) : value]));

  const displays = screen.getAllDisplays();
  const current = targetDisplay().id;

  const menu = Menu.buildFromTemplate([
    { label: t.online(PORT), enabled: false },
    { type: 'separator' },
    { label: t.teleport, click: () => sendCommand('teleport') },
    { label: t.satellite, click: () => sendCommand('satellite') },
    { label: t.demo, click: playDemo },
    {
      label: t.testMovement,
      submenu: [
        { label: t.walkTest, click: () => sendCommand('testWalk') },
        { label: t.tripTest, click: () => sendCommand('testTrip') },
        { label: t.fallTest, click: () => sendCommand('testFall') },
        { label: t.climbTest, click: () => sendCommand('testClimb') },
        { label: t.slideTest, click: () => sendCommand('testSlide') },
        { type: 'separator' },
        { label: t.leapTest, click: () => sendCommand('testLeap') },
        { label: t.leapFlipTest, click: () => sendCommand('testLeapFlip') },
        { label: t.leapSpinTest, click: () => sendCommand('testLeapSpin') },
        { label: t.leapDiveTest, click: () => sendCommand('testLeapDive') },
      ],
    },
    { label: t.help, click: () => sendCommand('welcome') },
    ...(cfg.claude ? [{ label: t.report, click: () => sendCommand('report') }] : []),
    { label: t.talk, click: () => sendCommand('chat') },
    { label: t.inspect, click: () => sendCommand('inspect') },
    {
      label: t.debugOverlay,
      type: 'checkbox',
      checked: Boolean(cfg.debugOverlay),
      accelerator: 'Ctrl+Alt+D',
      click: (item) => toggleDebugOverlay(item.checked),
    },
    {
      label: t.autonomy,
      submenu: [
        ['read-only', t.autonomyReadOnly],
        ['confirm-all', t.autonomyConfirmAll],
        ['safe-auto', t.autonomySafeAuto],
      ].map(([mode, label]) => ({
        label,
        type: 'radio',
        checked: safety.normalizeAutonomyMode(cfg.autonomyMode) === mode,
        click: () => updateConfig({ autonomyMode: mode }),
      })),
    },
    { label: t.custom, click: () => sendCommand('customize') },
    (() => {
      const allSkins = skins.listSkins();
      const activeSkin = cfg.skin || skins.DEFAULT_SKIN_ID;
      const currentSkins = allSkins.filter((s) => s.category === 'current');
      const previousSkins = allSkins.filter((s) => s.category === 'previous');
      const variantSkins = allSkins.filter((s) => s.category === 'variant');
      const customSkins = allSkins.filter((s) => s.category === 'custom');
      const toRadio = (s) => ({
        label: s.name,
        type: 'radio',
        checked: activeSkin === s.id,
        click: () => updateConfig({ skin: s.id }),
      });
      return {
        label: t.skins,
        submenu: [
          { label: t.skinsManager, click: openSkinsManager },
          { type: 'separator' },
          ...currentSkins.map(toRadio),
          ...(previousSkins.length ? [{
            label: t.skinsPrevious,
            submenu: previousSkins.map(toRadio),
          }] : []),
          {
            label: t.skinsVariants,
            submenu: variantSkins.map(toRadio),
          },
          ...(customSkins.length ? [
            { type: 'separator' },
            { label: t.skinsCustom, submenu: customSkins.map(toRadio) },
          ] : []),
          { type: 'separator' },
          {
            label: t.skinsFolder,
            click: () => {
              const dir = skins.ensureSkinsDir();
              shell.openPath(dir);
            },
          },
        ],
      };
    })(),
    { label: cfg.visible ? t.hide : t.show, accelerator: 'Ctrl+Alt+C', click: () => toggleVisible() },
    { type: 'separator' },
    {
      label: t.telegram,
      submenu: [
        {
          label: cfg.telegram?.enabled ? t.telegramEnabled : t.telegramDisabled,
          type: 'checkbox',
          checked: Boolean(cfg.telegram?.enabled),
          click: (item) => updateConfig({ telegram: { enabled: item.checked } }),
        },
        { type: 'separator' },
        { label: t.telegramToken, click: promptTelegramToken },
        { label: t.telegramPair, click: triggerTelegramPairing },
        {
          label: cfg.telegram?.allowedUserId ? t.telegramPaired(cfg.telegram.allowedUserId) : t.telegramNotPaired,
          enabled: false,
        },
        ...(cfg.telegram?.allowedUserId ? [{
          label: t.telegramUnpair,
          click: () => updateConfig({ telegram: { allowedUserId: '' } }),
        }] : []),
        { type: 'separator' },
        {
          label: t.telegramNotify,
          type: 'checkbox',
          checked: Boolean(cfg.telegram?.notifyClaude !== false),
          click: (item) => updateConfig({ telegram: { notifyClaude: item.checked } }),
        },
      ],
    },
    { type: 'separator' },
    {
      label: t.size,
      submenu: [[t.small, 0.45], [t.medium, 0.6], [t.large, 0.8]].map(([label, scale]) => ({
        label, type: 'radio', checked: Math.abs(cfg.scale - scale) < 0.01, click: () => updateConfig({ scale }),
      })),
    },
    {
      label: t.sound,
      submenu: [
        { label: t.mute, type: 'checkbox', checked: cfg.muted, click: (item) => updateConfig({ muted: item.checked }) },
        { label: t.musicReaction, type: 'checkbox', checked: cfg.musicReaction !== false, click: (item) => updateConfig({ musicReaction: item.checked }) },
        { type: 'separator' },
        {
          label: t.soundsDir,
          click: () => {
            fs.mkdirSync(userSoundsDir(), { recursive: true });
            shell.openPath(userSoundsDir());
          },
        },
      ],
    },
    {
      label: t.screen,
      enabled: displays.length > 1,
      submenu: displays.map((d, i) => ({
        label: `${i + 1} — ${d.size.width}×${d.size.height}`,
        type: 'radio',
        checked: d.id === current,
        click: () => { config.save({ displayId: d.id }); fitOverlay(); rebuildTray(); },
      })),
    },
    {
      label: t.chatModel,
      submenu: [
        { label: t.aiSetup, click: () => sendCommand('setupChat') },
        { type: 'separator' },
        ...Object.entries(llm.PROVIDERS).map(([provider, p]) => ({
          label: p.label, type: 'radio', checked: cfg.provider === provider, click: () => pickProvider(provider),
        })),
        { type: 'separator' },
        ...(chatModels?.length
          ? chatModels.map((name) => ({
            label: name, type: 'radio', checked: name === pickModel(cfg), click: () => updateConfig({ chatModel: name }),
          }))
          : [{ label: (chatError || t.noOllama).slice(0, 80), enabled: false }]),
        { type: 'separator' },
        ...(cfg.provider === 'claude' ? [
          { label: `Claude Code: ${cfg.claudeCwd || app.getPath('home')}`, click: pickClaudeFolder },
          {
            label: 'Claude Code permissions',
            submenu: llm.CLAUDE_MODES.map((mode) => ({
              label: mode, type: 'radio', checked: cfg.claudeMode === mode, click: () => updateConfig({ claudeMode: mode }),
            })),
          },
        ] : []),
        { label: t.forget, click: forgetChats },
        // the key (or the address) of the one picked, pasted in her panel
        { label: t.apiKey, click: () => sendCommand('setupKey') },
      ],
    },
    { label: t.wander, type: 'checkbox', checked: cfg.wander, click: (item) => updateConfig({ wander: item.checked }) },
    { label: t.possess, type: 'checkbox', checked: cfg.possess, click: (item) => updateConfig({ possess: item.checked }) },
    {
      label: t.rest,
      submenu: [['corner', t.restCorner], ['taskbar', t.restTaskbar]].map(([rest, label]) => ({
        label, type: 'radio', checked: cfg.rest === rest, click: () => updateConfig({ rest }),
      })),
    },
    // the coding assistant she watches (a new one: she says hello and offers to plug herself in), or none
    {
      label: t.watch,
      submenu: [
        ...Object.entries(ASSISTANTS).map(([id, { name }]) => ({
          label: name,
          type: 'radio',
          checked: cfg.claude && watched.id === id,
          click: () => {
            const other = watched.id !== id;
            updateConfig({ claude: true, assistant: id, ...(other && { linked: false, welcomed: false }) });
            if (other) sendCommand('assistantChanged');
          },
        })),
        { label: t.watchNone, type: 'radio', checked: !cfg.claude, click: () => updateConfig({ claude: false }) },
      ],
    },
    {
      label: t.motion,
      submenu: [['auto', t.motionAuto], ['full', t.motionFull], ['reduced', t.motionReduced]].map(([motion, label]) => ({
        label, type: 'radio', checked: cfg.motion === motion, click: () => updateConfig({ motion, motionAsked: true }),
      })),
    },
    {
      label: t.display,
      // only read when she starts: she restarts in the mode picked
      submenu: [['auto', t.displayAuto], ['gl', t.displayGl], ['software', t.displaySoftware]].map(([render, label]) => ({
        label, type: 'radio', checked: cfg.render === render,
        click: () => {
          if (cfg.render === render) return;
          config.save({ render });
          app.relaunch();
          app.exit(0);
        },
      })),
    },
    {
      label: t.lang,
      submenu: [[t.auto, 'auto'], ...LANGS.map((lang) => [TRAY[lang].name, lang])].map(([label, lang]) => ({
        label, type: 'radio', checked: cfg.lang === lang, click: () => updateConfig({ lang }),
      })),
    },
    {
      label: t.startup,
      type: 'checkbox',
      checked: app.getLoginItemSettings(loginItemOptions()).openAtLogin,
      click: (item) => app.setLoginItemSettings({ ...loginItemOptions(), openAtLogin: item.checked }),
    },
    // her hooks, while she watches Claude Code
    ...(cfg.claude ? [
      { type: 'separator' },
      hookState.installed
        ? { label: t.hooksOn, enabled: false }
        : { label: t.hooksOff, click: () => runHooks('install') },
      ...(hookState.installed ? [{ label: t.hooksRemove, click: () => runHooks('uninstall') }] : []),
    ] : []),
    { type: 'separator' },
    { label: t.quit, click: () => app.quit() },
  ]);
  tray.setContextMenu(menu);
  trayMenu = menu;
}

// Run from a clone (`npm start`), electron.exe alone would open the default Electron app at login:
// it needs the project folder as argument.
function loginItemOptions() {
  return app.isPackaged ? {} : { path: process.execPath, args: [ROOT] };
}

// From the tray, she says how it went; from her welcome panel (quiet), the panel does.
function runHooks(action, { quiet = false } = {}) {
  let outcome;
  try {
    const result = action === 'install' ? activeHooks().install() : activeHooks().uninstall();
    outcome = { action, ok: true, file: result.file };
  } catch (err) {
    outcome = { action, ok: false, error: err.message };
  }
  if (!quiet) sendCommand('hooks', outcome);
  rebuildTray();
  return outcome;
}

// The model she talks with: the one picked in her menu if it's still installed, else the first.
function pickModel(cfg = config.load()) {
  if (chatModels?.length) {
    return chatModels.includes(cfg.chatModel) ? cfg.chatModel : chatModels[0];
  }
  return cfg.chatModel || null;
}

function modelsCacheKey(cfg = config.load()) {
  const provider = cfg.provider || 'ollama';
  const rawKey = cfg.apiKeys?.[provider] || '';
  return JSON.stringify([
    provider,
    rawKey,
    provider === 'custom' ? (cfg.customUrl || '') : '',
    provider === 'vertex' ? (cfg.vertexProject || '') : '',
    provider === 'vertex' ? (cfg.vertexLocation || 'global') : '',
  ]);
}

async function refreshModels({ force = false } = {}) {
  const cfg = config.load();
  const key = modelsCacheKey(cfg);
  if (!force && refreshModelsInFlight && refreshModelsInFlight.key === key) {
    return refreshModelsInFlight.promise;
  }

  const prevSnapshot = JSON.stringify([chatModels, chatError, chatErrorCode]);
  const run = (async () => {
    chatError = null;
    chatErrorCode = null;
    let fetched = await llm.models(cfg.provider, llmConfig(cfg)).catch((err) => {
      chatError = err.message;
      chatErrorCode = err.code || null;
      return null;
    });
    if (Array.isArray(fetched) && fetched.length && cfg.chatModel && !fetched.includes(cfg.chatModel)) {
      if (cfg.provider === 'custom' || (cfg.provider === 'vertex' && /^gemini-/i.test(cfg.chatModel))) {
        fetched = [cfg.chatModel, ...fetched];
      }
    }
    chatModels = fetched;
    chatModelsKey = key;
    chatModelsAt = fetched?.length ? Date.now() : 0;
    const nextSnapshot = JSON.stringify([chatModels, chatError, chatErrorCode]);
    if (nextSnapshot !== prevSnapshot) {
      rebuildTray();
    }
    return chatModels;
  })();

  const entry = { key, promise: run };
  refreshModelsInFlight = entry;
  run.finally(() => {
    if (refreshModelsInFlight === entry) refreshModelsInFlight = null;
  });
  return run;
}

// Her answer from the model picked, or from the next one when that one can't: too busy twice in a row
// (Gemini's "high demand"), or not served anymore (an older model closed to new keys). The model
// that answered is kept for next time.
async function chatWithFallback(cfg, messages, send, signal, streamed) {
  let model = pickModel(cfg) || cfg.chatModel;
  if (!model && chatModels?.length) model = chatModels[0];
  if (!model) {
    await refreshModels().catch(() => {});
    model = pickModel(cfg) || cfg.chatModel || chatModels?.[0];
  }
  if (!model) {
    throw new Error('Bir model seçilmedi veya bulunamadı. Lütfen Miyori ayarlarından bir model seçin.');
  }
  const tried = new Set();
  let busy = 0;
  for (;;) {
    try {
      const text = await llm.chat(cfg.provider, llmConfig(cfg), { model, messages }, send, signal);
      if (model !== pickModel(cfg) && chatModels?.includes(model)) updateConfig({ chatModel: model });
      return text;
    } catch (err) {
      if (signal.aborted || streamed() || !['busy', 'gone'].includes(err.code)) throw err;
      if (err.code === 'busy' && busy++ === 0) {
        await new Promise((r) => setTimeout(r, 1500)); // usually gone a moment later
        continue;
      }
      tried.add(model);
      const next = chatModels?.find((m) => !tried.has(m));
      if (!next || tried.size >= 3) throw err;
      model = next;
      busy = 0;
    }
  }
}

async function pickProvider(provider) {
  const before = config.load();
  updateConfig({ provider, ...(before.provider !== provider && { chatModel: null }) });
  await refreshModels({ force: true });
  if (chatErrorCode) sendCommand('setupKey'); // it needs a key or an address: she asks for it
}

// What llm.js gets: the config with its keys opened (they're kept encrypted, setup.js)
function llmConfig(cfg = config.load()) {
  return { ...cfg, apiKeys: setup.openKeys(cfg.apiKeys) };
}

async function pickClaudeFolder() {
  const { canceled, filePaths } = await dialog.showOpenDialog({ properties: ['openDirectory'], defaultPath: config.load().claudeCwd || app.getPath('home') });
  if (canceled || !filePaths[0]) return;
  llm.resetClaude(); // a new folder, a new Claude Code conversation (hers goes on)
  saveMemory({ claude: null });
  updateConfig({ claudeCwd: filePaths[0] });
}

function promptTelegramToken() {
  const cfg = config.load();
  if (overlay && !overlay.isDestroyed() && cfg.visible) {
    sendCommand('setupTelegram');
    return;
  }
  const currentToken = cfg.telegram?.token || '';
  const ps = `Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.Interaction]::InputBox('Telegram bot tokeninizi girin (@BotFather\\'dan aldığınız token):', 'Miyori Telegram Bot', '${currentToken.replace(/'/g, "''")}')`;
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], (err, out) => {
    if (err) return;
    const token = out.trim();
    if (token) {
      updateConfig({ telegram: { token, enabled: true } });
      dialog.showMessageBox({
        type: 'info',
        title: 'Miyori Telegram Bot',
        message: 'Token kaydedildi!\n\nŞimdi telefonunuzdan botunuza bağlanmak için menüden "Telefonu Eşle (PIN Kodu)" seçeneğini tıklayın.',
      });
    }
  });
}

function triggerTelegramPairing() {
  const cfg = config.load();
  if (!cfg.telegram?.token) {
    dialog.showMessageBox({
      type: 'warning',
      title: 'Miyori Telegram Bot',
      message: 'Önce bot tokenini ayarlamalısınız!\nMenüden "Bot Tokenini Ayarla..." seçeneğine tıklayın.',
    });
    return;
  }

  const pin = telegram.generatePairingCode();
  if (overlay && !overlay.isDestroyed() && cfg.visible) {
    sendCommand('telegramPairPin', { pin });
  }

  dialog.showMessageBox({
    type: 'info',
    title: 'Miyori Telegram Eşleştirme',
    message: `Telegram Eşleştirme Kodunuz:\n\n👉  ${pin}  👈\n\nTelefonunuzda Telegram'ı açın ve botunuza şu mesajı gönderin:\n\n/pair ${pin}   (veya /start ${pin})\n\nBu kod 10 dakika geçerlidir. Kod girildikten sonra bot SADECE sizin mesajlarınıza cevap verecektir.`,
  });
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(ROOT, 'assets', 'icons', 'tray.png'));
  tray = new Tray(icon);
  tray.setToolTip('Miyori');
  tray.on('click', () => sendCommand('status'));
  rebuildTray();
}

function registerIpc() {
  ipcMain.on('overlay:interactive', (_e, on) => {
    if (osPointerGuarded) return;
    overlay?.setIgnoreMouseEvents(!on, { forward: true });
  });
  ipcMain.on('overlay:rearm', () => rearmOverlay()); // the pointer moved over her and she never heard of it
  ipcMain.handle('overlay:cursor', () => {
    const p = screen.getCursorScreenPoint();
    const b = overlay.getBounds();
    return { x: p.x - b.x, y: p.y - b.y, inside: p.x >= b.x && p.y >= b.y && p.x < b.x + b.width && p.y < b.y + b.height };
  });
  ipcMain.handle('config:get', () => rendererConfig());
  ipcMain.handle('hooks:status', () => activeHooks().status());
  ipcMain.handle('config:set', (_e, patch) => updateConfig(patch));
  ipcMain.handle('demo:window', (_e, open) => demoWindow(open));
  // right-clicking her: the same menu as the tray icon (which Windows often hides behind the ^ by the clock)
  ipcMain.on('menu:open', () => trayMenu?.popup({ window: overlay }));
  // her welcome panel's buttons
  ipcMain.handle('hooks:install', () => runHooks('install', { quiet: true }));
  ipcMain.handle('claude:found', () => fs.existsSync(path.dirname(activeHooks().status().file))); // Claude Code keeps its settings there
  ipcMain.on('claude:help', () => shell.openExternal(activeAssistant().help));
  ipcMain.handle('windows:get', () => lastWindows);
  // talking to her (chat.js): return immediately from cache or saved config so "Talk to me" opens instantly,
  // refreshing models asynchronously in the background when stale.
  ipcMain.handle('chat:status', async () => {
    const cfg = config.load(true); // keys may have been edited by hand
    const { provider } = cfg;
    const ready = llm.checkReady(provider, llmConfig(cfg));
    if (!ready.ok) {
      return { ok: false, error: ready.error, code: ready.code, provider };
    }

    const key = modelsCacheKey(cfg);
    if (Array.isArray(chatModels) && chatModels.length > 0 && chatModelsKey === key) {
      const model = pickModel(cfg);
      if (Date.now() - chatModelsAt > MODELS_CACHE_TTL_MS) {
        refreshModels().catch(() => {});
      }
      llm.warm(provider, model);
      return { ok: true, provider, model, agent: provider === 'claude', local: llm.isLocal(provider, cfg), warmup: provider === 'ollama' };
    }

    // If a cloud/API model is already configured and credentials are present (e.g. startup probe still in flight),
    // open chat immediately without blocking on 20+ network probes.
    if (cfg.chatModel && provider !== 'ollama' && provider !== 'claude') {
      refreshModels().catch(() => {});
      return { ok: true, provider, model: cfg.chatModel, agent: false, local: llm.isLocal(provider, cfg), warmup: false };
    }

    const models = await refreshModels();
    if (!models) return { ok: false, error: chatError || 'offline', code: chatErrorCode, provider };
    if (!models.length) return { ok: false, error: 'nomodel', provider };
    llm.warm(provider, pickModel(cfg)); // loading while you type your first message
    return { ok: true, provider, model: pickModel(cfg), agent: provider === 'claude', local: llm.isLocal(provider, cfg), warmup: provider === 'ollama' };
  });
  // her answer, streamed to the overlay piece by piece as `chat:delta`
  ipcMain.handle('chat:send', async (_e, { id, messages }) => {
    const abort = new AbortController();
    chats.set(id, abort);
    try {
      let streamed = false;
      const send = (text) => {
        streamed = true;
        overlay?.webContents.send('chat:delta', { id, text });
      };
      const cfg = config.load();
      const text = await chatWithFallback(cfg, messages, send, abort.signal, () => streamed);
      if (cfg.provider === 'claude') saveMemory({ claude: llm.claudeMemory() });
      return { ok: true, text };
    } catch (err) {
      return { ok: false, error: abort.signal.aborted ? 'stopped' : err.message, code: err.code || null };
    } finally {
      chats.delete(id);
    }
  });
  ipcMain.on('chat:stop', (_e, id) => chats.get(id)?.abort());
  ipcMain.handle('chat:memory', () => readMemory().history || []);
  ipcMain.on('chat:remember', (_e, history) => Array.isArray(history) && saveMemory({ history }));
  ipcMain.on('chat:ollama', () => shell.openExternal(OLLAMA_SITE));
  ipcMain.handle('telegram:status', () => telegram.getStatus());
  ipcMain.handle('telegram:pair', () => telegram.generatePairingCode());
  ipcMain.handle('telegram:reload', () => telegram.reload());
  // Character & Skin Manager IPC
  ipcMain.handle('skins:list', () => skins.listSkins());
  ipcMain.handle('skins:get', (_e, id) => skins.getSkin(id || config.load().skin));
  ipcMain.handle('skins:select', (_e, id) => {
    const resolved = skins.getSkin(id);
    updateConfig({ skin: resolved.id });
    return resolved;
  });
  ipcMain.handle('skins:import', (_e, payload) => {
    try {
      const skin = skins.importCustomSkin(payload);
      if (payload?.applyNow) updateConfig({ skin: skin.id });
      else rebuildTray();
      return { ok: true, skin };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('skins:update', (_e, { id, payload }) => {
    try {
      const skin = skins.updateCustomSkin(id, payload);
      const activeId = config.load().skin;
      if (payload?.applyNow && activeId !== skin.id) {
        updateConfig({ skin: skin.id });
      } else {
        if (activeId === skin.id) {
          sendCommand('skinReload', { skinId: skin.id, announce: Boolean(payload?.applyNow) });
        }
        rebuildTray();
      }
      return { ok: true, skin };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('skins:delete', (_e, id) => {
    try {
      const res = skins.deleteCustomSkin(id);
      if (res.ok) {
        if (config.load().skin === id) updateConfig({ skin: skins.DEFAULT_SKIN_ID });
        else rebuildTray();
      }
      return res;
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('skins:pickImage', async (_e, title) => {
    const { canceled, filePaths } = await dialog.showOpenDialog(skinsWin || undefined, {
      title: title || 'Görsel Seç (PNG / WEBP)',
      properties: ['openFile'],
      filters: [{ name: 'Görseller', extensions: ['png', 'webp', 'jpg', 'jpeg'] }],
    });
    if (canceled || !filePaths[0]) return null;
    const filePath = filePaths[0];
    const ext = path.extname(filePath).toLowerCase().replace('.', '');
    const mime = ext === 'webp' ? 'image/webp' : (ext === 'jpg' || ext === 'jpeg') ? 'image/jpeg' : 'image/png';
    const dataUrl = `data:${mime};base64,${fs.readFileSync(filePath).toString('base64')}`;
    return { filePath, name: path.basename(filePath), dataUrl };
  });
  ipcMain.handle('skins:readImage', async (_e, filePath) => {
    try {
      const clean = String(filePath || '').trim();
      if (!clean || !fs.existsSync(clean) || !fs.statSync(clean).isFile()) {
        return { ok: false, error: 'Dosya bulunamadı.' };
      }
      if (!/\.(png|webp|jpe?g)$/i.test(clean)) {
        return { ok: false, error: 'Yalnızca PNG, WEBP veya JPG dosyaları desteklenir.' };
      }
      const ext = path.extname(clean).toLowerCase().replace('.', '');
      const mime = ext === 'webp' ? 'image/webp' : (ext === 'jpg' || ext === 'jpeg') ? 'image/jpeg' : 'image/png';
      const dataUrl = `data:${mime};base64,${fs.readFileSync(clean).toString('base64')}`;
      return { ok: true, filePath: clean, name: path.basename(clean), dataUrl };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('skins:dir', () => skins.ensureSkinsDir());
  ipcMain.handle('skins:openDir', () => {
    const dir = skins.ensureSkinsDir();
    return shell.openPath(dir);
  });
  ipcMain.handle('skins:createTemplate', () => {
    const tplDir = skins.createTemplateFolder();
    shell.openPath(tplDir);
    return { ok: true, dir: tplDir };
  });
  ipcMain.handle('skins:detectPoseAI', async (_e, payload) => {
    try {
      return await poseAi.detectPoseWithAI(payload, llmConfig());
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.on('skins:openManager', () => openSkinsManager());
  // setting her up with buttons (setup.js): Ollama and a model, or a key, or an address
  const progress = (payload) => overlay?.webContents.send('setup:progress', payload);
  let pulling = null; // AbortController of the model being fetched
  ipcMain.handle('setup:info', () => ({ models: setup.MODELS, ram: os.totalmem(), keyed: Object.keys(setup.KEY_PAGES) }));
  ipcMain.handle('setup:ollama', () => setup.ollamaState());
  ipcMain.handle('setup:install', () => setup.installOllama((line) => progress({ kind: 'install', line })));
  ipcMain.handle('setup:start', async () => {
    const res = await setup.startOllama();
    await refreshModels({ force: true });
    return res;
  });
  ipcMain.handle('setup:pull', async (_e, name) => {
    if (!setup.MODELS.some((m) => m.name === name)) return { ok: false, error: 'unknown model' };
    pulling?.abort();
    const abort = new AbortController();
    pulling = abort;
    try {
      await setup.pullModel(name, (p) => progress({ kind: 'pull', ...p }), abort.signal);
      updateConfig({ provider: 'ollama' });
      await refreshModels({ force: true });
      const model = chatModels?.find((m) => m === name || m.startsWith(`${name}:`));
      if (model) updateConfig({ chatModel: model });
      return { ok: true, model };
    } catch (err) {
      return { ok: false, error: abort.signal.aborted ? 'stopped' : err.message };
    } finally {
      if (pulling === abort) pulling = null;
    }
  });
  ipcMain.on('setup:cancel', () => pulling?.abort());
  // who answers her chat, with its key or address if it needs one: saved, tried, and undone if it fails
  ipcMain.handle('setup:use', async (_e, { provider, key, url }) => {
    if (!llm.PROVIDERS[provider]) return { ok: false, error: 'unknown provider' };
    const before = config.load();
    const patch = { provider };
    if (before.provider !== provider) patch.chatModel = null;
    if (key !== undefined) {
      const trimmed = String(key || '').trim();
      if (trimmed) {
        patch.apiKeys = { ...before.apiKeys, [provider]: setup.sealKey(trimmed) };
      } else if (before.apiKeys?.[provider]) {
        const { [provider]: _, ...rest } = before.apiKeys;
        patch.apiKeys = rest;
      }
    }
    if (url) patch.customUrl = String(url).trim();
    updateConfig(patch);
    const models = await refreshModels({ force: true });
    if (models?.length) return { ok: true, model: pickModel(), models };
    const error = models ? 'no model' : chatError || 'offline';
    updateConfig({
      provider: before.provider,
      chatModel: before.chatModel,
      apiKeys: before.apiKeys,
      customUrl: before.customUrl,
    });
    await refreshModels({ force: true });
    return { ok: false, error };
  });
  ipcMain.on('setup:keyPage', (_e, provider) => setup.KEY_PAGES[provider] && shell.openExternal(setup.KEY_PAGES[provider]));
  ipcMain.handle('setup:launch', (_e, integration) => setup.launchThroughOllama(integration));
  // closing an app you asked her to close, once you've clicked to confirm (apps.js)
  const appInfo = (app) => app && { name: app.process, label: app.label };
  ipcMain.handle('apps:list', async () => (await apps.list().catch(() => [])).map(appInfo));
  ipcMain.handle('apps:find', async (_e, wanted) => appInfo(await apps.find(wanted).catch(() => null)));
  ipcMain.handle('apps:close', (_e, { name, force }) => apps.close(name, { force }).catch((err) => ({ error: err.message })));
  // opening things you ask her to (launch.js): an app or a game, your music, a website
  ipcMain.handle('apps:findLaunch', (_e, text) => launch.find(String(text || '')).catch(() => null));
  ipcMain.handle('apps:launch', (_e, item) => {
    if (overlay && !overlay.isDestroyed()) overlay.blur();
    return launch.launch(item).then(() => ({ ok: true }), (err) => ({ ok: false, error: err.message }));
  });
  ipcMain.handle('apps:media', (_e, action) => launch.media(action));
  ipcMain.handle('apps:music', (_e, query) => launch.music(query).catch(() => false));
  ipcMain.handle('apps:site', (_e, address) => {
    if (overlay && !overlay.isDestroyed()) overlay.blur();
    return launch.site(address).catch(() => false);
  });
  // typing to her: the overlay takes the keyboard while the chat is open, and gives it back after
  ipcMain.on('overlay:focus', (_e, on) => {
    if (!overlay) return;
    overlay.setFocusable(Boolean(on));
    if (on) overlay.focus();
    else overlay.blur();
  });
  // her report card's copy button: a picture of that part of the overlay, on the clipboard
  ipcMain.handle('panel:copy', async (_e, rect) => {
    const image = await overlay.webContents.capturePage(rect);
    if (image.isEmpty()) return false;
    const png = new Blob([image.toPNG()], { type: 'image/png' });
    await clipboard.write([new ClipboardItem({ 'image/png': png })]);
    return true;
  });
  // her guide: where her tray icon is (it lives in the taskbar, off the overlay, hence overlay
  // coordinates past its edge), and the corner by the clock in case Windows hid it behind the ^
  ipcMain.handle('guide:tray', () => {
    const o = overlay.getBounds();
    const d = targetDisplay().bounds;
    const b = tray?.getBounds();
    const icon = b && b.width > 0 ? { x: b.x - o.x, y: b.y - o.y, w: b.width, h: b.height } : null;
    const corner = { x: d.x + d.width - 150 - o.x, y: d.y + d.height - 44 - o.y, w: 140, h: 40 };
    return { icon, corner };
  });
  // her guide: Claude Code's folder (~/.claude) in Explorer, its settings file selected
  ipcMain.handle('guide:claudeFolder', () => {
    const file = activeHooks().status().file;
    const dir = path.dirname(file);
    if (!fs.existsSync(dir)) return { found: false, dir };
    if (fs.existsSync(file)) shell.showItemInFolder(file);
    else shell.openPath(dir);
    return { found: true, dir, file: fs.existsSync(file), label: fs.existsSync(file) ? path.basename(file) : path.basename(dir) };
  });
  ipcMain.handle('sounds:list', () => {
    try {
      return fs.readdirSync(userSoundsDir())
        .filter((f) => SOUND_EXT.test(f))
        .map((f) => ({ name: f.replace(SOUND_EXT, '').toLowerCase(), url: `miyori://usersounds/${encodeURIComponent(f)}` }));
    } catch {
      return [];
    }
  });
  // Windows UI Automation Desktop Perception Engine (strictly read-only)
  ipcMain.handle('observer:observe', async (_e, options) => {
    try {
      return await observer.observe(options || {});
    } catch (err) {
      return {
        activeWindow: { title: 'Unknown', processName: 'Unknown', processId: 0 },
        observationSource: 'windows-ui-automation',
        observedAt: new Date().toISOString(),
        elements: [],
        limitations: [err.message],
        summary: `Observation failed: ${err.message}`,
        error: err.message,
      };
    }
  });
  ipcMain.handle('observer:latest', () => observer.getLatestObservation());
  ipcMain.handle('observer:status', () => observer.getStatus());
  ipcMain.handle('observer:listWindows', () => observer.listWindows().catch(() => []));
  ipcMain.handle('observer:focusWindow', async (_e, req = {}) => {
    try {
      if (overlay && !overlay.isDestroyed()) overlay.blur();
      return await observer.focusWindow(req || {});
    } catch (err) {
      return { focused: false, reason: err?.message || 'focus_failed' };
    }
  });

  // OS Action Executor IPC (Hybrid Native UIA + Coordinate SendInput + Safety Policy + Kill-Switch)
  ipcMain.handle('action:evaluate', async (_e, req = {}) => {
    if (!actionExecutor) return { policy: { allowed: false, blocked: true, blockReason: 'executor_unavailable' }, freshness: { fresh: false, reason: 'executor_unavailable' } };
    return actionExecutor.evaluate(req.action, {
      element: req.element || null,
      expectedWindowId: req.expectedWindowId || 0,
      activeWindow: req.activeWindow || null,
    });
  });
  ipcMain.handle('action:execute', async (_e, req = {}) => {
    if (!actionExecutor) return { status: 'failed', reason: 'executor_unavailable' };
    return actionExecutor.execute(req.action, {
      element: req.element || null,
      expectedWindowId: req.expectedWindowId || 0,
      activeWindow: req.activeWindow || null,
      approved: Boolean(req.approved),
      skipVerify: Boolean(req.skipVerify),
    });
  });
  ipcMain.handle('action:abort', (_e, reason) => {
    if (!actionExecutor) return { aborted: false };
    return actionExecutor.triggerKillSwitch(String(reason || 'user_abort'));
  });
  ipcMain.handle('action:log', () => (actionExecutor ? actionExecutor.getActionLog() : []));
  ipcMain.on('pet:dragging', (_e, dragging) => {
    actionExecutor?.setPetDragging?.(Boolean(dragging));
  });
}

// Only in --dev: lets scripts drive the overlay and grab frames of it (no desktop content, just our window).
const testWins = new Map(); // name -> test window

async function debugHandler(route, body) {
  if (!DEV) throw new Error('debug routes need --dev');
  if (route === 'command') {
    sendCommand(body.name, body);
    return { ok: true };
  }
  if (route === 'reload') {
    overlay.webContents.reloadIgnoringCache();
    return { ok: true };
  }
  if (route === 'unhook') {
    // the pointer no longer passed on to her, as when Windows drops the mouse hook
    overlay.setIgnoreMouseEvents(true);
    return { ok: true };
  }
  if (route === 'testwin') {
    // plain windows to sit on, opened without stealing focus, by name (`id`, default "main");
    // each one opened goes in front of the others. { open: false } without an id closes them all.
    const id = body.id ?? 'main';
    if (!body.open && body.id === undefined) {
      for (const win of testWins.values()) win.destroy();
      testWins.clear();
      return { ok: true };
    }
    testWins.get(id)?.destroy();
    testWins.delete(id);
    if (body.open) {
      const b = overlay.getBounds();
      const win = new BrowserWindow({
        x: b.x + (body.x ?? 300), y: b.y + (body.y ?? 380), width: body.w ?? 720, height: body.h ?? 380,
        show: false, alwaysOnTop: true, title: `Miyori test window ${id}`, backgroundColor: '#1b181f',
      });
      win.loadURL('data:text/html,<body style="background:%231b1726"></body>');
      win.showInactive();
      testWins.set(id, win);
    }
    return { ok: true };
  }
  if (route === 'movewin' && testWins.has(body.id ?? 'main')) {
    const win = testWins.get(body.id ?? 'main');
    const [x, y] = win.getPosition();
    win.setPosition(x + (body.dx || 0), y + (body.dy || 0));
    return { ok: true };
  }
  if (route === 'mouse') {
    // the pointer moving over the overlay (css px), and clicking if asked, without touching the real one
    const at = { x: Math.round(body.x), y: Math.round(body.y) };
    overlay.webContents.sendInputEvent({ type: 'mouseMove', ...at });
    if (body.click) {
      overlay.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...at });
      overlay.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...at });
    }
    return { ok: true };
  }
  if (route === 'type') {
    // typing into the overlay (her chat), and Enter if asked
    if (body.text) await overlay.webContents.insertText(body.text);
    if (body.enter) {
      overlay.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
      overlay.webContents.sendInputEvent({ type: 'char', keyCode: 'Return' });
      overlay.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
    }
    return { ok: true };
  }
  if (route === 'capture') {
    const image = await overlay.webContents.capturePage();
    // installed, the app's own folder is read-only: its data folder instead
    const dir = path.join(app.isPackaged ? app.getPath('userData') : ROOT, 'captures');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${(body.name || 'frame').replace(/[^\w-]/g, '')}.png`);
    fs.writeFileSync(file, image.toPNG());
    return { ok: true, file };
  }
  throw new Error('unknown debug route');
}

// How her window is drawn, set before Electron starts (her menu › Display). On some PCs her see-through
// window shows up black (NVIDIA with FXAA, MFAA or HDR on, for one): drawing it through OpenGL, or
// without the graphics card, often fixes it.
function applyRender() {
  const { render } = config.load();
  if (render === 'gl') app.commandLine.appendSwitch('use-angle', 'gl');
  if (render === 'software') {
    app.disableHardwareAcceleration();
    app.commandLine.appendSwitch('enable-unsafe-swiftshader'); // her drawing still needs WebGL, done on the CPU
  }
  // --dev: what Chromium ended up drawing with
  if (DEV) app.whenReady().then(() => setTimeout(() => console.log('[miyori] display:', render, JSON.stringify(app.getGPUFeatureStatus())), 4000));
}

function main() {
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
  applyRender();
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }
  app.on('second-instance', () => sendCommand('status'));
  if (process.platform === 'win32') app.setAppUserModelId('miyori.desktop');

  app.whenReady().then(() => {
    if (!['codex', 'claude'].includes(config.load().assistant)) config.save({ assistant: activeAssistant().id });
    serveProtocol();
    session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
      try {
        // Pure audio-only WASAPI loopback: skips desktopCapturer / DXGI screen enumeration
        // that otherwise stalls Windows DWM & mouse cursor for ~1.5s.
        if (!request?.videoRequested) {
          callback({ audio: 'loopback' });
          return;
        }
        if (request.frame) {
          callback({ video: request.frame, audio: 'loopback' });
          return;
        }
        const sources = await desktopCapturer.getSources({
          types: ['screen'],
          thumbnailSize: { width: 0, height: 0 },
        });
        if (!sources || sources.length === 0) {
          callback({});
          return;
        }
        callback({ video: sources[0], audio: 'loopback' });
      } catch (err) {
        console.warn('[miyori] display media loopback handler failed:', err?.message || err);
        callback({});
      }
    });
    registerIpc();
    createOverlay();
    createTray();
    windowWatch = startWindowWatch({
      overlay,
      onUpdate: (data) => {
        // a click on the taskbar brings it up over her: sitting on it, her legs would vanish behind it
        if (data.taskbar && !lastWindows?.taskbar && config.load().rest === 'taskbar') raiseOverlay();
        lastWindows = data;
        overlay?.webContents.send('windows:update', data);
      },
    });
    const handle = overlay.getNativeWindowHandle();
    const selfHwnd = handle.length >= 8 ? handle.readBigUInt64LE(0) : BigInt(handle.readUInt32LE(0));
    observer.setSpatialContextProvider(() => {
      if (!overlay || overlay.isDestroyed()) return { screenApi: screen };
      return {
        overlayBounds: overlay.getBounds(),
        screenApi: screen,
        displays: screen.getAllDisplays(),
        fallbackScaleFactor: targetDisplay().scaleFactor || 1,
      };
    });
    observer.startObserverHelper({ overlayHwnd: Number(selfHwnd) });
    observer.onObservationUpdate((obs) => {
      overlay?.webContents.send('observer:update', obs);
    });
    actionExecutor = new ActionExecutor({
      observer,
      getConfig: () => config.load(),
      getOverlayBounds: () => (overlay && !overlay.isDestroyed() ? overlay.getBounds() : { x: 0, y: 0, width: 1920, height: 1080 }),
      getScreenApi: () => screen,
      getDisplays: () => screen.getAllDisplays(),
      clipboardApi: clipboard,
      // Self-Click Guard: disable overlay mouse capture & blur right before OS pointer input
      beforeOsPointerInput: () => {
        osPointerGuarded = true;
        if (!overlay || overlay.isDestroyed()) return;
        overlay.setFocusable(false);
        overlay.blur();
        overlay.setIgnoreMouseEvents(true, { forward: false });
      },
      afterOsPointerInput: () => {
        osPointerGuarded = false;
        if (!overlay || overlay.isDestroyed()) return;
        overlay.setIgnoreMouseEvents(true, { forward: true });
      },
      onActionLog: (entry, log) => {
        overlay?.webContents.send('action:log', { entry, log });
      },
      onKillSwitch: (info) => {
        overlay?.webContents.send('action:killswitch', info);
      },
    });
    createBridge({
      port: PORT,
      // her own Claude Code chat's hooks would cover its answer with theirs
      onEvent: (evt) => {
        if (!llm.isChatSession(evt.session_id)) overlay?.webContents.send('claude:event', evt);
        telegram.notifyClaudeEvent(evt);
      },
      onDebug: DEV ? debugHandler : null,
    });
    globalShortcut.register('Control+Alt+C', () => toggleVisible());
    globalShortcut.register('Control+Alt+D', () => toggleDebugOverlay());
    llm.restoreClaude(readMemory().claude);
    refreshModels(); // for her menu's model list
    setTimeout(() => launch.launchables().catch(() => {}), 2000); // what she can open, before you ask
    telegram.start({
      config,
      chatWithFallback,
      observer,
      launch,
      sendCommand,
      llm,
      llmConfig,
      rebuildTray,
      pickModel,
      skins,
      updateConfig,
      openSkinsManager,
    });
    screen.on('display-metrics-changed', fitOverlay);
    screen.on('display-added', () => { fitOverlay(); rebuildTray(); });
    screen.on('display-removed', () => { fitOverlay(); rebuildTray(); });
    // after sleep or a locked screen, once Windows has settled
    powerMonitor.on('resume', () => setTimeout(rearmOverlay, 2000));
    powerMonitor.on('unlock-screen', () => setTimeout(rearmOverlay, 1000));
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    windowWatch?.stop();
    observer.stopObserverHelper();
    telegram.stop();
  });
  app.on('window-all-closed', (e) => e.preventDefault());
}

main();

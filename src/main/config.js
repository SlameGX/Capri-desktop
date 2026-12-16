'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');

const DEFAULTS = {
  scale: 0.6,        // sprite scale, 0.6 ≈ 250px tall
  muted: false,
  volume: 0.7,
  musicReaction: true,
  lang: 'auto',      // 'auto' follows the system language, or 'fr' / 'en'
  displayId: null,   // null = primary display
  wander: true,      // random teleports when idle
  possess: true,     // now and then she dives into the window she sits on and takes it over
  visible: true,
  welcomed: false,   // she has introduced herself (her welcome panel)
  assistant: 'auto', // the coding assistant she watches: 'claude' or 'codex' ('auto': whichever has her hooks)
  linked: false,     // a Claude Code event has reached her at least once
  chatModel: null,   // the model she talks with (null: the provider's first one)
  provider: 'ollama', // who answers her chat: a key of llm.js PROVIDERS
  apiKeys: {},       // { openai: 'sk-...' }, else the provider's env variable
  customUrl: '',     // the 'custom' provider: any OpenAI-compatible base URL (http://host:port/v1)
  vertexProject: '', // optional GCP project ID for standard Vertex AI (empty = Vertex AI Express Mode)
  vertexLocation: 'global', // optional GCP region for standard Vertex AI (e.g. 'global', 'us-central1')
  claudeCwd: null,   // the folder Claude Code works in (null: your home folder)
  userName: '',      // what she calls you
  persona: '',       // how you want her, in your words (her chat)
  myLines: [],       // lines of yours she says now and then, with hers
  memories: [],      // things you asked her to remember (her chat)
  claudeMode: 'default', // Claude Code's permission mode in her chat: 'default' only reads, 'acceptEdits' edits without asking
  claude: true,      // she watches Claude Code (off: she just keeps you company, no word of it)
  rest: 'corner',    // where she rests when nothing's going on: 'corner', or 'taskbar' (sitting on it)
  motion: 'auto',    // her animations: 'auto' (like Windows' animation effects), 'full' or 'reduced'
  motionAsked: false, // she asked once, Windows' animations being off, whether to move anyway
  render: 'auto',   // how her window is drawn: 'auto', 'gl' (OpenGL) or 'software' (no graphics card), for PCs that show it black
  debugOverlay: false, // toggleable spatial bounding-box alignment overlay (Ctrl+Alt+D)
  autonomyMode: 'confirm-all', // OS action safety mode: 'read-only' | 'confirm-all' | 'safe-auto'
  skin: 'miyori-default', // active character/skin id (see src/main/skins.js)
  telegram: {
    enabled: false,
    token: '',
    allowedUserId: '', // string of authorized Telegram user/chat ID (STRICT WHITELIST)
    notifyClaude: true, // forward Claude Code task completions and notifications to phone
  },
};

let cache = null;

function file() {
  const dir = (app && typeof app.getPath === 'function')
    ? app.getPath('userData')
    : path.join(process.env.APPDATA || process.env.HOME || '.', 'miyori-desktop');
  return path.join(dir, 'config.json');
}

function load(fresh = false) {
  if (cache && !fresh) return cache;
  try {
    const raw = JSON.parse(fs.readFileSync(file(), 'utf8'));
    cache = {
      ...DEFAULTS,
      ...raw,
      telegram: { ...DEFAULTS.telegram, ...(raw.telegram || {}) },
    };
  } catch {
    cache = { ...DEFAULTS };
  }
  return cache;
}

function save(patch) {
  const current = load();
  const telegram = patch.telegram ? { ...current.telegram, ...patch.telegram } : current.telegram;
  cache = { ...current, ...patch, telegram };
  try {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), JSON.stringify(cache, null, 2));
  } catch (err) {
    console.error('[miyori] could not save config:', err.message);
  }
  return cache;
}

module.exports = { load, save, file, DEFAULTS };


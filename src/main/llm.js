'use strict';

// Who she talks with: Ollama, any OpenAI-compatible server (local, cloud, or a keyless gateway),
// or Claude Code itself (headless `claude -p`, so your messages become its prompts).
// Keys come from config.json's `apiKeys` ({ openai: "sk-..." }) or the provider's env variable.

const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const ollama = require('./ollama');

const PROVIDERS = {
  ollama: { label: 'Ollama (local)', kind: 'ollama', local: true },
  lmstudio: { label: 'LM Studio (local)', url: 'http://127.0.0.1:1234/v1', local: true },
  llamacpp: { label: 'llama.cpp / vLLM (local :8080)', url: 'http://127.0.0.1:8080/v1', local: true },
  pollinations: {
    label: 'Pollinations (no key)', url: 'https://text.pollinations.ai/openai', modelsUrl: 'https://text.pollinations.ai/models',
  },
  openrouter: { label: 'OpenRouter', url: 'https://openrouter.ai/api/v1', env: 'OPENROUTER_API_KEY' },
  openai: { label: 'OpenAI', url: 'https://api.openai.com/v1', env: 'OPENAI_API_KEY' },
  groq: { label: 'Groq', url: 'https://api.groq.com/openai/v1', env: 'GROQ_API_KEY' },
  gemini: { label: 'Google Gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai', env: 'GEMINI_API_KEY' },
  vertex: {
    label: 'Google Vertex AI',
    kind: 'vertex',
    url: 'https://aiplatform.googleapis.com/v1beta1/publishers/google/models',
    env: 'VERTEX_API_KEY',
  },
  deepseek: { label: 'DeepSeek', url: 'https://api.deepseek.com/v1', env: 'DEEPSEEK_API_KEY' },
  mistral: { label: 'Mistral', url: 'https://api.mistral.ai/v1', env: 'MISTRAL_API_KEY' },
  custom: { label: 'Custom (customUrl in config)' },
  claude: { label: 'Claude Code (sends to the terminal agent)', kind: 'claude' },
};

// no bypassPermissions: a chat bubble on the desktop shouldn't run anything without asking
const CLAUDE_MODES = ['default', 'acceptEdits'];

// Candidate Vertex AI Gemini chat models probed in parallel via :countTokens when Express Mode
// API keys cannot call GET /v1beta1/publishers/google/models (Google restricts catalog listing to IAM/OAuth).
const VERTEX_MODELS = [
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-argon',
  'gemini-4-carbon',
  'gemini-3.8-flash',
  'gemini-3.7-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-pro',
  'gemini-3.1-pro-preview',
  'gemini-3.1-flash-lite',
  'gemini-3.1-flash-lite-preview',
  'gemini-3-flash',
  'gemini-3-flash-preview',
  'gemini-3-pro',
  'gemini-3-pro-preview',
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'gemini-2.5-flash-lite',
];

function vertexBaseUrl(cfg = {}) {
  const project = String(cfg?.vertexProject || '').trim();
  if (!project) return PROVIDERS.vertex.url;
  const location = String(cfg?.vertexLocation || 'global').trim() || 'global';
  const host = location === 'global' ? 'aiplatform.googleapis.com' : `${location}-aiplatform.googleapis.com`;
  return `https://${host}/v1beta1/projects/${encodeURIComponent(project)}/locations/${encodeURIComponent(location)}/publishers/google/models`;
}

function vertexHeaders(key) {
  if (!key) return { 'content-type': 'application/json' };
  if (String(key).startsWith('ya29.')) {
    return { 'content-type': 'application/json', authorization: `Bearer ${key}` };
  }
  return { 'content-type': 'application/json', 'x-goog-api-key': key };
}

function endpoint(id, cfg = {}) {
  const p = PROVIDERS[id];
  const url = (id === 'custom' ? cfg.customUrl : id === 'vertex' ? vertexBaseUrl(cfg) : p.url) || '';
  const envKey = p.env && process.env[p.env];
  const vertexFallback = id === 'vertex' ? process.env.GOOGLE_CLOUD_API_KEY : '';
  const key = cfg.apiKeys?.[id] || envKey || vertexFallback || '';
  return { ...p, url: url.replace(/\/+$/, ''), key };
}

const headers = (key) => ({ 'content-type': 'application/json', ...(key && { authorization: `Bearer ${key}` }) });

// Why a server said no, in a sentence (Gemini sends its error inside an array), with a code when it's
// worth another try: 'busy' (too many people on it right now), 'gone' (that model isn't served anymore).
async function failure(res) {
  const body = await res.text().catch(() => '');
  let message = body.slice(0, 200) || `answered ${res.status}`;
  try {
    const parsed = JSON.parse(body);
    const err = (Array.isArray(parsed) ? parsed[0] : parsed)?.error;
    if (err) message = typeof err === 'string' ? err : err.message || message;
  } catch {
    // not JSON: the start of the body says it
  }
  const code = res.status === 429 || res.status === 503 || /overloaded|high demand|unavailable/i.test(message) ? 'busy'
    : res.status === 404 ? 'gone' : null;
  return Object.assign(new Error(message), { status: res.status, code });
}

// Gemini lists every model it has (embeddings, speech, images…): only chat-capable models,
// sorted newest generation first (Gemini 4 > 3.x > 2.5 > older), stable before preview within a version.
function geminiModels(names) {
  const version = (n) => Number(/gemini-(\d+(?:\.\d+)?)/.exec(n)?.[1] || 0);
  const preview = (n) => (/preview|exp/.test(n) ? 1 : 0);
  const tier = (n) => (
    /hydrogen/.test(n) ? 0
      : /neon/.test(n) ? 1
        : /argon/.test(n) ? 2
          : /carbon/.test(n) ? 3
            : /flash-lite/.test(n) ? 2
              : /flash/.test(n) ? 0
                : /pro/.test(n) ? 1
                  : 4
  );
  return [...new Set(names)]
    .filter((n) => /gemini/.test(n) && !/embed|tts|image|audio|live|veo|imagen|computer-use|robotics|aqa|tuning/.test(n))
    .sort((a, b) => version(b) - version(a) || preview(a) - preview(b) || tier(a) - tier(b) || a.localeCompare(b));
}

function sortProviderModels(id, names) {
  const unique = [...new Set(names.filter(Boolean))];
  if (id === 'gemini' || id === 'vertex') return geminiModels(unique);
  if (id === 'openai') {
    const chatOnly = unique.filter((n) => !/embed|whisper|tts|dall-e|moderation|transcribe|realtime|audio|image|sora|babbage|davinci/i.test(n));
    const list = chatOnly.length ? chatOnly : unique;
    const rank = (n) => (/^gpt-5/.test(n) ? 0 : /^gpt-4\.1/.test(n) ? 1 : /^gpt-4o/.test(n) ? 2 : /^o[34]/.test(n) ? 3 : /^o1|^chatgpt/.test(n) ? 4 : /^gpt-4/.test(n) ? 5 : 6);
    return list.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  }
  if (id === 'groq') {
    const chatOnly = unique.filter((n) => !/whisper|playai|tts|guard|orpheus/i.test(n));
    return chatOnly.length ? chatOnly : unique;
  }
  return unique;
}

function checkReady(id, cfg = {}) {
  const p = endpoint(id, cfg);
  if (!PROVIDERS[id]) return { ok: false, error: 'unknown provider', code: null };
  if (p.kind === 'ollama' || p.kind === 'claude') return { ok: true };
  if (!p.url) return { ok: false, error: 'no address set for this server', code: 'nourl' };
  if (p.env && !p.key) return { ok: false, error: `no API key (or ${p.env})`, code: 'nokey' };
  return { ok: true };
}

// The provider's models by name; null when it can't be reached (Ollama only), throws with why otherwise.
async function models(id, cfg) {
  const p = endpoint(id, cfg);
  if (p.kind === 'ollama') return ollama.models().catch(() => null);
  if (p.kind === 'claude') return claudeVersion().then(() => ['Claude Code']);
  if (p.kind === 'vertex') return vertexModels(p);
  // what's missing has a code, so her setup knows what to ask for (setup.js)
  if (!p.url) throw Object.assign(new Error('no address set for this server'), { code: 'nourl' });
  if (p.env && !p.key) throw Object.assign(new Error(`no API key (or ${p.env})`), { code: 'nokey' });
  const res = await fetch(p.modelsUrl || `${p.url}/models`, { headers: headers(p.key), signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw await failure(res);
  const body = await res.json();
  const list = Array.isArray(body) ? body : body.data || body.models || [];
  const names = list.map((m) => (typeof m === 'string' ? m : m.id || m.name)).filter(Boolean);
  return sortProviderModels(id, names);
}

// --- Google Vertex AI (Express Mode API key & optional project/location) -------------------------

function toVertexParts(content) {
  if (typeof content === 'string') return content ? [{ text: content }] : [];
  if (!Array.isArray(content)) return [];
  const parts = [];
  for (const item of content) {
    if (!item) continue;
    if (typeof item === 'string') {
      if (item) parts.push({ text: item });
      continue;
    }
    if (item.type === 'text' && item.text) {
      parts.push({ text: String(item.text) });
    } else if (item.type === 'image_url' && item.image_url?.url) {
      const m = /^data:(image\/[a-z0-9+.-]+);base64,(.+)$/i.exec(String(item.image_url.url));
      if (m) parts.push({ inlineData: { mimeType: m[1], data: m[2] } });
    }
  }
  return parts;
}

function toVertexPayload(messages = []) {
  const systemParts = [];
  const contents = [];
  for (const msg of messages) {
    if (!msg) continue;
    const parts = toVertexParts(msg.content);
    if (!parts.length) continue;
    if (msg.role === 'system') {
      systemParts.push(...parts);
      continue;
    }
    const role = msg.role === 'assistant' ? 'model' : 'user';
    const prev = contents[contents.length - 1];
    if (prev && prev.role === role) {
      prev.parts.push(...parts);
    } else {
      contents.push({ role, parts });
    }
  }
  if (!contents.length) contents.push({ role: 'user', parts: [{ text: ' ' }] });
  const payload = { contents };
  if (systemParts.length) payload.systemInstruction = { parts: systemParts };
  return payload;
}

async function fetchVertexCatalog(p, hdrs) {
  const names = [];
  let pageToken = '';
  for (let page = 0; page < 5; page++) {
    const qs = new URLSearchParams({ pageSize: '100' });
    if (pageToken) qs.set('pageToken', pageToken);
    const listRes = await fetch(`${p.url}?${qs.toString()}`, {
      headers: hdrs,
      signal: AbortSignal.timeout(3500),
    });
    if (!listRes.ok) return [];
    const body = await listRes.json().catch(() => ({}));
    const raw = body.publisherModels || body.models || body.data || [];
    for (const m of raw) {
      const id = (typeof m === 'string' ? m : m.name || m.id || '').replace(/^.*\/models\//, '').trim();
      if (id) names.push(id);
    }
    pageToken = body.nextPageToken || '';
    if (!pageToken) break;
  }
  return geminiModels(names);
}

async function vertexModels(p) {
  if (!p.key) throw Object.assign(new Error(`no API key (or ${p.env})`), { code: 'nokey' });
  const hdrs = vertexHeaders(p.key);

  // 1. Try paginated live catalog listing on Vertex AI v1beta1 (works with OAuth / IAM-enabled keys)
  try {
    const catalog = await fetchVertexCatalog(p, hdrs);
    if (catalog.length) return catalog;
  } catch {
    // Express Mode API keys do not have ListPublisherModels inventory permission; fall through to probe
  }

  // 2. Parallel availability probe across current Gemini 4, 3.x & 2.5 Vertex AI models
  const probeBody = JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'ping' }] }] });
  const results = await Promise.all(VERTEX_MODELS.map(async (model) => {
    try {
      const res = await fetch(`${p.url}/${encodeURIComponent(model)}:countTokens`, {
        method: 'POST',
        headers: hdrs,
        body: probeBody,
        signal: AbortSignal.timeout(4500),
      });
      if (res.ok) return { model, ok: true };
      return { model, ok: false, error: await failure(res) };
    } catch (err) {
      return { model, ok: false, error: err };
    }
  }));

  const available = results.filter((r) => r.ok).map((r) => r.model);
  if (available.length) return geminiModels(available);

  // Prefer auth/permission/key errors (non-404) over a model-not-found error
  const authErr = results.find((r) => r.error && r.error.status && r.error.status !== 404)?.error;
  throw authErr || results.find((r) => r.error)?.error || new Error('Vertex AI modelleri alınamadı');
}

async function vertexChat(p, { model, messages }, onDelta, signal) {
  if (!p.key) throw Object.assign(new Error(`no API key (or ${p.env})`), { code: 'nokey' });
  const res = await fetch(`${p.url}/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
    method: 'POST',
    headers: vertexHeaders(p.key),
    body: JSON.stringify(toVertexPayload(messages)),
    signal,
  });
  if (!res.ok) throw await failure(res);
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  const consumeLine = (rawLine) => {
    const line = rawLine.trim();
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return;
    const msg = JSON.parse(data);
    if (msg.error) throw new Error(msg.error.message || msg.error);
    const parts = msg.candidates?.[0]?.content?.parts || [];
    for (const part of parts) {
      if (part.thought || !part.text) continue; // reasoning comes apart, and is left out
      text += part.text;
      onDelta(part.text);
    }
  };
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      consumeLine(buffer.slice(0, nl));
      buffer = buffer.slice(nl + 1);
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) consumeLine(buffer);
  return text;
}

function warm(id, model) {
  if (PROVIDERS[id].kind === 'ollama') ollama.warm(model);
}

// OpenAI-style streaming (server-sent events): onDelta(piece) as it comes, resolves with all of it.
async function openaiChat(p, { model, messages }, onDelta, signal) {
  const res = await fetch(`${p.url}/chat/completions`, {
    method: 'POST',
    headers: headers(p.key),
    body: JSON.stringify({ model, messages, stream: true }),
    signal,
  });
  if (!res.ok) throw await failure(res);
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return text;
      const msg = JSON.parse(data);
      if (msg.error) throw new Error(msg.error.message || msg.error);
      const piece = msg.choices?.[0]?.delta?.content || ''; // reasoning comes apart, and is left out
      if (piece) {
        text += piece;
        onDelta(piece);
      }
    }
  }
  return text;
}

// --- Claude Code ---------------------------------------------------------------------------------
// The prompt goes in on stdin, never on the command line: the shell (needed for an npm claude.cmd)
// only ever sees fixed arguments.

const quote = (s) => (process.platform === 'win32' ? `"${s}"` : s); // cmd joins the arguments
// its session id, picked here so her hooks can tell its events from your other sessions' (main.js)
let claudeSession = null;
let claudeStarted = false; // each message after the first continues the same conversation

function claudeVersion() {
  return new Promise((resolve, reject) => {
    execFile('claude', ['--version'], { shell: process.platform === 'win32', timeout: 10000 }, (err, out) => (
      err ? reject(new Error('Claude Code not found (is `claude` on your PATH?)')) : resolve(out.trim())));
  });
}

function claudeChat(cfg, text, persona, onDelta, signal) {
  // her persona, from a file: too long and too full of quotes and newlines for cmd's command line
  const personaFile = path.join(os.tmpdir(), 'capri-persona.txt');
  fs.writeFileSync(personaFile, persona);
  const args = ['-p', '--output-format', 'stream-json', '--verbose',
    '--permission-mode', CLAUDE_MODES.includes(cfg.claudeMode) ? cfg.claudeMode : 'default',
    '--append-system-prompt-file', quote(personaFile)];
  if (!claudeSession) claudeSession = randomUUID();
  args.push(claudeStarted ? '--resume' : '--session-id', claudeSession);
  return new Promise((resolve, reject) => {
    const child = spawn('claude', args, {
      cwd: cfg.claudeCwd || os.homedir(),
      shell: process.platform === 'win32',
      windowsHide: true,
    });
    const kill = () => (process.platform === 'win32'
      ? execFile('taskkill', ['/pid', String(child.pid), '/t', '/f'], () => { })
      : child.kill());
    signal.addEventListener('abort', kill, { once: true });
    let buffer = '';
    let all = '';
    let result = null;
    let errors = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      let nl;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        claudeStarted = true;
        if (msg.type === 'assistant') {
          for (const block of msg.message?.content || []) {
            if (block.type !== 'text' || !block.text) continue;
            const piece = (all ? '\n' : '') + block.text;
            all += piece;
            onDelta(piece);
          }
        } else if (msg.type === 'result') {
          result = msg;
        }
      }
    });
    child.stderr.on('data', (chunk) => { errors += chunk; });
    child.stdin.end(text);
    child.on('error', reject);
    child.on('close', () => {
      if (signal.aborted) return reject(new Error('stopped'));
      if (result?.is_error) return reject(new Error(result.result || 'Claude Code failed'));
      if (!result) return reject(new Error(errors.trim().slice(0, 300) || 'Claude Code gave no answer'));
      resolve(result.result || all);
    });
  });
}

function resetClaude() {
  claudeSession = null;
  claudeStarted = false;
}

// Claude Code's conversation, to save and pick up again after a restart.
const claudeMemory = () => ({ session: claudeSession, started: claudeStarted });
function restoreClaude(saved) {
  claudeSession = saved?.session || null;
  claudeStarted = Boolean(claudeSession && saved.started);
}

const isChatSession = (id) => Boolean(id) && id === claudeSession;

async function chat(id, cfg, { model, messages }, onDelta, signal) {
  const p = endpoint(id, cfg);
  if (p.kind === 'ollama') return ollama.chat({ model, messages }, onDelta, signal);
  // Claude Code keeps its own memory of the conversation: only her persona and your last message go
  if (p.kind === 'claude') return claudeChat(cfg, messages.at(-1).content, messages[0].content, onDelta, signal);
  if (p.kind === 'vertex') return vertexChat(p, { model, messages }, onDelta, signal);
  return openaiChat(p, { model, messages }, onDelta, signal);
}

// Whether her answers stay on this PC: a server on this machine.
function isLocal(id, cfg) {
  if (id === 'ollama') return /^(https?:\/\/)?(127\.0\.0\.1|localhost|0\.0\.0\.0|\[?::1\]?)(:|\/|$)/.test(process.env.OLLAMA_HOST || '127.0.0.1');
  if (id === 'custom') return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/.test(cfg.customUrl || '');
  return Boolean(PROVIDERS[id].local);
}

module.exports = {
  isLocal, checkReady, PROVIDERS, CLAUDE_MODES, VERTEX_MODELS, vertexBaseUrl, vertexHeaders, toVertexPayload,
  models, warm, chat, resetClaude, isChatSession, claudeMemory, restoreClaude,
};

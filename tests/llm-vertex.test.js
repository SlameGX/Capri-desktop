'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Readable } = require('node:stream');

const llm = require('../src/main/llm');
const poseAi = require('../src/main/pose-ai');

function sseResponse(lines) {
  const payload = lines.join('\n') + '\n';
  return {
    ok: true,
    status: 200,
    body: Readable.from([Buffer.from(payload, 'utf8')]),
  };
}

test('Vertex AI is registered in llm.PROVIDERS, setup KEY_PAGES, and renderer setup UI without forcing gemini-2.0', () => {
  assert.ok(llm.PROVIDERS.vertex, 'vertex should be in llm.PROVIDERS');
  assert.equal(llm.PROVIDERS.vertex.label, 'Google Vertex AI');
  assert.equal(llm.PROVIDERS.vertex.kind, 'vertex');
  assert.equal(llm.PROVIDERS.vertex.env, 'VERTEX_API_KEY');
  assert.equal(llm.isLocal('vertex', {}), false);
  assert.ok(llm.VERTEX_MODELS.every((m) => !/^gemini-2\.0/.test(m)), 'VERTEX_MODELS must not force gemini-2.0');

  const mainSetupSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'setup.js'), 'utf8');
  assert.match(mainSetupSrc, /vertex:\s*'https:\/\/console\.cloud\.google\.com\/vertex-ai'/);

  const rendererSetupSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'js', 'setup.js'), 'utf8');
  assert.match(rendererSetupSrc, /KEYED\s*=\s*\[[^\]]*'vertex'/);
  assert.match(rendererSetupSrc, /vertex:\s*'Vertex AI'/);
});

test('vertexBaseUrl and vertexHeaders support Express Mode v1beta1, project/region, API keys, and OAuth tokens', () => {
  assert.equal(
    llm.vertexBaseUrl({}),
    'https://aiplatform.googleapis.com/v1beta1/publishers/google/models',
  );
  assert.equal(
    llm.vertexBaseUrl({ vertexProject: 'my-proj', vertexLocation: 'global' }),
    'https://aiplatform.googleapis.com/v1beta1/projects/my-proj/locations/global/publishers/google/models',
  );
  assert.equal(
    llm.vertexBaseUrl({ vertexProject: 'my-proj', vertexLocation: 'us-central1' }),
    'https://us-central1-aiplatform.googleapis.com/v1beta1/projects/my-proj/locations/us-central1/publishers/google/models',
  );

  assert.deepEqual(llm.vertexHeaders('AQ.Ab8RN6testkey'), {
    'content-type': 'application/json',
    'x-goog-api-key': 'AQ.Ab8RN6testkey',
  });
  assert.deepEqual(llm.vertexHeaders('ya29.oauth-token'), {
    'content-type': 'application/json',
    authorization: 'Bearer ya29.oauth-token',
  });
});

test('toVertexPayload converts system prompts, turns, merged roles, and multimodal images', () => {
  const payload = llm.toVertexPayload([
    { role: 'system', content: 'You are Capri.' },
    { role: 'user', content: 'Hi' },
    { role: 'user', content: 'Look at this' },
    { role: 'assistant', content: 'Looking!' },
    {
      role: 'user',
      content: [
        { type: 'text', text: 'Analyze sprite' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
      ],
    },
  ]);

  assert.deepEqual(payload.systemInstruction, { parts: [{ text: 'You are Capri.' }] });
  assert.equal(payload.contents.length, 3);
  assert.deepEqual(payload.contents[0], {
    role: 'user',
    parts: [{ text: 'Hi' }, { text: 'Look at this' }],
  });
  assert.deepEqual(payload.contents[1], {
    role: 'model',
    parts: [{ text: 'Looking!' }],
  });
  assert.deepEqual(payload.contents[2], {
    role: 'user',
    parts: [
      { text: 'Analyze sprite' },
      { inlineData: { mimeType: 'image/png', data: 'AAAA' } },
    ],
  });
});

test('llm.models("vertex") fetches live catalog via GET and falls back to parallel :countTokens probes without gemini-2.0', async () => {
  const prevVertex = process.env.VERTEX_API_KEY;
  const prevGcloud = process.env.GOOGLE_CLOUD_API_KEY;
  delete process.env.VERTEX_API_KEY;
  delete process.env.GOOGLE_CLOUD_API_KEY;

  const origFetch = global.fetch;
  try {
    await assert.rejects(
      () => llm.models('vertex', { apiKeys: {} }),
      (err) => err.code === 'nokey' && /VERTEX_API_KEY/.test(err.message),
    );

    // 1. Live paginated GET /v1beta1/publishers/google/models follows nextPageToken and sorts newest generation first
    const listPages = [];
    global.fetch = async (url, init) => {
      listPages.push(url);
      assert.equal(init.headers['x-goog-api-key'], 'AQ.catalogkey');
      if (!url.includes('pageToken=')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            publisherModels: [
              { name: 'publishers/google/models/gemini-2.0-flash' },
              { name: 'publishers/google/models/gemini-2.5-flash' },
              { name: 'publishers/google/models/text-embedding-004' },
            ],
            nextPageToken: 'page-2',
          }),
        };
      }
      assert.ok(url.includes('pageToken=page-2'));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          publisherModels: [
            { name: 'publishers/google/models/gemini-3.8-flash' },
            { name: 'publishers/google/models/gemini-4-carbon' },
            { name: 'publishers/google/models/gemini-4-hydrogen' },
          ],
        }),
      };
    };
    const listed = await llm.models('vertex', { apiKeys: { vertex: 'AQ.catalogkey' } });
    assert.equal(listPages.length, 2);
    assert.deepEqual(listed, [
      'gemini-4-hydrogen',
      'gemini-4-carbon',
      'gemini-3.8-flash',
      'gemini-2.5-flash',
      'gemini-2.0-flash',
    ]);

    // 2. When GET returns 403/404 (Express Mode), parallel :countTokens discovers Gemini 4, 3.x & 2.5 models
    const probedUrls = [];
    global.fetch = async (url, init) => {
      probedUrls.push(url);
      if (url.includes('pageSize=')) {
        return { ok: false, status: 403, text: async () => JSON.stringify({ error: { message: 'List not enabled' } }) };
      }
      assert.equal(init.headers['x-goog-api-key'], 'AQ.expresskey');
      if (
        url.includes('gemini-4-neon:countTokens')
        || url.includes('gemini-3.8-flash:countTokens')
        || url.includes('gemini-2.5-flash:countTokens')
      ) {
        return { ok: true, status: 200, json: async () => ({ totalTokens: 2 }) };
      }
      return { ok: false, status: 404, text: async () => JSON.stringify({ error: { message: 'Not found' } }) };
    };

    const available = await llm.models('vertex', { apiKeys: { vertex: 'AQ.expresskey' } });
    assert.deepEqual(available, ['gemini-4-neon', 'gemini-3.8-flash', 'gemini-2.5-flash']);
    assert.ok(probedUrls.every((u) => !u.includes('gemini-2.0')), 'must never probe gemini-2.0');

    // 3. Invalid key surfaces auth error (not 404)
    global.fetch = async (url) => {
      if (url.includes('?pageSize=')) {
        return { ok: false, status: 403, text: async () => JSON.stringify({ error: { message: 'Forbidden' } }) };
      }
      return { ok: false, status: 400, text: async () => JSON.stringify({ error: { message: 'API key not valid' } }) };
    };
    await assert.rejects(
      () => llm.models('vertex', { apiKeys: { vertex: 'bad-key' } }),
      /API key not valid/,
    );
  } finally {
    global.fetch = origFetch;
    if (prevVertex !== undefined) process.env.VERTEX_API_KEY = prevVertex;
    if (prevGcloud !== undefined) process.env.GOOGLE_CLOUD_API_KEY = prevGcloud;
  }
});

test('llm.models("openai") filters non-chat models and prioritizes chat models', async () => {
  const origFetch = global.fetch;
  try {
    global.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          { id: 'text-embedding-3-large' },
          { id: 'whisper-1' },
          { id: 'dall-e-3' },
          { id: 'gpt-4o-mini' },
          { id: 'gpt-4.1' },
          { id: 'o3-mini' },
        ],
      }),
    });
    const list = await llm.models('openai', { apiKeys: { openai: 'sk-test' } });
    assert.deepEqual(list, ['gpt-4.1', 'gpt-4o-mini', 'o3-mini']);
  } finally {
    global.fetch = origFetch;
  }
});

test('llm.chat("vertex") streams SSE response on v1beta1 and skips thought parts', async () => {
  const origFetch = global.fetch;
  try {
    let seenUrl = '';
    let seenHeaders = null;
    let seenBody = null;
    global.fetch = async (url, init) => {
      seenUrl = url;
      seenHeaders = init.headers;
      seenBody = JSON.parse(init.body);
      return sseResponse([
        'data: ' + JSON.stringify({
          candidates: [{ content: { role: 'model', parts: [{ text: 'internal reasoning', thought: true }] } }],
        }),
        'data: ' + JSON.stringify({
          candidates: [{ content: { role: 'model', parts: [{ text: 'Merhaba ' }] } }],
        }),
        'data: ' + JSON.stringify({
          candidates: [{ content: { role: 'model', parts: [{ text: 'choom!' }] } }],
        }),
      ]);
    };

    const chunks = [];
    const out = await llm.chat(
      'vertex',
      { apiKeys: { vertex: 'AQ.streamkey' } },
      {
        model: 'gemini-2.5-flash',
        messages: [
          { role: 'system', content: 'Be Capri.' },
          { role: 'user', content: 'Selam' },
        ],
      },
      (piece) => chunks.push(piece),
      new AbortController().signal,
    );

    assert.equal(
      seenUrl,
      'https://aiplatform.googleapis.com/v1beta1/publishers/google/models/gemini-2.5-flash:streamGenerateContent?alt=sse',
    );
    assert.equal(seenHeaders['x-goog-api-key'], 'AQ.streamkey');
    assert.deepEqual(seenBody.systemInstruction, { parts: [{ text: 'Be Capri.' }] });
    assert.deepEqual(chunks, ['Merhaba ', 'choom!']);
    assert.equal(out, 'Merhaba choom!');
  } finally {
    global.fetch = origFetch;
  }
});

test('pose-ai selects Vertex AI vision provider and parses Vertex generateContent response', async () => {
  const target = await poseAi.pickVisionTarget(
    { provider: 'vertex', chatModel: 'gemini-2.5-pro', apiKeys: { vertex: 'AQ.posekey' } },
    { ollamaModels: async () => null },
  );
  assert.equal(target.id, 'vertex');
  assert.equal(target.model, 'gemini-2.5-pro');
  assert.equal(target.key, 'AQ.posekey');

  let calledUrl = '';
  let calledBody = null;
  const res = await poseAi.detectPoseWithAI(
    { dataUrl: 'data:image/png;base64,iVBORw0KGgo=', angle: 'front' },
    { provider: 'vertex', apiKeys: { vertex: 'AQ.posekey' } },
    {
      ollamaModels: async () => null,
      fetch: async (url, init) => {
        calledUrl = url;
        calledBody = JSON.parse(init.body);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [{
              content: {
                parts: [
                  { text: 'thinking...', thought: true },
                  { text: JSON.stringify({ face: { x: 0.5, y: 0.2 }, neck: { x: 0.5, y: 0.3 } }) },
                ],
              },
            }],
          }),
        };
      },
    },
  );

  assert.equal(res.ok, true);
  assert.equal(res.provider, 'vertex');
  assert.equal(res.model, 'gemini-2.5-flash');
  assert.ok(calledUrl.endsWith('/gemini-2.5-flash:generateContent'));
  assert.equal(calledBody.contents[0].parts[1].inlineData.mimeType, 'image/png');
  assert.equal(res.rig.face.y, 0.2);
});

test('Setup lists fetched models and saves user choice for Vertex AI and all other providers (including pagination/filter)', async () => {
  global.matchMedia = global.matchMedia || (() => ({ matches: true, addEventListener: () => {} }));
  const { Setup } = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'renderer', 'js', 'setup.js')).href);

  const savedConfigs = [];
  const askCalls = [];
  const askTextCalls = [];

  const mockSetup = (providerModels, { pickAction, filterSequence = [] }) => {
    const queue = [...filterSequence];
    return new Setup({
      guide: {
        ask: async (opts) => {
          askCalls.push(opts);
          if (opts.kind === 'done') return 'talk';
          return pickAction(opts);
        },
        askText: async (opts) => {
          askTextCalls.push(opts);
          if (opts.secret) return { text: 'test-api-key-123' };
          return queue.shift() ?? pickAction(opts);
        },
      },
      panel: { say: () => true },
      host: {
        onSetupProgress: () => {},
        useProvider: async ({ provider }) => ({
          ok: true,
          model: providerModels[0],
          models: providerModels,
        }),
        setConfig: async (patch) => { savedConfigs.push(patch); },
        keyPage: () => {},
      },
      brain: {
        lang: 'en',
        t: {
          setup: {
            paste: 'Paste your {name} key here.',
            pasteHow: 'Encrypted.',
            placeholder: 'Your API key…',
            keyTag: 'KEY',
            keyNote: 'Private.',
            where: 'Where?',
            other: 'Other',
            checking: 'Checking…',
            pickModel: 'Which {name} model?',
            pickModelHow: '{count} models available. Pick one:',
            pickModelFilter: 'Filter…',
            pickModelNone: 'No match for {query}.',
            filterBtn: 'Filter',
            showAll: 'Show all',
            later: 'Later',
            ready: 'Ready!',
            readyModel: 'Active model: {model}.',
            readyHow: 'Click to chat.',
            talk: 'Talk',
          },
        },
      },
      capri: { pulse: () => {}, perform: () => {}, hurt: () => {} },
      voice: { play: () => {} },
    });
  };

  // Case 1: Vertex AI (clickable list + custom ID entry support)
  const vertexSetup = mockSetup(['gemini-4-neon', 'gemini-3.8-flash', 'gemini-2.5-flash'], {
    pickAction: (opts) => {
      assert.ok(opts.actions.some((a) => a.id === 'm:gemini-4-neon' && a.raw === true));
      return { action: 'm:gemini-4-neon' };
    },
  });
  const okVertex = await vertexSetup.paste('vertex');
  assert.equal(okVertex, true);
  assert.deepEqual(savedConfigs.at(-1), { chatModel: 'gemini-4-neon' });

  // Case 1b: Custom unlisted model ID typed directly by user
  const customIdSetup = mockSetup(['gemini-2.5-flash'], {
    filterSequence: [
      { text: 'gemini-4.5-ultra' },
      { action: 'm:gemini-4.5-ultra' },
    ],
    pickAction: () => ({ action: '__later' }),
  });
  const okCustomId = await customIdSetup.paste('vertex');
  assert.equal(okCustomId, true);
  assert.deepEqual(savedConfigs.at(-1), { chatModel: 'gemini-4.5-ultra' });

  // Case 2: OpenRouter (> 8 models -> paginated + searchable picker)
  const manyModels = Array.from({ length: 12 }, (_, i) => `org/model-${i + 1}`);
  const orSetup = mockSetup(manyModels, {
    filterSequence: [
      { action: '__next' }, // go to page 2
      { text: 'model-11' }, // filter matches single model -> auto-selects it
    ],
    pickAction: () => ({ action: '__later' }),
  });
  const okOr = await orSetup.paste('openrouter');
  assert.equal(okOr, true);
  assert.deepEqual(savedConfigs.at(-1), { chatModel: 'org/model-11' });
});

test('Panel show/hide API key button toggles password input visibility when chat.secret is true', async () => {
  const panelSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'js', 'panel.js'), 'utf8');
  assert.match(panelSrc, /if\s*\(\s*this\.current\?\.chat\?\.secret\s*\)/);
  assert.match(panelSrc, /this\.chatInput\.type\s*=\s*showing\s*\?\s*'password'\s*:\s*'text'/);
  assert.match(panelSrc, /this\.chatInspect\.textContent\s*=\s*showing\s*\?\s*'👁️'\s*:\s*'🙈'/);

  // Verify live behavior with a minimal DOM stub
  const makeEl = (extra = {}) => {
    const listeners = {};
    const attrs = {};
    return {
      hidden: false,
      disabled: false,
      value: '',
      type: 'text',
      textContent: '',
      title: '',
      style: { setProperty: () => {} },
      dataset: {},
      classList: { toggle: () => {}, add: () => {}, remove: () => {} },
      addEventListener: (ev, fn) => { (listeners[ev] ||= []).push(fn); },
      dispatch: (ev, arg = { stopPropagation: () => {}, preventDefault: () => {} }) => {
        for (const fn of listeners[ev] || []) fn(arg);
      },
      setAttribute: (k, v) => { attrs[k] = v; },
      removeAttribute: (k) => { delete attrs[k]; },
      getAttribute: (k) => attrs[k],
      replaceChildren: () => {},
      focus: () => {},
      get offsetWidth() { return 300; },
      get offsetHeight() { return 120; },
      ...extra,
    };
  };

  const chatInput = makeEl();
  const chatInspect = makeEl();
  const chatSend = makeEl();
  const chatClose = makeEl();
  const chatForm = makeEl();
  const note = makeEl();
  const line = makeEl();
  const elements = {
    '.panel__line': line,
    '.panel__face img': makeEl(),
    '.panel__who': makeEl(),
    '.panel__quote': makeEl(),
    '.panel__progress': makeEl(),
    '.panel__bar': makeEl(),
    '.panel__reply': makeEl(),
    '.panel__report': makeEl(),
    '.panel__actions': makeEl(),
    '.panel__summary': makeEl(),
    '.panel__log': makeEl(),
    '.panel__tag': makeEl(),
    '.panel__state': makeEl(),
    '.panel__minimize': makeEl(),
    '.panel__chat': chatForm,
    '.panel__input': chatInput,
    '.panel__send': chatSend,
    '.panel__close': chatClose,
    '.panel__inspect': chatInspect,
    '.panel__note': note,
  };
  const panelEl = makeEl({ querySelector: (sel) => elements[sel] || makeEl() });
  const tickerEl = makeEl({ querySelector: () => makeEl() });

  global.innerWidth = 1920;
  global.innerHeight = 1080;
  global.requestAnimationFrame = () => {};
  global.matchMedia = () => ({ matches: true, addEventListener: () => {} });
  global.window = { matchMedia: global.matchMedia };

  const { Panel } = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'renderer', 'js', 'panel.js')).href);
  const panel = new Panel({ panel: panelEl, ticker: tickerEl, labels: { state: { info: 'INFO' }, report: { title: 'R' } } });

  panel.current = { chat: { placeholder: 'Key…', send: 'Save', close: 'Later', secret: true } };
  panel.renderChat(panel.current.chat);

  assert.equal(chatInput.type, 'password');
  assert.equal(chatInspect.hidden, false);
  assert.equal(chatInspect.textContent, '👁️');

  chatInspect.dispatch('click');
  assert.equal(chatInput.type, 'text');
  assert.equal(chatInspect.textContent, '🙈');
  assert.equal(chatInspect.getAttribute('aria-pressed'), 'true');

  chatInspect.dispatch('click');
  assert.equal(chatInput.type, 'password');
  assert.equal(chatInspect.textContent, '👁️');
  assert.equal(chatInspect.getAttribute('aria-pressed'), 'false');

  // Non-secret form without onInspect hides the eye button
  panel.current = { chat: { placeholder: 'URL…', send: 'Save', close: 'Later', secret: false } };
  panel.renderChat(panel.current.chat);
  assert.equal(chatInspect.hidden, true);
});

test('Instant Talk-to-me: llm.checkReady validates synchronously, main caches/deduplicates models, and Chat.start guards re-entrancy', async () => {
  const prevVertex = process.env.VERTEX_API_KEY;
  const prevGcloud = process.env.GOOGLE_CLOUD_API_KEY;
  delete process.env.VERTEX_API_KEY;
  delete process.env.GOOGLE_CLOUD_API_KEY;

  try {
    assert.equal(llm.checkReady('vertex', { apiKeys: {} }).ok, false);
    assert.equal(llm.checkReady('vertex', { apiKeys: {} }).code, 'nokey');
    assert.equal(llm.checkReady('vertex', { apiKeys: { vertex: 'AQ.key' } }).ok, true);
    assert.equal(llm.checkReady('custom', { customUrl: '' }).code, 'nourl');
    assert.equal(llm.checkReady('custom', { customUrl: 'http://127.0.0.1:8080/v1' }).ok, true);
    assert.equal(llm.checkReady('ollama', {}).ok, true);
  } finally {
    if (prevVertex !== undefined) process.env.VERTEX_API_KEY = prevVertex;
    if (prevGcloud !== undefined) process.env.GOOGLE_CLOUD_API_KEY = prevGcloud;
  }

  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'main.js'), 'utf8');
  assert.match(mainSrc, /MODELS_CACHE_TTL_MS/);
  assert.match(mainSrc, /refreshModelsInFlight/);
  assert.match(mainSrc, /llm\.checkReady\(provider/);

  global.matchMedia = global.matchMedia || (() => ({ matches: true, addEventListener: () => {} }));
  const { Chat } = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'renderer', 'js', 'chat.js')).href);

  let statusCalls = 0;
  let memoryCalls = 0;
  let resolveStatus;
  const statusPromise = new Promise((r) => { resolveStatus = r; });

  const chat = new Chat({
    capri: { stowed: false, wake: () => {}, perform: () => {}, towardCenter: () => 1 },
    panel: {
      minimized: false,
      chatInput: { focus: () => {}, value: '' },
      say: () => true,
    },
    voice: { play: () => {} },
    host: {
      onDesktopObservation: () => {},
      onChatDelta: () => {},
      chatStatus: () => { statusCalls++; return statusPromise; },
      chatMemory: async () => { memoryCalls++; return []; },
      openApps: async () => [],
      focusOverlay: () => {},
    },
    brain: {
      lang: 'en',
      custom: {},
      t: {
        chat: {
          badge: 'CHAT',
          hello: ['Hi!'],
          again: ['Back!'],
          placeholder: 'Type…',
          send: 'Send',
          close: 'Close',
          noteTag: 'AI',
          note: 'Local',
          noteCloud: 'Cloud',
        },
      },
    },
  });

  // Double-clicking "Talk to me" must only issue one chatStatus/chatMemory pair
  const p1 = chat.start();
  const p2 = chat.start();
  resolveStatus({ ok: true, provider: 'vertex', model: 'gemini-2.5-flash', agent: false, local: false, warmup: false });
  await Promise.all([p1, p2]);

  assert.equal(statusCalls, 1, 'concurrent Talk to me clicks must not duplicate chatStatus IPC calls');
  assert.equal(memoryCalls, 1, 'chatMemory should load in parallel with chatStatus once');
  assert.equal(chat.open, true);
});

'use strict';

// Vision-AI 2D Pose / Joint Detector for Skin Editor Auto-Rigging.
// Uses the user's configured Vision-capable LLM (Ollama vision, Gemini, OpenAI, OpenRouter, LM Studio, etc.)
// to locate normalized [0..1] skeletal joints on a character sprite.

const ollama = require('./ollama');
const llm = require('./llm');
const skins = require('./skins');

const VISION_OLLAMA_RE = /(gemma3|llava|qwen2\.?5?-?vl|qwen3-vl|llama3\.2-vision|minicpm-v|moondream|bakllava|cogvlm|internvl|pixtral)/i;
const VISION_PROVIDERS = ['ollama', 'gemini', 'vertex', 'openai', 'openrouter', 'lmstudio', 'llamacpp', 'custom'];

function buildPosePrompt(angle = 'front') {
  const angleDesc = angle === 'left'
    ? 'left-facing side/3-4 profile'
    : angle === 'right'
      ? 'right-facing side/3-4 profile'
      : 'front-facing';

  return [
    `Analyze this 2D game character sprite (${angleDesc} view).`,
    'Locate its skeletal joint coordinates in normalized image space where (0.0, 0.0) is top-left and (1.0, 1.0) is bottom-right.',
    'Note: shoulderL/elbowL/handL/kneeL/ankleL mean the character\'s screen-LEFT side (smaller x on screen), and shoulderR/elbowR/handR/kneeR/ankleR mean the character\'s screen-RIGHT side (larger x on screen).',
    'Return ONLY valid JSON with this exact schema (numbers between 0.02 and 0.98):',
    '{',
    '  "face": { "x": 0.50, "y": 0.22 },',
    '  "eyeL": { "x": 0.45, "y": 0.21 },',
    '  "eyeR": { "x": 0.55, "y": 0.21 },',
    '  "mouth": { "x": 0.50, "y": 0.26 },',
    '  "neck": { "x": 0.50, "y": 0.31 },',
    '  "shoulderL": { "x": 0.37, "y": 0.37 },',
    '  "elbowL": { "x": 0.28, "y": 0.45 },',
    '  "handL": { "x": 0.20, "y": 0.52 },',
    '  "shoulderR": { "x": 0.63, "y": 0.37 },',
    '  "elbowR": { "x": 0.72, "y": 0.45 },',
    '  "handR": { "x": 0.80, "y": 0.52 },',
    '  "shoulderRadius": 0.10,',
    '  "elbowRadius": 0.09,',
    '  "handRadius": 0.08,',
    '  "hipY": 0.55,',
    '  "legSplitX": 0.50,',
    '  "kneeL": { "x": 0.43, "y": 0.74 },',
    '  "ankleL": { "x": 0.43, "y": 0.90 },',
    '  "kneeR": { "x": 0.57, "y": 0.74 },',
    '  "ankleR": { "x": 0.57, "y": 0.90 }',
    '}',
  ].join('\n');
}

function parsePoseJson(text, angle = 'front') {
  const raw = String(text || '').trim();
  if (!raw) throw new Error('AI boş yanıt döndürdü.');
  const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (!match) throw new Error('AI yanıtından JSON koordinatları okunamadı.');
  const parsed = JSON.parse(match[0]);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Geçersiz AI poz verisi.');
  }
  const rig = skins.normalizeAngleRig(parsed, angle);
  rig.profile = angle === 'front' ? 'front' : 'side';
  return rig;
}

function getProviderKey(id, cfg) {
  const p = llm.PROVIDERS[id];
  if (!p) return '';
  const vertexFallback = id === 'vertex' ? process.env.GOOGLE_CLOUD_API_KEY : '';
  const raw = cfg?.apiKeys?.[id] || (p.env && process.env[p.env]) || vertexFallback || '';
  return typeof raw === 'string' && raw.startsWith('enc:') ? '' : raw;
}

async function pickVisionTarget(cfg = {}, deps = {}) {
  const getOllamaModels = deps.ollamaModels || (() => ollama.models().catch(() => null));
  const active = cfg.provider || 'ollama';

  const order = [
    ...(VISION_PROVIDERS.includes(active) ? [active] : []),
    ...VISION_PROVIDERS.filter((p) => p !== active),
  ];

  for (const id of order) {
    if (id === 'ollama') {
      const models = await getOllamaModels();
      if (Array.isArray(models) && models.length > 0) {
        const visionModel = models.find((m) => VISION_OLLAMA_RE.test(m))
          || (active === 'ollama' && cfg.chatModel && models.includes(cfg.chatModel) ? cfg.chatModel : null);
        if (visionModel) {
          return { id: 'ollama', model: visionModel };
        }
      }
      continue;
    }

    const p = llm.PROVIDERS[id];
    if (!p) continue;
    if (id === 'custom') {
      const url = (cfg.customUrl || '').trim();
      if (!url) continue;
      return { id, url: url.replace(/\/+$/, ''), key: getProviderKey(id, cfg), model: cfg.chatModel || 'gpt-4o-mini' };
    }
    if (p.local) {
      // Only try local OpenAI-compatible servers if the user explicitly picked them
      if (active === id && p.url) {
        return { id, url: p.url, key: getProviderKey(id, cfg), model: cfg.chatModel || 'default' };
      }
      continue;
    }
    const key = getProviderKey(id, cfg);
    if (!key) continue;

    let model = (active === id && cfg.chatModel) ? cfg.chatModel : '';
    if (!model) {
      if (id === 'gemini' || id === 'vertex') model = 'gemini-2.5-flash';
      else if (id === 'openai') model = 'gpt-4o-mini';
      else if (id === 'openrouter') model = 'google/gemini-2.5-flash';
    }
    const url = id === 'vertex' ? llm.vertexBaseUrl(cfg) : p.url;
    return { id, url, key, model };
  }

  return null;
}

async function detectPoseWithAI({ dataUrl, angle = 'front' } = {}, cfg = {}, deps = {}) {
  if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
    return { ok: false, error: 'Geçerli bir karakter görseli gerekli.' };
  }

  const target = await pickVisionTarget(cfg, deps);
  if (!target) {
    return {
      ok: false,
      needsProvider: true,
      error: 'AI Pose Tespiti için görsel destekli bir AI sağlayıcısı (Ollama gemma3/llava, Gemini veya OpenAI API anahtarı) bulunamadı. Şimdilik "Silüet ile Otomatik Rig" veya manuel pinleri kullanabilirsin.',
    };
  }

  const prompt = buildPosePrompt(angle);
  const fetchFn = deps.fetch || fetch;
  const timeoutSignal = AbortSignal.timeout(25000);

  try {
    let text = '';
    if (target.id === 'ollama') {
      const base64 = dataUrl.replace(/^data:image\/[a-z0-9+.-]+;base64,/i, '');
      const res = await fetchFn(`${ollama.base()}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: target.model,
          stream: false,
          format: 'json',
          messages: [{ role: 'user', content: prompt, images: [base64] }],
          options: { temperature: 0.1, num_predict: 420 },
        }),
        signal: timeoutSignal,
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(body.slice(0, 180) || `Ollama HTTP ${res.status}`);
      }
      const data = await res.json();
      text = data?.message?.content || '';
    } else if (target.id === 'vertex') {
      const m = /^data:(image\/[a-z0-9+.-]+);base64,(.+)$/i.exec(dataUrl);
      if (!m) throw new Error('Geçersiz görsel formatı.');
      const res = await fetchFn(`${target.url}/${encodeURIComponent(target.model)}:generateContent`, {
        method: 'POST',
        headers: llm.vertexHeaders(target.key),
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                { text: prompt },
                { inlineData: { mimeType: m[1], data: m[2] } },
              ],
            },
          ],
          generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
        }),
        signal: timeoutSignal,
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(body.slice(0, 180) || `vertex HTTP ${res.status}`);
      }
      const data = await res.json();
      const parts = data?.candidates?.[0]?.content?.parts || [];
      text = parts.filter((part) => !part.thought && part.text).map((part) => part.text).join('');
    } else {
      const headers = {
        'content-type': 'application/json',
        ...(target.key ? { authorization: `Bearer ${target.key}` } : {}),
      };
      const res = await fetchFn(`${target.url}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: target.model,
          temperature: 0.1,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: dataUrl } },
              ],
            },
          ],
        }),
        signal: timeoutSignal,
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(body.slice(0, 180) || `${target.id} HTTP ${res.status}`);
      }
      const data = await res.json();
      text = data?.choices?.[0]?.message?.content || '';
    }

    const rig = parsePoseJson(text, angle);
    return { ok: true, rig, provider: target.id, model: target.model };
  } catch (err) {
    return {
      ok: false,
      provider: target.id,
      model: target.model,
      error: `AI Pose Tespiti başarısız (${target.id}/${target.model}): ${err.message}`,
    };
  }
}

module.exports = {
  buildPosePrompt,
  parsePoseJson,
  pickVisionTarget,
  detectPoseWithAI,
};

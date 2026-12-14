// Setting up who she talks with, with buttons, so nobody has to open a terminal: on this PC
// (Ollama installed, woken up and a model fetched for you, with how far along it is), online with
// no account (Pollinations), or with a key you paste in her panel. And Claude Code or Codex for
// free, run through Ollama. Each step is a panel of her guide (guide.js).

import { fmt } from './util.js';

// the services that take a key, in the order she offers them (the first two have a free tier)
const KEYED = ['groq', 'gemini', 'vertex', 'openrouter', 'openai', 'mistral', 'deepseek'];
const NAMES = {
  ollama: 'Ollama',
  pollinations: 'Pollinations',
  custom: 'Custom',
  groq: 'Groq',
  gemini: 'Gemini',
  vertex: 'Vertex AI',
  openrouter: 'OpenRouter',
  openai: 'OpenAI',
  mistral: 'Mistral',
  deepseek: 'DeepSeek',
};
const MODEL_PAGE_SIZE = 8;
const ROOMY = 12 * 2 ** 30; // enough memory for the bigger model

export class Setup {
  constructor({ guide, panel, host, brain, capri, voice }) {
    this.guide = guide;
    this.panel = panel;
    this.host = host;
    this.brain = brain;
    this.capri = capri;
    this.voice = voice;
    this.onReady = null; // () => void: she can talk now, and you said you want to (app.js opens her chat)
    this.pulling = false;
    host.onSetupProgress((p) => this.progress(p));
  }

  get t() {
    return this.brain.t.setup;
  }

  // Her chat can't answer yet (status: what chat:status said), or "Set it up with her" in her menu.
  async chat(status = null) {
    let ready = false;
    await this.guide.scene(async () => {
      ready = await this.choose(status);
    });
    if (ready) this.onReady?.();
  }

  // "API key or address" in her menu: for the service she's on, else which one.
  async key() {
    let ready = false;
    await this.guide.scene(async () => {
      const { provider } = await this.host.getConfig();
      if (KEYED.includes(provider)) ready = await this.paste(provider);
      else if (provider === 'custom') ready = await this.address();
      else ready = await this.pickKeyed();
    });
    if (ready) this.onReady?.();
  }

  // A bigger model than the tiny one her chat is on: picked, fetched, and her chat back on it.
  async better() {
    let ready = false;
    await this.guide.scene(async () => {
      if (!(await this.ollamaUp())) return;
      const name = await this.pickModel(this.t.bigger);
      if (!name) return;
      const res = await this.pull(name);
      if (res.ok) ready = await this.done();
      else if (res.error !== 'stopped') await this.fail(this.t.pullFailed, res.error);
    });
    if (ready) this.onReady?.();
  }

  // Claude Code or Codex for free (the one she watches), run through Ollama in a window of its own.
  async free() {
    await this.guide.scene(() => this.freeNow());
  }

  // ---------- steps ----------

  // Who answers her: why she can't talk yet if she knows, then the choice. True once she can talk.
  async choose(status) {
    const t = this.t;
    let why = '';
    if (status && !status.ok) {
      if (status.code === 'nokey') return this.paste(status.provider);
      if (status.code === 'nourl') return this.address();
      if (!status.provider || status.provider === 'ollama') {
        const state = await this.host.ollamaState();
        why = !state.installed ? t.why.noOllama : !state.running ? t.why.asleep : t.why.noModel;
      } else {
        why = `${t.failed} ${status.error}`;
      }
    }
    this.capri.perform('curious', this.capri.towardCenter());
    const id = await this.guide.ask({
      face: 'smug',
      line: t.who,
      quote: [why, t.whoHow].filter(Boolean).join('\n'),
      actions: [
        { id: 'local', label: t.local, primary: true },
        { id: 'online', label: t.online },
        { id: 'key', label: t.key },
        { id: 'later', label: t.later },
      ],
    });
    if (id === 'local') return this.ollama();
    if (id === 'online') return this.use('pollinations');
    if (id === 'key') return this.pickKeyed();
    return false;
  }

  // Ollama as far as it needs to go: installed, awake, with a model.
  async ollama() {
    if (!(await this.ollamaUp())) return false;
    const state = await this.host.ollamaState();
    if (state.models?.length) {
      const res = await this.host.useProvider({ provider: 'ollama' });
      if (!res.ok) return this.fail(this.t.failed, res.error);
      return this.finishProvider('ollama', res);
    }
    const name = await this.pickModel();
    if (!name) return false;
    const res = await this.pull(name);
    if (res.ok) return this.done(res.model);
    return res.error === 'stopped' ? false : this.fail(this.t.pullFailed, res.error);
  }

  // Ollama installed (with winget, on your click) and awake. True once it answers.
  async ollamaUp() {
    const t = this.t;
    let state = await this.host.ollamaState();
    if (state.running) return true;
    if (!state.installed) {
      if (!state.winget) {
        const id = await this.guide.ask({
          face: 'aside', line: t.noWinget, quote: t.noWingetHow,
          actions: [{ id: 'site', label: t.site, primary: true }, { id: 'later', label: t.later }],
        });
        if (id === 'site') this.host.openOllama();
        return false;
      }
      const id = await this.guide.ask({
        face: 'look', line: t.install, quote: t.installHow,
        actions: [{ id: 'install', label: t.installBtn, primary: true }, { id: 'site', label: t.site }, { id: 'later', label: t.later }],
      });
      if (id === 'site') this.host.openOllama();
      if (id !== 'install') return false;
      this.working(t.installing, t.installingHow);
      const res = await this.host.installOllama();
      state = await this.host.ollamaState();
      if (!state.installed) return this.fail(t.installFailed, res.error || '');
      if (state.running) return true;
    }
    this.working(t.waking, t.wakingHow);
    const res = await this.host.startOllama();
    return res.ok ? true : this.fail(t.wakeFailed, t.wakeFailedHow);
  }

  // Which model to fetch: the better one first when the PC has room for it.
  async pickModel(line = this.t.model) {
    const t = this.t;
    const info = await this.host.setupInfo();
    const models = info.ram >= ROOMY ? info.models : [...info.models].reverse();
    const id = await this.guide.ask({
      face: 'look',
      line,
      quote: t.modelHow,
      actions: [
        ...models.map((m, i) => ({ id: m.name, label: `${m.name} · ${this.size(m.bytes)}`, primary: i === 0 })),
        { id: 'later', label: t.later },
      ],
    });
    return models.some((m) => m.name === id) ? id : null;
  }

  // Fetching it: a bar that fills, how much is done, and a button to stop.
  async pull(name) {
    const t = this.t;
    this.pulling = true;
    this.panel.say({
      kind: 'work', face: 'calm', guide: true, hold: null, token: Symbol('setup'),
      line: fmt(t.pulling, { model: name }), quote: t.pullStart, progress: 0,
      actions: [{ id: 'cancel', label: t.cancel }],
      onAction: () => this.host.cancelSetup(),
    });
    try {
      return await this.host.pullModel(name);
    } finally {
      this.pulling = false;
    }
  }

  progress(p) {
    if (p.kind !== 'pull' || !this.pulling || !p.total || this.panel.current?.kind !== 'work') return;
    const k = p.completed / p.total;
    this.panel.setProgress(k);
    this.panel.setQuote(fmt(this.t.progress, { done: this.size(p.completed), total: this.size(p.total), percent: Math.floor(k * 100) }));
  }

  // A service with no key needed (Pollinations): tried, then model chosen.
  async use(provider) {
    this.working(this.t.checking);
    const res = await this.host.useProvider({ provider });
    if (!res.ok) return this.fail(this.t.failed, res.error);
    return this.finishProvider(provider, res);
  }

  async pickKeyed() {
    const t = this.t;
    const id = await this.guide.ask({
      face: 'smug',
      line: t.which,
      quote: t.whichHow,
      actions: [...KEYED.map((p, i) => ({ id: p, label: NAMES[p], primary: i === 0 })), { id: 'back', label: t.back }],
    });
    if (id === 'back') return this.choose(null);
    return KEYED.includes(id) ? this.paste(id) : false;
  }

  // Her panel with a line to paste the key into (hidden as you type), and the page to get one.
  async paste(provider, error = '') {
    const t = this.t;
    const got = await this.guide.askText({
      face: error ? 'wide' : 'look',
      line: fmt(t.paste, { name: NAMES[provider] || provider }),
      quote: error ? `${t.keyBad} ${error}` : t.pasteHow,
      secret: true,
      placeholder: t.placeholder,
      tag: t.keyTag,
      note: t.keyNote,
      actions: [{ id: 'page', label: t.where }, { id: 'other', label: t.other }],
      onAction: (id) => id === 'page' && (this.host.keyPage(provider), true),
    });
    if (got?.action === 'other') return this.choose(null);
    if (!got?.text) return false;
    this.working(t.checking);
    const res = await this.host.useProvider({ provider, key: got.text });
    if (!res.ok) return this.paste(provider, res.error);
    return this.finishProvider(provider, res);
  }

  // The address of an OpenAI-compatible server of your own (LM Studio, llama.cpp…).
  async address(error = '') {
    const t = this.t;
    const got = await this.guide.askText({
      face: error ? 'wide' : 'look',
      line: t.address,
      quote: error ? `${t.failed} ${error}` : t.addressHow,
      placeholder: 'http://127.0.0.1:1234/v1',
      tag: 'URL',
      note: t.addressNote,
      actions: [{ id: 'other', label: t.other }],
    });
    if (got?.action === 'other') return this.choose(null);
    if (!got?.text) return false;
    const url = got.text.trim();

    const keyGot = await this.guide.askText({
      face: 'look',
      line: t.customKey,
      quote: t.customKeyHow,
      placeholder: t.placeholder,
      secret: true,
      tag: t.keyTag,
      note: t.customKeyNote,
      actions: [{ id: 'skip', label: t.later }, { id: 'other', label: t.other }],
    });
    if (keyGot?.action === 'other') return this.choose(null);
    const key = (keyGot?.text || '').trim();

    this.working(t.checking);
    const res = await this.host.useProvider({ provider: 'custom', url, key });
    if (!res.ok) return this.address(res.error);
    return this.finishProvider('custom', res);
  }

  // After connecting any provider, list its fetched models and let the user pick which one to use.
  async finishProvider(provider, res) {
    const list = Array.isArray(res?.models) ? res.models : (res?.model ? [res.model] : []);
    if (!list.length) return this.done(res?.model);
    const chosen = await this.chooseProviderModel(provider, list, res?.model || list[0]);
    if (!chosen) return false;
    await this.host.setConfig({ chatModel: chosen });
    return this.done(chosen);
  }

  // Interactive model picker for any provider (Vertex AI, Gemini, OpenAI, Groq, OpenRouter, Mistral, DeepSeek, Custom…).
  // Paginates, supports search filtering, and allows entering a custom model ID directly.
  async chooseProviderModel(provider, models, preferred = models[0]) {
    const t = this.t;
    const name = NAMES[provider] || provider;
    const labelOf = (m) => String(m).replace(/^models\//, '');
    let query = '';
    let page = 0;

    for (;;) {
      const q = query.trim().toLowerCase();
      const filtered = q
        ? models.filter((m) => m.toLowerCase().includes(q) || labelOf(m).toLowerCase().includes(q))
        : models;
      const totalPages = Math.max(1, Math.ceil(filtered.length / MODEL_PAGE_SIZE));
      page = Math.max(0, Math.min(page, totalPages - 1));
      const slice = filtered.slice(page * MODEL_PAGE_SIZE, (page + 1) * MODEL_PAGE_SIZE);

      const actions = slice.map((m, i) => ({
        id: `m:${m}`,
        label: labelOf(m),
        primary: m === preferred || (!slice.includes(preferred) && page === 0 && i === 0),
        raw: true,
      }));
      if (q && !filtered.length) {
        actions.push({ id: `m:${query.trim()}`, label: fmt(t.useModel || 'Use: {model}', { model: query.trim() }), primary: true, raw: true });
      }
      if (totalPages > 1) {
        if (page > 0) actions.push({ id: '__prev', label: `← ${page}/${totalPages}` });
        if (page < totalPages - 1) actions.push({ id: '__next', label: `${page + 2}/${totalPages} →` });
      }
      if (q) actions.push({ id: '__clear', label: t.showAll || 'Show all' });
      actions.push({ id: '__later', label: t.later });

      const line = fmt(t.pickModel || 'Which {name} model?', { name });
      const quote = filtered.length
        ? fmt(t.pickModelHow || '{count} models available. Pick one:', { count: filtered.length })
        : fmt(t.pickModelNone || 'No model matches “{query}”.', { query });

      const got = await this.guide.askText({
        face: 'look',
        line,
        quote,
        placeholder: t.pickModelFilter || 'Filter models or type a model ID…',
        send: t.filterBtn || 'Filter',
        actions,
      });
      if (!got) return null;
      if (got.action) {
        if (got.action === '__later') return null;
        if (got.action === '__prev') { page--; continue; }
        if (got.action === '__next') { page++; continue; }
        if (got.action === '__clear') { query = ''; page = 0; continue; }
        if (got.action.startsWith('m:')) return got.action.slice(2);
        return null;
      }
      const typed = String(got.text || '').trim();
      const exact = models.find((m) => m.toLowerCase() === typed.toLowerCase() || labelOf(m).toLowerCase() === typed.toLowerCase());
      if (exact) return exact;
      const matches = models.filter((m) => m.toLowerCase().includes(typed.toLowerCase()) || labelOf(m).toLowerCase().includes(typed.toLowerCase()));
      if (matches.length === 1) return matches[0];
      query = typed;
      page = 0;
    }
  }

  // Claude Code or Codex through Ollama: her hooks in first (so she sees it), Ollama up, then its window.
  async freeNow() {
    const t = this.t;
    const integration = this.brain.assistant === 'codex' ? 'codex' : 'claude';
    const name = integration === 'codex' ? 'Codex' : 'Claude Code';
    const id = await this.guide.ask({
      face: 'smug', line: fmt(t.freeLine, { name }), quote: fmt(t.freeHow, { name }),
      actions: [{ id: 'go', label: t.freeBtn, primary: true }, { id: 'later', label: t.later }],
    });
    if (id !== 'go') return false;
    const hooks = await this.host.hooksStatus();
    if (!hooks.installed) {
      const res = await this.host.installHooks();
      if (!res.ok) return this.fail(t.failed, res.error);
    }
    if (!(await this.ollamaUp())) return false;
    const res = await this.host.launchThroughOllama(integration);
    if (!res.ok) return this.fail(t.failed, '');
    this.voice.play('hello');
    this.capri.perform('hop');
    await this.guide.ask({ kind: 'done', face: 'look', line: t.freeOpened, quote: fmt(t.freeOpenedHow, { name }), actions: [{ id: 'ok', label: t.ok, primary: true }] });
    return true;
  }

  // ---------- panels ----------

  // While something runs: what she's doing, no buttons (the scene's end, or the next panel, takes it away).
  working(line, quote = '') {
    this.capri.pulse();
    this.panel.say({ kind: 'work', face: 'calm', line, quote, guide: true, hold: null, token: Symbol('setup') });
  }

  // She can talk: true if you want to now (her chat opens).
  async done(model = '') {
    this.voice.play('hello');
    this.capri.perform('hop');
    const cleanModel = model ? String(model).replace(/^models\//, '') : '';
    const quote = [
      cleanModel && this.t.readyModel ? fmt(this.t.readyModel, { model: cleanModel }) : '',
      this.t.readyHow,
    ].filter(Boolean).join('\n');
    const id = await this.guide.ask({
      kind: 'done', face: 'laugh', line: this.t.ready, quote,
      actions: [{ id: 'talk', label: this.t.talk, primary: true }, { id: 'later', label: this.t.later }],
    });
    return id === 'talk';
  }

  async fail(line, quote) {
    this.capri.hurt();
    await this.guide.ask({ kind: 'error', face: 'wide', line, quote, actions: [{ id: 'ok', label: this.t.ok, primary: true }] });
    return false;
  }

  size(bytes) {
    const gb = bytes >= 1e9;
    const n = new Intl.NumberFormat(this.brain.lang, { maximumFractionDigits: gb ? 1 : 0 }).format(gb ? bytes / 1e9 : bytes / 1e6);
    return `${n} ${gb ? this.t.gb : this.t.mb}`;
  }

  async telegram() {
    await this.guide.scene(async () => {
      const cfg = await this.host.getConfig();
      const currentToken = cfg.telegram?.token || '';
      const got = await this.guide.askText({
        face: 'look',
        line: 'Telegram Bot Token',
        quote: '@BotFather üzerinden aldığın bot tokenini gir:\n(Örn: 123456789:ABCdef...)',
        placeholder: currentToken ? 'Token kayıtlı (değiştirmek için yaz)' : '123456789:ABC...',
        tag: 'TOKEN',
        note: 'Sadece senin telefonunla bağlanmak için kullanılır. Asla public olmaz.',
        actions: [
          { id: 'botfather', label: '@BotFather Aç' },
          { id: 'cancel', label: 'Vazgeç' },
        ],
        onAction: (id) => id === 'botfather' && (this.host.openSite('https://t.me/BotFather'), true),
      });

      if (!got?.text && !currentToken) return;
      const token = got?.text ? got.text.trim() : currentToken;
      await this.host.setConfig({ telegram: { ...(cfg.telegram || {}), token, enabled: true } });

      if (!cfg.telegram?.allowedUserId) {
        const pin = await this.host.telegramPair();
        await this.telegramPin(pin);
      } else {
        this.capri.perform('hop');
        await this.guide.ask({
          face: 'smug',
          line: 'Telegram Botu Aktif',
          quote: `Bot zaten hesabınla eşleştirilmiş (Kullanıcı ID: ${cfg.telegram.allowedUserId}).\nTelefondan botuna mesaj atabilirsin!`,
          actions: [{ id: 'ok', label: 'Harika', primary: true }],
        });
      }
    });
  }

  async telegramPin(pin) {
    this.capri.perform('curious', this.capri.towardCenter());
    await this.guide.ask({
      face: 'look',
      line: 'Telefonunu Eşleştir',
      quote: `Telegram'da botunu aç ve şu mesajı gönder:\n\n👉 /pair ${pin}\n\n(veya /start ${pin})\n\nKod 10 dakika geçerlidir. Kod girilince sadece senin hesabın yetkilendirilecek.`,
      actions: [{ id: 'ok', label: 'Anladım', primary: true }],
    });
  }
}


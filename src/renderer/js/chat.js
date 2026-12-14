// Talking to her: you type in her panel, and a model (setup.js picks which) answers as her, in
// writing. The replies are AI-generated, and the panel says so on every chat.
// She can do a few things on your PC when you ask (Windows): open an app or a game, play music or
// control what's playing, open a website, close an app. She spots what you want in what you wrote,
// or the model asks for it with a tag in its answer. Music right away; an app you named yourself
// right away; anything only the model asked for, a website, and closing an app behind a button.

import { pick, fmt } from './util.js';
import { ASSISTANT_NAMES } from './lines.js';
import {
  buildSpatialToolsPrompt,
  parseSpatialToolCalls,
  executeSpatialToolCall,
  isSpatialActionAsk,
  stripToolMarkup,
  OS_ACTION_TOOL_NAMES,
} from './ai-tools.js';
import { TaskSession, isMultiStepGoal } from './task-session.js';

const REMEMBER = 20; // messages she has in mind when answering
const KEEP = 60;     // messages she remembers across restarts (memory.json)
// her language, where small models need it: how she says "we" (else it's in English), and the last line
// of her prompt, in that language (they drift into the English of everything above it)
const IN_LANGUAGE = {
  fr: { we: '"on" or "nous" in French', last: 'Écris tout en français, sauf si l’utilisateur t’écrit dans une autre langue : alors dans la sienne. Seuls les mots d’argot de Night City restent en anglais, jamais une phrase entière.' },
  en: { we: '', last: 'Write everything in English, unless the user writes to you in another language: then in theirs.' },
  tr: { we: '"biz" in Turkish', last: 'Kullanıcı başka bir dilde yazmadıkça her şeyi doğal Türkçe yaz. Sadece Night City argo kelimeleri (choom, preem, nova, gonk, flatline) olduğu gibi kalabilir.' },
  es: { we: '"nosotros" in Spanish', last: 'Escribe todo en español, salvo si el usuario te escribe en otro idioma: entonces en el suyo. Solo las palabras de jerga de Night City se quedan en inglés, nunca una frase entera.' },
  pt: { we: '"a gente" or "nós" in Portuguese', last: 'Escreva tudo em português do Brasil, a não ser que o usuário te escreva em outra língua: aí, na dele. Só as gírias de Night City ficam em inglês, nunca uma frase inteira.' },
  ru: { we: '"мы" in Russian', last: 'Пиши всё по-русски, если только пользователь не пишет тебе на другом языке: тогда на его языке. По-английски остаются только словечки Найт-Сити, никогда не целые фразы.' },
};
const STAY_MS = 10 * 60 * 1000; // no wandering off mid-conversation
const LOADING_AFTER_MS = 5000;
const CLOSE_TAG = /\[\[\s*close\s*:?\s*([^\]]*)\]\]/i; // [[close: AM Music]] at the end of her answer
// "close", "shut down", "kapat", "ferme", "quitte", "cierra", "fecha", "закрой"... in any of her languages
const CLOSE_ASK = /\b(close|shut|quit|kill|exit)\b|kapat|sonland[ıi]r|ferm|quitt|coupe|arr[êe]t|cierr|cerra|fech|закр|выключ/i;
// her other tags: [[open: Spotify]], [[music: Bad Bunny]], [[media: next]], [[site: youtube.com]], [[inspect]]
const TAG = /\[\[\s*(open|music|media|site|inspect)\s*:?\s*([^\]]*)\]\]/i;
const SCREEN_INSPECT_ASK = /ekran|masa[uü]st[uü]|screen|desktop|pencere|window|fen[êe]tre|pantalla|tela|экран|youtube|video|sekme|sayfa|altba[sş]l[ıi]k|ba[sş]l[ıi]k|readme|dosya|kod|file|code|i[çc]erik/i;
const INSPECT_VERB = /bak|g[öo]r|oku|incele|analiz|a[çc][ıi]kla|neler var|ne var|ne g[öo]r[üu]yorsun|hangi|neler a[çc][ıi]k|tamam|hepsi|b[üu]t[üu]n|full|all|oyun|uygulama|ba[sş]l[ıi]k|listele|ne yaz[ıi]yor|yaz[ıi]yor|yaz|s[öo]yle|tek tek|anlat|ver|look|see|check|read|inspect|what|show|view|explain|list|tell|regarde|mira|olha|посмотри/i;
export const isInspectAsk = (text) => (SCREEN_INSPECT_ASK.test(text) && INSPECT_VERB.test(text)) || /ekran[ıi]ma bak|ne g[öo]r[üu]yorsun|ekran[ıi]n tamam[ıi]|tam ekran|masa[uü]st[uü]mde|look at (my )?screen|what's on (my )?screen|videolar[ıi]n|ba[sş]l[ıi]klar[ıi]|altba[sş]l[ıi]k|ne yaz[ıi]yor|readme|dosya(n[ıi]n)? i[çc]eri[ğg]i/i.test(text);
// "open", "launch", "aç", "gir", "başlat", "ouvre", "abre", "открой"... in any of her languages
const OPEN_ASK = /\b(open|launch|start|run)\b|(?:^|[\s,.!?])(a[çc](?:ar|sana|abilir|al[ıi]m)?|ba[sş]lat|çal[ıi][sş]t[ıi]r|gir(?:er|sene|ebilir)?)(?:[\s,.!?]|$)|ouvr|lance|démarre|abre|abrir|inicia|ejecuta|executa|открой|запусти/iu;
// Text confirmation replies when a confirmation bubble is currently waiting
const CONFIRM_YES_RE = /^\s*(?:evet|onay|onayla|onayl[ıi]yorum|tamam|olur|devam|uygula|yap|yes|yeah|yep|ok|okay|approve|confirm|oui|si|sí|sim|да)\s*[!.?]*\s*$/iu;
const CONFIRM_SESSION_RE = /^\s*(?:hepsini\s+onayla|t[üu]m\s+oturumu\s+onayla|oturumu\s+onayla|hepsi\s+tamam|approve\s+all|approve\s+session)\s*[!.?]*\s*$/iu;
const CONFIRM_NO_RE = /^\s*(?:hay[ıi]r|iptal|vazge[çc]|yapma|dur|no|nope|cancel|reject|abort|non|não|нет)\s*[!.?]*\s*$/iu;
// what to do with the music playing, said plainly (only when it's about music, or said in a few words)
const MEDIA_ASK = [
  ['pause', /\b(pause|pausa|pausar)\b|duraklat|müziği durdur|stop (the )?music|arrête la musique|пауз/i],
  ['next', /\b(next|skip|suivante?|siguiente|próxima|proxima)\b|sonraki|passe (à )?la suivante|salta|pula|следующ/i],
  ['previous', /\b(previous|précédente?|anterior)\b|önceki|предыдущ/i],
  ['play', /\b(resume|reprends|reanuda|retoma)\b|devam et|relance la musique|remets la musique|продолж/i],
  ['volup', /\b(louder|plus fort)\b|sesi a[çc]|sesi yükselt|monte le son|turn (it )?up|sube el volumen|aumenta o volume|громче/i],
  ['voldown', /\b(quieter|moins fort)\b|sesi k[ıi]s|sesi azalt|baisse le son|turn (it )?down|baja el volumen|abaixa o volume|тише/i],
  ['mute', /\bmute\b|sessize al|sesi kapat|coupe le son|silencia|sem som|выключи звук/i],
];
const MUSIC_WORD = /musi|m[üu]zik|[şs]ark[ıi]|chanson|song|track|titre|morceau|spotify|canci|faixa|песн|музык|трек/i;
// "put X on Spotify", "mets X sur Spotify", "Spotify'da X çal"...
const SPOTIFY_ASK = /(?:play|put on|put|mets|joue|lance|écoute|pon|toca|reproduce|coloca|toque|включи|поставь)\s+(?:moi\s+|me\s+)?(.+?)\s+(?:on|sur|en|no|na|в)\s+spotify|spotify(?:'da|da|\s+üzerinde)?\s+(.+?)\s+(?:çal|a[çc]|oynat)/i;
const MEDIA_ACTIONS = new Set(MEDIA_ASK.map(([action]) => action));
// what her tag needs to find in your message before it does anything: a small model tags answers about
// anything ("[[music: synthwave]]" under a film tip), and music and the media keys act right away
const LISTEN = /[ée]cout|listen|escuch|dinle|çal|\bouv(ir|e)\b|слуша|playlist|album|\b(play|joue|mets|pon|toca|coloca)\b|включи|поставь/i;
const SOUND = /\b(sound|volume|volumen)\b|ses|\b(le|du|au) son\b|\bo som\b|звук|громк/i; // not "son": "his" in French
const PLAY = /\bjou(er|e)\b|\bplay\b|oyna|jugar|juega|jogar|joga|играть|поигра/i;
const SITE = /\b(site|web|page|lien|link|url|enlace|p[aá]gina)|sayfa|сайт|ссылк|\.(com|fr|org|net|io|gg|tv|be|ch|ca|es|br|pt|ru|tr)\b/i;
const SEARCH_ASK = /ara[şs]t[ıi]r|ara[şs]t[ıi]rma|arama\s+yap|(?:^|[\s,.!?])(ara(?:sana|t|yal[ıi]m)?|bul(?:sana|ur)?|bak(?:sana|ar)?|search|look\s*up|find|googlela(?:sana)?)(?:[\s,.!?]|$)/iu;
const KNOWN_SITE_WORD = /\b(google|youtube|wikipedia|vikipedi|github|reddit|twitch|netflix|twitter|instagram|tiktok|chatgpt|gmail|discord|soundcloud|deezer|bing|duckduckgo)\w*/i;
// "appelle-moi Max", "call me Max", "llámame Max", "me chama de Max", "зови меня Макс"
const NAME_ASK = /(?:appelle[- ]moi|call me|my name is|je m['’]appelle|ll[aá]mame|me llamo|me cham[ae] de|meu nome [eé]|зови меня|меня зовут)\s+([\p{L}\p{N}'’-]{1,24})/iu;
// "souviens-toi que…", "remember that…", "recuerda que…", "lembra que…", "запомни, что…" (said first thing)
const MEMO_ASK = /^\s*(?:capri,?\s+|stp,?\s+|please,?\s+)?(?:souviens[- ]toi(?: que| de)?|n['’]oublie pas(?: que| de)?|remember(?: that)?|recuerda(?: que)?|lembr[ae](?:-se)?(?: que| de)?|запомни,?(?: что)?)\s+(.{3,200})/iu;
const MEMORIES_MAX = 30;
// sites asked for by name ("open youtube") when no app on the PC goes by it: the address is hers, not
// the model's, so it opens right away like an app you named
const SITES = {
  youtube: 'https://www.youtube.com', google: 'https://www.google.com', gmail: 'https://mail.google.com',
  twitch: 'https://www.twitch.tv', netflix: 'https://www.netflix.com', reddit: 'https://www.reddit.com',
  twitter: 'https://x.com', instagram: 'https://www.instagram.com', tiktok: 'https://www.tiktok.com',
  facebook: 'https://www.facebook.com', github: 'https://github.com', chatgpt: 'https://chatgpt.com',
  wikipedia: 'https://www.wikipedia.org', linkedin: 'https://www.linkedin.com', pinterest: 'https://www.pinterest.com',
  crunchyroll: 'https://www.crunchyroll.com', outlook: 'https://outlook.live.com', whatsapp: 'https://web.whatsapp.com',
  discord: 'https://discord.com/app', soundcloud: 'https://soundcloud.com', deezer: 'https://www.deezer.com',
  steam: 'https://store.steampowered.com',
};
// a browser named with a site ("open youtube on chrome"): the site, in the browser you use
const BROWSER = /chrome|edge|firefox|opera|brave|vivaldi|duckduckgo|browser/i;
// local models this small mostly talk nonsense ("llama3.2:1b", "qwen2.5:0.5b"…)
const TINY = /[:-](0\.5b|1b|1\.5b|135m|270m|360m)\b/i;

export class Chat {
  constructor({ capri, panel, voice, host, brain }) {
    this.capri = capri;
    this.panel = panel;
    this.voice = voice;
    this.host = host;
    this.brain = brain;
    this.history = []; // your chats with her, [{ role, content }], kept by main.js across restarts
    this.warm = false; // a model already answered this run (Ollama's first answer waits for it to load)
    this.open = false;
    this.turn = 0;     // id of the answer coming in, if any
    this.answer = '';
    this.apps = [];    // the apps open on this PC, as last listed: [{ name, label }]
    this.appsReady = Promise.resolve();
    this.greetedThisTurn = false;
    this.onSetup = null; // (status) => void: she can't answer yet (app.js hands it to setup.js)
    this.onBetterModel = null; // () => void: a bigger model than the tiny one she's on (setup.js)
    this.lastObservation = null; // Windows UI Automation observation
    this.autonomyMode = 'confirm-all';
    this.pendingConfirmation = null; // { resolve } while waiting for user Approve / Cancel
    this.activeSession = null;       // Running multi-step TaskSession (Observe -> Act -> Verify loop)
    this.sessionTurn = 0;            // Active chatSend turn id owned by activeSession
    this._userExpandedDuringSession = false;
    this.onSpatialObservation = null;
    this.inspector = null;
    if (panel) {
      panel.onMinimizeChange = (minimized, { user } = {}) => {
        if (!this.open) return;
        if (this.activeSession && user) {
          this._userExpandedDuringSession = !minimized;
        }
        this.host.focusOverlay?.(!minimized);
        if (!minimized) setTimeout(() => this.panel.chatInput?.focus(), 60);
      };
    }
    host.onDesktopObservation?.((obs) => {
      this.lastObservation = obs;
      this.onSpatialObservation?.(obs);
    });
    host.onChatDelta(({ id, text }) => this.onDelta(id, text));
  }

  get t() {
    return this.brain.t.chat;
  }

  async start() {
    const { capri, host, t } = this;
    if (this.open) {
      if (this.panel.minimized) this.panel.setMinimized?.(false);
      this.host.focusOverlay?.(true);
      this.panel.chatInput.focus();
      return;
    }
    if (capri.stowed) {
      host.setConfig({ visible: true });
      await capri.unstow();
    }
    capri.wake();
    const status = await host.chatStatus();
    if (!status.ok && this.onSetup) {
      this.onSetup(status); // nothing to talk with yet: she sets it up with you, with buttons (setup.js)
      return;
    }
    if (!status.ok) {
      // no Ollama, or nothing to talk with yet: what to do about it
      const offline = status.error === 'offline';
      const other = !offline && status.error !== 'nomodel'; // another provider, saying why
      capri.perform('curious', capri.towardCenter());
      this.panel.say({
        kind: 'info',
        face: 'aside',
        guide: true,
        line: other ? t.failed : offline ? t.offline : t.noModel,
        quote: other ? status.error : offline ? t.offlineHow : t.noModelHow,
        actions: offline
          ? [{ id: 'get', label: t.getOllama, primary: true }, { id: 'ok', label: t.ok }]
          : [{ id: 'ok', label: t.ok, primary: true }],
        onAction: (id) => {
          if (id === 'get') host.openOllama();
          this.panel.hide();
        },
        hold: null,
      });
      return;
    }
    this.history = await host.chatMemory().catch(() => this.history); // "forget" in her menu may have emptied it
    this.cold = status.warmup && !this.warm;
    this.agent = Boolean(status.agent); // Claude Code answers, as her, and really works in your project
    this.listApps();
    const shortModel = status.model.replace(/:latest$/, '').replace(/^models\//, ''); // Ollama's tag, Gemini's prefix
    const tiny = status.provider === 'ollama' && TINY.test(status.model) && this.onBetterModel;
    host.focusOverlay(true); // the keyboard, for typing to her
    const shown = this.panel.say({
      kind: 'chat',
      face: 'look',
      badge: t.badge,
      tag: shortModel,
      line: tiny ? fmt(t.tiny, { model: shortModel }) : pick(this.history.length ? t.again : t.hello),
      actions: tiny ? [{ id: 'better', label: t.better, primary: true }] : [],
      onAction: () => {
        this.panel.hide(); // her chat holds off her guide's panels: it goes first
        this.onBetterModel?.();
      },
      chat: {
        placeholder: t.placeholder,
        send: t.send,
        close: t.close,
        noteTag: t.noteTag,
        note: status.local ? t.note : t.noteCloud,
      },
      onSend: (text) => this.send(text),
      onInspect: () => this.handleInspectClick(),
      onLeave: () => this.close(),
      hold: null,
    });
    if (!shown) {
      host.focusOverlay(false); // something more important is on (a permission prompt)
      return;
    }
    this.open = true;
    setTimeout(() => this.panel.chatInput.focus(), 150); // once the overlay has the keyboard
    capri.perform('hop');
    capri.nextMove = capri.nextGaze = performance.now() + STAY_MS;
  }

  handleInspectClick() {
    const q = this.brain.lang === 'tr' ? 'Ekranıma bak, neler görüyorsun?' : 'Look at my screen, what do you see?';
    this.panel.chatInput.value = q;
    this.send(q);
  }

  close() {
    if (!this.open) return;
    this.open = false;
    this.stopActiveSession('panel_closed');
    this.cancelPendingConfirmation();
    if (this.turn) this.host.chatStop(this.turn);
    this.turn = 0;
    this.host.focusOverlay(false);
    this.capri.nextMove = performance.now() + 30000;
    this.capri.nextGaze = performance.now() + 60000;
  }

  stopActiveSession(reason = 'user_stopped') {
    if (this.activeSession) {
      this.activeSession.stop(reason);
    }
    if (this.sessionTurn) {
      this.host.chatStop?.(this.sessionTurn);
      this.sessionTurn = 0;
    }
    this.cancelPendingConfirmation();
  }

  cancelPendingConfirmation() {
    if (!this.pendingConfirmation) return;
    const { resolve } = this.pendingConfirmation;
    this.pendingConfirmation = null;
    this.panel.setActions([]);
    resolve(false);
  }

  resolvePendingConfirmation(approved, { approveSession = false } = {}) {
    if (!this.pendingConfirmation) return false;
    const { resolve, onSessionApprove } = this.pendingConfirmation;
    this.pendingConfirmation = null;
    this.panel.setActions([]);
    if (approveSession && typeof onSessionApprove === 'function') {
      onSessionApprove();
    }
    resolve(Boolean(approved));
    return true;
  }

  // Governs whether app/media/site actions run automatically, require confirmation, or are blocked
  // according to the active Autonomy Mode ('read-only' | 'confirm-all' | 'safe-auto').
  appActionPolicy(kind) {
    if (kind === 'name' || kind === 'memo') return 'auto';
    if (this.autonomyMode === 'read-only') return 'blocked';
    if (this.autonomyMode === 'confirm-all') return 'confirm';
    // safe-auto: opening apps/music/media/known-sites is low-risk (auto), closing apps & arbitrary URLs are high-risk (confirm)
    if (kind === 'close' || kind === 'site') return 'confirm';
    return 'auto';
  }

  requestActionConfirmation({
    policy,
    action,
    element,
    approveLabel = 'Onayla',
    cancelLabel = 'İptal',
    allowSessionApprove = false,
    onSessionApprove = null,
  }) {
    this.cancelPendingConfirmation();
    if (!this.open) return Promise.resolve(false);

    const riskBadge = policy.risk === 'high' ? '⚠️ YÜKSEK RİSK' : '⚡ ONAY';
    const promptLine = `${riskBadge} · ${policy.summary}`;
    this.panel.setMinimized?.(false);
    this.host.focusOverlay?.(true);
    this.panel.setFace(policy.risk === 'high' ? 'many' : 'look');
    this.panel.setQuote(promptLine);
    this.panel.setChatBusy(false);

    const buttons = [
      { id: 'approve_action', label: approveLabel, primary: true },
      ...(allowSessionApprove && policy.risk !== 'high'
        ? [{ id: 'approve_session', label: '✓ Tüm Oturumu Onayla' }]
        : []),
      { id: 'cancel_action', label: cancelLabel },
    ];

    return new Promise((resolve) => {
      this.pendingConfirmation = { resolve, onSessionApprove };
      this.panel.setActions(
        buttons,
        (id) => {
          if (id === 'approve_session') {
            this.resolvePendingConfirmation(true, { approveSession: true });
          } else {
            this.resolvePendingConfirmation(id === 'approve_action');
          }
        },
      );
    });
  }

  async runTaskSession(goalText) {
    if (!this.open) return;
    this.stopActiveSession('replaced');
    this.history.push({ role: 'user', content: goalText });
    this.panel.setChatBusy(true);
    this.panel.chatTurn({ quote: `🎯 OTURUM · ${goalText}`, face: 'look' });
    this.panel.stream('Çok adımlı görev oturumu başlatılıyor — ekran okuyucu ve pencere odak kontrolü aktif...', { done: true });
    this.capri.pulse();
    await Promise.race([this.appsReady, new Promise((r) => setTimeout(r, 1200))]);

    // Session-scoped low-risk approval: when user clicks "✓ Tüm Oturumu Onayla" in confirm-all mode,
    // remaining low-risk steps in THIS session auto-run; high-risk actions & Kill-Switch stay strictly enforced!
    let sessionAutoApproveLowRisk = false;
    this._userExpandedDuringSession = false;

    const autoCollapseIfRunning = () => {
      if (!this.open || this.pendingConfirmation || this._userExpandedDuringSession) return;
      if (this.autonomyMode === 'safe-auto' || sessionAutoApproveLowRisk) {
        this.panel.setMinimized?.(true);
      }
    };

    const showStopButton = () => {
      if (!this.open || this.pendingConfirmation) return;
      this.panel.setActions(
        [{ id: 'stop_session', label: '⏹ Durdur' }],
        () => this.stopActiveSession('user_stopped'),
      );
    };

    const userName = this.brain.custom?.userName ? ` User name: ${this.brain.custom.userName}.` : '';
    const leanSessionPersona = `You are Capri, a concise desktop agent executing a verified multi-step task in the user's language (Turkish if user wrote Turkish).${userName} Reply in 1 short plain-text sentence plus the exact deterministic tool tag(s). Never invent raw pixel coordinates.`;

    const session = new TaskSession({
      goal: goalText,
      maxSteps: 8,
      autonomyMode: this.autonomyMode,
      observe: async (opts) => {
        const obs = await this.host.observeDesktop(opts).catch(() => null);
        if (obs) {
          this.lastObservation = obs;
          this.onSpatialObservation?.(obs);
        }
        return obs;
      },
      askModel: async ({ step, prompt }) => {
        showStopButton();
        const stepId = Date.now() + step;
        this.sessionTurn = stepId;
        // Lean 2-message prompt cuts token usage by >50% per step compared to full chat history + lore
        const messages = [
          { role: 'system', content: leanSessionPersona },
          { role: 'user', content: prompt },
        ];
        const res = await this.host.chatSend({ id: stepId, messages });
        if (this.sessionTurn === stepId) this.sessionTurn = 0;
        return res;
      },
      runFocusWindow: async (req, { autoRecovery = false } = {}) => {
        if (this.autonomyMode === 'read-only') return { focused: false, status: 'blocked', reason: 'read_only_mode' };
        // Auto-recovery silently restores lost focus (Taskbar/Capri -> Chrome/Steam) without nagging;
        // explicit focus_window in confirm-all respects sessionAutoApproveLowRisk.
        if (!autoRecovery && this.autonomyMode === 'confirm-all' && !sessionAutoApproveLowRisk) {
          const label = req.query || `hwnd:${req.targetHwnd}`;
          const ok = await this.requestActionConfirmation({
            policy: { risk: 'low', summary: `Pencereye odaklan: ${label}` },
            action: { type: 'focus_window', ...req },
            approveLabel: 'Odaklan',
            cancelLabel: 'İptal / Durdur',
            allowSessionApprove: true,
            onSessionApprove: () => { sessionAutoApproveLowRisk = true; },
          });
          if (!ok) return { focused: false, status: 'cancelled' };
          this.panel.setChatBusy(true);
          showStopButton();
        }
        this.host.focusOverlay?.(false);
        return await (this.host.focusWindow?.(req) || Promise.resolve({ focused: false, reason: 'focus_unavailable' }));
      },
      runAppOpen: async (appName) => {
        const policyMode = this.appActionPolicy('open');
        if (policyMode === 'blocked') return { status: 'blocked', reason: 'read_only_mode' };
        const item = await this.host.findLaunch(appName);
        if (!item) return { status: 'failed', reason: 'app_not_found', detail: `"${appName}" bulunamadı` };
        if (policyMode === 'confirm' && !sessionAutoApproveLowRisk) {
          const ok = await this.requestActionConfirmation({
            policy: { risk: 'low', summary: `Uygulamayı aç: ${item.name}` },
            action: { type: 'open', app: item.name },
            approveLabel: fmt(this.t.openIt, { app: item.name }),
            cancelLabel: 'İptal / Durdur',
            allowSessionApprove: true,
            onSessionApprove: () => { sessionAutoApproveLowRisk = true; },
          });
          if (!ok) return { status: 'cancelled' };
          this.panel.setChatBusy(true);
          showStopButton();
        }
        this.host.focusOverlay?.(false);
        this.zap();
        const res = await this.host.launch(item);
        return res?.ok
          ? { status: 'ok', detail: `${item.name} başlatıldı` }
          : { status: 'failed', reason: res?.error || 'launch_failed' };
      },
      runUrlOpen: async (url) => {
        if (this.autonomyMode === 'read-only') return { status: 'blocked', reason: 'read_only_mode' };
        const knownSafe = isKnownSafeSiteUrl(url) || /^steam:\/\/|^spotify:/i.test(url);
        const needsConfirm = (this.autonomyMode === 'confirm-all' && !(knownSafe && sessionAutoApproveLowRisk)) || !knownSafe;
        if (needsConfirm) {
          const ok = await this.requestActionConfirmation({
            policy: { risk: knownSafe ? 'low' : 'high', summary: `Bağlantıyı aç: ${url.slice(0, 64)}` },
            action: { type: 'site', url },
            approveLabel: 'Onayla',
            cancelLabel: 'İptal / Durdur',
            allowSessionApprove: knownSafe,
            onSessionApprove: () => { sessionAutoApproveLowRisk = true; },
          });
          if (!ok) return { status: 'cancelled' };
          this.panel.setChatBusy(true);
          showStopButton();
        }
        this.host.focusOverlay?.(false);
        this.zap();
        const ok = await this.host.openSite(url);
        return ok
          ? { status: 'ok', detail: `Bağlantı açıldı: ${url}` }
          : { status: 'failed', reason: 'open_url_failed' };
      },
      runSpatialTool: async (call) => {
        const res = await executeSpatialToolCall(call, {
          capri: this.capri,
          host: this.host,
          getObservation: () => this.lastObservation,
          setObservation: (obs) => {
            this.lastObservation = obs;
            this.onSpatialObservation?.(obs);
          },
          getTargetableElements: () => this.lastObservation?.targetableElements || [],
          refreshObservation: async () => {
            const obs = await this.host.observeDesktop({ scope: 'auto', maxDepth: 24, maxElements: 650, timeoutMs: 5000 }).catch(() => null);
            if (obs) {
              this.lastObservation = obs;
              this.onSpatialObservation?.(obs);
            }
            return obs;
          },
          requestConfirmation: async (ctx) => {
            // Session-scoped approval skips repeated prompts for low-risk UI actions only;
            // high-risk actions (Buy/Pay/Delete/Send/Terminal/Enter) ALWAYS ask!
            if (sessionAutoApproveLowRisk && ctx.policy?.risk === 'low') {
              this.host.focusOverlay?.(false);
              return true;
            }
            const approved = await this.requestActionConfirmation({
              ...ctx,
              cancelLabel: 'İptal / Durdur',
              allowSessionApprove: ctx.policy?.risk === 'low',
              onSessionApprove: () => { sessionAutoApproveLowRisk = true; },
            });
            if (approved) {
              this.host.focusOverlay?.(false);
              this.panel.setChatBusy(true);
              showStopButton();
            }
            return approved;
          },
        });
        return res;
      },
      onProgress: ({ phase, step, maxSteps, text }) => {
        if (!this.open) return;
        this.panel.setBadge?.(`${step}/${maxSteps}`);
        this.panel.setQuote(`🎯 OTURUM (${step}/${maxSteps}) · ${goalText}`);
        this.panel.stream(text, { done: true });
        if ((phase === 'observing' || phase === 'verifying') && !this.capri.zapAt) {
          this.capri.perform?.('curious', this.capri.towardCenter());
        }
        if (phase === 'acting' || phase === 'verifying') {
          autoCollapseIfRunning();
        }
        showStopButton();
      },
    });

    this.activeSession = session;
    showStopButton();

    let result;
    try {
      result = await session.run();
    } catch (err) {
      result = {
        status: 'failed',
        reason: err?.message || 'session_error',
        summary: `✕ Oturum hatası: ${err?.message || 'beklenmeyen hata'}`,
        steps: session.stepLog.length,
        stepLog: session.stepLog,
      };
    } finally {
      if (this.activeSession === session) this.activeSession = null;
      this.sessionTurn = 0;
      this._userExpandedDuringSession = false;
    }

    if (!this.open) return;
    this.panel.setBadge?.(this.t.badge || 'CHAT');
    this.panel.setMinimized?.(false);
    this.host.focusOverlay?.(true);
    this.panel.setActions([]);
    this.panel.setChatBusy(false);
    this.panel.setQuote(goalText);

    const badge = result.status === 'done'
      ? `✓ Doğrulandı (${result.steps} adım)`
      : result.status === 'cancelled'
        ? '⏹ Durduruldu'
        : result.status === 'max_steps'
          ? `⏱ Adım limiti (${result.steps})`
          : '⚠ Tamamlanamadı';
    const finalMsg = `${result.summary}\n${badge}`;
    this.warm = true;
    this.remember({ role: 'assistant', content: result.summary });
    this.remember({
      role: 'system',
      content: `[TaskSession Result] goal="${goalText}" status=${result.status} steps=${result.steps}${result.verifiedNote ? ` verified="${result.verifiedNote}"` : ''}`,
    });
    this.panel.setFace(result.status === 'done' ? 'laugh' : 'aside');
    this.panel.stream(finalMsg, { done: true });
    this.listApps();
  }

  async send(text) {
    if (!this.open) return;

    // If an action confirmation is currently waiting, allow the user to approve/cancel via chat text too!
    if (this.pendingConfirmation) {
      if (CONFIRM_SESSION_RE.test(text)) {
        this.resolvePendingConfirmation(true, { approveSession: true });
        return;
      }
      if (CONFIRM_YES_RE.test(text)) {
        this.resolvePendingConfirmation(true);
        return;
      }
      if (CONFIRM_NO_RE.test(text)) {
        this.resolvePendingConfirmation(false);
        return;
      }
      // User asked something new: cancel stale pending confirmation cleanly
      this.cancelPendingConfirmation();
    }

    if (this.activeSession) {
      if (CONFIRM_NO_RE.test(text) || /^\s*(?:durdur|stop|bitir)\s*[!.?]*\s*$/iu.test(text)) {
        this.stopActiveSession('user_stopped');
        return;
      }
      return; // Session is currently executing a step
    }

    if (this.turn) return;

    // Multi-step / in-app navigation goals run in a verified Observe -> Act -> Verify TaskSession
    if (!this.agent && isMultiStepGoal(text)) {
      await this.runTaskSession(text);
      return;
    }

    const id = Date.now();
    this.turn = id;
    this.answer = '';
    const userGreeted = isGreeting(text);
    this.greetedThisTurn = userGreeted;
    if (userGreeted) this.capri.handshake();
    this.history.push({ role: 'user', content: text });
    this.panel.setChatBusy(true);
    this.panel.setActions([]); // a close button she offered before goes with a new message
    this.panel.chatTurn({ quote: text, face: userGreeted ? 'handshake' : 'aside' });
    this.capri.pulse();
    // Respect autonomyMode: only execute low-risk explicit requests immediately in 'safe-auto' (and personal name/memo always)
    const asked = this.agent ? null : this.asked(text);
    const earlyPolicy = asked ? this.appActionPolicy(asked.kind) : null;
    const early = asked && earlyPolicy === 'auto' ? this.doNow(asked) : null;
    await Promise.race([this.appsReady, new Promise((r) => setTimeout(r, 1500))]);

    // Check if the user is asking about the desktop/screen, active window, or spatial/UI actions
    const wantsInspect = isInspectAsk(text);
    const wantsSpatial = isSpatialActionAsk(text);
    if (wantsInspect || wantsSpatial) {
      const obsAgeMs = this.lastObservation?.observedAt ? (Date.now() - Date.parse(this.lastObservation.observedAt)) : Infinity;
      const fgChanged = Boolean(this.capri.windows?.fg && this.lastObservation?.activeWindow?.windowId && this.lastObservation.activeWindow.windowId !== this.capri.windows.fg);
      if (wantsInspect || !this.lastObservation || obsAgeMs > 2500 || fgChanged) {
        this.capri.perform('curious', this.capri.towardCenter());
        this.voice.play('blip');
        const scanOpts = wantsInspect
          ? { scope: 'auto', maxDepth: 28, maxElements: 1000, timeoutMs: 6500 }
          : { scope: 'auto', maxDepth: 18, maxElements: 420, timeoutMs: 3600 };
        const obs = await this.host.observeDesktop(scanOpts).catch(() => null);
        if (obs) {
          this.lastObservation = obs;
          this.onSpatialObservation?.(obs);
        }
      }
    }

    const messages = [{ role: 'system', content: this.persona() }, ...this.history.slice(-REMEMBER)];
    if (wantsInspect && this.lastObservation?.summary) {
      const spatialPart = this.lastObservation.spatialSummary ? `\n\n${this.lastObservation.spatialSummary}` : '';
      messages.splice(messages.length - 1, 0, {
        role: 'system',
        content: `[Observation Facts from Windows UI Automation & Screen / Window Context]:\n${this.lastObservation.summary}${spatialPart}\n(Instruction: Answer based on the real visible items above. To point at or interact with an element, append the matching tag using its short id like t1: [[move_to_element(t1, point)]], [[click_element(t1, "left", false)]], [[type_text(t1, "text", false, false)]], [[scroll_at(t1, "down", 3)]], or [[press_hotkey("ctrl+c")]].)`,
      });
    } else if (wantsSpatial && this.lastObservation?.spatialSummary) {
      messages.splice(messages.length - 1, 0, {
        role: 'system',
        content: `[Filtered Spatial Screen Context]:\n${this.lastObservation.spatialSummary}\n(Instruction: Autonomy mode is "${this.autonomyMode}". When the user asks you to move, perch, click, type, press a hotkey, or scroll, ALWAYS append the exact deterministic tool tag at the end of your reply: [[perch_on_active_window()]], [[move_to_element(t1, point)]], [[return_to_ground()]], [[click_element(t1, "left", false)]], [[type_text(t1, "text", false, false)]], [[press_hotkey("ctrl+c")]], or [[scroll_at(t1, "down", 3)]]. Never guess raw pixel coordinates.)`,
      });
    }
    // nothing yet after a few seconds: Ollama is still loading the model (the first answer after a start),
    // or Claude Code is at work
    const wait = this.agent ? this.t.working : this.cold ? this.t.loading : null;
    const slow = wait && setTimeout(() => {
      if (this.turn === id && !this.answer) this.panel.stream(wait);
    }, LOADING_AFTER_MS);
    const res = await this.host.chatSend({ id, messages });
    clearTimeout(slow);
    if (this.turn !== id) {
      // closed meanwhile: your message goes too, or the next answer would answer it as well
      if (this.history.at(-1)?.content === text) this.history.pop();
      return;
    }
    this.turn = 0;
    if (!res.ok) {
      this.history.pop();
      this.panel.setFace('wide');
      // too busy or gone even after trying other models (main.js): said plainly, not the server's JSON
      this.panel.stream(res.code === 'busy' ? this.t.swamped : res.code === 'gone' ? this.t.gone : `${this.t.failed} ${res.error}`, { done: true });
      this.panel.setChatBusy(false);
      return;
    }
    const answer = clean(res.text) || '…';
    this.warm = true;
    this.remember({ role: 'assistant', content: answer });
    this.panel.stream(answer, { done: true });
    if (!this.greetedThisTurn && isGreeting(answer)) {
      this.greetedThisTurn = true;
      this.capri.handshake();
    }
    this.panel.setFace(mood(answer));
    this.panel.setChatBusy(false);
    if (!this.agent) {
      this.after(res.text, answer, asked, early, text).catch((err) => {
        this.addLine(answer, `✕ Eylem hatası: ${err?.message || 'bilinmeyen hata'}`, 'aside');
      });
    }
    this.listApps(); // fresh for the next message
  }

  // an answer of hers, kept with your message before it
  remember(message) {
    this.history.push(message);
    this.history = this.history.slice(-KEEP);
    this.host.chatRemember(this.history);
  }

  listApps() {
    this.appsReady = this.host.openApps().then((list) => { this.apps = list || []; }).catch(() => {});
  }

  // What you asked plainly, read off your message (a small model doesn't always write its tag right):
  // { kind: 'media', action } | { kind: 'music', song } | { kind: 'search', engine, query, url } | { kind: 'close', name } | { kind: 'open', text }
  asked(text) {
    const count = text.trim().split(/\s+/).length;
    const name = NAME_ASK.exec(text)?.[1];
    if (name) return { kind: 'name', name };
    const memo = MEMO_ASK.exec(text)?.[1]?.trim();
    if (memo) return { kind: 'memo', text: memo };
    const media = MEDIA_ASK.find(([, re]) => re.test(text))?.[0];
    if (media && (count <= 5 || MUSIC_WORD.test(text))) return { kind: 'media', action: media };
    const songMatch = SPOTIFY_ASK.exec(text);
    const song = songMatch?.[1] || songMatch?.[2];
    if (song) return { kind: 'music', song };
    const search = parseWebSearch(text);
    if (search) return search;
    const app = this.askedToClose(text);
    if (app) return { kind: 'close', name: app };
    if (OPEN_ASK.test(text) && count <= 8) return { kind: 'open', text };
    return null;
  }

  // Doing it now. Resolves with her line about it ({ line, face }), or null if there was nothing to do.
  async doNow(asked) {
    const { t } = this;
    const custom = this.brain.custom;
    if (asked.kind === 'name') {
      custom.userName = asked.name; // her answer, being written now, already knows it
      this.host.setConfig({ userName: asked.name });
      return { line: fmt(this.brain.t.custom.named, { name: asked.name }), face: 'laugh' };
    }
    if (asked.kind === 'memo') {
      custom.memories = [...(custom.memories || []).filter((m) => m !== asked.text), asked.text].slice(-MEMORIES_MAX);
      this.host.setConfig({ memories: custom.memories });
      return { line: this.brain.t.custom.remembered, face: 'smug' };
    }
    if (asked.kind === 'media') {
      this.capri.pulse();
      return (await this.host.media(asked.action)) ? { line: t.media[asked.action], face: 'smug' } : null;
    }
    if (asked.kind === 'music') {
      this.zap();
      return (await this.host.music(asked.song)) ? { line: fmt(t.music, { song: asked.song }), face: 'laugh' } : null;
    }
    if (asked.kind === 'search') {
      this.zap();
      return (await this.host.openSite(asked.url))
        ? { line: `${asked.engine} araması açıldı: "${asked.query}"`, face: 'laugh' }
        : null;
    }
    const item = await this.host.findLaunch(asked.text);
    const site = namedSite(asked.text, item);
    if (site && (!item || BROWSER.test(item.name))) {
      this.zap();
      return (await this.host.openSite(site.url)) ? { line: fmt(t.siteOpened, { site: site.name }), face: 'laugh' } : null;
    }
    if (!item) return null; // nothing by that name here: her tag may still say what you meant
    this.zap();
    const res = await this.host.launch(item);
    return { line: res.ok ? fmt(t.opened, { app: item.name }) : `${t.failed} ${res.error}`, face: res.ok ? 'laugh' : 'aside' };
  }

  // Once she has answered: respect autonomyMode for explicit app/search/close/media requests,
  // execute deterministic spatial/OS tools, and process any LLM-emitted tags.
  async after(raw, answer, asked, early, text) {
    const { t } = this;
    // 1. Handle early low-risk action that already started (safe-auto / name / memo) first
    // so we never duplicate-launch or click a stale icon after launching the app.
    let baseAnswer = answer;
    const done = early && (await early);
    if (done) {
      this.addLine(baseAnswer, done.line, done.face);
      if (asked?.kind !== 'name' && asked?.kind !== 'memo') return undefined;
      baseAnswer = `${baseAnswer}\n${done.line}`;
    }

    // 2. Handle explicit user app/search/close/media requests BEFORE spatialCalls so a web search
    // ("Googleden ndu araştır") or app open ("Googleyi aç") never gets hijacked by a hallucinated
    // type_text onto a desktop icon like Recycle Bin.
    if (asked && asked.kind !== 'name' && asked.kind !== 'memo') {
      const policyMode = this.appActionPolicy(asked.kind);
      if (policyMode === 'blocked') {
        return this.addLine(baseAnswer, '⛔ Read-Only (Salt Okunur) modundayım, eylemler kapalı.', 'aside');
      }
      if (asked.kind === 'search') {
        return this.offerSite(asked.url, baseAnswer, {
          autoRun: policyMode === 'auto',
          summary: `${asked.engine}'da ara: "${asked.query}"`,
          approveLabel: `${asked.engine}'da ara`,
          risk: 'low',
        });
      }
      if (asked.kind === 'close') return this.offerClose(asked.name, baseAnswer);
      if (asked.kind === 'media') {
        const ok = await this.requestActionConfirmation({
          policy: { risk: 'low', summary: `Medya komutu: ${asked.action}` },
          action: { type: 'media', action: asked.action },
        });
        return ok ? this.media(asked.action, baseAnswer) : this.addLine(baseAnswer, '✕ Eylem iptal edildi.', 'aside');
      }
      if (asked.kind === 'music') {
        const ok = await this.requestActionConfirmation({
          policy: { risk: 'low', summary: `Spotify'da ara: "${asked.song}"` },
          action: { type: 'music', song: asked.song },
        });
        return ok ? this.music(asked.song, baseAnswer) : this.addLine(baseAnswer, '✕ Eylem iptal edildi.', 'aside');
      }
      if (asked.kind === 'open') {
        const item = await this.host.findLaunch(asked.text);
        const site = namedSite(asked.text, item);
        if (site && (!item || BROWSER.test(item.name))) {
          return this.offerSite(site.url, baseAnswer, { autoRun: policyMode === 'auto', risk: 'low' });
        }
        if (item) {
          return this.launch(item, baseAnswer, { now: policyMode === 'auto' });
        }
        // Fall through to spatialCalls / LLM tag if user's phrasing didn't match an installed app directly
      }
    }

    // 3. Execute any deterministic spatial navigation & OS action tool calls emitted by the LLM
    const spatialCalls = parseSpatialToolCalls(raw);
    if (spatialCalls.length > 0) {
      let currentAnswer = baseAnswer;
      for (const call of spatialCalls) {
        const res = await executeSpatialToolCall(call, {
          capri: this.capri,
          host: this.host,
          getObservation: () => this.lastObservation,
          setObservation: (obs) => {
            this.lastObservation = obs;
            this.onSpatialObservation?.(obs);
          },
          getTargetableElements: () => this.lastObservation?.targetableElements || [],
          refreshObservation: async () => {
            const obs = await this.host.observeDesktop({ scope: 'auto', maxDepth: 18, maxElements: 400, timeoutMs: 3500 }).catch(() => null);
            if (obs) {
              this.lastObservation = obs;
              this.onSpatialObservation?.(obs);
            }
            return obs;
          },
          requestConfirmation: (ctx) => this.requestActionConfirmation(ctx),
        });

        if (OS_ACTION_TOOL_NAMES.has(call.name) && res) {
          const statusLine = formatActionStatusLine(res);
          if (statusLine) {
            this.addLine(currentAnswer, statusLine, res.status === 'ok' ? 'smug' : 'aside');
            currentAnswer = `${currentAnswer}\n${statusLine}`;
          }
          // Feed compact post-action verification back into memory so AI knows what changed
          const verifyNote = res.verification?.summary ? ` (${res.verification.summary})` : (res.reason ? ` (${res.reason})` : '');
          this.remember({
            role: 'system',
            content: `[Action Verification] tool=${call.name} status=${res.status || 'failed'} method=${res.method || 'none'}${verifyNote}`,
          });
          if (res.status === 'cancelled' || res.status === 'blocked' || res.status === 'stale_element') {
            break; // Stop remaining queued actions if aborted, blocked, or stale
          }
        }
      }
      return undefined;
    }

    // 4. Handle LLM-emitted app/site/close/media/inspect tags
    const closeTag = tagged(raw);
    if (closeTag) {
      if (this.autonomyMode === 'read-only') return this.addLine(baseAnswer, '⛔ Read-Only modundayım, uygulama kapatma kapalı.', 'aside');
      return wanted('close', text) ? this.offerClose(closeTag, baseAnswer) : undefined;
    }
    const tag = TAG.exec(raw);
    if (!tag) return undefined;
    const kind = tag[1].toLowerCase();
    const value = tag[2].trim();
    if (kind === 'inspect') {
      this.inspector?.open();
      return undefined;
    }
    if (!value || !wanted(kind, text)) return undefined;

    const tagPolicy = this.appActionPolicy(kind);
    if (tagPolicy === 'blocked') {
      return this.addLine(baseAnswer, '⛔ Read-Only (Salt Okunur) modundayım, eylemler kapalı.', 'aside');
    }

    if (kind === 'media') {
      if (!MEDIA_ACTIONS.has(value.toLowerCase())) return undefined;
      if (tagPolicy === 'confirm') {
        const ok = await this.requestActionConfirmation({
          policy: { risk: 'low', summary: `Medya komutu: ${value.toLowerCase()}` },
          action: { type: 'media', action: value.toLowerCase() },
        });
        return ok ? this.media(value.toLowerCase(), baseAnswer) : this.addLine(baseAnswer, '✕ Eylem iptal edildi.', 'aside');
      }
      return this.media(value.toLowerCase(), baseAnswer);
    }
    if (kind === 'music') {
      if (tagPolicy === 'confirm') {
        const ok = await this.requestActionConfirmation({
          policy: { risk: 'low', summary: `Spotify'da ara: "${value}"` },
          action: { type: 'music', song: value },
        });
        return ok ? this.music(value, baseAnswer) : this.addLine(baseAnswer, '✕ Eylem iptal edildi.', 'aside');
      }
      return this.music(value, baseAnswer);
    }
    if (kind === 'site') {
      const knownSafe = isKnownSafeSiteUrl(value);
      const autoSite = this.autonomyMode === 'safe-auto' && knownSafe;
      return this.offerSite(value, baseAnswer, { autoRun: autoSite, risk: knownSafe ? 'low' : 'high' });
    }

    // kind === 'open'
    if (/^https?:\/\//i.test(value) || /^[a-z0-9-]+\.[a-z]{2,}(\/|\?|$)/i.test(value)) {
      const knownSafe = isKnownSafeSiteUrl(value);
      const autoSite = this.autonomyMode === 'safe-auto' && knownSafe;
      return this.offerSite(value, baseAnswer, { autoRun: autoSite, risk: knownSafe ? 'low' : 'high' });
    }
    const item = await this.host.findLaunch(value);
    if (item) return this.launch(item, baseAnswer, { now: tagPolicy === 'auto' });
    const site = namedSite(value, null); // "[[open: YouTube]]": a site, not an app
    return site ? this.offerSite(site.url, baseAnswer, { autoRun: tagPolicy === 'auto', risk: 'low' }) : this.addLine(baseAnswer, fmt(t.notInstalled, { app: value }));
  }

  // her answer, with a line of what she did under it
  addLine(answer, line, face = null) {
    if (!this.open || this.turn) return;
    this.panel.stream(`${answer}\n${line}`, { done: true });
    if (face) this.panel.setFace(face);
  }

  // a bolt of red lightning off her fingers, at whatever she's doing on your PC
  zap() {
    const h = this.capri.head();
    this.capri.zap(h.x + this.capri.towardCenter() * 280, h.y - 170);
  }

  // An app or a game: respects autonomyMode (shows Onayla/İptal button when confirmation is needed,
  // or opens immediately when `now: true` in safe-auto).
  async launch(item, answer, { now = false } = {}) {
    const { t } = this;
    if (!this.open || this.turn) return;
    if (!now) {
      const ok = await this.requestActionConfirmation({
        policy: { risk: 'low', summary: `Uygulamayı aç: ${item.name}` },
        action: { type: 'open', app: item.name },
        approveLabel: fmt(t.openIt, { app: item.name }),
        cancelLabel: 'İptal',
      });
      if (!ok) {
        this.addLine(answer, '✕ Eylem iptal edildi.', 'aside');
        return;
      }
    }
    this.panel.setActions([]);
    this.zap();
    const res = await this.host.launch(item);
    this.addLine(answer, res.ok ? fmt(t.opened, { app: item.name }) : `${t.failed} ${res.error}`, res.ok ? 'laugh' : 'aside');
  }

  // The media keys: pause, next, louder…
  async media(action, answer) {
    this.capri.pulse();
    const ok = await this.host.media(action);
    if (ok) this.addLine(answer, this.t.media[action], 'smug');
  }

  // A Spotify search, in the app if it's there.
  async music(song, answer) {
    this.zap();
    const ok = await this.host.music(song);
    if (ok) this.addLine(answer, fmt(this.t.music, { song }), 'laugh');
  }

  // A website: auto-opens only for known sites/searches in safe-auto, otherwise asks confirmation.
  async offerSite(address, answer, { autoRun = false, summary = null, approveLabel = null, risk = 'high' } = {}) {
    const { t } = this;
    let host;
    try {
      host = new URL(/^https?:\/\//i.test(address) ? address : `https://${address}`).hostname;
    } catch {
      return;
    }
    if (!this.open || this.turn || !host.includes('.')) return;
    if (!autoRun) {
      const ok = await this.requestActionConfirmation({
        policy: { risk, summary: summary || `Siteyi aç: ${host}` },
        action: { type: 'site', host, url: address },
        approveLabel: approveLabel || fmt(t.siteIt, { site: host }),
        cancelLabel: 'İptal',
      });
      if (!ok) {
        this.addLine(answer, '✕ Eylem iptal edildi.', 'aside');
        return;
      }
    }
    const ok = await this.host.openSite(address);
    if (ok) this.addLine(answer, summary ? `✓ ${summary}` : fmt(t.siteOpened, { site: host }), 'laugh');
  }

  // "close am music pls": an app that's open, named in a message asking to close something.
  askedToClose(text) {
    if (!CLOSE_ASK.test(text)) return null;
    const said = simple(text);
    let best = null;
    for (const app of this.apps) {
      for (const name of [simple(app.name), simple(app.label)]) {
        if (name.length >= 3 && said.includes(name) && (!best || name.length > best.length)) best = { app, length: name.length };
      }
    }
    return best?.app.name || null;
  }

  // She was asked to close an app: always high-risk, requires explicit confirmation.
  async offerClose(wanted, answer) {
    const { t } = this;
    const app = await this.host.findApp(wanted);
    if (!this.open || this.turn) return;
    if (!app) {
      this.panel.stream(`${answer}\n${fmt(t.notFound, { app: wanted })}`, { done: true });
      return;
    }
    const ok = await this.requestActionConfirmation({
      policy: { risk: 'high', summary: `Uygulamayı kapat: ${app.name}` },
      action: { type: 'close', app: app.name },
      approveLabel: fmt(t.closeIt, { app: app.name }),
      cancelLabel: 'İptal',
    });
    if (ok) this.closeApp(app);
    else this.addLine(answer, '✕ Eylem iptal edildi.', 'aside');
  }

  async closeApp(app, force = false) {
    const { t, capri } = this;
    this.panel.setActions([]);
    // a bolt of red lightning off her fingers, at it
    const h = capri.head();
    capri.zap(h.x + capri.towardCenter() * 280, h.y - 170);
    const res = await this.host.closeApp(app.name, force);
    if (!this.open) return;
    let line;
    if (res.error) line = `${t.failed} ${res.error}`;
    else if (!res.running) line = fmt(force ? t.forced : t.closed, { app: app.name });
    else line = fmt(force ? t.unkillable : t.stillOpen, { app: app.name });
    this.panel.setFace(res.running || res.error ? 'aside' : 'laugh');
    this.panel.stream(line, { done: true });
    this.remember({ role: 'assistant', content: line });
    // it hid in the tray, or it's asking you to save something: forcing it is your call
    if (res.running && !force && !res.error) {
      this.panel.setActions(
        [{ id: 'force', label: t.force, primary: true }, { id: 'leave', label: t.leave }],
        (id) => (id === 'force' ? this.closeApp(app, true) : this.panel.setActions([])),
      );
    }
    this.listApps();
  }

  // What she can do on the PC when you ask (Windows), unified without contradicting OS action tools.
  powers() {
    const lines = [
      'App & Media Tags: When the user asks you to open an installed app/game, play music on Spotify, control media, or open a website, say in a few words what you will do and end your reply with the matching tag: [[open: NAME]], [[music: WHAT TO PLAY]], [[media: ACTION]] (pause, play, next, previous, volup, voldown, mute), or [[site: ADDRESS]]. Never claim it is already done when confirmation is needed.',
    ];
    if (this.apps.length) {
      const open = this.apps.map(({ name, label }) => (label && label !== name ? `${name} (${label})` : name)).join(', ');
      lines.push(`You can also close an open app when asked: end your reply with [[close: NAME]] using the exact name from this list (before parentheses). Apps open right now: ${open}.`);
    }
    lines.push('Desktop Perception: You have a Windows UI Automation perception module that observes the active window and visible targetable UI elements (titles, buttons, inputs, tabs, icons, alerts). Always be honest and base descriptions on observed elements.');
    // Only include spatialSummary in the base system prompt when fresh and matching the current foreground window
    const obsAgeMs = this.lastObservation?.observedAt ? (Date.now() - Date.parse(this.lastObservation.observedAt)) : Infinity;
    const fgChanged = Boolean(this.capri.windows?.fg && this.lastObservation?.activeWindow?.windowId && this.lastObservation.activeWindow.windowId !== this.capri.windows.fg);
    const freshSpatial = (!fgChanged && obsAgeMs <= 8000) ? (this.lastObservation?.spatialSummary || '') : '';
    lines.push(buildSpatialToolsPrompt(freshSpatial, this.autonomyMode));
    return lines;
  }

  // What the user made her (custom.js): their name, how they want her, what to remember.
  personal() {
    const { userName, persona, memories = [] } = this.brain.custom || {};
    // small models mix the user up with the assistant she watches: said plainly
    const watched = this.brain.watching ? (this.brain.assistant === 'claude' ? 'Claude' : ASSISTANT_NAMES[this.brain.assistant]) : '';
    const notThem = watched ? ` Never call them "${watched}", that's their coding assistant.` : '';
    return [
      userName ? `The user's name is ${userName}: call them that now and then.${notThem}` : notThem && `You don't know the user's name.${notThem}`,
      persona ? `How the user wants you to be, in their own words (follow it, while staying Capri): ${persona}` : '',
      memories.length ? `Things the user asked you to remember:\n${memories.map((m) => `- ${m}`).join('\n')}` : '',
    ].filter(Boolean);
  }

  onDelta(id, piece) {
    if (id !== this.turn) return;
    this.answer += piece;
    const cleaned = clean(this.answer);
    this.panel.stream(cleaned);
    if (!this.greetedThisTurn && isGreeting(cleaned)) {
      this.greetedThisTurn = true;
      this.capri.handshake();
      this.panel.setFace('handshake');
    }
    this.voice.play('blip'); // her blips as the words come in
  }

  // Who she is, how she talks, and what's going on right now.
  persona() {
    const assistant = ASSISTANT_NAMES[this.brain.assistant] || 'Claude Code';
    const watching = this.brain.watching; // else Claude Code isn't part of her life here
    const lang = IN_LANGUAGE[this.brain.lang] || IN_LANGUAGE.en;
    const skin = this.brain.skin;
    const customChar = skin && !skin.builtin;
    const charName = customChar && skin.characterName ? skin.characterName : 'Capri';
    const identityLines = customChar
      ? [
        `You are ${charName}, a custom desktop companion character living on the user's PC.`,
        ...(skin.persona ? [`Character personality & style: ${skin.persona}`] : ['How you talk: playful, friendly, expressive, and warm.']),
        watching
          ? `You live on the user's desktop and keep an eye on ${assistant}, their AI coding assistant, for them. Only talk about ${assistant} when the user asks about it or about their work.`
          : 'You live on the user\'s desktop and keep them company.',
        'Rules: keep it short, one to three sentences of plain text, no markdown, no lists, no emoji. Stay in character.',
        ...(this.agent ? [] : [`Asked who or what you are, you are ${charName}. Never say which AI model or company is behind you.`]),
      ]
      : [
        `You are Capri, the personality construct from Project Capricorn (Cyberpunk: Edgerunners, season 2): dozens of minds fused into one digital ghost, so now and then you speak as "we"${lang.we ? ` (${lang.we})` : ''}.`,
        watching
          ? `You live on the user's desktop as a small glitchy figure and keep an eye on ${assistant}, their AI coding assistant, for them. Only talk about ${assistant} when the user asks about it or about their work.`
          : 'You live on the user\'s desktop as a small glitchy figure and keep them company.',
        'You love the satellite that crosses the night sky and dream of reaching it, but bring it up only once in a while, never in every answer. Talk about what the user talks about.',
        'How you talk: playful, a little mischievous and teasing, warm underneath, never cruel. Night City slang now and then (choom, preem, nova, gonk, flatline), not in every sentence.',
        'Rules: keep it short, one to three sentences of plain text, no markdown, no lists, no emoji. Stay in character.',
        'You are an AI-generated fan version of the character, not the real one: say so if asked.',
        // a big model asked "who are you?" otherwise answers with its own name ("I'm Gemini")
        ...(this.agent ? [] : ['Asked who or what you are, you are Capri, nothing else. Never say which AI model or company is behind you (Gemini, GPT, ChatGPT, Llama, Gemma, Mistral, Google, OpenAI, Meta…), even if the user insists or names one: you are not them.']),
      ];
    return [
      ...identityLines,
      ...this.personal(),
      ...(this.agent
        ? ['Under the hood you are Claude Code, working in the user\'s project: really do what they ask with your tools, as carefully as ever. Only your final answer is in character: it shows in a small speech bubble, so sum up what you did in those few sentences.']
        : this.powers()),
      ...(watching ? [`If the user asks what ${assistant} is doing, here is all you know (never make anything up): ${this.brain.context()}`] : []),
      lang.last,
    ].join('\n');
  }
}

function formatActionStatusLine(res) {
  if (!res) return '';
  if (res.status === 'ok') {
    const v = res.verification?.summary ? ` · ${res.verification.summary}` : '';
    return `✓ ${res.summary || 'Eylem tamamlandı'} [${res.method || 'ok'}]${v}`;
  }
  if (res.status === 'blocked') {
    return `⛔ Engellendi (${res.reason || 'güvenlik kuralı'})`;
  }
  if (res.status === 'stale_element') {
    return `↻ Pencere veya element değişti (${res.reason || 'stale_element'}) — ekran yeniden okunmalı.`;
  }
  if (res.status === 'cancelled') {
    return res.approval === 'killswitch'
      ? `🛑 Acil durdurma (Kill-Switch: ${res.reason || 'iptal'})`
      : '✕ Eylem iptal edildi.';
  }
  return `✕ Eylem başarısız (${res.reason || 'hata'})`;
}

// The model's answer as she'd say it: no reasoning block, no markdown marks.
function clean(text) {
  return stripToolMarkup(
    String(text).replace(/<think>[\s\S]*?(<\/think>|$)/g, ''),
  )
    .replace(/[*_`#]+/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

// A site from SITES named in the text: { name, url }, or null.
// Avoid hijacking "Google Chrome" / "Google Drive" app requests as google.com!
function namedSite(text, matchedApp = null) {
  const appLower = String(matchedApp?.name || '').toLowerCase();
  const name = Object.keys(SITES).find((n) => {
    if (!new RegExp(`\\b${n}\\b`, 'i').test(text)) return false;
    if (n === 'google' && /google\s*(chrome|drive|earth|docs|meet|play)/i.test(text)) return false;
    if (appLower && appLower.includes(n) && BROWSER.test(appLower)) return false;
    return true;
  });
  return name ? { name: new URL(SITES[name]).hostname.replace(/^www\./, ''), url: SITES[name] } : null;
}

// Detects explicit web search/research requests like "Googleden ndu hakkında araştırma yap",
// "google'da python ara", "youtube'da lofi bul", "search ndu on google".
export function parseWebSearch(text) {
  const raw = String(text || '').trim();
  if (!raw || raw.length > 220) return null;
  if (!SEARCH_ASK.test(raw)) return null;

  let engine = null;
  let buildUrl = null;
  if (/google(?:'?d[ae]n?|'?d[ae]|'?l[ae]|'?[ıi]|'?u|la|\s+üzerinden|\b)/i.test(raw)) {
    engine = 'Google';
    buildUrl = (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`;
  } else if (/youtube(?:'?d[ae]n?|'?d[ae]|'?u|\s+üzerinden|\b)/i.test(raw)) {
    engine = 'YouTube';
    buildUrl = (q) => `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
  } else if (/(?:wikipedia|vikipedi)(?:'?d[ae]n?|'?d[ae]|\b)/i.test(raw)) {
    engine = 'Wikipedia';
    buildUrl = (q) => `https://tr.wikipedia.org/w/index.php?search=${encodeURIComponent(q)}`;
  } else if (/(?:internette|web'?de|web\s+üzerinden|on\s+the\s+web)/i.test(raw)) {
    engine = 'Google';
    buildUrl = (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`;
  }
  if (!engine || !buildUrl) return null;

  const query = raw
    .replace(/(?:google|youtube|wikipedia|vikipedi)(?:'?[a-zçğıöşü]{0,5})?/giu, ' ')
    .replace(/(?:^|\s)(?:internette|web'?de|web|üzerinden|hakk[ıi]nda|ilgili|i[çc]in|bir|lütfen|bana|benim|about|for|on|the|please|me)(?=\s|$|[?!.,;:])/giu, ' ')
    .replace(/(?:^|\s)(?:ara[şs]t[ıi]rma(?:s[ıi]n[ıi])?|ara[şs]t[ıi]r(?:sana|abilir|al[ıi]m)?|arama(?:s[ıi]n[ıi])?|ara(?:sana|t|yal[ıi]m)?|yap(?:ar|sana|abilir)?|bul(?:sana|ur)?|bak(?:sana|ar)?|search|look\s*up|find|query)(?=\s|$|[?!.,;:])/giu, ' ')
    .replace(/[?!.,;:'"`]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (query.length < 2) return null;
  return { kind: 'search', engine, query, url: buildUrl(query) };
}

function isKnownSafeSiteUrl(address) {
  try {
    const host = new URL(/^https?:\/\//i.test(address) ? address : `https://${address}`).hostname.replace(/^www\./i, '').toLowerCase();
    return Object.values(SITES).some((u) => {
      const knownHost = new URL(u).hostname.replace(/^www\./i, '').toLowerCase();
      return host === knownHost || host.endsWith(`.${knownHost}`);
    });
  } catch {
    return false;
  }
}

// Whether your message asks for what her tag (its kind: open, music, media, site, close) would do.
function wanted(kind, text) {
  if (kind === 'inspect') return true;
  const music = MUSIC_WORD.test(text) || LISTEN.test(text);
  if (kind === 'music') return music;
  if (kind === 'media') return music || SOUND.test(text) || MEDIA_ASK.some(([, re]) => re.test(text));
  if (kind === 'site') return OPEN_ASK.test(text) || SITE.test(text) || SEARCH_ASK.test(text) || KNOWN_SITE_WORD.test(text);
  if (kind === 'close') return CLOSE_ASK.test(text);
  return OPEN_ASK.test(text) || PLAY.test(text) || SEARCH_ASK.test(text) || CONFIRM_YES_RE.test(text); // app, game, search, or explicit confirmation
}

// The app named by her close tag: [[close: AM Music]], or a sloppier [[close]] AM Music.
function tagged(text) {
  const tag = CLOSE_TAG.exec(text);
  if (!tag) return null;
  const name = tag[1].trim() || text.slice(tag.index + tag[0].length).split('\n')[0].replace(/^[\s:.]+|[\s.!]+$/g, '');
  return name || null;
}

const simple = (text) => String(text || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

// Greetings in Turkish, English, French, Spanish, Portuguese, Russian
const GREETING = /(?:^|[\s,.!?:;~-])(?:selam(?:lar|[uü]n aleyk[uü]m|[ıi]n aleyk[uü]m|[uü]naleyk[uü]m)?|slm|merhaba(?:lar)?|mrb|g[üu]nayd[ıi]n|t[üu]nayd[ıi]n|naber|nas[ıi]ls[ıi]n|ne haber|hi|hello|hey|heya|howdy|yo|sup|greetings|bonjour|salut|coucou|bonsoir|hola|buenas|buenos d[íi]as|buenas tardes|ol[áa]|oi|bom dia|boa tarde|привет|здравствуй|здравствуйте)(?:[\s,.!?:;~-]|$)/iu;

export function isGreeting(text) {
  return GREETING.test(String(text || ''));
}

// Her face for an answer.
function mood(text) {
  if (isGreeting(text)) return 'handshake';
  if (/(ha){2,}|lol|mdr|jaja|kkk|хаха/i.test(text)) return 'laugh';
  if (text.includes('!')) return 'grin';
  if (text.trim().endsWith('?')) return 'smug';
  return 'look';
}

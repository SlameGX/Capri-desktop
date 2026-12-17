import { Capri } from './capri.js';
import { FxLayer, GRAB_FRAMES } from './fx.js';
import { Chip, Mask } from './chip.js';
import { Panel } from './panel.js';
import { Voice } from './voice.js';
import { Brain } from './brain.js';
import { Guide } from './guide.js';
import { Mission } from './mission.js';
import { Chat } from './chat.js';
import { Setup } from './setup.js';
import { Custom } from './custom.js';
import { Inspector } from './inspector.js';
import { DebugOverlay } from './debug-overlay.js';
import { createAudioReactor } from './audioReactor.js';
import { linesFor } from './lines.js';
import { pick, fmt, reducedMotion, rand } from './util.js';

const host = window.host;

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

// close-ups of her for the cut-ins, frames of the show (tools/build-cutins.py)
const CUTINS = ['grin', 'laugh', 'eyes', 'many', 'look'];
const WATCH_MS = 2000; // how often she checks the pointer still reaches her

// what you made her, from the config (custom.js)
const mine = (cfg) => ({ userName: cfg.userName || '', persona: cfg.persona || '', myLines: cfg.myLines || [], memories: cfg.memories || [] });

async function loadSkinAssets(skin) {
  const fallbackSprite = '../../assets/miyori/sprite-front.png';
  const frontUrl = skin?.sprites?.front || skin?.spriteUrl || fallbackSprite;
  const image = await loadImage(frontUrl).catch(() => loadImage(fallbackSprite));
  const loadOptional = (url) => (url ? loadImage(url).catch(() => null) : Promise.resolve(null));
  const [leftImage, rightImage, leftBodyImage, rightBodyImage, leftArmImage, rightArmImage, ...cutinEntries] = await Promise.all([
    loadOptional(skin?.sprites?.left),
    loadOptional(skin?.sprites?.right),
    loadOptional(skin?.sprites?.leftBody),
    loadOptional(skin?.sprites?.rightBody),
    loadOptional(skin?.sprites?.leftArm),
    loadOptional(skin?.sprites?.rightArm),
    ...CUTINS.map(async (name) => {
      const url = skin?.cutins?.[name] || `../../assets/miyori/cutin-${name}.png`;
      const img = await loadImage(url).catch(() => loadImage(`../../assets/miyori/cutin-${name}.png`).catch(() => null));
      return [name, img];
    }),
  ]);
  return {
    image,
    sprites: {
      front: image,
      left: leftImage,
      right: rightImage,
      leftBody: leftBodyImage,
      rightBody: rightBodyImage,
      leftArm: leftArmImage,
      rightArm: rightArmImage,
    },
    cutins: Object.fromEntries(cutinEntries),
  };
}

async function boot() {
  const config = await host.getConfig();
  const initialSkin = await host.getSkin(config.skin).catch(() => null);
  const [skinAssets, intro] = await Promise.all([
    loadSkinAssets(initialSkin),
    // her intro: Miyori grabbing the screen, and its drawings with her mouth and arm moving
    Promise.all(GRAB_FRAMES.map((name) => loadImage(`../../assets/miyori/intro-${name}.webp`).catch(() => null)))
      // decoded now, not the first time each one shows up (a hitch right on "hi", on the wave)
      .then((cels) => Promise.all(cels.map((cel) => cel && createImageBitmap(cel))))
      .then((cels) => (cels[0] ? Object.fromEntries(GRAB_FRAMES.map((name, i) => [name, cels[i]])) : null)),
    document.fonts.load('600 16px "Chakra Petch"'),
    document.fonts.load('400 11px "JetBrains Mono"'),
  ]);
  const { image, sprites, cutins } = skinAssets;
  let activeSkinId = initialSkin?.id || config.skin || 'miyori-default';
  document.documentElement.lang = config.lang;
  // her animations: like Windows, full or reduced (her menu)
  const applyMotion = (setting) => {
    reducedMotion.setting = setting || 'auto';
    document.documentElement.dataset.motion = reducedMotion.matches ? 'reduced' : 'full';
  };
  applyMotion(config.motion);
  reducedMotion.onSystemChange(() => applyMotion(reducedMotion.setting));

  const fx = new FxLayer(document.getElementById('fx'), {
    cutins,
    intro,
    skin: initialSkin,
  });
  fx.resize(innerWidth, innerHeight);
  // how far the top of the taskbar is from the bottom of her window: she covers it too while she
  // rests on it (the floor she stands on stays its top)
  let floorGap = config.floorGap ?? 0;
  const chip = new Chip(document.getElementById('chip'));
  chip.place(innerWidth, innerHeight - floorGap);
  const mask = new Mask(document.getElementById('mask'));

  const voice = new Voice();
  voice.configure(config);
  host.listSounds().then((list) => list.length && voice.loadCustom(list));

  const panel = new Panel({
    panel: document.getElementById('panel'),
    ticker: document.getElementById('ticker'),
    labels: linesFor(config.lang, config.assistant),
  });
  if (initialSkin) panel.setSkin(initialSkin);

  const capri = new Capri({
    root: document.getElementById('capri'),
    canvas: document.getElementById('sprite'),
    image,
    sprites,
    skin: initialSkin,
    fx,
    voice,
  });
  capri.wander = config.wander;
  capri.possessWindows = config.possess;
  capri.restOn = config.rest || 'corner';
  capri.setView(innerWidth, innerHeight, innerHeight - floorGap);
  capri.setScale(config.scale);

  const debugOverlay = new DebugOverlay(document.getElementById('debug-overlay'), { capri, host });
  debugOverlay.resize(innerWidth, innerHeight);
  debugOverlay.setAutonomyMode(config.autonomyMode || 'confirm-all');
  debugOverlay.setEnabled(Boolean(config.debugOverlay));
  capri.onDebugState = () => debugOverlay.scheduleDraw();
  capri.onTargetChange = () => debugOverlay.scheduleDraw();

  const mission = new Mission();
  const brain = new Brain({ capri, panel, voice, host, mission, lang: config.lang, assistant: config.assistant });
  brain.skin = initialSkin;

  const applySkin = async (skinId, { announce = false } = {}) => {
    const skin = await host.getSkin(skinId).catch(() => null);
    if (!skin) return;
    activeSkinId = skin.id;
    const assets = await loadSkinAssets(skin);
    capri.setSkin(assets.sprites, skin);
    panel.setSkin(skin);
    fx.setCutins(assets.cutins);
    fx.setSkin(skin);
    brain.skin = skin;
    if (announce) {
      voice.play('hello');
      capri.perform('hop');
      panel.say({
        kind: 'info',
        face: 'smug',
        badge: 'SKIN',
        line: `${skin.name}`,
        quote: skin.description,
        hold: 3600,
      });
    }
  };

  // Click-through everywhere except on her body, the panel and her biochip.
  let interactive = false;
  let mouse = null;
  const setInteractive = (on) => {
    if (on === interactive) return;
    interactive = on;
    host.setInteractive(on);
  };
  const onChip = () => Boolean(chip.visible && mouse && chip.contains(mouse.x, mouse.y, 0));
  const refreshHit = () => {
    if (capri.dragging) return setInteractive(true);
    if (!mouse) return setInteractive(false);
    const r = panel.visible ? panel.rect() : null;
    const onPanel = Boolean(r && mouse.x >= r.left && mouse.x <= r.right && mouse.y >= r.top && mouse.y <= r.bottom);
    document.body.style.cursor = onChip() ? 'pointer' : '';
    return setInteractive(Boolean(onPanel || capri.hit(mouse.x, mouse.y) || onChip()));
  };
  // Her biochip: her eyes on it follow the pointer over it, and she comes out when you click it
  // (only then, so the pointer passing through that corner doesn't call her back).
  // Her mask, asleep: the pointer coming over it stirs her, and a moment of that wakes her up.
  let wakeTimer = 0;
  const comeOut = () => {
    if (capri.stowed) host.setConfig({ visible: true }); // the tray and Ctrl+Alt+C follow
    capri.unstow();
  };
  const hoverChip = () => {
    chip.pointer = chip.visible && mouse && chip.contains(mouse.x, mouse.y) ? mouse : null;
    const near = mask.visible && mouse && mask.contains(mouse.x, mouse.y, 30);
    mask.pointer = near ? mouse : null;
    if (!near) {
      clearTimeout(wakeTimer);
      wakeTimer = 0;
    } else if (!wakeTimer) {
      wakeTimer = setTimeout(() => {
        wakeTimer = 0;
        if (capri.dormant) capri.wake();
      }, 400);
    }
  };
  let lastMove = 0;
  window.addEventListener('mousemove', (e) => {
    lastMove = performance.now();
    mouse = { x: e.clientX, y: e.clientY };
    refreshHit();
    hoverChip();
  });
  document.addEventListener('mouseleave', () => {
    mouse = null;
    refreshHit();
    hoverChip();
  });
  // Where the pointer really is, every couple of seconds: if it moved over her window and no
  // mousemove came, the hook that brings it to her is gone (Windows drops it without a word, after
  // sleep say), and main.js puts in a new one.
  let seen = null;
  let rearmedAt = -Infinity;
  setInterval(async () => {
    const at = await host.cursor().catch(() => null);
    const before = seen;
    seen = at;
    if (!at?.inside || !before?.inside || (at.x === before.x && at.y === before.y)) return;
    const now = performance.now();
    if (now - lastMove < WATCH_MS * 1.5 || now - rearmedAt < 20000) return;
    rearmedAt = now;
    host.rearm();
  }, WATCH_MS);
  window.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (chip.visible && chip.contains(e.clientX, e.clientY, 0)) host.openMenu();
  });
  window.addEventListener('click', (e) => {
    if (chip.visible && chip.contains(e.clientX, e.clientY, 0)) comeOut();
  });

  // wiring
  capri.onMove = (head) => {
    // pointing at something: the panel goes on her other side, so it doesn't cover it
    panel.setAnchor({ ...head, lean: capri.pointing ? -capri.pointing.dir : 0 }, capri.view);
    // she may have moved out from under a still pointer: never leave a dead click zone behind
    refreshHit();
  };
  capri.onTeleport = (phase) => (phase === 'start' ? panel.suspend() : panel.resume());
  capri.onDragState = (dragging) => host.setPetDragging?.(dragging);
  capri.chipAt = () => chip.center();
  capri.onStow = () => {
    chip.setMode(capri.mode);
    chip.show();
  };
  capri.onUnstow = () => chip.hide();
  capri.onDoze = (phase, face) => {
    if (phase === 'start') {
      mask.place(face.x, face.y, capri.scale * 1.1);
      mask.show();
    } else if (phase === 'waking') {
      mask.wake();
    } else {
      mask.hide();
    }
  };
  capri.onMode = (mode, prev) => chip.setMode(mode, prev);
  // now and then she says something about the satellite: while she looks at it, or once
  // the red light has gone up (never during, nothing should cover that)
  capri.onGaze = (when) => {
    const lines = when === 'end' ? brain.t.uplink : brain.t.gaze;
    if (!panel.visible && Math.random() < (when === 'end' ? 0.6 : 0.4)) panel.say({ kind: 'info', line: pick(lines), hold: 3800 });
  };
  const mouthStrengthForChar = (ch) => (/[aeıioöuüAEIİOÖUÜ]/.test(String(ch || '')) ? 0.95 : 0.58);
  panel.onChar = (kind, ch) => {
    voice.play('blip', { mood: kind });
    capri.pulseMouth?.(mouthStrengthForChar(ch));
  };
  panel.onStreamChar = (ch) => capri.pulseMouth?.(mouthStrengthForChar(ch));
  panel.onTalk = (talking) => {
    capri.setTalking?.(talking);
    if (talking) capri.perform('talk');
  };
  capri.onMenu = () => host.openMenu();

  // Her guide (guide.js): her welcome on first launch, and "How does it work?" in her menu,
  // where she takes you to things and points at them.
  const guide = new Guide({ capri, panel, voice, host, brain });
  // Talking to her (chat.js): "Talk to her" in her menu, or the button when you click her idle.
  const chat = new Chat({ capri, panel, voice, host, brain });
  chat.autonomyMode = config.autonomyMode || 'confirm-all';

  capri.onClick = () => {
    if (chat.open) {
      if (panel.minimized) panel.setMinimized(false, { user: true });
      else if (chat.activeSession) panel.setMinimized(true, { user: true });
      else panel.hide();
      return;
    }
    if (panel.visible) panel.hide();
    else brain.status();
  };

  let ouchBadgeTimer = 0;
  const showOuch = (ouchText) => {
    voice.play('ouch');
    capri.hurt();
    // Never evict an open chat or running TaskSession with the OUCH alert bubble!
    if (chat.open || chat.activeSession) {
      clearTimeout(ouchBadgeTimer);
      panel.setFace('wide');
      panel.setBadge?.('OUCH~');
      ouchBadgeTimer = setTimeout(() => {
        if (!chat.open) return;
        panel.setBadge?.(chat.activeSession ? `${chat.activeSession.currentStep || 1}/${chat.activeSession.maxSteps}` : (brain.t.chat?.badge || 'CHAT'));
      }, 1400);
      return;
    }
    panel.say({
      kind: 'alert',
      face: 'wide',
      badge: 'OUCH',
      line: ouchText,
      hold: 2400,
      preserveChat: true,
    });
  };
  capri.onFlingHit = (hits) => showOuch(Array(hits).fill('Ouch~').join(' '));
  capri.onTripFall = () => showOuch('Ouch~');
  const inspector = new Inspector({ panel, host, capri, voice, brain });
  chat.inspector = inspector;
  chat.onSpatialObservation = (obs) => debugOverlay.setObservation(obs);
  host.onDesktopObservation?.((obs) => debugOverlay.setObservation(obs));
  host.getDesktopObservation?.().then((obs) => obs && debugOverlay.setObservation(obs)).catch(() => {});
  host.onActionLog?.(({ entry, log }) => debugOverlay.setActionLog(log, entry));
  host.actionLog?.().then((log) => Array.isArray(log) && debugOverlay.setActionLog(log, log[0] || null)).catch(() => {});
  host.onActionKillSwitch?.((info) => {
    chat.stopActiveSession?.(info?.reason || 'killswitch');
    chat.cancelPendingConfirmation();
    capri.onKillSwitch();
    if (chat.open) {
      panel.setMinimized?.(false);
      panel.setFace('wide');
      panel.setBadge?.('KILL-SWITCH');
      panel.setQuote(`🛑 Acil durdurma: tüm eylemler iptal edildi (${info?.reason || 'iptal'}).`);
      return;
    }
    panel.say({
      kind: 'alert',
      face: 'wide',
      badge: 'KILL-SWITCH',
      line: `Acil durdurma: tüm eylemler iptal edildi (${info?.reason || 'iptal'}).`,
      hold: 3600,
    });
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (chat.pendingConfirmation) chat.cancelPendingConfirmation();
      host.actionAbort?.('escape_key');
    }
  });
  brain.onTalk = () => chat.start();
  // Getting her chat going with buttons (setup.js): Ollama and a model, a key, or an address
  const setup = new Setup({ guide, panel, host, brain, capri, voice });
  guide.setup = setup;
  guide.onTalk = () => chat.start();
  chat.onSetup = (status) => setup.chat(status);
  chat.onBetterModel = () => setup.better();
  setup.onReady = () => chat.start();
  // What she calls you, how she is, your lines, what she remembers (custom.js)
  const custom = new Custom({ guide, host, brain, capri, voice });
  guide.custom = custom;
  brain.custom = mine(config);

  // System audio / music reaction (only runs when idle & non-busy; deferred until after intro to avoid startup hitch)
  capri.canMusicReact = () => {
    if (panel.visible) return 'panel';
    if (chat.open) return 'chat';
    if (chat.activeSession) return 'taskSession';
    if (guide.running) return 'guide';
    if (brain.busySessions.length) return 'brainBusy';
    return true;
  };
  let musicReactionEnabled = config.musicReaction !== false;
  let audioStartDeferredTimer = 0;
  let audioBootReady = false;
  const audioReactor = createAudioReactor({
    onMusicStateChange: (playing) => capri.setMusicPlaying(playing),
    onLevel: (level) => capri.setMusicLevel(level),
    onBeat: (intensity, meta) => capri.pulseMusicBeat(intensity, meta),
    getReactionStatus: () => {
      const reason = capri.musicBlockReason();
      return { canReact: reason === null, blockReason: reason || 'none' };
    },
  });
  window.addEventListener('beforeunload', () => {
    clearTimeout(audioStartDeferredTimer);
    audioReactor.stop();
  });
  // the first Claude Code event that ever reaches her: so you know it worked
  brain.linked = config.linked;
  brain.watching = config.claude !== false;
  brain.onLinked = () => {
    host.setConfig({ linked: true, welcomed: true });
    voice.play('hello');
    capri.perform('hop');
    panel.say({ kind: 'done', badge: 'LINK', line: brain.t.welcome.linked, hold: 6000 });
  };

  // The demo's second half, after its fake Claude session: everything she does on her own, one
  // after the other, a line before each.
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (done, max = 15000) => {
    for (const t0 = Date.now(); !done() && Date.now() - t0 < max;) await wait(100);
  };
  const free = () => !capri.busy && !capri.act && capri.stance !== 'fall';
  brain.onShowcase = async () => {
    const t = brain.t.showcase;
    const caption = (line) => panel.say({ kind: 'info', line, hold: 2200 });
    capri.nextMove = capri.nextGaze = performance.now() + 120000; // nothing of her own in between
    if (capri.stowed) await capri.unstow();
    if (capri.dormant) capri.wake();
    await until(free);
    panel.hide();

    caption(t.minds);
    await wait(1000);
    await capri.perform('split');
    await wait(900);

    caption(t.zap);
    await wait(1000);
    const h = capri.head();
    capri.zap(h.x + capri.towardCenter() * 280, h.y - 170);
    await wait(1800);

    panel.hide();
    if (capri.gaze({ big: true })) await until(() => !capri.sky);
    await wait(2500);

    // a little terminal opens for her to take over, and closes under her once she's done with it
    if (capri.possessWindows && (await host.demoWindow(true))) {
      const top = () => capri.windows.wins.find((w) => capri.canSit(w)); // it opens on top of everything
      await until(top, 4000);
      const win = top();
      const seat = win && { win, dx: win.w * 0.4 };
      if (seat) {
        panel.hide();
        await capri.sitOn(seat);
        await until(free);
        caption(t.possess);
        await wait(1400);
        panel.hide();
        await capri.possess();
        await wait(1800);
      }
      host.demoWindow(false);
      await wait(400);
      await until(free); // she may have fallen off it
      await wait(900);
    }

    caption(t.sleep);
    await wait(1400);
    panel.hide();
    capri.setMode('sleep');
    await wait(2500); // dozing off
    await capri.doze();
    await wait(4500);
    capri.wake();
    await until(free);
    await wait(1200);

    caption(t.chip);
    await wait(1600);
    panel.hide();
    await capri.stow();
    await wait(3500);
    await capri.unstow();
    await wait(600);
    panel.say({ kind: 'info', line: t.end, hold: 5000 });
  };

  host.onClaudeEvent((evt) => brain.handle(evt));
  host.onWindows((data) => {
    capri.setWindows(data);
    brain.onWindows(data);
    debugOverlay.setWindows(data);
  });
  // the windows as they are now: the watcher only speaks again when something changes
  host.windowsNow().then((data) => {
    if (data) {
      capri.setWindows(data);
      debugOverlay.setWindows(data);
    }
  });

  host.onResize(({ width, height, gap = 0 }) => {
    floorGap = gap;
    fx.resize(width, height);
    debugOverlay.resize(width, height);
    chip.place(width, height - gap);
    capri.setView(width, height, height - gap);
  });
  window.addEventListener('resize', () => {
    fx.resize(innerWidth, innerHeight);
    debugOverlay.resize(innerWidth, innerHeight);
    chip.place(innerWidth, innerHeight - floorGap);
    capri.setView(innerWidth, innerHeight, innerHeight - floorGap);
  });

  host.onConfig((cfg) => {
    voice.configure(cfg);
    capri.wander = cfg.wander;
    capri.possessWindows = cfg.possess;
    capri.restOn = cfg.rest || 'corner';
    chat.autonomyMode = cfg.autonomyMode || 'confirm-all';
    debugOverlay.setEnabled(Boolean(cfg.debugOverlay));
    debugOverlay.setAutonomyMode(chat.autonomyMode);
    applyMotion(cfg.motion);
    musicReactionEnabled = cfg.musicReaction !== false;
    if (audioBootReady) {
      if (musicReactionEnabled && !audioReactor.isRunning()) audioReactor.start();
      else if (!musicReactionEnabled && audioReactor.isRunning()) audioReactor.stop();
    } else if (!musicReactionEnabled) {
      clearTimeout(audioStartDeferredTimer);
    }
    if ((cfg.claude === false && brain.watching) || cfg.assistant !== brain.assistant) {
      guide.answer(null);
      panel.hide();
      capri.stopPointing();
      brain.replyFor = null;
      brain.linked = cfg.linked;
      // no longer watching Claude Code: whatever it was in the middle of is no business of hers
      brain.sessions.clear();
      panel.setTicker(null);
      if (capri.mode === 'work' || capri.mode === 'alert') capri.setMode('idle');
    }
    brain.watching = cfg.claude !== false;
    brain.custom = mine(cfg);
    brain.assistant = cfg.assistant;
    panel.labels = linesFor(cfg.lang, cfg.assistant);
    if (cfg.scale !== capri.scale) capri.setScale(cfg.scale);
    if (cfg.lang !== brain.lang) {
      brain.lang = cfg.lang;
      panel.labels = linesFor(cfg.lang, cfg.assistant);
      document.documentElement.lang = cfg.lang;
    }
    if (cfg.skin && cfg.skin !== activeSkinId) {
      applySkin(cfg.skin, { announce: true });
    }
  });

  host.onCommand(async (cmd) => {
    const t = brain.t;
    switch (cmd.name) {
      case 'skinReload':
        applySkin(cmd.skinId || activeSkinId, { announce: Boolean(cmd.announce) });
        break;
      case 'debugOverlay':
        if (typeof cmd.on === 'boolean') debugOverlay.setEnabled(cmd.on);
        else debugOverlay.toggle();
        break;
      case 'perchOnActiveWindow':
        await capri.perchOnActiveWindow({ walk: Boolean(cmd.walk) });
        break;
      case 'moveToElement':
        if (cmd.bounds) {
          await capri.moveToElement(cmd.bounds, {
            reaction: cmd.reaction || 'point',
            label: cmd.label || '',
            elementId: cmd.elementId || null,
          });
        }
        break;
      case 'returnToGround':
        await capri.returnToGround();
        break;
      case 'say':
        if (cmd.text) {
          capri.wake();
          capri.perform('talk');
          panel.say({ kind: 'info', face: 'look', badge: 'MSG', line: String(cmd.text), hold: 5500 });
        }
        break;
      case 'teleport':
        capri.teleport(capri.spot('random'));
        break;
      case 'testWalk': {
        if (capri.stowed) {
          host.setConfig({ visible: true });
          await capri.unstow();
        }
        capri.wake();
        if (capri.stance === 'peek') await capri.unpeek();
        if (capri.stance === 'wall_hang' || capri.stance === 'climb' || capri.stance === 'wall_slide') {
          capri.stopClimbing();
          capri.settleLanded('stand', null);
        }
        const win = capri.perch ? capri.perchWin(capri.perch.id) : null;
        if (win) {
          capri.walkLedge(win);
        } else {
          const targetX = capri.pos.x > capri.view.w * 0.5
            ? rand(80, capri.view.w * 0.35)
            : rand(capri.view.w * 0.65, capri.view.w - 80);
          capri.walkTo(targetX, { speed: 140 });
        }
        break;
      }
      case 'testClimb': {
        if (capri.stowed) {
          host.setConfig({ visible: true });
          await capri.unstow();
        }
        capri.wake();
        if (capri.stance === 'peek') await capri.unpeek();
        const side = capri.pos.x < capri.view.w * 0.5 ? 'left' : 'right';
        const s = capri.scale;
        const wallX = side === 'left' ? 40 * s + 15 : capri.view.w - (40 * s + 15);
        if (Math.abs(capri.pos.x - wallX) > 120) {
          capri.walkTo(wallX, { climbOnWall: true, speed: 170 });
        } else {
          capri.startClimb(side, { targetY: capri.view.h * 0.38 });
        }
        break;
      }
      case 'testTrip': {
        if (capri.stowed) {
          host.setConfig({ visible: true });
          await capri.unstow();
        }
        capri.wake();
        if (capri.stance === 'peek') await capri.unpeek();
        const s = capri.scale;
        const minX = 40 * s + 15;
        const maxX = capri.view.w - (40 * s + 15);
        const dist = 320;
        const targetX = capri.pos.x < capri.view.w * 0.5
          ? Math.min(maxX, capri.pos.x + dist)
          : Math.max(minX, capri.pos.x - dist);
        capri.walkTo(targetX, { speed: 155, forceTrip: true });
        break;
      }
      case 'testFall': {
        if (capri.stowed) {
          host.setConfig({ visible: true });
          await capri.unstow();
        }
        capri.wake();
        if (capri.stance === 'peek') await capri.unpeek();
        capri.pos.y = Math.max(160, capri.view.h * 0.25);
        capri.fall({ vx: (Math.random() - 0.5) * 60, vy: 0 });
        break;
      }
      case 'testLeap':
      case 'testLeapFlip':
      case 'testLeapSpin':
      case 'testLeapDive': {
        if (capri.stowed) {
          host.setConfig({ visible: true });
          await capri.unstow();
        }
        capri.wake();
        if (capri.stance === 'peek') await capri.unpeek();
        if (capri.stance !== 'wall_hang') {
          const side = capri.pos.x < capri.view.w * 0.5 ? 'left' : 'right';
          capri.hangOnWall(side);
          capri.pos.y = Math.min(capri.pos.y, capri.view.h * 0.45);
        }
        const styleMap = {
          testLeap: 'random',
          testLeapFlip: 'flip',
          testLeapSpin: 'spin',
          testLeapDive: 'dive',
        };
        const style = styleMap[cmd.command] || 'random';
        setTimeout(() => capri.wallLeap(style), 250);
        break;
      }
      case 'testSlide': {
        if (capri.stowed) {
          host.setConfig({ visible: true });
          await capri.unstow();
        }
        capri.wake();
        if (capri.stance === 'peek') await capri.unpeek();
        const side = capri.pos.x < capri.view.w * 0.5 ? 'left' : 'right';
        const s = capri.scale;
        const wallX = side === 'left' ? 40 * s + 15 : capri.view.w - (40 * s + 15);
        capri.pos.x = wallX;
        capri.pos.y = Math.min(capri.pos.y, capri.view.h * 0.35);
        capri.wallSlide();
        break;
      }
      case 'status':
        brain.status();
        break;
      case 'inspect': // "Inspect desktop" in her menu
        inspector.open();
        break;
      case 'customize': // "Make her yours" in her menu
        custom.open();
        break;
      case 'setupChat': // "Set it up with her" in her menu's AI model
        setup.chat();
        break;
      case 'setupKey': // "API key or address" in her menu's AI model, or a service picked there that needs one
        setup.key();
        break;
      case 'setupTelegram':
        setup.telegram();
        break;
      case 'telegramPairPin':
        setup.telegramPin(cmd.pin);
        break;
      case 'telegramLinked':
        capri.perform('hop');
        panel.say({
          face: 'smug',
          line: 'Telefonun Bağlandı!',
          quote: `Telegram hesabın başarıyla eşleştirildi (ID: ${cmd.userId}). Artık sadece seninle konuşacağım!`,
          actions: [{ id: 'ok', label: 'Harika', primary: true }],
        });
        break;
      case 'setupFree': // --dev: Claude Code (or Codex) through Ollama

        setup.free();
        break;
      case 'setupStep': // --dev: one step of her setup on its own (pickModel, pull, pickKeyed, address…)
        guide.scene(() => setup[cmd.step]?.(...(cmd.args || [])));
        break;
      case 'rearmed': // a new mouse hook (main.js): click-through until the pointer comes over her again
        mouse = null;
        refreshHit();
        break;
      case 'rearm': // --dev: as if she'd noticed the pointer no longer reaches her
        host.rearm();
        break;
      case 'loseGl': { // --dev: as if the GPU had been reset (waking from sleep): she goes, then comes back
        const lose = capri.sprite.gl.getExtension('WEBGL_lose_context');
        lose?.loseContext();
        setTimeout(() => lose?.restoreContext(), cmd.ms ?? 1500);
        break;
      }
      case 'answer': { // --dev: as if that button of her panel had been clicked (her chat's too)
        const button = document.querySelector(`.panel__action[data-id="${CSS.escape(cmd.id)}"]`);
        if (button) button.click();
        else guide.answer(cmd.id);
        break;
      }
      case 'assistantChanged': // Claude Code, Codex or Antigravity, picked in her menu
        guide.welcome();
        break;
      case 'welcome': // "How does it work?" in her menu
        guide.menu();
        break;
      case 'forget': // "Forget our conversations" in her menu, maybe with her chat open
        chat.history = [];
        break;
      case 'chat': // "Talk to her" in her menu
        chat.start();
        break;
      case 'report': // "Mission report" in her menu
        if (capri.stowed) {
          host.setConfig({ visible: true });
          await capri.unstow();
        }
        capri.wake();
        if (brain.report()) capri.perform('curious', capri.towardCenter());
        break;
      case 'fakeClaude': { // --dev: the topmost window (the test window) is where a prompt was typed, and you're elsewhere
        const win = capri.windows.wins[0];
        if (win) {
          brain.sessions.set('dev', { id: 'dev', project: 'dev', taskStart: Date.now(), count: 0, files: new Set(), log: [], working: true, waiting: false, window: win.id, seen: Date.now() });
          capri.windows = { ...capri.windows, fg: -1 };
        }
        break;
      }
      case 'guide': // --dev: one topic of her guide (welcome, menu, connect, icon, claude, folder)
        if (cmd.topic === 'welcome') guide.welcome();
        else if (cmd.topic === 'menu') guide.menu();
        else if (typeof guide[cmd.topic] === 'function') guide.scene(() => guide[cmd.topic]());
        break;
      case 'stow': // Ctrl+Alt+C: into her biochip, or back out
        if (cmd.on) capri.stow();
        else capri.unstow();
        break;
      case 'satellite': // the whole sequence, on demand (tray)
        if (capri.stowed) {
          host.setConfig({ visible: true });
          await capri.unstow();
        }
        capri.wake();
        if (capri.stance === 'peek') await capri.unpeek();
        if (!capri.gaze({ big: true })) setTimeout(() => capri.gaze({ big: true }), 1500);
        break;
      case 'hooks':
        if (cmd.ok) panel.say({ kind: 'info', line: cmd.action === 'install' ? t.hooksOk : t.hooksRemoved, hold: 6000 });
        else panel.say({ kind: 'error', line: fmt(t.hooksFail, { error: cmd.error }), hold: 9000 });
        break;
      // --dev helpers
      case 'intro': // her intro again, as when she starts (still: as with Windows' animations off)
        panel.hide();
        await capri.intro(capri.spot('post'), cmd.still ? { still: true } : {});
        break;
      case 'pose':
        capri.debug = cmd.params || null;
        if (cmd.still) capri.nextMove = capri.nextGaze = Infinity; // no wandering off mid-test
        if (cmd.hush) {
          panel.setTicker(null);
          panel.hide();
        }
        if (cmd.scale) capri.setScale(cmd.scale);
        if (cmd.stance) capri.setStance(cmd.stance, cmd);
        if (cmd.at) capri.pos = cmd.at;
        if (cmd.facing) capri.facing = cmd.facing;
        capri.drawFrame();
        break;
      case 'config': // a setting, as if changed from her menu
        host.setConfig(cmd.patch || {});
        break;
      case 'focus': // as if window `fg` had come to the front
        capri.windows = { ...capri.windows, fg: cmd.fg };
        brain.onWindows(capri.windows);
        break;
      case 'freeze':
        capri.hidden = Boolean(cmd.on);
        break;
      case 'act':
        // behaviours by method name (gaze, celebrate, hurt, shed, peek, fall, wanderStep...) or acts by name
        if (cmd.act === 'sit') {
          // pile: n-th window she could sit on from the top of the pile (0: the --dev test window
          // opened last), instead of the usual choice
          const top = cmd.pile !== undefined && capri.windows.wins.filter((w) => capri.canSit(w))[cmd.pile];
          const seat = top ? { win: top, dx: top.w * 0.4 } : capri.pickSeat();
          if (seat) capri.sitOn(seat);
        } else if (typeof capri[cmd.act] === 'function') capri[cmd.act](...(cmd.args || []));
        else capri.perform(cmd.act, cmd.dir || 0);
        break;
      default:
        break;
    }
  });

  // entrance: her face big in the corner says hi, then she dives down to her spot
  // (put away last time: she starts in her biochip)
  if (config.visible === false) capri.stowNow();
  else if (intro) await capri.intro(capri.spot('post'));
  else await capri.materialize(capri.spot('post'));

  // Start audio-only loopback cleanly right after the entrance animation finishes
  audioStartDeferredTimer = setTimeout(() => {
    audioBootReady = true;
    if (musicReactionEnabled && !audioReactor.isRunning()) audioReactor.start();
  }, 300);
  // Windows has its animations off and she's following it: she barely moves. The first time, she
  // says so and asks whether to move anyway (her menu › Animations changes it later).
  if (reducedMotion.setting === 'auto' && reducedMotion.system && !config.motionAsked) {
    const m = brain.t.motion;
    await new Promise((done) => {
      const asked = panel.say({
        kind: 'info',
        face: 'aside',
        guide: true,
        line: m.line,
        quote: m.quote,
        actions: [{ id: 'full', label: m.full, primary: true }, { id: 'reduced', label: m.still }],
        onAction: (id) => {
          host.setConfig({ motion: id, motionAsked: true });
          panel.hide();
          if (id === 'full') capri.perform('hop');
        },
        onLeave: done,
        hold: null,
      });
      if (!asked) done();
    });
  }
  const hooks = await host.hooksStatus();
  // her welcome: the first time, or while she's meant to watch Claude Code and isn't plugged into it
  if (!config.welcomed || (config.claude && !hooks.installed)) guide.welcome();
  else panel.say({ kind: 'info', line: brain.onlineLine(), hold: 4000 });

  // In the evening, after a real day's work, she brings you her report card once, on her own,
  // at a quiet moment.
  setInterval(() => {
    const day = mission.day;
    const quiet = !brain.busySessions.length && !panel.visible && !guide.running && !capri.busy && !capri.act;
    if (new Date().getHours() < 18 || day.reported || day.missions < 3 || !quiet) return;
    if (capri.stowed || capri.dormant || capri.mode === 'sleep') return;
    if (brain.report()) {
      mission.markReported();
      capri.perform('curious', capri.towardCenter());
    }
  }, 60000);
}

boot().catch((err) => {
  console.error('[miyori] boot failed', err);
});

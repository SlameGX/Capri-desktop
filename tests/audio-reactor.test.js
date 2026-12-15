'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

function moduleUrl(file, overrides = {}) {
  let source = fs.readFileSync(file, 'utf8');
  if (overrides[path.basename(file)]) {
    source = overrides[path.basename(file)];
  }
  source = source.replace(/from '(\.\/[^']+)'/g,
    (_, relative) => `from '${moduleUrl(path.resolve(path.dirname(file), relative), overrides)}'`);
  return `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
}

function createFakeAudioEnv() {
  let nowMs = 1000;
  let nextIntervalId = 1;
  const activeIntervals = new Map();
  const createdStreams = [];
  const createdContexts = [];
  const createdAudioElements = [];
  const windowListeners = new Map();

  let currentBins = new Uint8Array(256);

  const fakeWin = {
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set());
      windowListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      windowListeners.get(type)?.delete(fn);
    },
    listenerCount(type) {
      return windowListeners.get(type)?.size || 0;
    },
  };

  function makeTrack(kind, { onStop } = {}) {
    const listeners = new Map();
    return {
      kind,
      label: kind === 'audio' ? 'System audio' : 'Screen',
      readyState: 'live',
      enabled: true,
      stopped: false,
      stop() {
        this.stopped = true;
        this.readyState = 'ended';
        onStop?.(this);
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      listenerCount(type) {
        return listeners.get(type)?.size || 0;
      },
    };
  }

  function makeStream({ withAudio = true, withVideo = true, stopVideoKillsAudio = false } = {}) {
    const audioTracks = withAudio ? [makeTrack('audio')] : [];
    const videoTracks = withVideo
      ? [makeTrack('video', {
        onStop: () => {
          if (stopVideoKillsAudio) {
            for (const a of audioTracks) a.readyState = 'ended';
          }
        },
      })]
      : [];
    const stream = {
      videoTracks,
      audioTracks,
      getVideoTracks: () => videoTracks,
      getAudioTracks: () => audioTracks,
      getTracks: () => [...videoTracks, ...audioTracks],
    };
    createdStreams.push(stream);
    return stream;
  }

  function makeAudioElement() {
    const el = {
      muted: false,
      autoplay: false,
      srcObject: null,
      played: false,
      paused: false,
      removed: false,
      async play() { this.played = true; },
      pause() { this.paused = true; },
      remove() { this.removed = true; },
    };
    createdAudioElements.push(el);
    return el;
  }

  function makeContext({ initialState = 'suspended' } = {}) {
    const ctx = {
      state: initialState,
      resumed: false,
      closed: false,
      destination: { isDestination: true },
      sources: [],
      analysers: [],
      async resume() {
        this.resumed = true;
        this.state = 'running';
      },
      async close() {
        this.closed = true;
        this.state = 'closed';
      },
      createMediaStreamSource(stream) {
        const src = {
          stream,
          connectedTo: [],
          disconnected: false,
          connect(node) { this.connectedTo.push(node); },
          disconnect() { this.disconnected = true; },
        };
        this.sources.push(src);
        return src;
      },
      createAnalyser() {
        const node = {
          fftSize: 0,
          smoothingTimeConstant: 0,
          frequencyBinCount: 256,
          disconnected: false,
          disconnect() { this.disconnected = true; },
          getByteFrequencyData(out) {
            out.set(currentBins.subarray(0, out.length));
          },
        };
        this.analysers.push(node);
        return node;
      },
    };
    createdContexts.push(ctx);
    return ctx;
  }

  return {
    fakeWin,
    createdStreams,
    createdContexts,
    createdAudioElements,
    activeIntervals,
    getNow: () => nowMs,
    advance(ms) { nowMs += ms; },
    setBins(fillFn) {
      const next = new Uint8Array(256);
      fillFn(next);
      currentBins = next;
    },
    stepTicks(reactor, count) {
      for (let i = 0; i < count; i++) {
        nowMs += 50;
        reactor._tick();
      }
    },
    deps: {
      window: fakeWin,
      now: () => nowMs,
      setIntervalFn: (fn, ms) => {
        const id = nextIntervalId++;
        activeIntervals.set(id, { fn, ms });
        return id;
      },
      clearIntervalFn: (id) => {
        activeIntervals.delete(id);
      },
      makeStream,
      makeAudioElement,
      makeContext,
    },
  };
}

test('audioReactor: zero video overhead, hidden muted <audio> sink, hysteresis & calibrated beat detection', async () => {
  const { createAudioReactor, VOLUME_THRESHOLD, MIN_BASS } = await import(
    pathToFileURL(path.join(__dirname, '../src/renderer/js/audioReactor.js')).href
  );
  assert.ok(VOLUME_THRESHOLD <= 6, 'VOLUME_THRESHOLD should detect moderate Windows playback');
  assert.ok(MIN_BASS <= 35, 'MIN_BASS should detect normal bass hits');

  const env = createFakeAudioEnv();
  const stateEvents = [];
  const beatEvents = [];

  const reactor = createAudioReactor({
    window: env.fakeWin,
    now: env.deps.now,
    setIntervalFn: env.deps.setIntervalFn,
    clearIntervalFn: env.deps.clearIntervalFn,
    getDisplayMedia: async () => env.deps.makeStream({ withAudio: true, withVideo: true }),
    createAudioElement: () => env.deps.makeAudioElement(),
    createAudioContext: () => env.deps.makeContext({ initialState: 'suspended' }),
    onMusicStateChange: (playing) => stateEvents.push(playing),
    onBeat: (intensity) => beatEvents.push(intensity),
  });

  const started = await reactor.start();
  assert.equal(started, true);
  assert.equal(reactor.isRunning(), true);
  assert.equal(env.activeIntervals.size, 1);

  // Video track stopped immediately, audio track remains live
  const stream = env.createdStreams[0];
  assert.equal(stream.videoTracks[0].stopped, true);
  assert.equal(stream.audioTracks[0].readyState, 'live');

  // Hidden muted <audio> element pulls frames for AnalyserNode
  const el = env.createdAudioElements[0];
  assert.equal(el.muted, true);
  assert.equal(el.autoplay, true);
  assert.equal(el.srcObject, stream);
  assert.equal(el.played, true);

  // AudioContext resumed, source -> analyser only (never destination)
  const ctx = env.createdContexts[0];
  assert.equal(ctx.resumed, true);
  assert.equal(ctx.analysers[0].fftSize, 512);
  assert.equal(ctx.analysers[0].smoothingTimeConstant, 0.65);
  assert.equal(ctx.analysers[0].minDecibels, -80);
  assert.equal(ctx.analysers[0].maxDecibels, -10);
  assert.deepEqual(ctx.sources[0].connectedTo, [ctx.analysers[0]]);
  assert.equal(ctx.sources[0].connectedTo.includes(ctx.destination), false);

  // Short notification spike (< 1500ms) must NOT trigger music mode
  env.setBins((b) => { b.fill(6, 0, 64); });
  env.stepTicks(reactor, 10); // 500ms
  assert.deepEqual(stateEvents, []);
  assert.equal(beatEvents.length, 0);

  // Ultrasonic-only bins (64..255) must NOT dilute or falsely activate audible volume
  env.setBins((b) => { b.fill(255, 64, 256); });
  env.stepTicks(reactor, 35);
  assert.deepEqual(stateEvents, []);

  // Moderate music signal over audible bins 0..63 (mean = 6 > VOLUME_THRESHOLD = 4) sustained 1500ms triggers music mode
  env.setBins((b) => { b.fill(6, 0, 64); });
  env.stepTicks(reactor, 29); // 1450ms
  assert.deepEqual(stateEvents, []);
  env.stepTicks(reactor, 1); // 1500ms
  assert.deepEqual(stateEvents, [true]);
  assert.equal(reactor.isMusicPlaying(), true);

  // Calling start() while already running is strictly idempotent (zero duplicate streams)
  assert.equal(await reactor.start(), true);
  assert.equal(env.createdStreams.length, 1);

  // Quiet bass below MIN_BASS does not beat
  env.setBins((b) => { b.fill(6, 0, 64); b[0] = 20; b[1] = 20; b[2] = 20; b[3] = 20; });
  env.stepTicks(reactor, 5);
  assert.equal(beatEvents.length, 0);

  // Bass hit (> MIN_BASS and > avgBass * 1.3) triggers beat with clamped [0.2, 1] intensity
  env.setBins((b) => { b.fill(6, 0, 64); b[0] = 110; b[1] = 110; b[2] = 110; b[3] = 110; });
  env.stepTicks(reactor, 1); // +50ms -> beat fires
  assert.equal(beatEvents.length, 1);
  assert.ok(beatEvents[0] >= 0.2 && beatEvents[0] <= 1);

  // Cooldown (320ms) prevents double-triggers within 250ms
  env.stepTicks(reactor, 4); // +200ms
  assert.equal(beatEvents.length, 1);

  // Real rhythmic kicks at ~400ms trigger beats via spectral flux and track dynamic tempo
  const beforeRhythmBeats = beatEvents.length;
  for (let cycle = 0; cycle < 4; cycle++) {
    // quiet trough between kicks (6 ticks = 300ms)
    env.setBins((b) => { b.fill(40, 0, 64); b[0] = 90; b[1] = 90; b[2] = 90; b[3] = 90; });
    env.stepTicks(reactor, 6);
    // kick hit (2 ticks = 100ms) -> 400ms per beat
    env.setBins((b) => { b.fill(110, 0, 64); b[0] = 205; b[1] = 205; b[2] = 205; b[3] = 205; });
    env.stepTicks(reactor, 2);
  }
  assert.ok(beatEvents.length >= beforeRhythmBeats + 3, `expected rhythm-tracked beats, got ${beatEvents.length - beforeRhythmBeats}`);

  // Brief gap in track (< 3000ms) keeps musicPlaying = true
  env.setBins((b) => { b.fill(0); });
  env.stepTicks(reactor, 40); // 2000ms
  assert.equal(reactor.isMusicPlaying(), true);
  assert.deepEqual(stateEvents, [true]);

  // Sustained silence >= 3000ms resets musicPlaying = false
  env.stepTicks(reactor, 20); // +1000ms = 3000ms
  assert.equal(reactor.isMusicPlaying(), false);
  assert.deepEqual(stateEvents, [true, false]);

  reactor.stop();
  assert.equal(reactor.isRunning(), false);
  assert.equal(env.activeIntervals.size, 0);
  assert.equal(stream.audioTracks[0].stopped, true);
  assert.equal(ctx.closed, true);
  assert.equal(el.paused, true);
  assert.equal(el.srcObject, null);
  assert.equal(el.removed, true);
});

test('audioReactor: falls back to desktop getUserMedia with disabled video track if getDisplayMedia fails or video stop kills audio', async () => {
  const { createAudioReactor } = await import(
    pathToFileURL(path.join(__dirname, '../src/renderer/js/audioReactor.js')).href
  );

  // Case A: getDisplayMedia fails -> falls back to getUserMedia, keeps video track alive with enabled = false
  const envA = createFakeAudioEnv();
  const reactorA = createAudioReactor({
    window: envA.fakeWin,
    now: envA.deps.now,
    setIntervalFn: envA.deps.setIntervalFn,
    clearIntervalFn: envA.deps.clearIntervalFn,
    getDisplayMedia: async () => { throw new Error('getDisplayMedia unsupported'); },
    getUserMedia: async () => envA.deps.makeStream({ withAudio: true, withVideo: true }),
    createAudioElement: () => envA.deps.makeAudioElement(),
    createAudioContext: () => envA.deps.makeContext({ initialState: 'running' }),
  });

  assert.equal(await reactorA.start(), true);
  const fallbackStreamA = envA.createdStreams[0];
  assert.equal(fallbackStreamA.videoTracks[0].stopped, false);
  assert.equal(fallbackStreamA.videoTracks[0].enabled, false);
  assert.equal(fallbackStreamA.audioTracks[0].readyState, 'live');
  reactorA.stop();
  assert.equal(fallbackStreamA.videoTracks[0].stopped, true);
  assert.equal(fallbackStreamA.audioTracks[0].stopped, true);

  // Case B: getDisplayMedia audio ends when video track is stopped -> falls back to getUserMedia
  const envB = createFakeAudioEnv();
  const reactorB = createAudioReactor({
    window: envB.fakeWin,
    now: envB.deps.now,
    setIntervalFn: envB.deps.setIntervalFn,
    clearIntervalFn: envB.deps.clearIntervalFn,
    getDisplayMedia: async () => envB.deps.makeStream({ withAudio: true, withVideo: true, stopVideoKillsAudio: true }),
    getUserMedia: async () => envB.deps.makeStream({ withAudio: true, withVideo: true }),
    createAudioElement: () => envB.deps.makeAudioElement(),
    createAudioContext: () => envB.deps.makeContext({ initialState: 'running' }),
  });

  assert.equal(await reactorB.start(), true);
  assert.equal(envB.createdStreams.length, 2);
  assert.equal(envB.createdStreams[0].audioTracks[0].stopped, true);
  assert.equal(envB.createdStreams[1].videoTracks[0].stopped, false);
  assert.equal(envB.createdStreams[1].videoTracks[0].enabled, false);
  assert.equal(envB.createdStreams[1].audioTracks[0].readyState, 'live');
  reactorB.stop();
});

test('audioReactor: repeated toggles, abort mid-start, and error resilience leave zero leaks', async () => {
  const { createAudioReactor } = await import(
    pathToFileURL(path.join(__dirname, '../src/renderer/js/audioReactor.js')).href
  );
  const env = createFakeAudioEnv();
  const stateEvents = [];

  // 1. Multiple rapid start/stop cycles leak nothing
  const reactor = createAudioReactor({
    window: env.fakeWin,
    now: env.deps.now,
    setIntervalFn: env.deps.setIntervalFn,
    clearIntervalFn: env.deps.clearIntervalFn,
    getDisplayMedia: async () => env.deps.makeStream(),
    getUserMedia: async () => env.deps.makeStream(),
    createAudioElement: () => env.deps.makeAudioElement(),
    createAudioContext: () => env.deps.makeContext({ initialState: 'running' }),
    onMusicStateChange: (p) => stateEvents.push(p),
  });

  for (let i = 0; i < 4; i++) {
    assert.equal(await reactor.start(), true);
    assert.equal(env.activeIntervals.size, 1);
    assert.equal(env.fakeWin.listenerCount('beforeunload'), 1);
    reactor.stop();
    assert.equal(env.activeIntervals.size, 0);
    assert.equal(env.fakeWin.listenerCount('beforeunload'), 0);
  }
  assert.equal(env.createdStreams.every((s) => s.getTracks().every((t) => t.stopped)), true);
  assert.equal(env.createdContexts.every((c) => c.closed), true);
  assert.equal(env.createdAudioElements.every((el) => el.paused && el.srcObject === null && el.removed), true);

  // 2. Stopping while getDisplayMedia is still pending cleans up resolved stream cleanly
  let resolvePending;
  const pendingReactor = createAudioReactor({
    window: env.fakeWin,
    now: env.deps.now,
    setIntervalFn: env.deps.setIntervalFn,
    clearIntervalFn: env.deps.clearIntervalFn,
    getDisplayMedia: () => new Promise((r) => { resolvePending = r; }),
    getUserMedia: async () => env.deps.makeStream(),
    createAudioElement: () => env.deps.makeAudioElement(),
    createAudioContext: () => env.deps.makeContext(),
  });
  const pendingStart = pendingReactor.start();
  pendingReactor.stop();
  resolvePending(env.deps.makeStream());
  assert.equal(await pendingStart, false);
  assert.equal(pendingReactor.isRunning(), false);
  assert.equal(env.activeIntervals.size, 0);
  assert.equal(env.createdStreams.at(-1).getTracks().every((t) => t.stopped), true);

  // 3. No audio tracks / failed capture exits gracefully without throwing
  const noAudioReactor = createAudioReactor({
    window: env.fakeWin,
    getDisplayMedia: async () => env.deps.makeStream({ withAudio: false, withVideo: true }),
    getUserMedia: async () => env.deps.makeStream({ withAudio: false, withVideo: true }),
    createAudioElement: () => env.deps.makeAudioElement(),
    createAudioContext: () => env.deps.makeContext(),
  });
  assert.equal(await noAudioReactor.start(), false);
  assert.equal(noAudioReactor.isRunning(), false);
  assert.equal(env.createdStreams.at(-1).videoTracks[0].stopped, true);

  const failingReactor = createAudioReactor({
    window: env.fakeWin,
    getDisplayMedia: async () => { throw new Error('No audio loopback device'); },
    getUserMedia: async () => { throw new Error('No desktop audio device'); },
    createAudioElement: () => env.deps.makeAudioElement(),
  });
  assert.equal(await failingReactor.start(), false);
  assert.equal(failingReactor.isRunning(), false);
});

test('Capri state priority & FxLayer musical notes: yields to higher-priority states and resumes when idle', async (t) => {
  globalThis.window = globalThis;
  globalThis.addEventListener = () => {};
  globalThis.removeEventListener = () => {};
  globalThis.innerWidth = 1920;
  globalThis.innerHeight = 1080;
  globalThis.requestAnimationFrame = () => 0;
  globalThis.document = {
    createElement: () => ({
      getContext: () => ({
        drawImage: () => {},
        getImageData: () => ({ data: new Uint8Array(240 * 420 * 4) }),
      }),
    }),
  };
  globalThis.matchMedia = () => ({ matches: false, addEventListener: () => {} });
  t.after(() => {
    delete globalThis.document;
    delete globalThis.matchMedia;
    delete globalThis.requestAnimationFrame;
  });

  const realSpriteCode = fs.readFileSync(path.join(__dirname, '../src/renderer/js/sprite.js'), 'utf8');
  const mockSpriteCode = realSpriteCode.replace(/export class SpriteRenderer \{[\s\S]*?\n\}/, `export class SpriteRenderer {
    constructor(c, i, s) { this.canvas = c; this.skin = s; }
    setImage() {}
    setAngle() {}
    resize() {}
    draw() {}
  }`);

  const { Capri } = await import(moduleUrl(path.join(__dirname, '../src/renderer/js/capri.js'), { 'sprite.js': mockSpriteCode }));
  const { FxLayer } = await import(moduleUrl(path.join(__dirname, '../src/renderer/js/fx.js')));

  const fxCanvas = {
    width: 0,
    height: 0,
    style: {},
    getContext: () => ({
      setTransform() {},
      clearRect() {},
      save() {},
      restore() {},
      fillText() {},
    }),
  };
  const fx = new FxLayer(fxCanvas);
  fx.resize(1920, 1080);

  let dialogueActive = false;
  const root = { style: {}, hidden: false };
  const canvas = { style: {}, addEventListener: () => {} };
  const capri = new Capri({
    root,
    canvas,
    image: { width: 240, height: 420 },
    fx,
    voice: { play: () => {} },
  });
  capri.canMusicReact = () => !dialogueActive;

  // Not playing yet -> beat ignored
  assert.equal(capri.pulseMusicBeat(0.9), false);
  assert.equal(fx.items.length, 0);

  // Music starts while idle -> fast rap/hype beat switches style from chill, alternates sway, triggers drop spin & FX
  capri.setMusicPlaying(true);
  assert.equal(capri.musicBlockReason(), null);
  assert.equal(capri.pulseMusicBeat(0.8, { kind: 'drop', beatIntervalMs: 320, vocalPulse: 0.7, energy: 0.85 }), true);
  assert.ok(capri.musicBeat);
  assert.equal(capri.musicStyle, 'rap_flow');
  assert.ok(capri.musicSpin, 'high-energy drop on fast track should trigger hype dance spin');
  const fastDuration = capri.musicBeat.duration;
  const firstSwayDir = Math.sign(capri.musicTargetSway);
  assert.notEqual(firstSwayDir, 0);
  // rAF timestamp slightly earlier than beat start must NOT kill the beat pulse
  const preBeat = capri.musicBeatOffset(capri.musicBeat.start - 5);
  assert.ok(capri.musicBeat, 'musicBeat must survive rAF timestamp preceding performance.now()');
  assert.equal(preBeat.bob, 0);
  // Mid-pulse timestamp produces visible non-zero bounce + arm motion + echo afterimage
  const midBeat = capri.musicBeatOffset(capri.musicBeat.start + 30);
  assert.ok(midBeat.bob < -10, `expected energetic upward hop, got ${midBeat.bob}`);
  assert.ok(midBeat.armL > 0.2 && midBeat.armR > 0.2, 'expected lively arm pump during drop');
  assert.ok(fx.items.some((it) => it.type === 'musicNote'), 'expected floating musical note');
  assert.ok(fx.items.some((it) => it.type === 'ripple'), 'expected drop ripple pulse FX');

  // Next beat at slower tempo flips sway direction and lengthens bounce duration
  const notesBefore = fx.items.filter((it) => it.type === 'musicNote').length;
  assert.equal(capri.pulseMusicBeat(0.9, { kind: 'kick', beatIntervalMs: 780 }), true);
  assert.equal(Math.sign(capri.musicTargetSway), -firstSwayDir);
  assert.ok(capri.musicBeat.duration > fastDuration, 'slower tempo should produce longer beat bounce duration');
  assert.equal(fx.items.filter((it) => it.type === 'musicNote').length, notesBefore);

  // Higher-priority states must block music reaction, report exact blockReason, and clear active beat pulse
  capri.setMode('work');
  assert.equal(capri.musicBlockReason(), 'mode:work');
  assert.equal(capri.musicBeat, null);
  assert.equal(capri.pulseMusicBeat(0.9), false);

  capri.setMode('idle');
  dialogueActive = true; // AI dialogue / panel / TaskSession active
  assert.equal(capri.musicBlockReason(), 'external');
  assert.equal(capri.pulseMusicBeat(0.9), false);

  dialogueActive = false;
  capri.dragging = true;
  assert.equal(capri.musicBlockReason(), 'dragging');
  assert.equal(capri.pulseMusicBeat(0.9), false);
  capri.dragging = false;

  capri.setMode('sleep');
  assert.equal(capri.musicBlockReason(), 'mode:sleep');
  assert.equal(capri.pulseMusicBeat(0.9), false);
  capri.setMode('idle');

  capri.stowed = true;
  assert.equal(capri.musicBlockReason(), 'stowed');
  assert.equal(capri.pulseMusicBeat(0.9), false);
  capri.stowed = false;

  // Returning to idle while musicPlaying is still true automatically resumes reaction
  assert.equal(capri.musicBlockReason(), null);
  assert.equal(capri.pulseMusicBeat(0.4), true);
  assert.ok(capri.musicBeat);

  // FxLayer cleans up expired musical note & pulse items automatically
  for (const it of fx.items) it.born = performance.now() - it.life - 100;
  fx.frame(performance.now());
  assert.equal(fx.items.length, 0);
  assert.equal(fx.running, false);
});

test('Main process wiring: autoplay-policy, loopback handler, config default, and tray labels', () => {
  const { TRAY, LANGS } = require('../src/main/labels');
  const { DEFAULTS } = require('../src/main/config');
  const mainSrc = fs.readFileSync(path.join(__dirname, '../src/main/main.js'), 'utf8');

  assert.equal(typeof DEFAULTS.musicReaction, 'boolean');
  for (const lang of LANGS) {
    assert.ok(TRAY[lang].musicReaction, `missing musicReaction tray label for ${lang}`);
  }
  assert.match(mainSrc, /appendSwitch\('autoplay-policy',\s*'no-user-gesture-required'\)/);
  assert.match(mainSrc, /setDisplayMediaRequestHandler/);
  assert.match(mainSrc, /desktopCapturer\.getSources\(\{[\s\S]*?types:\s*\['screen'\]/);
  assert.match(mainSrc, /audio:\s*'loopback'/);
});

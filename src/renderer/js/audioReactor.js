// Lightweight System Audio / Music Reaction analyzer using Electron WASAPI loopback
// (`getDisplayMedia` loopback with `getUserMedia` desktop fallback + Web Audio API AnalyserNode).
// Uses wide dB scaling + multi-band spectral flux + real-time beat-interval tracking so
// reactions follow the song's actual rhythm and tempo (never a fixed metronome).

export const TICK_MS = 50; // 20 Hz analysis loop
export const VOLUME_THRESHOLD = 4; // mean magnitude across audible music bins (0..63, ~0-6 kHz)
export const START_HOLD_MS = 1500; // sustained audio required to enter music-playing state
export const STOP_HOLD_MS = 3000; // sustained silence required to leave music-playing state
export const BEAT_RATIO = 1.2; // instantaneous bass must exceed avgBass * BEAT_RATIO
export const MIN_BASS = 26; // minimum bass magnitude floor for beat triggers
export const BEAT_FLUX_MIN = 12; // minimum positive spectral flux jump for main rhythmic hits
export const BEAT_COOLDOWN_MS = 320; // minimum ms between dance beats (prevents frantic jitter)

export const FFT_SIZE = 512; // 256 frequency bins (~93.75 Hz/bin at 48 kHz)
export const SMOOTHING_TIME_CONSTANT = 0.65; // smooths micro-jitter while keeping clear kicks/snares
export const ANALYSER_MIN_DECIBELS = -80; // wide dynamic range prevents clipping loud Spotify/YouTube tracks
export const ANALYSER_MAX_DECIBELS = -10;
export const AUDIBLE_BINS = 64; // bins 0..63 (~0-6 kHz)
export const BASS_BINS = 4; // bins 0..3 (~0-375 Hz)
export const MID_START_BIN = 4;
export const MID_END_BIN = 24; // bins 4..23 (~375 Hz - 2.25 kHz)
export const HIGH_START_BIN = 24;
export const HIGH_END_BIN = 64; // bins 24..63 (~2.25 - 6 kHz)
export const AVG_BASS_EMA_DECAY = 0.9; // avgBass = avgBass * 0.9 + bass * 0.1

function safeStopTracks(stream, kind = 'all') {
  if (!stream) return;
  try {
    const tracks = kind === 'video'
      ? (stream.getVideoTracks?.() || [])
      : (stream.getTracks?.() || []);
    for (const track of tracks) {
      try {
        track?.stop?.();
      } catch {
        // ignore individual track stop errors
      }
    }
  } catch {
    // ignore track enumeration errors
  }
}

function disableVideoTracks(stream) {
  if (!stream) return;
  try {
    for (const track of stream.getVideoTracks?.() || []) {
      try {
        if ('enabled' in track) track.enabled = false;
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
}

function detectElectronVersion() {
  try {
    if (typeof process !== 'undefined' && process.versions?.electron) {
      return process.versions.electron;
    }
  } catch {
    // ignore in sandboxed renderer
  }
  if (typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string') {
    const match = navigator.userAgent.match(/Electron\/([^\s]+)/);
    if (match?.[1]) return match[1];
  }
  return 'unknown';
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function createAudioReactor(options = {}) {
  let callbacks = {
    onMusicStateChange: options.onMusicStateChange || null,
    onBeat: options.onBeat || null,
    onLevel: options.onLevel || null,
    onError: options.onError || null,
    getReactionStatus: options.getReactionStatus || null,
  };

  const deps = {
    getDisplayMedia: options.getDisplayMedia
      || (async () => {
        if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) {
          throw new Error('getDisplayMedia is unavailable');
        }
        // Prefer pure audio-only loopback (no DXGI/WGC screen capture -> zero Windows DWM/mouse freeze).
        try {
          return await navigator.mediaDevices.getDisplayMedia({ audio: true, video: false });
        } catch {
          return navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
        }
      }),
    getUserMedia: options.getUserMedia
      || (() => {
        if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
          return Promise.reject(new Error('getUserMedia is unavailable'));
        }
        return navigator.mediaDevices.getUserMedia({
          audio: { mandatory: { chromeMediaSource: 'desktop' } },
          video: { mandatory: { chromeMediaSource: 'desktop', maxWidth: 16, maxHeight: 16, maxFrameRate: 1 } },
        });
      }),
    createAudioContext: options.createAudioContext
      || (() => {
        const Ctx = (typeof globalThis !== 'undefined')
          && (globalThis.AudioContext || globalThis.webkitAudioContext);
        if (!Ctx) throw new Error('AudioContext is unavailable');
        return new Ctx();
      }),
    createAudioElement: options.createAudioElement !== undefined
      ? options.createAudioElement
      : (() => {
        if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
        return document.createElement('audio');
      }),
    now: options.now || (() => (typeof performance !== 'undefined' ? performance.now() : Date.now())),
    setIntervalFn: options.setIntervalFn || ((fn, ms) => setInterval(fn, ms)),
    clearIntervalFn: options.clearIntervalFn || ((id) => clearInterval(id)),
    win: options.window !== undefined
      ? options.window
      : (typeof window !== 'undefined' ? window : null),
    electronVersion: options.electronVersion || detectElectronVersion(),
  };

  let running = false;
  let starting = false;
  let generation = 0;
  let startPromise = null;

  let stream = null;
  let audioEl = null;
  let audioCtx = null;
  let source = null;
  let analyser = null;
  let bins = null;
  let prevBins = null;
  let intervalId = null;
  let trackCleanupFns = [];
  let unloadHandler = null;

  let musicPlaying = false;
  let activeMs = 0;
  let silentMs = 0;
  let avgBass = 0;
  let avgMid = 0;
  let avgFlux = 0;
  let prevBass = 0;
  let lastBeatTime = 0;
  let beatIntervals = [];
  let beatIntervalMs = 500; // dynamic inter-beat interval inferred from real beats
  let beatCount = 0;

  function setCallbacks(next = {}) {
    if ('onMusicStateChange' in next) callbacks.onMusicStateChange = next.onMusicStateChange;
    if ('onBeat' in next) callbacks.onBeat = next.onBeat;
    if ('onLevel' in next) callbacks.onLevel = next.onLevel;
    if ('onError' in next) callbacks.onError = next.onError;
    if ('getReactionStatus' in next) callbacks.getReactionStatus = next.getReactionStatus;
  }

  function detachUnload() {
    if (unloadHandler && deps.win?.removeEventListener) {
      deps.win.removeEventListener('beforeunload', unloadHandler);
      deps.win.removeEventListener('pagehide', unloadHandler);
    }
    unloadHandler = null;
  }

  function attachUnload() {
    detachUnload();
    if (!deps.win?.addEventListener) return;
    unloadHandler = () => stop();
    deps.win.addEventListener('beforeunload', unloadHandler);
    deps.win.addEventListener('pagehide', unloadHandler);
  }

  function clearTrackListeners() {
    for (const fn of trackCleanupFns) {
      try {
        fn();
      } catch {
        // ignore listener cleanup errors
      }
    }
    trackCleanupFns = [];
  }

  function cleanupAudioElement(el) {
    if (!el) return;
    try {
      el.pause?.();
    } catch {
      // ignore
    }
    try {
      el.srcObject = null;
    } catch {
      // ignore
    }
    try {
      el.remove?.();
    } catch {
      // ignore
    }
  }

  function resetTrackStats() {
    avgBass = 0;
    avgMid = 0;
    avgFlux = 0;
    prevBass = 0;
    lastBeatTime = 0;
    beatIntervals = [];
    beatIntervalMs = 500;
    if (prevBins) prevBins.fill(0);
  }

  function resetState({ notify = true } = {}) {
    const wasPlaying = musicPlaying;
    musicPlaying = false;
    activeMs = 0;
    silentMs = 0;
    beatCount = 0;
    resetTrackStats();
    if (notify && wasPlaying) {
      try {
        callbacks.onMusicStateChange?.(false);
      } catch (err) {
        console.warn(`[capri] audio reactor state callback error: ${err?.message || err}`);
      }
    }
  }

  function teardownResources() {
    if (intervalId !== null) {
      deps.clearIntervalFn(intervalId);
      intervalId = null;
    }
    detachUnload();
    clearTrackListeners();

    if (audioEl) {
      cleanupAudioElement(audioEl);
      audioEl = null;
    }
    if (source) {
      try {
        source.disconnect();
      } catch {
        // ignore
      }
      source = null;
    }
    if (analyser) {
      try {
        analyser.disconnect();
      } catch {
        // ignore
      }
      analyser = null;
    }
    if (audioCtx) {
      const ctx = audioCtx;
      audioCtx = null;
      try {
        if (ctx.state !== 'closed' && typeof ctx.close === 'function') {
          Promise.resolve(ctx.close()).catch(() => {});
        }
      } catch {
        // ignore
      }
    }
    if (stream) {
      safeStopTracks(stream, 'all');
      stream = null;
    }
    bins = null;
    prevBins = null;
    running = false;
    starting = false;
  }

  async function acquireLoopbackStream(myGen) {
    // 1. Primary: getDisplayMedia loopback
    try {
      const gdmStream = await deps.getDisplayMedia();
      if (myGen !== generation) {
        safeStopTracks(gdmStream, 'all');
        return null;
      }
      const audioTrack = gdmStream?.getAudioTracks?.()[0] || null;
      const beforeState = audioTrack?.readyState || 'missing';
      if (audioTrack && beforeState !== 'ended') {
        safeStopTracks(gdmStream, 'video');
        const afterState = audioTrack.readyState || 'live';
        if (afterState !== 'ended') {
          return { stream: gdmStream, audioTrack, captureMethod: 'getDisplayMedia' };
        }
        console.warn('[capri] audio reactor: stopping video ended loopback audio track; falling back to desktop getUserMedia');
      } else {
        console.warn('[capri] audio reactor: getDisplayMedia returned no live audio track; falling back to desktop getUserMedia');
      }
      safeStopTracks(gdmStream, 'all');
    } catch (err) {
      if (myGen !== generation) return null;
      console.warn(`[capri] audio reactor: getDisplayMedia failed, falling back to desktop getUserMedia: ${err?.message || err}`);
    }

    if (myGen !== generation) return null;

    // 2. Fallback: legacy Electron desktop audio via getUserMedia (keep minimal video track disabled, not stopped)
    const gumStream = await deps.getUserMedia();
    if (myGen !== generation) {
      safeStopTracks(gumStream, 'all');
      return null;
    }
    const fallbackAudio = gumStream?.getAudioTracks?.()[0] || null;
    if (!fallbackAudio || fallbackAudio.readyState === 'ended') {
      safeStopTracks(gumStream, 'all');
      throw new Error('No live loopback audio track available from getDisplayMedia or getUserMedia');
    }
    disableVideoTracks(gumStream);
    return { stream: gumStream, audioTrack: fallbackAudio, captureMethod: 'getUserMedia' };
  }

  function tick() {
    if (!running || !analyser || !bins || !prevBins) return;
    try {
      analyser.getByteFrequencyData(bins);
      const count = bins.length;
      if (!count) return;

      const audibleCount = Math.min(AUDIBLE_BINS, count);
      let sum = 0;
      for (let i = 0; i < audibleCount; i++) sum += bins[i];
      const volume = sum / audibleCount;

      const bassCount = Math.min(BASS_BINS, count);
      let bassSum = 0;
      let bassBinFlux = 0;
      for (let i = 0; i < bassCount; i++) {
        bassSum += bins[i];
        const d = bins[i] - prevBins[i];
        if (d > 0) bassBinFlux += d;
      }
      const bass = bassSum / bassCount;
      const bassFlux = bassBinFlux / bassCount;

      const midStart = Math.min(MID_START_BIN, count);
      const midEnd = Math.min(MID_END_BIN, count);
      let midSum = 0;
      let midBinFlux = 0;
      for (let i = midStart; i < midEnd; i++) {
        midSum += bins[i];
        const d = bins[i] - prevBins[i];
        if (d > 0) midBinFlux += d;
      }
      const midLen = Math.max(1, midEnd - midStart);
      const mid = midEnd > midStart ? midSum / midLen : 0;
      const midFlux = midEnd > midStart ? midBinFlux / midLen : 0;

      const highStart = Math.min(HIGH_START_BIN, count);
      const highEnd = Math.min(HIGH_END_BIN, count);
      let highSum = 0;
      for (let i = highStart; i < highEnd; i++) highSum += bins[i];
      const high = highEnd > highStart ? highSum / (highEnd - highStart) : 0;

      // Positive spectral flux (kicks weighted higher, snares/vocals contribute too)
      const flux = bassFlux * 1.15 + midFlux * 0.65;

      // Save bins for next frame's spectral flux
      prevBins.set(bins.subarray(0, audibleCount));

      if (volume > VOLUME_THRESHOLD || bass > MIN_BASS) {
        activeMs += TICK_MS;
        silentMs = 0;
        if (!musicPlaying && activeMs >= START_HOLD_MS) {
          musicPlaying = true;
          callbacks.onMusicStateChange?.(true);
        }
      } else {
        silentMs += TICK_MS;
        activeMs = 0;
        if (musicPlaying && silentMs >= STOP_HOLD_MS) {
          musicPlaying = false;
          resetTrackStats();
          callbacks.onMusicStateChange?.(false);
        }
      }

      const now = deps.now();
      if (musicPlaying) {
        avgBass = avgBass * AVG_BASS_EMA_DECAY + bass * (1 - AVG_BASS_EMA_DECAY);
        avgMid = avgMid * AVG_BASS_EMA_DECAY + mid * (1 - AVG_BASS_EMA_DECAY);
        avgFlux = avgFlux * 0.85 + flux * 0.15;

        const bassNorm = Math.min(1, bass / 210);
        const midNorm = Math.min(1, mid / 170);
        const highNorm = Math.min(1, high / 140);
        const vocalPulse = Math.min(1, midFlux / 24);
        const energy = Math.min(1, Math.max(volume / 130, bassNorm, midNorm * 0.9));

        callbacks.onLevel?.({
          volume,
          bass,
          mid,
          high,
          flux,
          bassNorm,
          midNorm,
          highNorm,
          vocalPulse,
          energy,
          beatIntervalMs,
        });

        const sinceBeat = now - lastBeatTime;
        if (sinceBeat >= BEAT_COOLDOWN_MS) {
          const bassRise = bass - prevBass;
          // 1. Classic bass overshoot (clean at low/moderate volume)
          const ratioHit = bass > MIN_BASS && bass > avgBass * BEAT_RATIO;
          // 2. Multi-band spectral flux onset (tracks real kicks, snares & fast rap cadence at ANY loudness)
          const fluxHit = (bass > MIN_BASS || mid > 35) && flux > Math.max(BEAT_FLUX_MIN, avgFlux * 1.4);
          // 3. Sharp bass transient rise after a dip
          const riseHit = bass > MIN_BASS && bassRise >= 10;

          if (ratioHit || fluxHit || riseHit) {
            if (lastBeatTime > 0 && sinceBeat >= 300 && sinceBeat <= 1200) {
              beatIntervals.push(sinceBeat);
              if (beatIntervals.length > 6) beatIntervals.shift();
              const est = median(beatIntervals);
              if (est > 0) beatIntervalMs = beatIntervalMs * 0.65 + est * 0.35;
            }
            const ratioStrength = (bass - avgBass) / Math.max(avgBass, 1);
            const fluxStrength = flux / 32;
            const levelStrength = Math.max(bassNorm, midNorm * 0.85) * 0.75;
            const intensity = Math.min(1, Math.max(0.25, Math.max(ratioStrength, fluxStrength, levelStrength)));
            const kind = (intensity >= 0.78 && bassNorm >= 0.65 && energy >= 0.65)
              ? 'drop'
              : (midFlux > bassFlux * 1.15 ? 'snare' : 'kick');
            lastBeatTime = now;
            beatCount += 1;
            callbacks.onBeat?.(intensity, {
              kind,
              beatIntervalMs,
              bass: bassNorm,
              mid: midNorm,
              high: highNorm,
              vocalPulse,
              energy,
              flux,
            });
          }
        }
        prevBass = bass;
      }
    } catch (err) {
      console.warn(`[capri] audio reactor tick failed: ${err?.message || err}`);
      callbacks.onError?.(err);
      stop();
    }
  }

  function stop() {
    generation += 1;
    startPromise = null;
    starting = false;
    teardownResources();
    resetState({ notify: true });
  }

  async function start(overrideCallbacks) {
    if (overrideCallbacks) {
      setCallbacks(overrideCallbacks);
    }
    if (running) return true;
    if (starting && startPromise) return startPromise;

    starting = true;
    const myGen = ++generation;
    startPromise = (async () => {
      let acquiredStream = null;
      let createdEl = null;
      let createdCtx = null;
      try {
        const acquired = await acquireLoopbackStream(myGen);
        if (!acquired || myGen !== generation) {
          if (acquired?.stream) safeStopTracks(acquired.stream, 'all');
          return false;
        }

        acquiredStream = acquired.stream;
        const { audioTrack, captureMethod } = acquired;

        // Attach stream to a hidden, muted <audio> element so Chromium continuously pulls audio frames into AnalyserNode
        if (typeof deps.createAudioElement === 'function') {
          createdEl = deps.createAudioElement();
          if (createdEl) {
            createdEl.muted = true;
            createdEl.autoplay = true;
            createdEl.srcObject = acquiredStream;
            if (typeof createdEl.play === 'function') {
              await Promise.resolve(createdEl.play()).catch((err) => {
                console.warn(`[capri] audio reactor hidden <audio> play() warning: ${err?.message || err}`);
              });
            }
          }
        }

        if (myGen !== generation) {
          cleanupAudioElement(createdEl);
          safeStopTracks(acquiredStream, 'all');
          return false;
        }

        createdCtx = deps.createAudioContext();
        if (createdCtx.state === 'suspended' && typeof createdCtx.resume === 'function') {
          await createdCtx.resume();
        }

        if (myGen !== generation) {
          try {
            if (createdCtx.state !== 'closed') await createdCtx.close?.();
          } catch {
            // ignore
          }
          cleanupAudioElement(createdEl);
          safeStopTracks(acquiredStream, 'all');
          return false;
        }

        const src = createdCtx.createMediaStreamSource(acquiredStream);
        const node = createdCtx.createAnalyser();
        node.fftSize = FFT_SIZE;
        node.smoothingTimeConstant = SMOOTHING_TIME_CONSTANT;
        try {
          node.minDecibels = ANALYSER_MIN_DECIBELS;
          node.maxDecibels = ANALYSER_MAX_DECIBELS;
        } catch {
          // ignore if mock or constrained AnalyserNode
        }
        // Connect source -> analyser only (never to destination to avoid echo/feedback)
        src.connect(node);

        stream = acquiredStream;
        audioEl = createdEl;
        audioCtx = createdCtx;
        source = src;
        analyser = node;
        bins = new Uint8Array(node.frequencyBinCount);
        prevBins = new Uint8Array(Math.min(AUDIBLE_BINS, node.frequencyBinCount));
        running = true;
        starting = false;

        const audioTracks = acquiredStream.getAudioTracks?.() || [audioTrack];
        for (const track of audioTracks) {
          if (typeof track?.addEventListener === 'function') {
            const onEnded = () => {
              if (myGen === generation && running) {
                console.warn(`[capri] audio reactor loopback track ended (label="${track.label || 'unknown'}", readyState=${track.readyState || 'ended'})`);
                stop();
              }
            };
            track.addEventListener('ended', onEnded);
            trackCleanupFns.push(() => track.removeEventListener('ended', onEnded));
          }
        }

        console.info(
          `[capri] audio reactor started electron=${deps.electronVersion} method=${captureMethod} label="${audioTrack.label || 'unknown'}" readyState=${audioTrack.readyState || 'unknown'} ctxState=${createdCtx.state || 'unknown'}`
        );

        attachUnload();
        intervalId = deps.setIntervalFn(tick, TICK_MS);
        return true;
      } catch (err) {
        if (createdEl) cleanupAudioElement(createdEl);
        if (createdCtx && createdCtx.state !== 'closed') {
          try {
            Promise.resolve(createdCtx.close?.()).catch(() => {});
          } catch {
            // ignore
          }
        }
        if (acquiredStream) safeStopTracks(acquiredStream, 'all');
        if (myGen === generation) {
          console.warn(`[capri] audio reactor unavailable: ${err?.message || err}`);
          callbacks.onError?.(err);
          teardownResources();
          resetState({ notify: false });
        }
        return false;
      } finally {
        if (myGen === generation) {
          starting = false;
          startPromise = null;
        }
      }
    })();

    return startPromise;
  }

  return {
    start,
    stop,
    isRunning: () => running,
    isStarting: () => starting,
    isMusicPlaying: () => musicPlaying,
    setCallbacks,
    // exposed for unit testing / diagnostics
    _tick: tick,
  };
}

const defaultReactor = createAudioReactor();

export const start = (options) => defaultReactor.start(options);
export const stop = () => defaultReactor.stop();
export const isRunning = () => defaultReactor.isRunning();
export const isMusicPlaying = () => defaultReactor.isMusicPlaying();

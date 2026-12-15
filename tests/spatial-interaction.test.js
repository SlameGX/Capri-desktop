'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const spatial = require('../src/main/spatial');
const observer = require('../src/main/observer');

// Helper to load browser ES modules in Node
function moduleUrl(file, overrides = {}) {
  let source = fs.readFileSync(file, 'utf8');
  if (overrides[path.basename(file)]) {
    source = overrides[path.basename(file)];
  }
  source = source.replace(/from '(\.\/[^']+)'/g,
    (_, relative) => `from '${moduleUrl(path.resolve(path.dirname(file), relative), overrides)}'`);
  return `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
}

test('Spatial Screen Reader: DPI scaling and negative-coordinate multi-monitor normalization', () => {
  // Two-monitor setup:
  // Primary display: 1920x1080 logical @ 150% DPI (2880x1620 physical at 0,0)
  // Left secondary display: 1536x864 logical @ 125% DPI (1920x1080 physical at -1920,0; DIP at -1536,0)
  const displays = [
    {
      id: 1,
      scaleFactor: 1.5,
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      physicalBounds: { x: 0, y: 0, width: 2880, height: 1620 },
    },
    {
      id: 2,
      scaleFactor: 1.25,
      bounds: { x: -1536, y: 0, width: 1536, height: 864 },
      physicalBounds: { x: -1920, y: 0, width: 1920, height: 1080 },
    },
  ];

  // 1. Element on primary 150% DPI monitor at physical (600, 300, 300x90) -> logical (400, 200, 200x60)
  const primaryOverlay = { x: 0, y: 0, width: 1920, height: 1040 };
  const normPrimary = spatial.physicalToOverlayRect(
    { x: 600, y: 300, width: 300, height: 90 },
    primaryOverlay,
    { displays },
  );
  assert.equal(normPrimary.x, 400);
  assert.equal(normPrimary.y, 200);
  assert.equal(normPrimary.width, 200);
  assert.equal(normPrimary.height, 60);
  assert.equal(normPrimary.scaleFactor, 1.5);
  assert.equal(normPrimary.intersectsOverlay, true);

  // 2. Element on negative-coordinate left monitor (-1800, 250, 250x100 physical @ 1.25x)
  // DIP x = -1536 + (-1800 - (-1920)) / 1.25 = -1536 + 96 = -1440
  // Overlay on left monitor has bounds.x = -1536 => overlay-local x = -1440 - (-1536) = +96!
  const secondaryOverlay = { x: -1536, y: 0, width: 1536, height: 824 };
  const normSecondary = spatial.physicalToOverlayRect(
    { x: -1800, y: 250, width: 250, height: 100 },
    secondaryOverlay,
    { displays },
  );
  assert.equal(normSecondary.x, 96);
  assert.equal(normSecondary.y, 200);
  assert.equal(normSecondary.width, 200);
  assert.equal(normSecondary.height, 80);
  assert.equal(normSecondary.scaleFactor, 1.25);
  assert.equal(normSecondary.intersectsOverlay, true);
});

test('Spatial Screen Reader: filters targetable UI elements and keeps raw pixels out of AI summary', () => {
  const rawObs = {
    activeWindow: {
      windowId: 778899,
      hwnd: 778899,
      title: 'app.js - capri-desktop - Visual Studio Code',
      processName: 'Code',
      processId: 4200,
      isMinimized: false,
      isMaximized: false,
      isFullscreen: false,
      bounds: { x: 100, y: 120, width: 1400, height: 820 },
    },
    elements: [
      // Huge root container (>72% window area) -> must be filtered out
      { id: 'el_root', type: 'Pane', name: 'Workbench', visible: true, isOffscreen: false, bounds: { x: 100, y: 120, width: 1400, height: 820 } },
      // Standard window chrome Close button -> must be filtered out
      { id: 'el_close', type: 'Button', name: 'Close', isEnabled: true, visible: true, isOffscreen: false, bounds: { x: 1460, y: 125, width: 36, height: 28 } },
      // Offscreen element -> must be filtered out
      { id: 'el_off', type: 'Button', name: 'Hidden Action', isEnabled: true, visible: false, isOffscreen: true, bounds: { x: 200, y: 200, width: 100, height: 32 } },
      // Meaningful targetable elements:
      { id: 'el_err', type: 'Text', name: 'TypeError: Cannot read properties of undefined', visible: true, isOffscreen: false, bounds: { x: 350, y: 680, width: 420, height: 28 } },
      { id: 'el_inp', type: 'Edit', name: 'Search files', value: 'capri.js', isFocused: true, visible: true, isOffscreen: false, bounds: { x: 500, y: 165, width: 380, height: 34 } },
      { id: 'el_hdr', type: 'Heading', name: 'Explorer: capri-desktop', visible: true, isOffscreen: false, bounds: { x: 130, y: 180, width: 200, height: 26 } },
      { id: 'el_btn', type: 'Button', name: 'Run Tests', isEnabled: true, visible: true, isOffscreen: false, bounds: { x: 1180, y: 210, width: 110, height: 32 } },
    ],
  };

  const ctx = spatial.extractSpatialContext(rawObs, {
    overlayBounds: { x: 0, y: 0, width: 1920, height: 1040 },
  });

  assert.equal(ctx.activeWindow.windowId, 778899);
  assert.equal(ctx.activeWindow.isFullscreen, false);
  assert.equal(ctx.targetableElements.length, 4);

  // Focused input & error alert prioritized first, with short IDs t1..t4
  assert.equal(ctx.targetableElements[0].id, 't1');
  assert.equal(ctx.targetableElements[0].role, 'input');
  assert.equal(ctx.targetableElements[0].isFocused, true);

  assert.equal(ctx.targetableElements[1].id, 't2');
  assert.equal(ctx.targetableElements[1].role, 'alert');
  assert.ok(ctx.targetableElements[1].text.includes('TypeError'));

  const aiText = spatial.formatSpatialContextForAI(ctx);
  assert.ok(aiText.includes('t1 [input, focused]'), 'AI prompt summary includes short id and role');
  assert.ok(aiText.includes('t2 [alert]'), 'AI prompt summary includes alert element');
  assert.ok(!aiText.includes('1180'), 'AI prompt summary must NOT leak raw pixel x coordinates');
  assert.ok(!aiText.includes('width'), 'AI prompt summary must NOT leak raw bounding box JSON');
});

test('Live Windows Observer includes windowId, isFullscreen, targetableElements, and spatialSummary', async (t) => {
  observer.startObserverHelper({ overlayHwnd: 0 });
  t.after(() => observer.stopObserverHelper());

  await new Promise((r) => setTimeout(r, 500));
  const obs = await observer.observe({ maxDepth: 5, maxElements: 60, timeoutMs: 3000 });
  assert.ok(obs.activeWindow);
  assert.ok('windowId' in obs.activeWindow, 'activeWindow must expose windowId');
  assert.equal(typeof obs.activeWindow.isFullscreen, 'boolean', 'activeWindow must expose boolean isFullscreen');
  assert.ok(Array.isArray(obs.targetableElements), 'observation must expose targetableElements array');
  assert.equal(typeof obs.spatialSummary, 'string', 'observation must expose spatialSummary string');
});

test('Pet Physics & Navigation: perching, smooth follow, fast-drag/resize fall, lower-window catch, moveToElement, fullscreen guard', async (t) => {
  let rafStopped = false;
  t.after(() => { rafStopped = true; });
  globalThis.window = globalThis;
  globalThis.addEventListener = () => {};
  globalThis.removeEventListener = () => {};
  globalThis.innerWidth = 1920;
  globalThis.innerHeight = 1080;
  globalThis.devicePixelRatio = 1.25;
  globalThis.requestAnimationFrame = (cb) => (rafStopped ? 0 : setTimeout(() => !rafStopped && cb(performance.now()), 4));
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  globalThis.document = {
    createElement: () => ({
      getContext: () => ({
        drawImage: () => {},
        getImageData: () => ({ data: new Uint8Array(240 * 420 * 4) }),
      }),
    }),
  };
  globalThis.matchMedia = () => ({ matches: false, addEventListener: () => {} });

  const realSpriteCode = fs.readFileSync(path.join(__dirname, '../src/renderer/js/sprite.js'), 'utf8');
  const mockSpriteCode = realSpriteCode.replace(/export class SpriteRenderer \{[\s\S]*?\n\}/, `export class SpriteRenderer {
  constructor(canvas, image) {}
  resize(scale) {}
  draw(p) {}
}`);

  const { Capri, computeElementStandSpot } = await import(moduleUrl(path.join(__dirname, '../src/renderer/js/capri.js'), {
    'sprite.js': mockSpriteCode,
  }));

  const mockPointerHandle = { tap: () => {}, retract: () => {}, fade: () => {} };
  const mockFx = {
    burst: () => {},
    streak: () => {},
    beam: () => {},
    slices: () => {},
    vortex: () => {},
    slit: () => {},
    ring: () => {},
    bolt: () => {},
    cutin: () => Promise.resolve(),
    pointer: () => mockPointerHandle,
  };
  const mockVoice = { play: () => {} };
  const capri = new Capri({
    root: { style: {}, hidden: false },
    canvas: { style: {}, addEventListener: () => {} },
    image: { width: 240, height: 420 },
    fx: mockFx,
    voice: mockVoice,
  });
  capri.setView(1920, 1080, 1040);
  capri.pos = { x: 900, y: capri.floor };

  // 1. computeElementStandSpot never covers the target element and stays inside screen bounds
  const btnRect = { x: 600, y: 420, width: 140, height: 38 };
  const spot = computeElementStandSpot(btnRect, { view: capri.view, scale: capri.scale, floor: capri.floor, currentX: 900 });
  const halfW = Math.round(58 * capri.scale);
  const overlapsHoriz = (spot.x + halfW > btnRect.x) && (spot.x - halfW < btnRect.x + btnRect.width);
  assert.equal(overlapsHoriz, false, 'standing spot beside button must not overlap button horizontally');
  assert.equal(spot.face, 1, 'standing to the right of button should face left (1) toward button');

  // Extreme edge element still clamps inside screen bounds
  const edgeSpot = computeElementStandSpot({ x: -30, y: -20, width: 1960, height: 40 }, {
    view: capri.view, scale: capri.scale, floor: capri.floor,
  });
  const limits = capri.screenLimits();
  assert.ok(edgeSpot.x >= limits.minX && edgeSpot.x <= limits.maxX, 'spot X must clamp to screen limits');
  assert.ok(edgeSpot.y >= limits.minY && edgeSpot.y <= limits.maxY, 'spot Y must clamp to screen limits');

  // 2. Perching on active window & smooth tracking
  const winTop = { id: 101, title: 'Editor', x: 300, y: 260, w: 800, h: 420, max: false, isFullscreen: false };
  const winLower = { id: 202, title: 'Terminal', x: 250, y: 620, w: 900, h: 320, max: false, isFullscreen: false };
  capri.setWindows({ fg: 101, fullscreen: false, activeWindow: winTop, wins: [winTop, winLower] });

  // Speed up jump duration for unit test
  const origJumpTo = capri.jumpTo.bind(capri);
  capri.jumpTo = (to, opts = {}) => origJumpTo(to, { ...opts, durationMs: 25 });

  const perchRes = await capri.perchOnActiveWindow();
  assert.equal(perchRes.ok, true);
  assert.equal(capri.attachedWindowId, 101);
  assert.equal(capri.stance, 'sit');

  // Gentle drag (+24px, +12px): stays attached and updates smooth follow target across frames
  const beforeFollowX = capri.pos.x;
  const winTopMovedGently = { ...winTop, x: 324, y: 272 };
  capri.setWindows({ fg: 101, fullscreen: false, activeWindow: winTopMovedGently, wins: [winTopMovedGently, winLower] });
  assert.equal(capri.attachedWindowId, 101, 'gentle move keeps pet attached to window');
  assert.ok(capri.perchFollowTarget, 'gentle move sets smooth perchFollowTarget');
  const targetSeatX = capri.seat(winTopMovedGently, capri.perch.dx).x;
  let followT = capri.lastPerchFollowAt;
  followT += 25;
  capri.updatePerchFollow(followT);
  assert.ok(capri.pos.x > beforeFollowX && capri.pos.x < targetSeatX, 'frame 1 smoothly interpolates midway without snapping');
  for (let f = 0; f < 6; f++) {
    followT += 35;
    capri.updatePerchFollow(followT);
  }
  assert.ok(Math.abs(capri.pos.x - targetSeatX) < 1.5, 'converges smoothly onto moved window ledge');

  // 2b. Walking along a window ledge stands on top while walking, then re-seats hips on the ledge when stopping
  const walkStarted = capri.walkLedge(winTopMovedGently, { dx: 200 });
  assert.equal(walkStarted, true, 'walkLedge starts walking along the window top edge');
  assert.equal(capri.stance, 'walk');
  let walkNow = capri.walkState.lastTime;
  walkNow += 30;
  capri.updateWalk(walkNow);
  assert.equal(capri.stance, 'walk', 'still walking mid-ledge');
  assert.equal(
    capri.pos.y,
    capri.ledgeStand(winTopMovedGently, capri.pos.x - winTopMovedGently.x).y,
    'feet rest on window top edge while walking',
  );
  for (let i = 0; i < 120 && capri.stance === 'walk'; i++) {
    walkNow += 30;
    capri.updateWalk(walkNow);
  }
  assert.equal(capri.stance, 'sit', 'returns to sit stance after stopping on window ledge');
  assert.equal(capri.attachedWindowId, 101, 'remains attached to window after ledge walk');
  const expectedSeat = capri.seat(winTopMovedGently, capri.perch.dx);
  assert.equal(
    capri.pos.y,
    expectedSeat.y,
    're-seats hips onto window edge instead of sitting in mid-air',
  );

  // 3. Fast drag (+420px yank in single tick): loses balance, detaches, and falls onto lower window!
  const winTopYanked = { ...winTopMovedGently, x: 760, y: 272 };
  capri.setWindows({ fg: 101, fullscreen: false, activeWindow: winTopYanked, wins: [winTopYanked, winLower] });
  assert.equal(capri.attachedWindowId, null, 'fast drag detaches attachedWindowId');
  assert.equal(capri.stance, 'fall', 'fast drag transitions pet into gravity fall');
  assert.equal(capri.lastDetachReason, 'fast_drag');

  // Step gravity until Capri lands on winLower (which is directly underneath x ~ 800, y = 620)
  let simNow = capri.lastFall;
  for (let i = 0; i < 60 && capri.stance === 'fall'; i++) {
    simNow += 20;
    capri.updateFall(simNow);
  }
  assert.equal(capri.stance, 'sit', 'falling pet catches and lands on lower window ledge below');
  assert.equal(capri.attachedWindowId, 202, 'pet attaches to lower window #202 after landing on it');

  // 4. Window resize detaches and falls to floor when no window is below
  const winLowerResized = { ...winLower, w: winLower.w + 80 };
  capri.setWindows({ fg: 202, fullscreen: false, activeWindow: winLowerResized, wins: [winLowerResized] });
  assert.equal(capri.attachedWindowId, null, 'window resize detaches pet');
  assert.equal(capri.stance, 'fall', 'window resize drops pet under gravity');

  simNow = capri.lastFall;
  for (let i = 0; i < 80 && capri.stance === 'fall'; i++) {
    simNow += 20;
    capri.updateFall(simNow);
  }
  assert.equal(capri.stance, 'stand', 'pet lands safely on floor');
  assert.equal(capri.pos.y, capri.floor);

  // 5. moveToElement walks/jumps next to target and enters reaction state
  capri.perform = () => Promise.resolve(); // avoid waiting on cel sheet frames in unit test
  const moveRes = await capri.moveToElement({ x: 500, y: 500, width: 160, height: 40 }, {
    reaction: 'alert',
    label: 'Build Failed',
    elementId: 't1',
  });
  assert.equal(moveRes.ok, true);
  assert.equal(moveRes.reaction, 'alert');
  assert.equal(capri.targetElement.id, 't1');
  assert.ok(capri.pointing, 'moveToElement engages target lock-on pointer');

  // 6. Fullscreen guard puts pet in passive edge mode and restores on exit
  const fsWin = { id: 999, title: 'Game', x: 0, y: 0, w: 1920, h: 1080, max: false, isFullscreen: true };
  capri.setWindows({ fg: 999, fullscreen: true, activeWindow: fsWin, wins: [fsWin] });
  assert.equal(capri.fullscreenPassive, true, 'enters fullscreenPassive when fullscreen window opens');
  assert.equal(capri.pointing, null, 'clears active pointing when entering fullscreen passive mode');
  assert.equal(capri.pos.x, capri.screenLimits().maxX, 'steps aside to screen edge');

  capri.setWindows({ fg: 101, fullscreen: false, activeWindow: winTop, wins: [winTop] });
  assert.equal(capri.fullscreenPassive, false, 'exits fullscreenPassive when returning to normal windows');

  capri.hidden = true;
});

test('AI Tool Binding: parses and deterministically executes perch_on_active_window, move_to_element, return_to_ground', async () => {
  const aiTools = await import(moduleUrl(path.join(__dirname, '../src/renderer/js/ai-tools.js')));

  // 1. Parse bracketed and JSON <tool_call> formats
  const rawReply = 'Hemen hatanın yanına geliyorum choom! [[move_to_element(t2, "alert")]]';
  const calls = aiTools.parseSpatialToolCalls(rawReply);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    name: 'move_to_element',
    args: { element_id: 't2', reaction: 'alert' },
  });
  assert.equal(aiTools.stripToolMarkup(rawReply).trim(), 'Hemen hatanın yanına geliyorum choom!');

  const namedCalls = aiTools.parseSpatialToolCalls('Bakıyorum [[perch_on_active_window()]] sonra [[return_to_ground]]');
  assert.equal(namedCalls.length, 2);
  assert.equal(namedCalls[0].name, 'perch_on_active_window');
  assert.equal(namedCalls[1].name, 'return_to_ground');

  const jsonCall = aiTools.parseSpatialToolCalls('İşte burada <tool_call>{"name":"move_to_element","arguments":{"element_id":"t1","reaction":"curious"}}</tool_call>');
  assert.equal(jsonCall.length, 1);
  assert.deepEqual(jsonCall[0], {
    name: 'move_to_element',
    args: { element_id: 't1', reaction: 'curious' },
  });

  // 2. Deterministic execution against mock pet & targetableElements
  const actionsLog = [];
  const mockCapri = {
    perchOnActiveWindow: async () => { actionsLog.push(['perch']); return { ok: true }; },
    returnToGround: async () => { actionsLog.push(['ground']); return { ok: true }; },
    moveToElement: async (bounds, opts) => { actionsLog.push(['move', bounds, opts]); return { ok: true }; },
    fallToSafeGround: () => { actionsLog.push(['safe_fallback']); },
  };
  const targets = [
    { id: 't1', role: 'input', text: 'Email Input', bounds: { x: 220, y: 310, width: 240, height: 36 } },
    { id: 't2', role: 'alert', text: 'Invalid API Key', bounds: { x: 220, y: 360, width: 240, height: 28 } },
  ];

  await aiTools.executeSpatialToolCall(calls[0], {
    capri: mockCapri,
    getTargetableElements: () => targets,
  });
  assert.equal(actionsLog.length, 1);
  assert.equal(actionsLog[0][0], 'move');
  assert.deepEqual(actionsLog[0][1], { x: 220, y: 360, width: 240, height: 28 });
  assert.equal(actionsLog[0][2].elementId, 't2');
  assert.equal(actionsLog[0][2].reaction, 'alert');

  // Missing element fails gracefully without throwing
  const missingRes = await aiTools.executeSpatialToolCall(
    { name: 'move_to_element', args: { element_id: 't99', reaction: 'point' } },
    { capri: mockCapri, getTargetableElements: () => targets },
  );
  assert.equal(missingRes.ok, false);
  assert.equal(missingRes.reason, 'element_not_found');
});

test('DebugOverlay toggles cleanly and renders active window ledge & target boxes without breaking click-through', async () => {
  const { DebugOverlay } = await import(moduleUrl(path.join(__dirname, '../src/renderer/js/debug-overlay.js')));

  let drawCalls = 0;
  const mockCtx = {
    setTransform: () => {},
    clearRect: () => {},
    save: () => {},
    restore: () => {},
    strokeRect: () => { drawCalls++; },
    fillRect: () => {},
    fillText: () => {},
    measureText: (s) => ({ width: String(s).length * 6 }),
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    stroke: () => { drawCalls++; },
    setLineDash: () => {},
  };
  const mockCanvas = {
    hidden: true,
    width: 0,
    height: 0,
    style: {},
    getContext: () => mockCtx,
  };
  const mockCapri = {
    pos: { x: 500, y: 900 },
    scale: 0.6,
    stance: 'sit',
    attachedWindowId: 42,
    fullscreenPassive: false,
    targetElement: {
      id: 't1',
      reaction: 'point',
      label: 'Submit',
      bounds: { x: 400, y: 350, w: 120, h: 36 },
    },
  };

  const dbg = new DebugOverlay(mockCanvas, { capri: mockCapri, host: {} });
  assert.equal(dbg.enabled, false);
  assert.equal(mockCanvas.hidden, true);

  dbg.setWindows({
    fg: 42,
    wins: [{ id: 42, title: 'Code', x: 100, y: 120, w: 1200, h: 700 }],
  });
  dbg.setObservation({
    targetableElements: [{ id: 't1', role: 'button', text: 'Submit', bounds: { x: 400, y: 350, width: 120, height: 36 } }],
  });

  dbg.setEnabled(true);
  assert.equal(dbg.enabled, true);
  assert.equal(mockCanvas.hidden, false);
  dbg.draw();
  assert.ok(drawCalls >= 4, 'DebugOverlay should draw active window top edge, target element frame, and pet footprint');

  dbg.setEnabled(false);
  assert.equal(dbg.enabled, false);
  assert.equal(mockCanvas.hidden, true);

  // Verify CSS strictly keeps .debug-overlay click-through
  const css = fs.readFileSync(path.join(__dirname, '../src/renderer/styles/capri.css'), 'utf8');
  assert.match(css, /\.debug-overlay\s*\{[^}]*pointer-events:\s*none;/s);
});

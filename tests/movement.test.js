'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Helper to load ES modules in Node
function moduleUrl(file, overrides = {}) {
  let source = fs.readFileSync(file, 'utf8');
  if (overrides[path.basename(file)]) {
    source = overrides[path.basename(file)];
  }
  source = source.replace(/from '(\.\/[^']+)'/g,
    (_, relative) => `from '${moduleUrl(path.resolve(path.dirname(file), relative), overrides)}'`);
  return `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
}

test('Acting: walk, climb, wall_hang, wall_slide, and wall_leap acts are properly configured', async () => {
  const { ACTS, Player } = await import(moduleUrl(path.join(__dirname, '../src/renderer/js/acting.js')));

  // 1. Walk act
  assert.ok(ACTS.walk, 'ACTS.walk must exist');
  assert.equal(ACTS.walk.loop, true);
  assert.equal(ACTS.walk.fps, 24);
  assert.equal(ACTS.walk.directional, true);
  assert.equal(ACTS.walk.keys.length, 8, 'walk should have 8 keyframes in cycle');
  const stepCues = ACTS.walk.keys.filter(([, , cue]) => cue === 'step');
  assert.equal(stepCues.length, 2, 'walk cycle must have 2 step cues (one for each foot contact)');

  // 2. Climb act
  assert.ok(ACTS.climb, 'ACTS.climb must exist');
  assert.equal(ACTS.climb.loop, true);
  assert.equal(ACTS.climb.fps, 24);
  assert.equal(ACTS.climb.directional, true);
  const gripCues = ACTS.climb.keys.filter(([, , cue]) => cue === 'grip');
  assert.equal(gripCues.length, 2, 'climb cycle must have 2 grip cues for alternating hands');

  // 3. Wall hang act
  assert.ok(ACTS.wall_hang, 'ACTS.wall_hang must exist');
  assert.equal(ACTS.wall_hang.loop, true);
  assert.equal(ACTS.wall_hang.directional, true);

  // 4. Wall slide act
  assert.ok(ACTS.wall_slide, 'ACTS.wall_slide must exist');
  assert.equal(ACTS.wall_slide.loop, true);
  assert.equal(ACTS.wall_slide.directional, true);
  const slideCues = ACTS.wall_slide.keys.filter(([, , cue]) => cue === 'slide_spark');
  assert.ok(slideCues.length >= 1, 'wall_slide must have slide_spark cue');

  // 5. Wall leap act and variations
  assert.ok(ACTS.wall_leap, 'ACTS.wall_leap must exist');
  assert.equal(ACTS.wall_leap.priority, 3);
  assert.equal(ACTS.wall_leap.fps, 24);
  assert.equal(ACTS.wall_leap.directional, true);
  const coilCue = ACTS.wall_leap.keys.find(([, , cue]) => cue === 'coil');
  const launchCue = ACTS.wall_leap.keys.find(([, , cue]) => cue === 'launch');
  assert.ok(coilCue, 'wall_leap must have coil cue');
  assert.ok(launchCue, 'wall_leap must have launch cue');

  assert.ok(ACTS.wall_leap_flip, 'ACTS.wall_leap_flip must exist');
  assert.ok(ACTS.wall_leap_spin, 'ACTS.wall_leap_spin must exist');
  assert.ok(ACTS.wall_leap_dive, 'ACTS.wall_leap_dive must exist');

  // Trip / slip act
  assert.ok(ACTS.trip, 'ACTS.trip must exist');
  assert.equal(ACTS.trip.priority, 3);
  assert.equal(ACTS.trip.directional, true);
  const slipCue = ACTS.trip.keys.find(([, , cue]) => cue === 'trip_slip');
  const impactCue = ACTS.trip.keys.find(([, , cue]) => cue === 'trip_impact');
  assert.ok(slipCue, 'trip must have trip_slip cue');
  assert.ok(impactCue, 'trip must have trip_impact cue');

  // Fall act: multi-frame expressive flailing animation
  assert.ok(ACTS.fall, 'ACTS.fall must exist');
  assert.equal(ACTS.fall.loop, true);
  assert.equal(ACTS.fall.fps, 24);
  assert.ok(ACTS.fall.keys.length >= 6, 'fall cycle must have rich flailing keyframes');

  // Land act: deep impact squash, rebound, and settle
  assert.ok(ACTS.land, 'ACTS.land must exist');
  assert.equal(ACTS.land.priority, 3);
  assert.equal(ACTS.land.fps, 24);
  const landImpactCue = ACTS.land.keys.find(([, , cue]) => cue === 'land_impact');
  assert.ok(landImpactCue, 'land act must have land_impact cue');

  // 6. Player.resolve: directional mirroring of limbs
  const walkPlayerRight = new Player('walk', { dir: 1 });
  const poseRight = walkPlayerRight.resolve(ACTS.walk.keys[0][1], -1); // facing -1 (right), dir 1 => lean = -1 (mirrored)
  const poseLeft = walkPlayerRight.resolve(ACTS.walk.keys[0][1], 1);   // facing 1 (left), dir 1 => lean = 1 (unmirrored)

  // When mirrored (lean < 0), armL and armR should be swapped from original pose
  const origPose = ACTS.walk.keys[0][1];
  assert.equal(poseLeft.armL, origPose.armL);
  assert.equal(poseLeft.armR, origPose.armR);
  assert.equal(poseRight.armL, origPose.armR);
  assert.equal(poseRight.armR, origPose.armL);
  assert.equal(poseRight.kickL, origPose.kickR);
  assert.equal(poseRight.kickR, origPose.kickL);
});

test('Capri: walking and wall climbing state machine and physics', async () => {
  // Set up mock DOM environment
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

  const realSpriteCode = fs.readFileSync(path.join(__dirname, '../src/renderer/js/sprite.js'), 'utf8');
  const mockSpriteCode = realSpriteCode.replace(/export class SpriteRenderer \{[\s\S]*?\n\}/, `export class SpriteRenderer {
  constructor(canvas, image) {}
  resize(scale) {}
  draw(p) {}
}`);

  const { Capri, resolveAnglePose, sampleClimbPose } = await import(moduleUrl(path.join(__dirname, '../src/renderer/js/capri.js'), {
    'sprite.js': mockSpriteCode,
  }));

  // 0. resolveAnglePose: single-angle vs multi-angle (front/left/right)
  assert.deepEqual(
    resolveAnglePose({ hasLeft: false, hasRight: false, facing: -1, stance: 'walk' }),
    { angle: 'front', flipX: -1 },
  );
  assert.deepEqual(
    resolveAnglePose({ hasLeft: true, hasRight: true, facing: -1, stance: 'stand' }),
    { angle: 'front', flipX: 1 },
  );
  assert.deepEqual(
    resolveAnglePose({ hasLeft: true, hasRight: true, facing: 1, stance: 'walk' }),
    { angle: 'left', flipX: 1 },
  );
  assert.deepEqual(
    resolveAnglePose({ hasLeft: true, hasRight: true, facing: -1, stance: 'walk' }),
    { angle: 'right', flipX: 1 },
  );
  // Missing right angle mirrors left angle
  assert.deepEqual(
    resolveAnglePose({ hasLeft: true, hasRight: false, facing: -1, stance: 'walk' }),
    { angle: 'left', flipX: -1 },
  );
  // Falling / airborne glide always stays front-facing even with horizontal velocity
  assert.deepEqual(
    resolveAnglePose({ hasLeft: true, hasRight: true, facing: 1, stance: 'fall', vx: 450, actDirectional: true }),
    { angle: 'front', flipX: 1 },
  );
  // Wall hang & peek stay front-facing (never stuck in side-profile mode on walls)
  assert.deepEqual(
    resolveAnglePose({ hasLeft: true, hasRight: true, facing: -1, stance: 'wall_hang' }),
    { angle: 'front', flipX: 1 },
  );
  assert.deepEqual(
    resolveAnglePose({ hasLeft: true, hasRight: true, facing: -1, stance: 'peek', peekSide: 'left' }),
    { angle: 'front', flipX: 1 },
  );

  const mockRoot = { style: {} };
  const mockCanvas = {
    style: {},
    addEventListener: () => {},
  };
  const mockImage = { width: 240, height: 420 };
  const mockFx = {
    burst: () => {},
    streak: () => {},
    beam: () => {},
    slices: () => {},
    vortex: () => {},
    slit: () => {},
  };
  const mockVoice = { play: () => {} };

  let capri;
  try {
    capri = new Capri({
      root: mockRoot,
      canvas: mockCanvas,
      image: mockImage,
      fx: mockFx,
      voice: mockVoice,
    });
    capri.setView(1920, 1080, 1040);
    capri.pos = { x: 500, y: capri.floor };
  } catch (err) {
    console.error('CONSTRUCTOR ERROR:', err);
    throw err;
  }

  try {
    const walked = capri.walkTo(800, { speed: 200 });
    assert.equal(walked, true);
    assert.equal(capri.stance, 'walk');
    assert.ok(capri.walkState);
    assert.equal(capri.walkState.targetX, 800);
  } catch (err) {
    console.error('WALK TO ERROR:', err);
    throw err;
  }

  // 2. updateWalk advances position
  let t = performance.now();
  const startX = capri.pos.x;
  t += 100;
  capri.updateWalk(t);
  assert.ok(capri.pos.x > startX, 'capri position should advance towards targetX');

  // Advance walk to completion
  capri.pos.x = 799;
  t += 100;
  capri.updateWalk(t);
  assert.equal(capri.pos.x, 800, 'capri reaches target destination');
  assert.equal(capri.stance, 'stand', 'capri settles into stand after walk');
  assert.equal(capri.walkState, null);

  // 3. Test startClimb, distance-synchronized foot/hand cycle, and hangOnWall
  const p0 = sampleClimbPose(0.0, -1);
  const pQuarter = sampleClimbPose(0.25, -1);
  const pHalf = sampleClimbPose(0.5, -1);
  assert.ok(p0.kickR > 0.6 && p0.kickL <= 0.05, 'step 1 starts with R foot planted high and L foot low');
  assert.ok(pQuarter.kickR < p0.kickR && pQuarter.kickR > 0.2, 'planted R foot pushes downward smoothly mid-step');
  assert.ok(pQuarter.armL < p0.armL && pQuarter.armR > p0.armR, 'opposite L arm pulls down while R arm reaches up');
  assert.ok(pHalf.kickL > 0.6 && pHalf.kickR <= 0.05, 'step 2 swaps cleanly to L foot planted high and R foot low');

  const climbed = capri.startClimb('left', { targetY: 300, speed: 100 });
  assert.equal(climbed, true);
  assert.equal(capri.stance, 'climb');
  assert.equal(capri.wallSide, 'left');
  assert.ok(capri.climbState);

  // Feet stay locked to climbed distance (not a fixed timer): drawFrame without vertical climb keeps exact same foot pose
  capri.drawFrame(t);
  const kickRBefore = capri.p.kickR;
  capri.drawFrame(t + 250);
  assert.equal(capri.p.kickR, kickRBefore, 'climb feet must stay synced to climb distance, not advance independently on a timer');

  // Advance climb upward -> phase and foot pose advance in lockstep with actual climbed pixels
  const startY = capri.pos.y;
  t += 100;
  capri.updateClimb(t);
  assert.ok(capri.pos.y < startY, 'capri position Y should climb upward');
  assert.ok(capri.climbState.phase > 0, 'climb phase should advance with vertical climb progress');
  capri.drawFrame(t);
  assert.ok(capri.p.kickR < kickRBefore, 'planted foot should push down as body climbs upward');

  // Complete climb to target
  capri.pos.y = 302;
  t += 100;
  capri.updateClimb(t);
  assert.equal(capri.stance, 'wall_hang', 'capri perches on wall in wall_hang stance');
  assert.equal(capri.climbState, null);
  capri.drawFrame(t);
  assert.equal(capri.activeAngle, 'front');
  assert.ok(capri.p.armL > 0.8 && capri.p.armR < 0, 'left wall_hang grips monitor wall with left arm');
  // Multi-angle skin on right wall stays front-facing and grips with right arm
  capri.sprites = { front: mockImage, left: mockImage, right: mockImage };
  capri.hangOnWall('right');
  capri.drawFrame(t + 20);
  assert.equal(capri.activeAngle, 'front');
  assert.equal(capri.flipX, 1);
  assert.ok(capri.p.armR > 0.8 && capri.p.armL < 0, 'right multi-angle wall_hang grips monitor wall with right arm');
  capri.sprites = { front: mockImage, left: null, right: null };
  capri.hangOnWall('left');

  // 4. Test wall leap pushes off with fling physics
  let flingCalled = false;
  capri.perform = () => Promise.resolve();
  capri.fling = (vx, vy) => {
    flingCalled = true;
    assert.ok(vx > 0, 'leaping off left wall must propel to the right (positive vx)');
    assert.ok(vy < 0, 'leaping off wall must propel upward (negative vy)');
  };
  await capri.wallLeap();
  assert.ok(flingCalled, 'wallLeap should launch with fling physics');

  // Test wallLeap styles
  let performedAct = null;
  capri.perform = (act) => {
    performedAct = act;
    return Promise.resolve();
  };
  await capri.wallLeap('flip');
  assert.equal(performedAct, 'wall_leap_flip');
  await capri.wallLeap('spin');
  assert.equal(performedAct, 'wall_leap_spin');
  await capri.wallLeap('dive');
  assert.equal(performedAct, 'wall_leap_dive');

  // Test trip / slip fall
  let tripDone = false;
  capri.perform = (act) => {
    if (act === 'trip') tripDone = true;
    return Promise.resolve();
  };
  await capri.trip();
  assert.ok(tripDone, 'capri.trip should trigger trip act');

  // Test fall stance and physics
  capri.pos = { x: 500, y: 200 };
  capri.fall({ vx: 10, vy: 50 });
  assert.equal(capri.stance, 'fall');
  const fallStartY = capri.pos.y;
  capri.updateFall(performance.now() + 50);
  assert.ok(capri.pos.y > fallStartY, 'capri should fall downward under gravity');
  capri.setStance('stand');

  // 5. Test stopWalking and stopClimbing clean up properly
  capri.walkTo(600);
  assert.ok(capri.walkState);
  capri.stopWalking();
  assert.equal(capri.walkState, null);

  capri.startClimb('right');
  assert.ok(capri.climbState);
  capri.stopClimbing();
  assert.equal(capri.climbState, null);

  // 6. Wall teleport / peek('left' | 'right') / drop near wall must switch from side profile to front + trigger wall_hang cling!
  const prevRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 4);
  capri.sprites = { front: mockImage, left: mockImage, right: mockImage };
  capri.facing = 1;
  capri.setStance('walk', { dir: 1 });
  capri.syncAnglePose();
  assert.equal(capri.activeAngle, 'left', 'precondition: walking uses side profile');

  // Arrive/teleport directly to left wall above floor -> switches to front + wall_hang cling
  capri.busy = true;
  await capri.arrive({ x: 35, y: 340 }, { beam: false });
  capri.busy = false;
  capri.drawFrame(t + 40);
  assert.equal(capri.stance, 'wall_hang', 'teleporting to wall must trigger wall_hang clinging stance');
  assert.equal(capri.activeAngle, 'front', 'teleporting to wall must reset side profile back to front');
  assert.ok(capri.p.armL > 0.8 && capri.p.armR < 0, 'wall_hang after wall teleport grips wall edge');

  // peek('right') teleports to right wall and immediately settles into front-facing wall_hang (not side-profile peek!)
  capri.setStance('stand');
  capri.perform = () => Promise.resolve();
  await capri.peek('right');
  capri.drawFrame(t + 60);
  assert.equal(capri.stance, 'wall_hang', 'peek right must enter wall_hang clinging animation');
  assert.equal(capri.activeAngle, 'front', 'peek right must NOT stay in side-profile mode');
  assert.ok(capri.p.armR > 0.8 && capri.p.armL < 0, 'right wall_hang grips right monitor edge');

  // Drag-and-drop near left wall gently also triggers wall_hang in front view
  capri.setStance('walk', { dir: 1 });
  capri.syncAnglePose();
  capri.pos = { x: 42, y: 420 };
  capri.drop(0, 0);
  capri.drawFrame(t + 80);
  assert.equal(capri.stance, 'wall_hang');
  assert.equal(capri.activeAngle, 'front');
  globalThis.requestAnimationFrame = prevRaf;

  capri.hidden = true;
});

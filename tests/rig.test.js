'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const skins = require('../src/main/skins');
const poseAi = require('../src/main/pose-ai');

function drawRect(rgba, w, h, x0, y0, x1, y1) {
  for (let y = Math.max(0, y0); y <= Math.min(h - 1, y1); y++) {
    for (let x = Math.max(0, x0); x <= Math.min(w - 1, x1); x++) {
      const idx = (y * w + x) * 4;
      rgba[idx] = 255;
      rgba[idx + 1] = 200;
      rgba[idx + 2] = 220;
      rgba[idx + 3] = 255;
    }
  }
}

test('autorig: detects neck, shoulders, outstretched hands, hips, and knees from humanoid RGBA silhouette', async () => {
  const { detectRigFromRgba } = await import('../src/renderer/js/autorig.js');
  const w = 120;
  const h = 210;
  const rgba = new Uint8Array(w * h * 4);

  // Head: y 15..55, x 44..76
  drawRect(rgba, w, h, 44, 15, 76, 55);
  // Narrow neck: y 56..66, x 55..65
  drawRect(rgba, w, h, 55, 56, 65, 66);
  // Torso: y 67..118, x 42..78
  drawRect(rgba, w, h, 42, 67, 78, 118);
  // Left outstretched arm: y 70..84, x 14..41
  drawRect(rgba, w, h, 14, 70, 41, 84);
  // Right outstretched arm: y 70..84, x 79..106
  drawRect(rgba, w, h, 79, 70, 106, 84);
  // Left leg: y 119..195, x 43..55
  drawRect(rgba, w, h, 43, 119, 55, 195);
  // Right leg: y 119..195, x 65..77
  drawRect(rgba, w, h, 65, 119, 77, 195);

  const rig = detectRigFromRgba(rgba, w, h, 'front');
  assert.equal(rig.profile, 'front');
  // Neck should land near y ~ 61/210 = 0.29
  assert.ok(rig.neck.y > 0.22 && rig.neck.y < 0.36, `Unexpected neck.y: ${rig.neck.y}`);
  // Face above neck
  assert.ok(rig.face.y < rig.neck.y, 'face should be above neck');
  // Left hand on screen left (< 0.25), right hand on screen right (> 0.75)
  assert.ok(rig.handL.x < 0.25, `Expected handL.x < 0.25, got ${rig.handL.x}`);
  assert.ok(rig.handR.x > 0.75, `Expected handR.x > 0.75, got ${rig.handR.x}`);
  // Elbows sit between shoulders and hands; outstretched horizontal humanoid triggers tPose
  assert.ok(rig.elbowL.x < rig.shoulderL.x && rig.elbowL.x > rig.handL.x, `Unexpected elbowL.x: ${rig.elbowL.x}`);
  assert.ok(rig.elbowR.x > rig.shoulderR.x && rig.elbowR.x < rig.handR.x, `Unexpected elbowR.x: ${rig.elbowR.x}`);
  assert.equal(rig.tPose, true);
  // Leg split near center x = 0.50
  assert.ok(Math.abs(rig.legSplitX - 0.5) < 0.08, `Unexpected legSplitX: ${rig.legSplitX}`);
  // Knees & ankles separated left & right, ankles below knees
  assert.ok(rig.kneeL.x < rig.legSplitX && rig.kneeR.x > rig.legSplitX);
  assert.ok(rig.ankleL.x < rig.legSplitX && rig.ankleR.x > rig.legSplitX);
  assert.ok(rig.ankleL.y > rig.kneeL.y && rig.ankleR.y > rig.kneeR.y);

  const sideRig = detectRigFromRgba(rgba, w, h, 'left');
  assert.equal(sideRig.profile, 'side');
  assert.ok(sideRig.elbowL && sideRig.elbowR && sideRig.ankleL && sideRig.ankleR);

  // Side-profile T-pose (left-facing torso with forward horizontal arm)
  const sw = 120;
  const sh = 210;
  const sRgba = new Uint8Array(sw * sh * 4);
  drawRect(sRgba, sw, sh, 46, 15, 74, 55);   // head
  drawRect(sRgba, sw, sh, 54, 56, 66, 66);   // neck
  drawRect(sRgba, sw, sh, 48, 67, 74, 120);  // side torso
  drawRect(sRgba, sw, sh, 10, 70, 47, 82);   // left-pointing outstretched arm
  drawRect(sRgba, sw, sh, 50, 121, 70, 198); // side legs
  const leftTPose = detectRigFromRgba(sRgba, sw, sh, 'left');
  assert.equal(leftTPose.profile, 'side');
  assert.equal(leftTPose.tPose, true);
  assert.ok(leftTPose.handL.x < 0.20, `Expected side handL.x < 0.20, got ${leftTPose.handL.x}`);
});

test('rig: normalizes backward-compatible elbow midpoints and mirrors elbows, knees & ankles', async () => {
  const { normalizeAngleRig, mirrorAngleRig } = await import('../src/renderer/js/rig.js');
  const legacy = normalizeAngleRig({
    shoulderL: { x: 0.30, y: 0.36 },
    handL: { x: 0.14, y: 0.52 },
    shoulderR: { x: 0.70, y: 0.36 },
    handR: { x: 0.86, y: 0.52 },
    kneeL: { x: 0.42, y: 0.72 },
    kneeR: { x: 0.58, y: 0.76 },
  }, 'front');
  assert.ok(Math.abs(legacy.elbowL.x - 0.22) < 1e-6);
  assert.ok(Math.abs(legacy.elbowL.y - 0.44) < 1e-6);
  assert.ok(Math.abs(legacy.elbowR.x - 0.78) < 1e-6);
  assert.ok(Math.abs(legacy.ankleL.x - 0.42) < 1e-6);
  assert.ok(legacy.ankleL.y > legacy.kneeL.y);

  const mirrored = mirrorAngleRig({
    shoulderL: { x: 0.30, y: 0.36 },
    elbowL: { x: 0.20, y: 0.44 },
    handL: { x: 0.14, y: 0.52 },
    shoulderR: { x: 0.70, y: 0.36 },
    elbowR: { x: 0.76, y: 0.46 },
    handR: { x: 0.86, y: 0.52 },
    kneeL: { x: 0.40, y: 0.72 },
    ankleL: { x: 0.38, y: 0.88 },
    kneeR: { x: 0.58, y: 0.76 },
    ankleR: { x: 0.61, y: 0.91 },
  }, 'right');
  assert.ok(Math.abs(mirrored.elbowL.x - 0.24) < 1e-6);
  assert.ok(Math.abs(mirrored.elbowR.x - 0.80) < 1e-6);
  assert.ok(Math.abs(mirrored.kneeL.y - 0.76) < 1e-6);
  assert.ok(Math.abs(mirrored.kneeR.y - 0.72) < 1e-6);
  assert.ok(Math.abs(mirrored.ankleL.x - 0.39) < 1e-6);
  assert.ok(Math.abs(mirrored.ankleR.x - 0.62) < 1e-6);
});

test('rig: jointsForAngle filters side views to single-side limbs only', async () => {
  const { jointsForAngle } = await import('../src/renderer/js/rig.js');
  const frontKeys = jointsForAngle('front').map((d) => d.key);
  const leftKeys = jointsForAngle('left').map((d) => d.key);
  const rightKeys = jointsForAngle('right').map((d) => d.key);

  assert.equal(frontKeys.length, 14);
  assert.deepEqual(leftKeys, ['face', 'neck', 'shoulderL', 'elbowL', 'handL', 'hipY', 'kneeL', 'ankleL']);
  assert.deepEqual(rightKeys, ['face', 'neck', 'shoulderR', 'elbowR', 'handR', 'hipY', 'kneeR', 'ankleR']);

  // Separate shoulder, elbow, and hand radii + slim 0.015 minimum & legacy armRadius fallback
  const { normalizeAngleRig } = await import('../src/renderer/js/rig.js');
  const tapered = normalizeAngleRig({ shoulderRadius: 0.14, elbowRadius: 0.05, handRadius: 0.015 }, 'front');
  assert.equal(tapered.shoulderRadius, 0.14);
  assert.equal(tapered.elbowRadius, 0.05);
  assert.equal(tapered.handRadius, 0.015);

  const clampedMin = normalizeAngleRig({ shoulderRadius: 0.001, elbowRadius: 0.002, handRadius: 0.003 }, 'left');
  assert.equal(clampedMin.shoulderRadius, 0.015);
  assert.equal(clampedMin.elbowRadius, 0.015);
  assert.equal(clampedMin.handRadius, 0.015);

  const legacyArm = normalizeAngleRig({ armRadius: 0.075 }, 'right');
  assert.equal(legacyArm.shoulderRadius, 0.075);
  assert.equal(legacyArm.elbowRadius, 0.075);
  assert.equal(legacyArm.handRadius, 0.075);
});

test('pose-ai: parses fenced JSON and picks configured Vision AI provider', async () => {
  const parsed = poseAi.parsePoseJson('```json\n{"face":{"x":0.48,"y":0.2},"neck":{"x":0.5,"y":0.3},"hipY":0.56}\n```', 'left');
  assert.equal(parsed.profile, 'side');
  assert.equal(parsed.face.x, 0.48);
  assert.equal(parsed.hipY, 0.56);

  // When active provider is claude, falls back to available Gemini key or Ollama vision model
  const targetGemini = await poseAi.pickVisionTarget(
    { provider: 'claude', apiKeys: { gemini: 'test-key' } },
    { ollamaModels: async () => null },
  );
  assert.equal(targetGemini.id, 'gemini');
  assert.equal(targetGemini.model, 'gemini-2.5-flash');

  const targetOllama = await poseAi.pickVisionTarget(
    { provider: 'ollama', chatModel: 'gemma3:4b' },
    { ollamaModels: async () => ['llama3.2:latest', 'gemma3:4b'] },
  );
  assert.equal(targetOllama.id, 'ollama');
  assert.equal(targetOllama.model, 'gemma3:4b');

  // Returns helpful message when no Vision provider exists
  const missing = await poseAi.detectPoseWithAI(
    { dataUrl: 'data:image/png;base64,AAAA', angle: 'front' },
    { provider: 'claude', apiKeys: {} },
    { ollamaModels: async () => null },
  );
  assert.equal(missing.ok, false);
  assert.equal(missing.needsProvider, true);

  // Mocked OpenAI-compatible Vision API call succeeds
  const okRes = await poseAi.detectPoseWithAI(
    { dataUrl: 'data:image/png;base64,AAAA', angle: 'front' },
    { provider: 'openai', apiKeys: { openai: 'sk-test' } },
    {
      ollamaModels: async () => null,
      fetch: async () => ({
        ok: true,
        json: async () => ({
          choices: [{ message: { content: '{"neck":{"x":0.5,"y":0.33},"hipY":0.58}' } }],
        }),
      }),
    },
  );
  assert.equal(okRes.ok, true);
  assert.equal(okRes.provider, 'openai');
  assert.equal(okRes.rig.neck.y, 0.33);
  assert.equal(okRes.rig.hipY, 0.58);

  // Guard: undecrypted DPAPI `enc:` strings are never sent raw as Bearer tokens
  let sentAuth = null;
  await poseAi.detectPoseWithAI(
    { dataUrl: 'data:image/png;base64,AAAA', angle: 'front' },
    { provider: 'custom', customUrl: 'http://127.0.0.1:9999/v1', chatModel: 'm1', apiKeys: { custom: 'enc:secret' } },
    {
      ollamaModels: async () => null,
      fetch: async (_url, init) => {
        sentAuth = init.headers.authorization || null;
        return { ok: true, json: async () => ({ choices: [{ message: { content: '{}' } }] }) };
      },
    },
  );
  assert.equal(sentAuth, null);
});

test('skins: persists and discovers rigged mode with per-angle rig joints', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-rig-test-'));
  const srcDir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-rig-src-'));
  try {
    const dummyPng = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
    const spriteSrc = path.join(srcDir, 'char.png');
    fs.writeFileSync(spriteSrc, dummyPng);

    const created = skins.importCustomSkin({
      name: 'Rigged Hero',
      rigMode: 'rigged',
      spritePath: spriteSrc,
      rig: {
        front: {
          profile: 'front',
          neck: { x: 0.5, y: 0.31 },
          hipY: 0.57,
          elbowL: { x: 0.22, y: 0.43 },
          handL: { x: 0.15, y: 0.48 },
          kneeL: { x: 0.42, y: 0.73 },
          ankleL: { x: 0.41, y: 0.89 },
        },
        left: {
          profile: 'side',
          neck: { x: 0.46, y: 0.30 },
        },
      },
    }, { userDir: dir });

    assert.equal(created.rigMode, 'rigged');
    assert.ok(created.rig?.front);
    assert.equal(created.rig.front.neck.y, 0.31);
    assert.equal(created.rig.front.elbowL.x, 0.22);
    assert.equal(created.rig.front.handL.x, 0.15);
    assert.equal(created.rig.front.kneeL.y, 0.73);
    assert.equal(created.rig.front.ankleL.y, 0.89);
    assert.equal(created.rig.left.profile, 'side');
    assert.equal(created.rig.right, undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(srcDir, { recursive: true, force: true });
  }
});

test('sprite: computeBoundsFromRgba finds opaque character height & spine center', async () => {
  const { computeBoundsFromRgba } = await import('../src/renderer/js/sprite.js');
  const w = 100;
  const h = 150;
  const rgba = new Uint8Array(w * h * 4);
  // Narrow torso + legs centered at x=50..60 (center=0.55), height y=30..120 (0.20..0.80)
  drawRect(rgba, w, h, 50, 30, 60, 120);
  // Wide horizontal T-Pose arm sticking left x=5..60 at y=55..62
  drawRect(rgba, w, h, 5, 55, 60, 62);
  const b = computeBoundsFromRgba(rgba, w, h);
  assert.ok(Math.abs(b.minY - 30 / h) < 0.01);
  assert.ok(Math.abs(b.maxY - 120 / h) < 0.02);
  // Median row midpoint stays on torso spine (~0.55), not pulled left by the horizontal arm
  assert.ok(b.spineX > 0.50 && b.spineX < 0.60, `expected spineX ~0.55, got ${b.spineX}`);
});

test('rig: optional mouth rigging defaults off, normalizes bounds/color, includes optional joint, and mirrors cleanly', async () => {
  const { defaultAngleRig, jointsForAngle, mirrorAngleRig, normalizeAngleRig } = await import('../src/renderer/js/rig.js');

  const defFront = defaultAngleRig('front');
  assert.equal(defFront.mouthEnabled, false);
  assert.ok(defFront.mouth.y > defFront.face.y && defFront.mouth.y < defFront.neck.y);

  // jointsForAngle stays backwards-compatible by default, and includes mouth only when opted in
  assert.equal(jointsForAngle('front').some((d) => d.key === 'mouth'), false);
  const frontWithMouth = jointsForAngle('front', { includeMouth: true }).map((d) => d.key);
  assert.equal(frontWithMouth.length, 15);
  assert.equal(frontWithMouth[1], 'mouth');
  const leftWithMouth = jointsForAngle('left', { includeMouth: true }).map((d) => d.key);
  assert.equal(leftWithMouth.length, 9);
  assert.equal(leftWithMouth[1], 'mouth');

  // Normalization clamps mouth dimensions & validates hex color
  const norm = normalizeAngleRig({
    mouthEnabled: true,
    mouth: { x: 0.44, y: 0.27 },
    mouthWidth: 0.99,
    mouthHeight: 0.001,
    mouthColor: '17384D',
  }, 'left');
  assert.equal(norm.mouthEnabled, true);
  assert.equal(norm.mouth.x, 0.44);
  assert.equal(norm.mouth.y, 0.27);
  assert.equal(norm.mouthWidth, 0.22);
  assert.equal(norm.mouthHeight, 0.008);
  assert.equal(norm.mouthColor, '#17384d');

  // Invalid color falls back to default berry shade
  const badCol = normalizeAngleRig({ mouthEnabled: true, mouthColor: 'not-a-color' }, 'front');
  assert.equal(badCol.mouthColor, '#521826');

  // Mirroring left -> right flips mouth.x and preserves mouthEnabled/size/color
  const mirrored = mirrorAngleRig(norm, 'right');
  assert.equal(mirrored.mouthEnabled, true);
  assert.ok(Math.abs(mirrored.mouth.x - 0.56) < 1e-6);
  assert.equal(mirrored.mouth.y, 0.27);
  assert.equal(mirrored.mouthWidth, 0.22);
  assert.equal(mirrored.mouthHeight, 0.008);
  assert.equal(mirrored.mouthColor, '#17384d');
});

test('skins & autorig & acting: optional mouth rig persists in custom/rigged modes and talk act drives mouth', async () => {
  const { detectRigFromRgba } = await import('../src/renderer/js/autorig.js');
  const { ACTS, NEUTRAL } = await import('../src/renderer/js/acting.js');

  assert.equal(NEUTRAL.mouth, 0);
  assert.ok(ACTS.talk.keys.some(([, pose]) => (pose.mouth || 0) > 0.5), 'talk act should drive mouth openness');

  // Auto-rig keeps mouthEnabled false by default while providing a mouth anchor between face & neck
  const w = 120;
  const h = 210;
  const rgba = new Uint8Array(w * h * 4);
  drawRect(rgba, w, h, 44, 15, 76, 55);
  drawRect(rgba, w, h, 55, 56, 65, 66);
  drawRect(rgba, w, h, 42, 67, 78, 195);
  const autoRig = detectRigFromRgba(rgba, w, h, 'front');
  assert.equal(autoRig.mouthEnabled, false);
  assert.ok(autoRig.mouth.y > autoRig.face.y && autoRig.mouth.y < autoRig.neck.y);

  // AI pose parser accepts optional mouth coordinate without forcing mouthEnabled on
  const aiRig = poseAi.parsePoseJson('{"face":{"x":0.5,"y":0.21},"mouth":{"x":0.51,"y":0.25},"neck":{"x":0.5,"y":0.31}}', 'front');
  assert.equal(aiRig.mouthEnabled, false);
  assert.equal(aiRig.mouth.x, 0.51);
  assert.equal(aiRig.mouth.y, 0.25);

  // Persists optional mouth rig even in custom (Esnek Salınım) mode
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-mouth-test-'));
  const srcDir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-mouth-src-'));
  try {
    const dummyPng = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
    const spriteSrc = path.join(srcDir, 'char.png');
    fs.writeFileSync(spriteSrc, dummyPng);

    const created = skins.importCustomSkin({
      name: 'Mouth Custom Hero',
      rigMode: 'custom',
      spritePath: spriteSrc,
      rig: {
        front: {
          mouthEnabled: true,
          mouth: { x: 0.52, y: 0.26 },
          mouthWidth: 0.085,
          mouthHeight: 0.04,
          mouthColor: '#7a243b',
        },
      },
    }, { userDir: dir });

    assert.equal(created.rigMode, 'custom');
    assert.equal(created.rig?.front?.mouthEnabled, true);
    assert.equal(created.rig.front.mouth.x, 0.52);
    assert.equal(created.rig.front.mouth.y, 0.26);
    assert.equal(created.rig.front.mouthWidth, 0.085);
    assert.equal(created.rig.front.mouthHeight, 0.04);
    assert.equal(created.rig.front.mouthColor, '#7a243b');

    // Updating to disable mouth rig cleanly turns it off
    const updated = skins.updateCustomSkin(created.id, {
      rig: {
        front: {
          ...created.rig.front,
          mouthEnabled: false,
        },
      },
    }, { userDir: dir });
    assert.equal(updated.rig?.front?.mouthEnabled, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(srcDir, { recursive: true, force: true });
  }
});

test('rig: optional eye rigging defaults off, normalizes bounds/eyelid color, includes optional joints, and mirrors cleanly', async () => {
  const { defaultAngleRig, jointsForAngle, mirrorAngleRig, normalizeAngleRig } = await import('../src/renderer/js/rig.js');

  const defFront = defaultAngleRig('front');
  assert.equal(defFront.eyesEnabled, false);
  assert.ok(defFront.eyeL.x < defFront.eyeR.x, 'front eyeL should sit left of eyeR');
  assert.ok(defFront.eyeL.y < defFront.mouth.y, 'eyes should sit above mouth');

  // Backwards-compatible default jointsForAngle excludes eyes
  assert.equal(jointsForAngle('front').some((d) => d.key === 'eyeL' || d.key === 'eyeR'), false);

  const frontWithEyes = jointsForAngle('front', { includeEyes: true }).map((d) => d.key);
  assert.equal(frontWithEyes.length, 16);
  assert.equal(frontWithEyes[1], 'eyeL');
  assert.equal(frontWithEyes[2], 'eyeR');

  const frontWithBoth = jointsForAngle('front', { includeEyes: true, includeMouth: true }).map((d) => d.key);
  assert.equal(frontWithBoth.length, 17);
  assert.deepEqual(frontWithBoth.slice(1, 4), ['eyeL', 'eyeR', 'mouth']);

  const leftWithEyes = jointsForAngle('left', { includeEyes: true }).map((d) => d.key);
  assert.equal(leftWithEyes.length, 9);
  assert.equal(leftWithEyes[1], 'eyeL');

  const rightWithEyes = jointsForAngle('right', { includeEyes: true }).map((d) => d.key);
  assert.equal(rightWithEyes.length, 9);
  assert.equal(rightWithEyes[1], 'eyeR');

  // Normalization clamps eye size & validates eyelid hex color
  const norm = normalizeAngleRig({
    eyesEnabled: true,
    eyeL: { x: 0.44, y: 0.16 },
    eyeR: { x: 0.56, y: 0.17 },
    eyeWidth: 0.99,
    eyeHeight: 0.001,
    eyelidColor: 'FBE0CC',
  }, 'front');
  assert.equal(norm.eyesEnabled, true);
  assert.equal(norm.eyeL.x, 0.44);
  assert.equal(norm.eyeR.x, 0.56);
  assert.equal(norm.eyeWidth, 0.22);
  assert.equal(norm.eyeHeight, 0.008);
  assert.equal(norm.eyelidColor, '#fbe0cc');

  // Invalid eyelid color falls back to default warm skin tone
  const badCol = normalizeAngleRig({ eyesEnabled: true, eyelidColor: 'nope' }, 'front');
  assert.equal(badCol.eyelidColor, '#f6d7c3');

  // Mirroring left -> right flips & swaps eyeL <-> eyeR and preserves settings
  const leftSide = normalizeAngleRig({
    eyesEnabled: true,
    eyeL: { x: 0.45, y: 0.152 },
    eyeR: { x: 0.45, y: 0.152 },
    eyeWidth: 0.042,
    eyeHeight: 0.02,
    eyelidColor: '#fcdcc6',
  }, 'left');
  const mirrored = mirrorAngleRig(leftSide, 'right');
  assert.equal(mirrored.eyesEnabled, true);
  assert.ok(Math.abs(mirrored.eyeR.x - 0.55) < 1e-6);
  assert.ok(Math.abs(mirrored.eyeL.x - 0.55) < 1e-6);
  assert.equal(mirrored.eyeR.y, 0.152);
  assert.equal(mirrored.eyeWidth, 0.042);
  assert.equal(mirrored.eyeHeight, 0.02);
  assert.equal(mirrored.eyelidColor, '#fcdcc6');
});

test('skins & autorig & pose-ai & acting: eye rig persists, autorig/AI estimate eyes, Miyori enables eyes, and acting drives blink/gaze', async () => {
  const { detectRigFromRgba } = await import('../src/renderer/js/autorig.js');
  const { ACTS, NEUTRAL, Player } = await import('../src/renderer/js/acting.js');

  // Acting neutral defaults + blink/sleep acts + directional eyeLook mirroring
  assert.equal(NEUTRAL.blink, 0);
  assert.deepEqual(NEUTRAL.eyeLook, [0, 0]);
  assert.equal(NEUTRAL.eyeSmile, 0);
  assert.ok(ACTS.blink.keys.some(([, pose]) => (pose.blink || 0) >= 0.9), 'blink act should close eyes');
  assert.ok(ACTS.blink.keys.some(([, pose]) => (pose.eyeSmile || 0) >= 0.9), 'blink act should showcase happy eyes');
  assert.ok(ACTS.sleep.keys.some(([, pose]) => (pose.blink || 0) >= 0.9), 'sleep act should close eyes');

  const curiousLeft = new Player('curious', { dir: -1 });
  const resolvedLeft = curiousLeft.resolve({ eyeLook: [0.65, -0.15] }, 1);
  assert.equal(resolvedLeft.eyeLook[0], -0.65);
  assert.equal(resolvedLeft.eyeLook[1], -0.15);

  // Built-in Miyori default skin ships with calibrated eye rigging across all 3 angles
  const miyori = skins.getSkin('miyori-default');
  assert.equal(miyori.rig.front.eyesEnabled, true);
  assert.equal(miyori.rig.left.eyesEnabled, true);
  assert.equal(miyori.rig.right.eyesEnabled, true);
  assert.ok(miyori.rig.front.eyeL.x < 0.5 && miyori.rig.front.eyeR.x > 0.5);

  // Auto-rig keeps eyesEnabled false while estimating eyeL & eyeR above mouth
  const w = 120;
  const h = 210;
  const rgba = new Uint8Array(w * h * 4);
  drawRect(rgba, w, h, 44, 15, 76, 55);
  drawRect(rgba, w, h, 55, 56, 65, 66);
  drawRect(rgba, w, h, 42, 67, 78, 195);
  const autoRig = detectRigFromRgba(rgba, w, h, 'front');
  assert.equal(autoRig.eyesEnabled, false);
  assert.ok(autoRig.eyeL.x < autoRig.eyeR.x);
  assert.ok(autoRig.eyeL.y < autoRig.mouth.y);

  // AI pose parser accepts optional eyeL/eyeR without forcing eyesEnabled on
  const aiRig = poseAi.parsePoseJson(
    '{"face":{"x":0.5,"y":0.21},"eyeL":{"x":0.45,"y":0.20},"eyeR":{"x":0.55,"y":0.20},"neck":{"x":0.5,"y":0.31}}',
    'front',
  );
  assert.equal(aiRig.eyesEnabled, false);
  assert.equal(aiRig.eyeL.x, 0.45);
  assert.equal(aiRig.eyeR.x, 0.55);

  // Persists optional eye rig even in custom (Esnek Salınım) mode
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-eye-test-'));
  const srcDir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-eye-src-'));
  try {
    const dummyPng = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
    const spriteSrc = path.join(srcDir, 'char.png');
    fs.writeFileSync(spriteSrc, dummyPng);

    const created = skins.importCustomSkin({
      name: 'Eye Custom Hero',
      rigMode: 'custom',
      spritePath: spriteSrc,
      rig: {
        front: {
          eyesEnabled: true,
          eyeL: { x: 0.455, y: 0.155 },
          eyeR: { x: 0.545, y: 0.155 },
          eyeWidth: 0.052,
          eyeHeight: 0.02,
          eyelidColor: '#fbe0cc',
        },
      },
    }, { userDir: dir });

    assert.equal(created.rigMode, 'custom');
    assert.equal(created.rig?.front?.eyesEnabled, true);
    assert.equal(created.rig.front.eyeL.x, 0.455);
    assert.equal(created.rig.front.eyeR.x, 0.545);
    assert.equal(created.rig.front.eyeWidth, 0.052);
    assert.equal(created.rig.front.eyeHeight, 0.02);
    assert.equal(created.rig.front.eyelidColor, '#fbe0cc');

    const updated = skins.updateCustomSkin(created.id, {
      rig: {
        front: {
          ...created.rig.front,
          eyesEnabled: false,
        },
      },
    }, { userDir: dir });
    assert.equal(updated.rig?.front?.eyesEnabled, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(srcDir, { recursive: true, force: true });
  }
});

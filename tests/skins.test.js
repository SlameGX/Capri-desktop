'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const skins = require('../src/main/skins');

function tempSkinsDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'capri-skins-test-'));
}

test('skins: lists current Miyori default and theme variants', () => {
  const dir = tempSkinsDir();
  try {
    const list = skins.listSkins({ userDir: dir });
    assert.ok(list.length >= 5, `Expected at least 5 built-in skins, got ${list.length}`);

    const current = list.filter((s) => s.category === 'current');
    const variants = list.filter((s) => s.category === 'variant');

    assert.equal(current.length, 1);
    assert.equal(current[0].id, 'miyori-default');
    assert.equal(current[0].characterName, 'Miyori');
    assert.equal(current[0].rigMode, 'rigged');
    assert.ok(current[0].sprites.left, 'Default Miyori skin should include left side sprite');
    assert.ok(current[0].sprites.right, 'Default Miyori skin should include right side sprite');
    assert.ok(current[0].sprites.leftBody, 'Default Miyori skin should include left armless body');
    assert.ok(current[0].sprites.rightBody, 'Default Miyori skin should include right armless body');
    assert.ok(current[0].sprites.leftArm, 'Default Miyori skin should include isolated left arm sprite');
    assert.ok(current[0].sprites.rightArm, 'Default Miyori skin should include isolated right arm sprite');
    assert.equal(current[0].rig?.front?.mouthEnabled, true, 'Default Miyori front rig should enable mouth rigging');
    assert.equal(current[0].rig?.left?.mouthEnabled, true, 'Default Miyori left rig should enable mouth rigging');
    assert.equal(current[0].rig?.right?.mouthEnabled, true, 'Default Miyori right rig should enable mouth rigging');
    assert.ok(variants.length >= 11, `Should include built-in Miyori color skins and variants, got ${variants.length}`);

    // Verify all 10 full color skins have dedicated sprite/face/cutin packs and full rig
    const expectedColorIds = [
      'miyori-sakura',
      'miyori-crimson',
      'miyori-midnight',
      'miyori-emerald',
      'miyori-amethyst',
      'miyori-frost',
      'miyori-cyber',
      'miyori-sunset',
      'miyori-rose',
      'miyori-starlight',
    ];
    for (const id of expectedColorIds) {
      const s = list.find((item) => item.id === id);
      assert.ok(s, `Missing expected color skin: ${id}`);
      assert.equal(s.rigMode, 'rigged', `${id} should use full rigged mode`);
      assert.ok(s.rig?.front && s.rig?.left && s.rig?.right, `${id} should include full 3-angle rig`);
      assert.ok(s.spriteUrl.includes('/assets/miyori/skins/'), `${id} should use dedicated recolored sprite pack`);
      assert.ok(s.sprites.left && s.sprites.right && s.sprites.leftBody && s.sprites.rightBody && s.sprites.leftArm && s.sprites.rightArm, `${id} should include all 7 sprite layers`);
      assert.ok(/^#[0-9a-f]{6}$/i.test(s.accent), `${id} should define a hex accent color`);
    }

    // Every built-in asset URL referenced should exist on disk
    const root = path.resolve(__dirname, '..');
    for (const skin of list) {
      const spriteUrls = Object.values(skin.sprites || {}).filter(Boolean);
      const urls = [skin.spriteUrl, skin.portraitUrl, ...spriteUrls, ...Object.values(skin.faces), ...Object.values(skin.cutins)];
      for (const u of urls) {
        assert.ok(u.startsWith('miyori://app/'), `Unexpected built-in URL: ${u}`);
        const rel = u.slice('miyori://app/'.length);
        assert.ok(fs.existsSync(path.join(root, rel)), `Missing asset on disk for ${skin.id}: ${rel}`);
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('skins: getSkin falls back to default on unknown id', () => {
  const dir = tempSkinsDir();
  try {
    const fallback = skins.getSkin('non-existent-skin', { userDir: dir });
    assert.equal(fallback.id, skins.DEFAULT_SKIN_ID);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('skins: imports, discovers, resolves, and deletes custom character skins cleanly', () => {
  const dir = tempSkinsDir();
  const srcDir = tempSkinsDir();
  try {
    const dummyPng = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
    const spriteSrc = path.join(srcDir, 'my-char.png');
    const faceSrc = path.join(srcDir, 'my-face.png');
    fs.writeFileSync(spriteSrc, dummyPng);
    fs.writeFileSync(faceSrc, dummyPng);

    const created = skins.importCustomSkin({
      name: 'Lucy Özel',
      characterName: 'Lucy',
      description: 'Test Netrunner karakteri',
      persona: 'Sakin ve zeki.',
      rigMode: 'custom',
      spritePath: spriteSrc,
      facePath: faceSrc,
      shader: { hueShift: 0.1, sparkle: 0.25, grade: 0, rim: '#00e5ff' },
    }, { userDir: dir });

    assert.equal(created.id, 'custom:lucy-ozel');
    assert.equal(created.category, 'custom');
    assert.equal(created.characterName, 'Lucy');
    assert.equal(created.rigMode, 'custom');
    assert.equal(created.builtin, false);
    assert.ok(created.spriteUrl.startsWith('miyori://app/__userskins__/lucy-ozel/sprite.png'));
    assert.ok(created.portraitUrl.startsWith('miyori://app/__userskins__/lucy-ozel/face.png'));
    assert.equal(created.faces.calm, created.portraitUrl);
    assert.equal(created.shader.sparkle, 0.25);

    // Ensure guide file was generated
    assert.ok(fs.existsSync(path.join(dir, 'NASIL-KARAKTER-EKLENIR.txt')));

    // Discoverable in listSkins
    const list = skins.listSkins({ userDir: dir });
    assert.ok(list.some((s) => s.id === 'custom:lucy-ozel'));

    // Template folders starting with "_" are ignored from skin list
    const tpl = skins.createTemplateFolder({ userDir: dir });
    assert.ok(fs.existsSync(path.join(tpl, 'skin.json')));
    const listAfterTpl = skins.listSkins({ userDir: dir });
    assert.equal(listAfterTpl.filter((s) => s.category === 'custom').length, 1);

    // Built-in skins cannot be deleted
    assert.throws(() => skins.deleteCustomSkin('miyori-default', { userDir: dir }));

    // Custom skin deletes cleanly
    const del = skins.deleteCustomSkin('custom:lucy-ozel', { userDir: dir });
    assert.equal(del.ok, true);
    const listAfterDel = skins.listSkins({ userDir: dir });
    assert.equal(listAfterDel.filter((s) => s.category === 'custom').length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(srcDir, { recursive: true, force: true });
  }
});

test('skins: imports and updates front, left, and right angle sprites', () => {
  const dir = tempSkinsDir();
  const srcDir = tempSkinsDir();
  try {
    const dummyPng = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
    const frontSrc = path.join(srcDir, 'front.png');
    const leftSrc = path.join(srcDir, 'left.png');
    const rightSrc = path.join(srcDir, 'right.png');
    const leftBodySrc = path.join(srcDir, 'left-body.png');
    const rightBodySrc = path.join(srcDir, 'right-body.png');
    fs.writeFileSync(frontSrc, dummyPng);
    fs.writeFileSync(leftSrc, dummyPng);
    fs.writeFileSync(rightSrc, dummyPng);
    fs.writeFileSync(leftBodySrc, dummyPng);
    fs.writeFileSync(rightBodySrc, dummyPng);

    const created = skins.importCustomSkin({
      name: 'Multi Angle Bot',
      rigMode: 'custom',
      spritePath: frontSrc,
      spriteLeftPath: leftSrc,
      spriteRightPath: rightSrc,
      spriteLeftBodyPath: leftBodySrc,
      spriteRightBodyPath: rightBodySrc,
    }, { userDir: dir });

    assert.ok(created.sprites.front.startsWith('miyori://app/__userskins__/multi-angle-bot/sprite.png'));
    assert.ok(created.sprites.left.startsWith('miyori://app/__userskins__/multi-angle-bot/sprite-left.png'));
    assert.ok(created.sprites.right.startsWith('miyori://app/__userskins__/multi-angle-bot/sprite-right.png'));
    assert.ok(created.sprites.leftBody.startsWith('miyori://app/__userskins__/multi-angle-bot/sprite-left-body.png'));
    assert.ok(created.sprites.rightBody.startsWith('miyori://app/__userskins__/multi-angle-bot/sprite-right-body.png'));

    // Update: clear left angle + leftBody and rename
    const updated = skins.updateCustomSkin(created.id, {
      name: 'Multi Angle Bot v2',
      clearLeft: true,
      clearLeftBody: true,
    }, { userDir: dir });

    assert.equal(updated.name, 'Multi Angle Bot v2');
    assert.ok(updated.sprites.front);
    assert.equal(updated.sprites.left, null);
    assert.equal(updated.sprites.leftBody, null);
    assert.ok(updated.sprites.right);
    assert.ok(updated.sprites.rightBody);

    // Update: add left & leftBody back
    const reAdded = skins.updateCustomSkin(created.id, {
      spriteLeftPath: leftSrc,
      spriteLeftBodyPath: leftBodySrc,
    }, { userDir: dir });
    assert.ok(reAdded.sprites.left.startsWith('miyori://app/__userskins__/multi-angle-bot/sprite-left.png'));
    assert.ok(reAdded.sprites.leftBody.startsWith('miyori://app/__userskins__/multi-angle-bot/sprite-right-body.png'.replace('right', 'left')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(srcDir, { recursive: true, force: true });
  }
});

test('fx: Miyori window possession renders HUD frame, active skin accent, and cut-in peek without Capri eyes', async () => {
  const { pathToFileURL } = require('node:url');
  const fxUrl = pathToFileURL(path.resolve(__dirname, '../src/renderer/js/fx.js')).href;
  const origWin = globalThis.window;
  const origRaf = globalThis.requestAnimationFrame;
  const origMm = globalThis.matchMedia;
  globalThis.window = { devicePixelRatio: 1 };
  globalThis.requestAnimationFrame = () => 1;
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
  try {
    const { FxLayer } = await import(fxUrl);
    const drawnImages = [];
    const textCalls = [];
    const makeGrad = () => ({ addColorStop() {} });
    const ctx = {
      save() {}, restore() {}, beginPath() {}, closePath() {},
      rect() {}, clip() {}, fillRect() {}, clearRect() {},
      moveTo() {}, lineTo() {}, arc() {}, ellipse() {},
      fill() {}, stroke() {}, translate() {}, rotate() {}, scale() {},
      setLineDash() {}, setTransform() {},
      createLinearGradient: makeGrad,
      createRadialGradient: makeGrad,
      measureText: (txt) => ({ width: txt.length * 6.5 }),
      fillText: (txt) => textCalls.push(txt),
      drawImage: (img) => drawnImages.push(img),
    };
    const canvas = { width: 1280, height: 720, style: {}, getContext: () => ctx };
    const fakeCutin = { naturalWidth: 720, naturalHeight: 480, width: 720, height: 480 };
    const fx = new FxLayer(canvas, {
      cutins: { grin: fakeCutin, look: fakeCutin, laugh: fakeCutin, eyes: fakeCutin },
      skin: { characterName: 'Miyori', accent: '#ff7eb8' },
    });
    assert.equal(fx.skinAccent, '#ff7eb8');
    assert.equal(fx.skinName, 'MIYORI');

    let eyeCalled = false;
    fx.eye = () => { eyeCalled = true; };

    const rect = { x: 120, y: 80, w: 680, h: 460 };
    const handle = fx.possess(() => rect, { entry: 200, look: () => ({ x: 400, y: 300 }) });
    const item = fx.items.at(-1);

    // Test peek mode
    item.style = 'peek';
    item.pose = 'grin';
    fx.possession(item, rect, item.born + 450, -1);
    assert.equal(eyeCalled, false, 'Miyori window possession should not draw old Capri eyes');
    assert.ok(drawnImages.includes(fakeCutin), 'Peek mode should render Miyori cut-in artwork inside the window');
    assert.ok(textCalls.some((t) => t.includes('MIYORI // INSIDE')), 'HUD badge should display active character name');

    // Test anime eyes banner mode
    drawnImages.length = 0;
    item.style = 'eyes';
    fx.possession(item, rect, item.born + 500, -1);
    assert.ok(drawnImages.includes(fakeCutin), 'Eyes banner mode should render Miyori eyes cut-in');

    // Test fallback mode (no cutins) & leaving transition
    fx.setCutins({});
    fx.setSkin({ characterName: 'Nova', accent: '#6baaff' });
    assert.equal(fx.skinAccent, '#6baaff');
    assert.equal(fx.skinName, 'NOVA');
    handle.leave();
    fx.possession(item, rect, item.born + 1200, 60);
    assert.equal(eyeCalled, false);
  } finally {
    if (origWin === undefined) delete globalThis.window;
    else globalThis.window = origWin;
    if (origRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = origRaf;
    if (origMm === undefined) delete globalThis.matchMedia;
    else globalThis.matchMedia = origMm;
  }
});

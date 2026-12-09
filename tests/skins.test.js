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

test('skins: lists current default, previous historical skins, and theme variants', () => {
  const dir = tempSkinsDir();
  try {
    const list = skins.listSkins({ userDir: dir });
    assert.ok(list.length >= 8, `Expected at least 8 built-in skins, got ${list.length}`);

    const current = list.filter((s) => s.category === 'current');
    const previous = list.filter((s) => s.category === 'previous');
    const variants = list.filter((s) => s.category === 'variant');

    assert.equal(current.length, 1);
    assert.equal(current[0].id, 'capri-default');
    assert.ok(previous.length >= 4, 'Should list all previous historical skins');
    assert.ok(previous.some((s) => s.id === 'capri-v01-classic' && s.rigMode === 'classic'));
    assert.ok(previous.some((s) => s.id === 'capri-v01-raw' && s.shader.grade === 0));
    assert.ok(previous.some((s) => s.id === 'capri-v02-retro'));
    assert.ok(previous.some((s) => s.id === 'capri-v03-strip' && Boolean(s.stripPreviewUrl)));
    assert.ok(variants.length >= 3, 'Should include built-in cyberpunk theme variants');

    // Every built-in asset URL referenced should exist on disk
    const root = path.resolve(__dirname, '..');
    for (const skin of list) {
      const urls = [skin.spriteUrl, skin.portraitUrl, ...Object.values(skin.faces), ...Object.values(skin.cutins)];
      if (skin.stripPreviewUrl) urls.push(skin.stripPreviewUrl);
      for (const u of urls) {
        assert.ok(u.startsWith('capri://app/'), `Unexpected built-in URL: ${u}`);
        const rel = u.slice('capri://app/'.length);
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
    assert.ok(created.spriteUrl.startsWith('capri://app/__userskins__/lucy-ozel/sprite.png'));
    assert.ok(created.portraitUrl.startsWith('capri://app/__userskins__/lucy-ozel/face.png'));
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
    assert.throws(() => skins.deleteCustomSkin('capri-default', { userDir: dir }));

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

    assert.ok(created.sprites.front.startsWith('capri://app/__userskins__/multi-angle-bot/sprite.png'));
    assert.ok(created.sprites.left.startsWith('capri://app/__userskins__/multi-angle-bot/sprite-left.png'));
    assert.ok(created.sprites.right.startsWith('capri://app/__userskins__/multi-angle-bot/sprite-right.png'));
    assert.ok(created.sprites.leftBody.startsWith('capri://app/__userskins__/multi-angle-bot/sprite-left-body.png'));
    assert.ok(created.sprites.rightBody.startsWith('capri://app/__userskins__/multi-angle-bot/sprite-right-body.png'));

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
    assert.ok(reAdded.sprites.left.startsWith('capri://app/__userskins__/multi-angle-bot/sprite-left.png'));
    assert.ok(reAdded.sprites.leftBody.startsWith('capri://app/__userskins__/multi-angle-bot/sprite-left-body.png'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(srcDir, { recursive: true, force: true });
  }
});

'use strict';

// Character & Skin Manager for Miyori Desktop.
// Lists built-in Miyori default skin, Miyori theme variants,
// and user-created custom characters in userData/skins/.

const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');

const DEFAULT_SKIN_ID = 'miyori-default';

const RIG_MODES = {
  capri: 0,   // Legacy mirrored-arm rig
  classic: 1, // Legacy static-arm rig
  custom: 2,  // Universal character mode: preserves entire image cleanly with gentle sway, squash & FX
  rigged: 3,  // Parametric Auto/Manual 2D Skeleton rig (per-angle normalized joints)
};

const FACE_KEYS = ['calm', 'aside', 'smug', 'wide', 'look', 'laugh', 'many', 'grin', 'handshake'];
const CUTIN_KEYS = ['grin', 'laugh', 'eyes', 'many', 'look'];
const IMAGE_EXT = /\.(png|webp|jpe?g)$/i;

const DEFAULT_RIM = [0.94, 0.73, 0.29]; // Miyori honey-amber gold
const DEFAULT_MOUTH_COLOR = '#521826';
const DEFAULT_EYELID_COLOR = '#f6d7c3';

function appUrl(relPath) {
  return `miyori://app/${relPath.replace(/^\/+/, '').replace(/\\/g, '/')}`;
}

function userSkinUrl(folder, file, mtime = 0) {
  const q = mtime ? `?v=${Math.floor(mtime)}` : '';
  return `miyori://app/__userskins__/${encodeURIComponent(folder)}/${encodeURIComponent(file)}${q}`;
}

function defaultFaces() {
  return {
    calm: appUrl('assets/miyori/face-calm.png'),
    aside: appUrl('assets/miyori/face-aside.png'),
    smug: appUrl('assets/miyori/face-smug.png'),
    wide: appUrl('assets/miyori/face-wide.png'),
    look: appUrl('assets/miyori/face-look.png'),
    laugh: appUrl('assets/miyori/face-laugh.png'),
    many: appUrl('assets/miyori/face-many.png'),
    grin: appUrl('assets/miyori/face-default.png'),
    handshake: appUrl('assets/miyori/face-smug.png'),
  };
}

function defaultCutins() {
  return {
    grin: appUrl('assets/miyori/cutin-grin.png'),
    laugh: appUrl('assets/miyori/cutin-laugh.png'),
    eyes: appUrl('assets/miyori/cutin-eyes.png'),
    many: appUrl('assets/miyori/cutin-many.png'),
    look: appUrl('assets/miyori/cutin-look.png'),
  };
}

function miyoriSprites() {
  return {
    front: appUrl('assets/miyori/sprite-front.png'),
    left: appUrl('assets/miyori/sprite-left.png'),
    right: appUrl('assets/miyori/sprite-right.png'),
    leftBody: appUrl('assets/miyori/sprite-left-body.png'),
    rightBody: appUrl('assets/miyori/sprite-right-body.png'),
    leftArm: appUrl('assets/miyori/sprite-left-arm.png'),
    rightArm: appUrl('assets/miyori/sprite-right-arm.png'),
  };
}

function miyoriColorAssets(folder, portraitFile = 'face-default.webp') {
  const base = `assets/miyori/skins/${folder}`;
  const u = (file) => appUrl(`${base}/${file}`);
  return {
    spriteUrl: u('sprite-front.webp'),
    previewUrl: u('sprite-front.webp'),
    portraitUrl: u(portraitFile),
    sprites: {
      front: u('sprite-front.webp'),
      left: u('sprite-left.webp'),
      right: u('sprite-right.webp'),
      leftBody: u('sprite-left-body.webp'),
      rightBody: u('sprite-right-body.webp'),
      leftArm: u('sprite-left-arm.webp'),
      rightArm: u('sprite-right-arm.webp'),
    },
    faces: {
      calm: u('face-calm.webp'),
      aside: u('face-aside.webp'),
      smug: u('face-smug.webp'),
      wide: u('face-wide.webp'),
      look: u('face-look.webp'),
      laugh: u('face-laugh.webp'),
      many: u('face-many.webp'),
      grin: u('face-default.webp'),
      handshake: u('face-smug.webp'),
    },
    cutins: {
      grin: u('cutin-grin.webp'),
      laugh: u('cutin-laugh.webp'),
      eyes: u('cutin-eyes.webp'),
      many: u('cutin-many.webp'),
      look: u('cutin-look.webp'),
    },
  };
}

function miyoriRig() {
  return {
    front: {
      profile: 'front',
      face: { x: 0.50, y: 0.155 },
      neck: { x: 0.50, y: 0.22 },
      mouthEnabled: true,
      mouth: { x: 0.500, y: 0.183 },
      mouthWidth: 0.032,
      mouthHeight: 0.015,
      mouthColor: '#732938',
      eyesEnabled: true,
      eyeL: { x: 0.456, y: 0.153 },
      eyeR: { x: 0.544, y: 0.153 },
      eyeWidth: 0.050,
      eyeHeight: 0.019,
      eyelidColor: '#fde5d4',
      shoulderL: { x: 0.36, y: 0.26 },
      elbowL: { x: 0.28, y: 0.37 },
      handL: { x: 0.19, y: 0.51 },
      shoulderR: { x: 0.64, y: 0.26 },
      elbowR: { x: 0.72, y: 0.37 },
      handR: { x: 0.81, y: 0.51 },
      armRadius: 0.095,
      shoulderRadius: 0.10,
      elbowRadius: 0.095,
      handRadius: 0.085,
      tPose: false,
      hipY: 0.51,
      legSplitX: 0.50,
      kneeL: { x: 0.435, y: 0.685 },
      ankleL: { x: 0.43, y: 0.88 },
      kneeR: { x: 0.565, y: 0.685 },
      ankleR: { x: 0.565, y: 0.88 },
    },
    left: {
      profile: 'side',
      face: { x: 0.45, y: 0.155 },
      neck: { x: 0.50, y: 0.22 },
      mouthEnabled: true,
      mouth: { x: 0.424, y: 0.184 },
      mouthWidth: 0.018,
      mouthHeight: 0.012,
      mouthColor: '#732938',
      eyesEnabled: true,
      eyeL: { x: 0.452, y: 0.152 },
      eyeR: { x: 0.452, y: 0.152 },
      eyeWidth: 0.038,
      eyeHeight: 0.019,
      eyelidColor: '#fde3d1',
      shoulderL: { x: 0.556, y: 0.285 },
      elbowL: { x: 0.552, y: 0.390 },
      handL: { x: 0.538, y: 0.545 },
      shoulderR: { x: 0.556, y: 0.285 },
      elbowR: { x: 0.552, y: 0.390 },
      handR: { x: 0.538, y: 0.545 },
      armRadius: 0.052,
      shoulderRadius: 0.056,
      elbowRadius: 0.060,
      handRadius: 0.036,
      tPose: false,
      hipY: 0.555,
      legSplitX: 0.50,
      kneeL: { x: 0.51, y: 0.685 },
      ankleL: { x: 0.54, y: 0.88 },
      kneeR: { x: 0.51, y: 0.685 },
      ankleR: { x: 0.54, y: 0.88 },
    },
    right: {
      profile: 'side',
      face: { x: 0.55, y: 0.155 },
      neck: { x: 0.50, y: 0.22 },
      mouthEnabled: true,
      mouth: { x: 0.592, y: 0.184 },
      mouthWidth: 0.018,
      mouthHeight: 0.012,
      mouthColor: '#732938',
      eyesEnabled: true,
      eyeL: { x: 0.566, y: 0.152 },
      eyeR: { x: 0.566, y: 0.152 },
      eyeWidth: 0.038,
      eyeHeight: 0.019,
      eyelidColor: '#fde3d1',
      shoulderL: { x: 0.454, y: 0.285 },
      elbowL: { x: 0.458, y: 0.390 },
      handL: { x: 0.470, y: 0.545 },
      shoulderR: { x: 0.454, y: 0.285 },
      elbowR: { x: 0.458, y: 0.390 },
      handR: { x: 0.470, y: 0.545 },
      armRadius: 0.052,
      shoulderRadius: 0.056,
      elbowRadius: 0.060,
      handRadius: 0.036,
      tPose: false,
      hipY: 0.555,
      legSplitX: 0.50,
      kneeL: { x: 0.50, y: 0.685 },
      ankleL: { x: 0.47, y: 0.88 },
      kneeR: { x: 0.50, y: 0.685 },
      ankleR: { x: 0.47, y: 0.88 },
    },
  };
}

function withBuiltinSprites(list) {
  return list.map((skin) => ({
    ...skin,
    sprites: skin.sprites || { front: skin.spriteUrl, left: null, right: null, leftBody: null, rightBody: null, leftArm: null, rightArm: null },
  }));
}

function getBuiltinSkins() {
  return withBuiltinSprites([
    // ---------- CURRENT DEFAULT ----------
    {
      id: 'miyori-default',
      name: 'Miyori (Varsayılan · Tam Rig)',
      characterName: 'Miyori',
      category: 'current',
      badge: 'VARSAYILAN · v1.0',
      commit: 'HEAD',
      author: 'Miyori Studio',
      description: 'Tam donanımlı Miyori. Ön, sol ve sağ açı iskelet rigi, 8 yüz ifadesi, 5 cut-in şeridi, sıcak amber ışık hattı ve ekran tutan açılış introsu.',
      rigMode: 'rigged',
      spriteUrl: appUrl('assets/miyori/sprite-front.png'),
      previewUrl: appUrl('assets/miyori/sprite-front.png'),
      portraitUrl: appUrl('assets/miyori/face-default.png'),
      sprites: miyoriSprites(),
      rig: miyoriRig(),
      faces: defaultFaces(),
      cutins: defaultCutins(),
      shader: {
        grade: 0,
        sparkle: 0.18,
        hueShift: 0,
        rim: [...DEFAULT_RIM],
      },
      accent: '#f0b94a',
      persona: '',
      builtin: true,
    },

    // ---------- BUILT-IN MIYORI COLOR SKINS ----------
    {
      id: 'miyori-sakura',
      name: 'Miyori · Sakura Blossom',
      characterName: 'Miyori',
      category: 'variant',
      badge: 'RENK · SAKURA',
      commit: 'theme',
      author: 'Miyori Studio',
      description: 'Pastel kiraz çiçeği pembe saç, gül kırmızısı gözler, mürdüm-vişne ceket ve pudra krem detaylarla Sakura Miyori.',
      rigMode: 'rigged',
      ...miyoriColorAssets('sakura', 'face-laugh.webp'),
      rig: miyoriRig(),
      shader: {
        grade: 0,
        sparkle: 0.30,
        hueShift: 0,
        rim: [1.0, 0.50, 0.72],
      },
      accent: '#ff7eb8',
      persona: '',
      builtin: true,
    },
    {
      id: 'miyori-crimson',
      name: 'Miyori · Crimson Eclipse',
      characterName: 'Miyori',
      category: 'variant',
      badge: 'RENK · KRİMZON',
      commit: 'theme',
      author: 'Miyori Studio',
      description: 'Yakut kızılı saç, parlayan kırmızı gözler ve koyu bordo sokak ceketiyle ateşli Crimson Miyori.',
      rigMode: 'rigged',
      ...miyoriColorAssets('crimson', 'face-smug.webp'),
      rig: miyoriRig(),
      shader: {
        grade: 0,
        sparkle: 0.28,
        hueShift: 0,
        rim: [0.98, 0.30, 0.36],
      },
      accent: '#fa4d5c',
      persona: '',
      builtin: true,
    },
    {
      id: 'miyori-midnight',
      name: 'Miyori · Midnight Sapphire',
      characterName: 'Miyori',
      category: 'variant',
      badge: 'RENK · SAFİR',
      commit: 'theme',
      author: 'Miyori Studio',
      description: 'Safir gece mavisi saç, parlayan gök mavisi gözler, lacivert ceket ve ay ışığı beyazı detaylarla Midnight Miyori.',
      rigMode: 'rigged',
      ...miyoriColorAssets('midnight', 'face-calm.webp'),
      rig: miyoriRig(),
      shader: {
        grade: 0,
        sparkle: 0.32,
        hueShift: 0,
        rim: [0.42, 0.67, 1.0],
      },
      accent: '#6baaff',
      persona: '',
      builtin: true,
    },
    {
      id: 'miyori-emerald',
      name: 'Miyori · Emerald Mint',
      characterName: 'Miyori',
      category: 'variant',
      badge: 'RENK · ZÜMRÜT',
      commit: 'theme',
      author: 'Miyori Studio',
      description: 'Zümrüt-nane yeşili saç, canlı yeşim gözler, derin orman yeşili ceket ve ferah mint detaylarla Emerald Miyori.',
      rigMode: 'rigged',
      ...miyoriColorAssets('emerald', 'face-look.webp'),
      rig: miyoriRig(),
      shader: {
        grade: 0,
        sparkle: 0.28,
        hueShift: 0,
        rim: [0.28, 0.89, 0.60],
      },
      accent: '#47e399',
      persona: '',
      builtin: true,
    },
    {
      id: 'miyori-amethyst',
      name: 'Miyori · Amethyst Phantom',
      characterName: 'Miyori',
      category: 'variant',
      badge: 'RENK · AMETİST',
      commit: 'theme',
      author: 'Miyori Studio',
      description: 'Ametist-lavanta saç, menekşe gözler, kraliyet moru ceket ve yumuşak lila tonlarıyla mistik Amethyst Miyori.',
      rigMode: 'rigged',
      ...miyoriColorAssets('amethyst', 'face-smug.webp'),
      rig: miyoriRig(),
      shader: {
        grade: 0,
        sparkle: 0.34,
        hueShift: 0,
        rim: [0.71, 0.48, 1.0],
      },
      accent: '#b57aff',
      persona: '',
      builtin: true,
    },
    {
      id: 'miyori-frost',
      name: 'Miyori · Arctic Frost',
      characterName: 'Miyori',
      category: 'variant',
      badge: 'RENK · BUZ',
      commit: 'theme',
      author: 'Miyori Studio',
      description: 'Platin gümüş-beyaz saç, buzul turkuaz gözler, soğuk çelik mavisi ceket ve kar beyazı detaylarla Frost Miyori.',
      rigMode: 'rigged',
      ...miyoriColorAssets('frost', 'face-calm.webp'),
      rig: miyoriRig(),
      shader: {
        grade: 0,
        sparkle: 0.42,
        hueShift: 0,
        rim: [0.52, 0.90, 1.0],
      },
      accent: '#84e6ff',
      persona: '',
      builtin: true,
    },
    {
      id: 'miyori-cyber',
      name: 'Miyori · Neon Cyan',
      characterName: 'Miyori',
      category: 'variant',
      badge: 'RENK · NEON',
      commit: 'theme',
      author: 'Miyori Studio',
      description: 'Turkuaz saç, elektrik cyan gözler, koyu petrol ceket ve neon parıltıyla Neon Cyan Miyori.',
      rigMode: 'rigged',
      ...miyoriColorAssets('cyber', 'face-look.webp'),
      rig: miyoriRig(),
      shader: {
        grade: 0,
        sparkle: 0.36,
        hueShift: 0,
        rim: [0.18, 0.91, 1.0],
      },
      accent: '#2ee8ff',
      persona: '',
      builtin: true,
    },
    {
      id: 'miyori-sunset',
      name: 'Miyori · Sunset Amber',
      characterName: 'Miyori',
      category: 'variant',
      badge: 'RENK · TURUNCU',
      commit: 'theme',
      author: 'Miyori Studio',
      description: 'Bakır-sonbahar saç, sıcak kehribar gözler, koyu espresso-bronz ceket ve şeftali krem detaylarla Sunset Miyori.',
      rigMode: 'rigged',
      ...miyoriColorAssets('sunset', 'face-default.webp'),
      rig: miyoriRig(),
      shader: {
        grade: 0,
        sparkle: 0.28,
        hueShift: 0,
        rim: [1.0, 0.59, 0.28],
      },
      accent: '#ff9647',
      persona: '',
      builtin: true,
    },
    {
      id: 'miyori-rose',
      name: 'Miyori · Warm Rose',
      characterName: 'Miyori',
      category: 'variant',
      badge: 'RENK · GÜL',
      commit: 'theme',
      author: 'Miyori Studio',
      description: 'Gül altını saç, sıcak mercan gözler, gül-kakao ceket ve şeftali krem detaylarla Warm Rose Miyori.',
      rigMode: 'rigged',
      ...miyoriColorAssets('rose', 'face-laugh.webp'),
      rig: miyoriRig(),
      shader: {
        grade: 0,
        sparkle: 0.25,
        hueShift: 0,
        rim: [0.96, 0.61, 0.52],
      },
      accent: '#f59c84',
      persona: '',
      builtin: true,
    },
    {
      id: 'miyori-starlight',
      name: 'Miyori · Starlight Gold',
      characterName: 'Miyori',
      category: 'variant',
      badge: 'RENK · ALTIN',
      commit: 'theme',
      author: 'Miyori Studio',
      description: 'Şampanya sarısı saç, parlayan yıldız altını gözler, obsidyen-altın ceket ve yoğun parıltı efektli Starlight Miyori.',
      rigMode: 'rigged',
      ...miyoriColorAssets('starlight', 'face-smug.webp'),
      rig: miyoriRig(),
      shader: {
        grade: 0,
        sparkle: 0.55,
        hueShift: 0,
        rim: [1.0, 0.84, 0.42],
      },
      accent: '#ffd978',
      persona: '',
      builtin: true,
    },
    {
      id: 'miyori-soft',
      name: 'Miyori · Sade Mod (Custom)',
      characterName: 'Miyori',
      category: 'variant',
      badge: 'VARYANT · SADE',
      commit: 'theme',
      author: 'Miyori Studio',
      description: 'İskelet deformasyonu olmadan yalnızca yumuşak nefes alma ve salınım efektleriyle klasik Miyori görünümü.',
      rigMode: 'custom',
      spriteUrl: appUrl('assets/miyori/sprite-front.png'),
      previewUrl: appUrl('assets/miyori/sprite-front.png'),
      portraitUrl: appUrl('assets/miyori/face-look.png'),
      sprites: miyoriSprites(),
      rig: miyoriRig(),
      faces: defaultFaces(),
      cutins: defaultCutins(),
      shader: {
        grade: 0,
        sparkle: 0.1,
        hueShift: 0,
        rim: [...DEFAULT_RIM],
      },
      accent: '#e6dccb',
      persona: '',
      builtin: true,
    },
  ]);
}

function userSkinsDir(overrideDir = null) {
  if (overrideDir) return overrideDir;
  const base = (app && typeof app.getPath === 'function')
    ? app.getPath('userData')
    : path.join(process.env.APPDATA || process.env.HOME || '.', 'miyori-desktop');
  return path.join(base, 'skins');
}

const GUIDE_TEXT = `MIYORI DESKTOP — KARAKTER VE SKİN EKLEME REHBERİ
============================================================

Bu klasöre kendi karakter/skin paketlerini ekleyebilirsin.
Her karakter kendi alt klasöründe durur. Örnek:
  skins/benim-karakterim/
    ├── skin.json          (Önerilen — karakter ayarları)
    ├── sprite.png         (Zorunlu — şeffaf arka planlı ön açı PNG)
    ├── sprite-left.png    (Opsiyonel — şeffaf arka planlı sol açı PNG)
    ├── sprite-right.png   (Opsiyonel — şeffaf arka planlı sağ açı PNG)
    ├── face.png           (Önerilen — 256x256 konuşma portresi)
    ├── face-calm.png      (Opsiyonel — ifadeler: calm, aside, smug, wide, look, laugh, many)
    └── cutin-grin.png     (Opsiyonel — 360x240 cut-in: grin, laugh, eyes, many, look)

NELER YAPILMALI? (ADIM ADIM)
------------------------------------------------------------
1. Şeffaf arka planlı (RGBA) PNG karakter görselleri hazırla:
   • Ön Açı (sprite.png): Zorunlu, karakterin önden veya varsayılan duruşu.
   • Sol Açı (sprite-left.png) & Sağ Açı (sprite-right.png): Opsiyonel!
     Sola/sağa yürürken, duvara tırmanırken veya yönelirken otomatik kullanılır.
     Sadece tek yön eklersen diğeri otomatik aynalanır.
   • Önerilen oran: Dikey (örn. 240x420 px veya 480x840 px).
   • Farklı boyutta PNG'ler de otomatik olarak orantılı sığdırılır.
2. (İsteğe bağlı) Konuşma balonu için 256x256 px kare bir yüz portresi (face.png) hazırla.
   • İstersen her duygu için ayrı yüz ekleyebilirsin:
     face-calm.png, face-aside.png, face-smug.png, face-wide.png,
     face-look.png, face-laugh.png, face-many.png
3. Bu klasörün içine karakterin için yeni bir klasör aç (örn. "luna")
   veya uygulamadaki "Karakter & Skin Yöneticisi > Yeni Karakter Ekle" sekmesini kullan.
4. skin.json dosyasını ekle (örnek):

{
  "name": "Yeni Karakterim",
  "characterName": "Luna",
  "author": "Adın",
  "description": "Masaüstüm için özel karakter",
  "rigMode": "custom",
  "sprite": "sprite.png",
  "sprites": {
    "front": "sprite.png",
    "left": "sprite-left.png",
    "right": "sprite-right.png"
  },
  "face": "face.png",
  "persona": "Sıcak, esprili ve enerjik bir masaüstü dostu gibi konuş.",
  "shader": {
    "grade": 0,
    "sparkle": 0,
    "hueShift": 0,
    "rim": [0.94, 0.73, 0.29]
  }
}

RIG MODLARI:
  • "custom"  -> Kendi karakterin için EN UYGUN mod! Görseli kesmeden tam korur,
                 nefes alma, üst gövde salınımı, oturma, glitch ve teleport efektlerini uygular.
  • "classic" -> Eski klasik kesim (220x420 / 240x420) uyumlu skinler için.
  • "capri"   -> Eski aynalı kol rig'i uyumlu skinler için.

Not: "_" ile başlayan klasörler (örn. _ornek) liste dışı bırakılır.
`;

function ensureSkinsDir(overrideDir = null) {
  const dir = userSkinsDir(overrideDir);
  fs.mkdirSync(dir, { recursive: true });
  const readme = path.join(dir, 'NASIL-KARAKTER-EKLENIR.txt');
  if (!fs.existsSync(readme)) {
    fs.writeFileSync(readme, GUIDE_TEXT, 'utf8');
  }
  return dir;
}

function clampNum(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function normalizeHexColor(raw, fallback) {
  if (typeof raw === 'string' && /^#?[0-9a-f]{6}$/i.test(raw.trim())) {
    return `#${raw.trim().replace('#', '').toLowerCase()}`;
  }
  return fallback;
}

function normalizeMouthColor(raw, fallback = DEFAULT_MOUTH_COLOR) {
  return normalizeHexColor(raw, fallback);
}

function normalizeEyelidColor(raw, fallback = DEFAULT_EYELID_COLOR) {
  return normalizeHexColor(raw, fallback);
}

function defaultMouthFor(angle = 'front', face = null, neck = null) {
  const f = face || (angle === 'left' ? { x: 0.45, y: 0.23 } : angle === 'right' ? { x: 0.55, y: 0.23 } : { x: 0.50, y: 0.23 });
  const n = neck || (angle === 'left' ? { x: 0.48, y: 0.32 } : angle === 'right' ? { x: 0.52, y: 0.32 } : { x: 0.50, y: 0.32 });
  const xOff = angle === 'left' ? -0.028 : angle === 'right' ? 0.028 : 0;
  return {
    x: clampNum(f.x + xOff, 0.01, 0.99, f.x),
    y: clampNum(f.y + Math.max(0.024, (n.y - f.y) * 0.42), 0.01, 0.99, 0.265),
  };
}

function defaultEyesFor(angle = 'front', face = null, neck = null) {
  const f = face || (angle === 'left' ? { x: 0.45, y: 0.23 } : angle === 'right' ? { x: 0.55, y: 0.23 } : { x: 0.50, y: 0.23 });
  const n = neck || (angle === 'left' ? { x: 0.48, y: 0.32 } : angle === 'right' ? { x: 0.52, y: 0.32 } : { x: 0.50, y: 0.32 });
  const headSpan = Math.max(0.055, n.y - f.y);
  const eyeY = clampNum(f.y - headSpan * 0.04, 0.01, 0.99, 0.22);
  if (angle === 'left') {
    const pt = { x: clampNum(f.x - 0.004, 0.01, 0.99, 0.446), y: eyeY };
    return { eyeL: pt, eyeR: { ...pt } };
  }
  if (angle === 'right') {
    const pt = { x: clampNum(f.x + 0.004, 0.01, 0.99, 0.554), y: eyeY };
    return { eyeL: { ...pt }, eyeR: pt };
  }
  const dx = clampNum(headSpan * 0.52, 0.036, 0.072, 0.048);
  return {
    eyeL: { x: clampNum(f.x - dx, 0.01, 0.99, 0.452), y: eyeY },
    eyeR: { x: clampNum(f.x + dx, 0.01, 0.99, 0.548), y: eyeY },
  };
}

function defaultAngleRig(angle = 'front') {
  if (angle === 'left') {
    return {
      profile: 'side',
      face: { x: 0.45, y: 0.23 },
      neck: { x: 0.48, y: 0.32 },
      mouthEnabled: false,
      mouth: { x: 0.422, y: 0.268 },
      mouthWidth: 0.050,
      mouthHeight: 0.032,
      mouthColor: DEFAULT_MOUTH_COLOR,
      eyesEnabled: false,
      eyeL: { x: 0.446, y: 0.226 },
      eyeR: { x: 0.446, y: 0.226 },
      eyeWidth: 0.048,
      eyeHeight: 0.022,
      eyelidColor: DEFAULT_EYELID_COLOR,
      shoulderL: { x: 0.49, y: 0.37 },
      elbowL: { x: 0.41, y: 0.45 },
      handL: { x: 0.34, y: 0.53 },
      shoulderR: { x: 0.54, y: 0.37 },
      elbowR: { x: 0.58, y: 0.45 },
      handR: { x: 0.62, y: 0.52 },
      armRadius: 0.09,
      shoulderRadius: 0.10,
      elbowRadius: 0.09,
      handRadius: 0.08,
      tPose: false,
      hipY: 0.55,
      legSplitX: 0.50,
      kneeL: { x: 0.44, y: 0.74 },
      ankleL: { x: 0.44, y: 0.90 },
      kneeR: { x: 0.56, y: 0.74 },
      ankleR: { x: 0.56, y: 0.90 },
    };
  }
  if (angle === 'right') {
    return {
      profile: 'side',
      face: { x: 0.55, y: 0.23 },
      neck: { x: 0.52, y: 0.32 },
      mouthEnabled: false,
      mouth: { x: 0.578, y: 0.268 },
      mouthWidth: 0.050,
      mouthHeight: 0.032,
      mouthColor: DEFAULT_MOUTH_COLOR,
      eyesEnabled: false,
      eyeL: { x: 0.554, y: 0.226 },
      eyeR: { x: 0.554, y: 0.226 },
      eyeWidth: 0.048,
      eyeHeight: 0.022,
      eyelidColor: DEFAULT_EYELID_COLOR,
      shoulderL: { x: 0.46, y: 0.37 },
      elbowL: { x: 0.42, y: 0.45 },
      handL: { x: 0.38, y: 0.52 },
      shoulderR: { x: 0.51, y: 0.37 },
      elbowR: { x: 0.59, y: 0.45 },
      handR: { x: 0.66, y: 0.53 },
      armRadius: 0.09,
      shoulderRadius: 0.10,
      elbowRadius: 0.09,
      handRadius: 0.08,
      tPose: false,
      hipY: 0.55,
      legSplitX: 0.50,
      kneeL: { x: 0.44, y: 0.74 },
      ankleL: { x: 0.44, y: 0.90 },
      kneeR: { x: 0.56, y: 0.74 },
      ankleR: { x: 0.56, y: 0.90 },
    };
  }
  return {
    profile: 'front',
    face: { x: 0.50, y: 0.23 },
    neck: { x: 0.50, y: 0.32 },
    mouthEnabled: false,
    mouth: { x: 0.50, y: 0.268 },
    mouthWidth: 0.070,
    mouthHeight: 0.032,
    mouthColor: DEFAULT_MOUTH_COLOR,
    eyesEnabled: false,
    eyeL: { x: 0.452, y: 0.226 },
    eyeR: { x: 0.548, y: 0.226 },
    eyeWidth: 0.064,
    eyeHeight: 0.024,
    eyelidColor: DEFAULT_EYELID_COLOR,
    shoulderL: { x: 0.37, y: 0.37 },
    elbowL: { x: 0.28, y: 0.45 },
    handL: { x: 0.19, y: 0.52 },
    shoulderR: { x: 0.63, y: 0.37 },
    elbowR: { x: 0.72, y: 0.45 },
    handR: { x: 0.81, y: 0.52 },
    armRadius: 0.09,
    shoulderRadius: 0.10,
    elbowRadius: 0.09,
    handRadius: 0.08,
    tPose: false,
    hipY: 0.55,
    legSplitX: 0.50,
    kneeL: { x: 0.43, y: 0.74 },
    ankleL: { x: 0.43, y: 0.90 },
    kneeR: { x: 0.57, y: 0.74 },
    ankleR: { x: 0.57, y: 0.90 },
  };
}

function normPoint(pt, fb) {
  if (!pt || typeof pt !== 'object') return { x: fb.x, y: fb.y };
  return {
    x: clampNum(pt.x, 0.01, 0.99, fb.x),
    y: clampNum(pt.y, 0.01, 0.99, fb.y),
  };
}

function midPoint(a, b) {
  return { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
}

function defaultAnkleFromKnee(knee, fb) {
  return { x: knee.x, y: clampNum(Math.max(knee.y + 0.14, fb.y), 0.01, 0.99, fb.y) };
}

function normalizeAngleRig(raw, angle = 'front') {
  const fb = defaultAngleRig(angle);
  if (!raw || typeof raw !== 'object') return fb;
  const profile = raw.profile === 'side' || raw.profile === 'front' ? raw.profile : fb.profile;
  const face = normPoint(raw.face, fb.face);
  const neck = normPoint(raw.neck, fb.neck);
  const fbMouth = defaultMouthFor(angle, face, neck);
  const fbEyes = defaultEyesFor(angle, face, neck);
  const shoulderL = normPoint(raw.shoulderL, fb.shoulderL);
  const handL = normPoint(raw.handL, fb.handL);
  const shoulderR = normPoint(raw.shoulderR, fb.shoulderR);
  const handR = normPoint(raw.handR, fb.handR);
  const kneeL = normPoint(raw.kneeL, fb.kneeL);
  const kneeR = normPoint(raw.kneeR, fb.kneeR);
  const armRadius = clampNum(raw.armRadius, 0.015, 0.28, fb.armRadius);
  const hasLegacyArmR = raw.armRadius !== undefined && Number.isFinite(Number(raw.armRadius));
  const shoulderRadius = clampNum(raw.shoulderRadius, 0.015, 0.28, hasLegacyArmR ? armRadius : fb.shoulderRadius);
  const elbowRadius = clampNum(raw.elbowRadius, 0.015, 0.28, hasLegacyArmR ? armRadius : fb.elbowRadius);
  const handRadius = clampNum(raw.handRadius, 0.015, 0.28, hasLegacyArmR ? armRadius : fb.handRadius);
  return {
    profile,
    face,
    neck,
    mouthEnabled: Boolean(raw.mouthEnabled),
    mouth: normPoint(raw.mouth, fbMouth),
    mouthWidth: clampNum(raw.mouthWidth, 0.015, 0.22, fb.mouthWidth),
    mouthHeight: clampNum(raw.mouthHeight, 0.008, 0.14, fb.mouthHeight),
    mouthColor: normalizeMouthColor(raw.mouthColor, fb.mouthColor),
    eyesEnabled: Boolean(raw.eyesEnabled),
    eyeL: normPoint(raw.eyeL, fbEyes.eyeL),
    eyeR: normPoint(raw.eyeR, fbEyes.eyeR),
    eyeWidth: clampNum(raw.eyeWidth, 0.015, 0.22, fb.eyeWidth),
    eyeHeight: clampNum(raw.eyeHeight, 0.008, 0.14, fb.eyeHeight),
    eyelidColor: normalizeEyelidColor(raw.eyelidColor, fb.eyelidColor),
    shoulderL,
    elbowL: normPoint(raw.elbowL, midPoint(shoulderL, handL)),
    handL,
    shoulderR,
    elbowR: normPoint(raw.elbowR, midPoint(shoulderR, handR)),
    handR,
    armRadius: +((shoulderRadius + elbowRadius + handRadius) / 3).toFixed(4),
    shoulderRadius,
    elbowRadius,
    handRadius,
    tPose: Boolean(raw.tPose),
    hipY: clampNum(raw.hipY, 0.32, 0.82, fb.hipY),
    legSplitX: clampNum(raw.legSplitX, 0.01, 0.99, fb.legSplitX),
    kneeL,
    ankleL: normPoint(raw.ankleL, defaultAnkleFromKnee(kneeL, fb.ankleL)),
    kneeR,
    ankleR: normPoint(raw.ankleR, defaultAnkleFromKnee(kneeR, fb.ankleR)),
  };
}

function normalizeRigData(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  for (const angle of ['front', 'left', 'right']) {
    if (raw[angle] && typeof raw[angle] === 'object') {
      out[angle] = normalizeAngleRig(raw[angle], angle);
    }
  }
  return Object.keys(out).length ? out : null;
}

function normalizeRim(rim) {
  if (Array.isArray(rim) && rim.length === 3) {
    return rim.map((c, i) => clampNum(c, 0, 1, DEFAULT_RIM[i]));
  }
  if (typeof rim === 'string' && /^#?[0-9a-f]{6}$/i.test(rim.trim())) {
    const hex = rim.trim().replace('#', '');
    return [
      parseInt(hex.slice(0, 2), 16) / 255,
      parseInt(hex.slice(2, 4), 16) / 255,
      parseInt(hex.slice(4, 6), 16) / 255,
    ];
  }
  return [...DEFAULT_RIM];
}

function rimToHex(rim) {
  return '#' + normalizeRim(rim).map((c) => Math.round(c * 255).toString(16).padStart(2, '0')).join('');
}

function resolveFileInFolder(folderPath, candidates) {
  for (const name of candidates) {
    if (!name) continue;
    const safe = path.basename(String(name));
    const full = path.join(folderPath, safe);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      return { file: safe, mtime: fs.statSync(full).mtimeMs };
    }
  }
  return null;
}

function discoverCustomSkins(overrideDir = null) {
  const dir = userSkinsDir(overrideDir);
  if (!fs.existsSync(dir)) return [];

  const results = [];
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith('_') || entry.name.startsWith('.')) continue;

    const folderName = entry.name;
    const folderPath = path.join(dir, folderName);
    let manifest = {};
    const manifestPath = path.join(folderPath, 'skin.json');
    if (fs.existsSync(manifestPath)) {
      try {
        manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      } catch (err) {
        console.warn(`[skins] Invalid skin.json in ${folderName}:`, err.message);
      }
    }

    // Find main (front) sprite file
    let spriteMatch = resolveFileInFolder(folderPath, [
      manifest.sprites?.front,
      manifest.sprite,
      'sprite.png',
      'sprite.webp',
      'sprite-front.png',
      'sprite-front.webp',
      'capri-full.png',
      'character.png',
      'character.webp',
    ]);

    if (!spriteMatch) {
      // Fallback: first image file not starting with face-/cutin-/intro-/sprite-left/sprite-right
      const files = fs.readdirSync(folderPath).filter((f) => IMAGE_EXT.test(f));
      const candidate = files.find((f) => !/^(face|cutin|intro|sprite-left|sprite-right|(left|right)(-(body|arm))?\.)/i.test(f)) || files[0];
      if (candidate) spriteMatch = resolveFileInFolder(folderPath, [candidate]);
    }

    if (!spriteMatch) continue; // Folder has no valid image yet

    const spriteUrl = userSkinUrl(folderName, spriteMatch.file, spriteMatch.mtime);

    // Resolve optional left & right angle sprites
    const leftMatch = resolveFileInFolder(folderPath, [
      manifest.sprites?.left,
      manifest.spriteLeft,
      'sprite-left.png',
      'sprite-left.webp',
      'left.png',
      'left.webp',
    ]);
    const rightMatch = resolveFileInFolder(folderPath, [
      manifest.sprites?.right,
      manifest.spriteRight,
      'sprite-right.png',
      'sprite-right.webp',
      'right.png',
      'right.webp',
    ]);
    const leftBodyMatch = resolveFileInFolder(folderPath, [
      manifest.sprites?.leftBody,
      manifest.spriteLeftBody,
      'sprite-left-body.png',
      'sprite-left-body.webp',
      'left-body.png',
      'left-body.webp',
    ]);
    const rightBodyMatch = resolveFileInFolder(folderPath, [
      manifest.sprites?.rightBody,
      manifest.spriteRightBody,
      'sprite-right-body.png',
      'sprite-right-body.webp',
      'right-body.png',
      'right-body.webp',
    ]);
    const leftArmMatch = resolveFileInFolder(folderPath, [
      manifest.sprites?.leftArm,
      manifest.spriteLeftArm,
      'sprite-left-arm.png',
      'sprite-left-arm.webp',
      'left-arm.png',
      'left-arm.webp',
    ]);
    const rightArmMatch = resolveFileInFolder(folderPath, [
      manifest.sprites?.rightArm,
      manifest.spriteRightArm,
      'sprite-right-arm.png',
      'sprite-right-arm.webp',
      'right-arm.png',
      'right-arm.webp',
    ]);
    const sprites = {
      front: spriteUrl,
      left: leftMatch ? userSkinUrl(folderName, leftMatch.file, leftMatch.mtime) : null,
      right: rightMatch ? userSkinUrl(folderName, rightMatch.file, rightMatch.mtime) : null,
      leftBody: leftBodyMatch ? userSkinUrl(folderName, leftBodyMatch.file, leftBodyMatch.mtime) : null,
      rightBody: rightBodyMatch ? userSkinUrl(folderName, rightBodyMatch.file, rightBodyMatch.mtime) : null,
      leftArm: leftArmMatch ? userSkinUrl(folderName, leftArmMatch.file, leftArmMatch.mtime) : null,
      rightArm: rightArmMatch ? userSkinUrl(folderName, rightArmMatch.file, rightArmMatch.mtime) : null,
    };

    // Resolve portrait / faces
    const baseFaceMatch = resolveFileInFolder(folderPath, [
      manifest.face,
      'face.png',
      'face.webp',
      'capri-face.png',
      'portrait.png',
    ]);
    const fallbackFaceUrl = baseFaceMatch ? userSkinUrl(folderName, baseFaceMatch.file, baseFaceMatch.mtime) : spriteUrl;

    const faces = {};
    for (const key of FACE_KEYS) {
      const m = resolveFileInFolder(folderPath, [
        manifest.faces?.[key],
        `face-${key}.png`,
        `face-${key}.webp`,
        key === 'grin' ? 'capri-face.png' : null,
      ]);
      faces[key] = m ? userSkinUrl(folderName, m.file, m.mtime) : fallbackFaceUrl;
    }

    // Resolve cutins (fallback to defaults if custom ones aren't provided)
    const fallbackCutins = defaultCutins();
    const cutins = {};
    for (const key of CUTIN_KEYS) {
      const m = resolveFileInFolder(folderPath, [
        manifest.cutins?.[key],
        `cutin-${key}.png`,
        `cutin-${key}.webp`,
      ]);
      cutins[key] = m ? userSkinUrl(folderName, m.file, m.mtime) : (baseFaceMatch ? fallbackFaceUrl : fallbackCutins[key]);
    }

    const rigMode = Object.prototype.hasOwnProperty.call(RIG_MODES, manifest.rigMode)
      ? manifest.rigMode
      : 'custom';

    const shaderIn = manifest.shader || {};
    const rim = normalizeRim(shaderIn.rim);
    const shader = {
      grade: clampNum(shaderIn.grade, 0, 1.5, (rigMode === 'custom' || rigMode === 'rigged') ? 0 : 1),
      sparkle: clampNum(shaderIn.sparkle, 0, 2, (rigMode === 'custom' || rigMode === 'rigged') ? 0 : 1),
      hueShift: clampNum(shaderIn.hueShift, -1, 1, 0),
      rim,
    };
    const rig = normalizeRigData(manifest.rig);

    const id = `custom:${folderName}`;
    results.push({
      id,
      folder: folderName,
      name: String(manifest.name || folderName).slice(0, 60),
      characterName: String(manifest.characterName || manifest.name || folderName).slice(0, 32),
      category: 'custom',
      badge: `ÖZEL · ${rigMode.toUpperCase()}`,
      commit: 'custom',
      author: String(manifest.author || 'Özel Karakter').slice(0, 40),
      description: String(manifest.description || `Özel karakter klasörü: ${folderName}`).slice(0, 240),
      rigMode,
      ...(rig ? { rig } : {}),
      spriteUrl,
      sprites,
      previewUrl: spriteUrl,
      portraitUrl: fallbackFaceUrl,
      faces,
      cutins,
      shader,
      accent: manifest.accent || rimToHex(rim),
      persona: String(manifest.persona || '').slice(0, 500),
      builtin: false,
    });
  }

  return results;
}

function listSkins(options = {}) {
  const builtins = getBuiltinSkins();
  const custom = discoverCustomSkins(options.userDir);
  return [...builtins, ...custom];
}

function getSkin(id, options = {}) {
  const all = listSkins(options);
  return all.find((s) => s.id === id) || all[0];
}

function slugify(name) {
  const trMap = { ç: 'c', ğ: 'g', ı: 'i', İ: 'i', ö: 'o', ş: 's', ü: 'u', Ç: 'c', Ğ: 'g', Ö: 'o', Ş: 's', Ü: 'u' };
  const base = String(name || 'karakter')
    .replace(/[çğıİöşüÇĞÖŞÜ]/g, (ch) => trMap[ch] || ch)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  return base || 'karakter';
}

function copyAngleImage(srcPath, targetDir, baseName, label) {
  const clean = String(srcPath || '').trim();
  if (!clean) return '';
  if (!fs.existsSync(clean)) throw new Error(`Geçerli bir ${label} görseli (PNG/WEBP/JPG) seçmelisin.`);
  if (!IMAGE_EXT.test(clean)) throw new Error(`${label} dosyası PNG, WEBP veya JPG olmalı.`);
  for (const old of fs.readdirSync(targetDir)) {
    if (old.startsWith(`${baseName}.`) && IMAGE_EXT.test(old)) {
      fs.rmSync(path.join(targetDir, old), { force: true });
    }
  }
  const ext = path.extname(clean).toLowerCase() || '.png';
  const file = `${baseName}${ext}`;
  fs.copyFileSync(clean, path.join(targetDir, file));
  return file;
}

function removeAngleImage(targetDir, baseName, manifestFile) {
  for (const f of [manifestFile, `${baseName}.png`, `${baseName}.webp`, `${baseName}.jpg`, `${baseName}.jpeg`]) {
    if (!f) continue;
    const safe = path.basename(String(f));
    const full = path.join(targetDir, safe);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      fs.rmSync(full, { force: true });
    }
  }
}

function importCustomSkin(payload, options = {}) {
  const dir = ensureSkinsDir(options.userDir);
  const name = String(payload?.name || '').trim();
  const spritePath = String(payload?.spritePath || '').trim();
  const spriteLeftPath = String(payload?.spriteLeftPath || '').trim();
  const spriteRightPath = String(payload?.spriteRightPath || '').trim();
  const spriteLeftBodyPath = String(payload?.spriteLeftBodyPath || '').trim();
  const spriteRightBodyPath = String(payload?.spriteRightBodyPath || '').trim();
  const facePath = String(payload?.facePath || '').trim();

  if (!name) throw new Error('Karakter adı gerekli.');
  if (!spritePath || !fs.existsSync(spritePath)) throw new Error('Geçerli bir ön sprite görseli (PNG/WEBP) seçmelisin.');
  if (!IMAGE_EXT.test(spritePath)) throw new Error('Ön sprite dosyası PNG, WEBP veya JPG olmalı.');

  let slug = slugify(name);
  let targetDir = path.join(dir, slug);
  let suffix = 2;
  while (fs.existsSync(targetDir)) {
    slug = `${slugify(name)}-${suffix++}`;
    targetDir = path.join(dir, slug);
  }

  fs.mkdirSync(targetDir, { recursive: true });

  const spriteFile = copyAngleImage(spritePath, targetDir, 'sprite', 'Ön sprite');
  const leftFile = spriteLeftPath ? copyAngleImage(spriteLeftPath, targetDir, 'sprite-left', 'Sol açı sprite') : '';
  const rightFile = spriteRightPath ? copyAngleImage(spriteRightPath, targetDir, 'sprite-right', 'Sağ açı sprite') : '';
  const leftBodyFile = spriteLeftBodyPath ? copyAngleImage(spriteLeftBodyPath, targetDir, 'sprite-left-body', 'Sol kolsuz gövde') : '';
  const rightBodyFile = spriteRightBodyPath ? copyAngleImage(spriteRightBodyPath, targetDir, 'sprite-right-body', 'Sağ kolsuz gövde') : '';
  const faceFile = facePath ? copyAngleImage(facePath, targetDir, 'face', 'Yüz portresi') : '';

  const rigMode = Object.prototype.hasOwnProperty.call(RIG_MODES, payload.rigMode)
    ? payload.rigMode
    : 'custom';

  const rim = normalizeRim(payload.shader?.rim);
  const rig = normalizeRigData(payload.rig);
  const manifest = {
    name: name.slice(0, 60),
    characterName: String(payload.characterName || name).trim().slice(0, 32),
    author: String(payload.author || 'Kullanıcı').trim().slice(0, 40),
    description: String(payload.description || `${name} özel masaüstü karakteri.`).trim().slice(0, 240),
    rigMode,
    ...(rig ? { rig } : {}),
    sprite: spriteFile,
    sprites: {
      front: spriteFile,
      ...(leftFile ? { left: leftFile } : {}),
      ...(rightFile ? { right: rightFile } : {}),
      ...(leftBodyFile ? { leftBody: leftBodyFile } : {}),
      ...(rightBodyFile ? { rightBody: rightBodyFile } : {}),
    },
    ...(faceFile ? { face: faceFile } : {}),
    persona: String(payload.persona || '').trim().slice(0, 500),
    accent: rimToHex(rim),
    shader: {
      grade: clampNum(payload.shader?.grade, 0, 1.5, (rigMode === 'custom' || rigMode === 'rigged') ? 0 : 1),
      sparkle: clampNum(payload.shader?.sparkle, 0, 2, (rigMode === 'custom' || rigMode === 'rigged') ? 0 : 1),
      hueShift: clampNum(payload.shader?.hueShift, -1, 1, 0),
      rim,
    },
  };

  fs.writeFileSync(path.join(targetDir, 'skin.json'), JSON.stringify(manifest, null, 2), 'utf8');

  return getSkin(`custom:${slug}`, options);
}

function updateCustomSkin(id, payload = {}, options = {}) {
  if (!id || !String(id).startsWith('custom:')) {
    throw new Error('Yalnızca özel eklenen karakterler düzenlenebilir.');
  }
  const folder = String(id).slice('custom:'.length);
  if (!folder || folder.includes('/') || folder.includes('\\') || folder.includes('..')) {
    throw new Error('Geçersiz skin kimliği.');
  }
  const dir = userSkinsDir(options.userDir);
  const targetDir = path.resolve(dir, folder);
  if (!targetDir.startsWith(path.resolve(dir) + path.sep) || !fs.existsSync(targetDir)) {
    throw new Error('Skin klasörü bulunamadı.');
  }

  const manifestPath = path.join(targetDir, 'skin.json');
  let manifest = {};
  if (fs.existsSync(manifestPath)) {
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch {
      manifest = {};
    }
  }

  const name = String(payload?.name || manifest.name || folder).trim();
  if (!name) throw new Error('Karakter adı gerekli.');

  const rigMode = Object.prototype.hasOwnProperty.call(RIG_MODES, payload.rigMode)
    ? payload.rigMode
    : (Object.prototype.hasOwnProperty.call(RIG_MODES, manifest.rigMode) ? manifest.rigMode : 'custom');

  const currentSprites = { ...(manifest.sprites || {}) };
  let frontFile = currentSprites.front || manifest.sprite || 'sprite.png';
  let leftFile = currentSprites.left || manifest.spriteLeft || '';
  let rightFile = currentSprites.right || manifest.spriteRight || '';
  let leftBodyFile = currentSprites.leftBody || manifest.spriteLeftBody || '';
  let rightBodyFile = currentSprites.rightBody || manifest.spriteRightBody || '';
  let faceFile = manifest.face || '';

  if (payload.spritePath) {
    frontFile = copyAngleImage(payload.spritePath, targetDir, 'sprite', 'Ön sprite');
  }
  if (payload.clearLeft) {
    removeAngleImage(targetDir, 'sprite-left', leftFile);
    removeAngleImage(targetDir, 'left', leftFile);
    leftFile = '';
  } else if (payload.spriteLeftPath) {
    leftFile = copyAngleImage(payload.spriteLeftPath, targetDir, 'sprite-left', 'Sol açı sprite');
  }
  if (payload.clearRight) {
    removeAngleImage(targetDir, 'sprite-right', rightFile);
    removeAngleImage(targetDir, 'right', rightFile);
    rightFile = '';
  } else if (payload.spriteRightPath) {
    rightFile = copyAngleImage(payload.spriteRightPath, targetDir, 'sprite-right', 'Sağ açı sprite');
  }
  if (payload.clearLeftBody) {
    removeAngleImage(targetDir, 'sprite-left-body', leftBodyFile);
    removeAngleImage(targetDir, 'left-body', leftBodyFile);
    leftBodyFile = '';
  } else if (payload.spriteLeftBodyPath) {
    leftBodyFile = copyAngleImage(payload.spriteLeftBodyPath, targetDir, 'sprite-left-body', 'Sol kolsuz gövde');
  }
  if (payload.clearRightBody) {
    removeAngleImage(targetDir, 'sprite-right-body', rightBodyFile);
    removeAngleImage(targetDir, 'right-body', rightBodyFile);
    rightBodyFile = '';
  } else if (payload.spriteRightBodyPath) {
    rightBodyFile = copyAngleImage(payload.spriteRightBodyPath, targetDir, 'sprite-right-body', 'Sağ kolsuz gövde');
  }
  if (payload.clearFace) {
    removeAngleImage(targetDir, 'face', faceFile);
    faceFile = '';
  } else if (payload.facePath) {
    faceFile = copyAngleImage(payload.facePath, targetDir, 'face', 'Yüz portresi');
  }

  const rim = normalizeRim(payload.shader?.rim ?? manifest.shader?.rim);
  const rig = payload.rig !== undefined ? normalizeRigData(payload.rig) : normalizeRigData(manifest.rig);
  const nextManifest = {
    ...manifest,
    name: name.slice(0, 60),
    characterName: String(payload.characterName ?? manifest.characterName ?? name).trim().slice(0, 32),
    author: String(payload.author ?? manifest.author ?? 'Kullanıcı').trim().slice(0, 40),
    description: String(payload.description ?? manifest.description ?? `${name} özel masaüstü karakteri.`).trim().slice(0, 240),
    rigMode,
    sprite: frontFile,
    sprites: {
      front: frontFile,
      ...(leftFile ? { left: leftFile } : {}),
      ...(rightFile ? { right: rightFile } : {}),
      ...(leftBodyFile ? { leftBody: leftBodyFile } : {}),
      ...(rightBodyFile ? { rightBody: rightBodyFile } : {}),
    },
    persona: String(payload.persona ?? manifest.persona ?? '').trim().slice(0, 500),
    accent: rimToHex(rim),
    shader: {
      grade: clampNum(payload.shader?.grade, 0, 1.5, manifest.shader?.grade ?? ((rigMode === 'custom' || rigMode === 'rigged') ? 0 : 1)),
      sparkle: clampNum(payload.shader?.sparkle, 0, 2, manifest.shader?.sparkle ?? ((rigMode === 'custom' || rigMode === 'rigged') ? 0 : 1)),
      hueShift: clampNum(payload.shader?.hueShift, -1, 1, manifest.shader?.hueShift ?? 0),
      rim,
    },
  };
  if (rig) nextManifest.rig = rig;
  else delete nextManifest.rig;
  if (faceFile) nextManifest.face = faceFile;
  else delete nextManifest.face;
  delete nextManifest.spriteLeft;
  delete nextManifest.spriteRight;

  fs.writeFileSync(manifestPath, JSON.stringify(nextManifest, null, 2), 'utf8');
  return getSkin(id, options);
}

function deleteCustomSkin(id, options = {}) {
  if (!id || !String(id).startsWith('custom:')) {
    throw new Error('Yalnızca özel eklenen karakterler silinebilir.');
  }
  const folder = String(id).slice('custom:'.length);
  if (!folder || folder.includes('/') || folder.includes('\\') || folder.includes('..')) {
    throw new Error('Geçersiz skin kimliği.');
  }
  const dir = userSkinsDir(options.userDir);
  const target = path.resolve(dir, folder);
  if (!target.startsWith(path.resolve(dir) + path.sep)) {
    throw new Error('Yetkisiz dizin erişimi.');
  }
  if (!fs.existsSync(target)) {
    return { ok: false, error: 'Skin klasörü bulunamadı.' };
  }
  fs.rmSync(target, { recursive: true, force: true });
  return { ok: true };
}

function createTemplateFolder(options = {}) {
  const dir = ensureSkinsDir(options.userDir);
  const tplDir = path.join(dir, '_ornek-karakter-sablonu');
  fs.mkdirSync(tplDir, { recursive: true });
  const sampleManifest = {
    name: 'Örnek Karakter',
    characterName: 'Luna',
    author: 'Senin Adın',
    description: 'Bu klasörü kopyala, başındaki "_" işaretini kaldır ve sprite.png ekle!',
    rigMode: 'custom',
    sprite: 'sprite.png',
    sprites: {
      front: 'sprite.png',
      left: 'sprite-left.png',
      right: 'sprite-right.png',
    },
    face: 'face.png',
    persona: 'Sıcak, enerjik ve esprili cevaplar ver.',
    shader: {
      grade: 0,
      sparkle: 0,
      hueShift: 0,
      rim: [0.94, 0.73, 0.29],
    },
  };
  fs.writeFileSync(path.join(tplDir, 'skin.json'), JSON.stringify(sampleManifest, null, 2), 'utf8');
  fs.writeFileSync(path.join(tplDir, 'BURAYA-NE-KOYMALI.txt'), GUIDE_TEXT, 'utf8');
  return tplDir;
}

module.exports = {
  DEFAULT_SKIN_ID,
  RIG_MODES,
  FACE_KEYS,
  CUTIN_KEYS,
  GUIDE_TEXT,
  defaultAngleRig,
  normalizeAngleRig,
  normalizeRigData,
  userSkinsDir,
  ensureSkinsDir,
  listSkins,
  getSkin,
  importCustomSkin,
  updateCustomSkin,
  deleteCustomSkin,
  createTemplateFolder,
};

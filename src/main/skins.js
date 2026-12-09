'use strict';

// Character & Skin Manager for Capri Desktop.
// Lists built-in current skin, previous historical skins from git history,
// cyberpunk theme variants, and user-created custom characters in userData/skins/.

const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');

const DEFAULT_SKIN_ID = 'capri-default';

const RIG_MODES = {
  capri: 0,   // Full Capri rig: mirrored left arm, head tilt, mane flare, sitting/kicks
  classic: 1, // Classic Capri cutout: preserves original hanging right arm, head/mane/legs rigged
  custom: 2,  // Universal character mode: preserves entire image cleanly with gentle sway, squash & FX
  rigged: 3,  // Parametric Auto/Manual 2D Skeleton rig (per-angle normalized joints)
};

const FACE_KEYS = ['calm', 'aside', 'smug', 'wide', 'look', 'laugh', 'many', 'grin', 'handshake'];
const CUTIN_KEYS = ['grin', 'laugh', 'eyes', 'many', 'look'];
const IMAGE_EXT = /\.(png|webp|jpe?g)$/i;

const DEFAULT_RIM = [0.48, 0.24, 1.0];

function appUrl(relPath) {
  return `capri://app/${relPath.replace(/^\/+/, '').replace(/\\/g, '/')}`;
}

function userSkinUrl(folder, file, mtime = 0) {
  const q = mtime ? `?v=${Math.floor(mtime)}` : '';
  return `capri://app/__userskins__/${encodeURIComponent(folder)}/${encodeURIComponent(file)}${q}`;
}

function defaultFaces() {
  return {
    calm: appUrl('assets/capri/face-calm.png'),
    aside: appUrl('assets/capri/face-aside.png'),
    smug: appUrl('assets/capri/face-smug.png'),
    wide: appUrl('assets/capri/face-wide.png'),
    look: appUrl('assets/capri/face-look.png'),
    laugh: appUrl('assets/capri/face-laugh.png'),
    many: appUrl('assets/capri/face-many.png'),
    grin: appUrl('assets/capri/capri-face.png'),
    handshake: appUrl('assets/capri/face-smug.png'),
  };
}

function defaultCutins() {
  return {
    grin: appUrl('assets/capri/cutin-grin.png'),
    laugh: appUrl('assets/capri/cutin-laugh.png'),
    eyes: appUrl('assets/capri/cutin-eyes.png'),
    many: appUrl('assets/capri/cutin-many.png'),
    look: appUrl('assets/capri/cutin-look.png'),
  };
}

function classicFaces() {
  const face = appUrl('assets/capri/capri-face.png');
  return Object.fromEntries(FACE_KEYS.map((k) => [k, face]));
}

function retroFaces() {
  return {
    calm: appUrl('assets/skins/capri-v02-retro/face-calm.png'),
    aside: appUrl('assets/skins/capri-v02-retro/face-aside.png'),
    smug: appUrl('assets/skins/capri-v02-retro/face-smug.png'),
    wide: appUrl('assets/skins/capri-v02-retro/face-wide.png'),
    look: appUrl('assets/skins/capri-v02-retro/face-look.png'),
    laugh: appUrl('assets/skins/capri-v02-retro/face-laugh.png'),
    many: appUrl('assets/skins/capri-v02-retro/face-many.png'),
    grin: appUrl('assets/capri/capri-face.png'),
    handshake: appUrl('assets/skins/capri-v02-retro/face-smug.png'),
  };
}

function retroCutins() {
  return {
    grin: appUrl('assets/skins/capri-v02-retro/cutin-grin.png'),
    laugh: appUrl('assets/skins/capri-v02-retro/cutin-laugh.png'),
    eyes: appUrl('assets/skins/capri-v02-retro/cutin-eyes.png'),
    many: appUrl('assets/skins/capri-v02-retro/cutin-many.png'),
    look: appUrl('assets/skins/capri-v02-retro/cutin-look.png'),
  };
}

function withBuiltinSprites(list) {
  return list.map((skin) => ({
    ...skin,
    sprites: skin.sprites || { front: skin.spriteUrl, left: null, right: null, leftBody: null, rightBody: null },
  }));
}

function getBuiltinSkins() {
  return withBuiltinSprites([
    // ---------- CURRENT DEFAULT ----------
    {
      id: 'capri-default',
      name: 'Capri (Güncel · v0.4.3)',
      characterName: 'Capri',
      category: 'current',
      badge: 'GÜNCEL · v0.4.3',
      commit: 'HEAD',
      author: 'mochiiwuff',
      description: 'Güncel tam donanımlı Capri. Çift aynalı rig kolları, keskin anime yüz ifadeleri, sıcak kırmızı + neon yeşil renk parlatması ve ekran tutan intro.',
      rigMode: 'capri',
      spriteUrl: appUrl('assets/capri/capri-full.png'),
      previewUrl: appUrl('assets/capri/capri-full.png'),
      portraitUrl: appUrl('assets/capri/face-smug.png'),
      faces: defaultFaces(),
      cutins: defaultCutins(),
      shader: {
        grade: 1,
        sparkle: 1,
        hueShift: 0,
        rim: [...DEFAULT_RIM],
      },
      accent: '#ff2152',
      persona: '',
      builtin: true,
    },

    // ---------- PREVIOUS HISTORICAL SKINS ----------
    {
      id: 'capri-v01-classic',
      name: 'Capri Klasik (İlk Kesim · v0.1.0)',
      characterName: 'Capri',
      category: 'previous',
      badge: 'ÖNCEKİ · v0.1.0 (17aba36)',
      commit: '17aba36',
      author: 'mochiiwuff',
      description: 'İlk yayınlanan orijinal Capri silüeti (`capri-cutout.png`). Aynalanmış kol yerine orijinal aşağı sarkan sağ kol korunur; panel portresinde ilk klasik `capri-face.png` kullanılır.',
      rigMode: 'classic',
      spriteUrl: appUrl('assets/capri/capri-cutout.png'),
      previewUrl: appUrl('assets/capri/capri-cutout.png'),
      portraitUrl: appUrl('assets/capri/capri-face.png'),
      faces: classicFaces(),
      cutins: defaultCutins(),
      shader: {
        grade: 1,
        sparkle: 1,
        hueShift: 0,
        rim: [...DEFAULT_RIM],
      },
      accent: '#ff2152',
      persona: '',
      builtin: true,
    },
    {
      id: 'capri-v01-raw',
      name: 'Capri Ham Kesim (Orijinal Palet)',
      characterName: 'Capri',
      category: 'previous',
      badge: 'ÖNCEKİ · HAM PALET (428eb59)',
      commit: '428eb59',
      author: 'mochiiwuff',
      description: 'WebGL neon renk yükseltmesi (`uGrade`) ve parıltı (`uSparkle`) uygulanmadan orijinal koyu bordo ve zümrüt kesim renkleriyle Capri.',
      rigMode: 'capri',
      spriteUrl: appUrl('assets/capri/capri-full.png'),
      previewUrl: appUrl('assets/capri/capri-full.png'),
      portraitUrl: appUrl('assets/capri/capri-face.png'),
      faces: defaultFaces(),
      cutins: defaultCutins(),
      shader: {
        grade: 0,
        sparkle: 0,
        hueShift: 0,
        rim: [0.35, 0.18, 0.72],
      },
      accent: '#b51d4a',
      persona: '',
      builtin: true,
    },
    {
      id: 'capri-v02-retro',
      name: 'Capri Retro Show (v0.2 · 89f339d)',
      characterName: 'Capri',
      category: 'previous',
      badge: 'ÖNCEKİ · v0.2 (89f339d / f28a0bd)',
      commit: 'f28a0bd',
      author: 'mochiiwuff',
      description: 'İlk animasyon karelerinden kesilen eski portreler (`portrait-alert/done/error`, v1 `face-*.png` ve v1 `cutin-*.png` seti) ile klasik yumuşak renk tonlaması.',
      rigMode: 'capri',
      spriteUrl: appUrl('assets/capri/capri-full.png'),
      previewUrl: appUrl('assets/capri/capri-full.png'),
      portraitUrl: appUrl('assets/skins/capri-v02-retro/face-many.png'),
      faces: retroFaces(),
      cutins: retroCutins(),
      shader: {
        grade: 0.85,
        sparkle: 1,
        hueShift: 0,
        rim: [...DEFAULT_RIM],
      },
      accent: '#ff3366',
      persona: '',
      builtin: true,
    },
    {
      id: 'capri-v03-strip',
      name: 'Capri Köşe İntrosu (v0.3 · 0ff02fb)',
      characterName: 'Capri',
      category: 'previous',
      badge: 'ÖNCEKİ · v0.3 (0ff02fb)',
      commit: '0ff02fb',
      author: 'mochiiwuff',
      description: 'Ekranı kavrayan introdan önceki dönem. Keskinleştirilmiş yüzler ve arşivlenmiş eski köşe yüz şeridi (`intro-face.webp`) ile klasik görünüm.',
      rigMode: 'classic',
      spriteUrl: appUrl('assets/capri/capri-cutout.png'),
      previewUrl: appUrl('assets/capri/capri-cutout.png'),
      portraitUrl: appUrl('assets/capri/face-look.png'),
      stripPreviewUrl: appUrl('assets/skins/capri-v03-strip/intro-face.webp'),
      faces: defaultFaces(),
      cutins: defaultCutins(),
      shader: {
        grade: 1,
        sparkle: 0.85,
        hueShift: 0,
        rim: [0.42, 0.2, 0.95],
      },
      accent: '#36ff7a',
      persona: '',
      builtin: true,
    },

    // ---------- BUILT-IN CYBERPUNK THEME VARIANTS ----------
    {
      id: 'capri-netrunner',
      name: 'Netrunner Cyan',
      characterName: 'Capri',
      category: 'variant',
      badge: 'VARYANT · CYAN',
      commit: 'theme',
      author: 'Capri Studio',
      description: 'Neon camgöbeği (cyan) yele, elektrik sarısı maske ve mavi-cyan kenar çizgisiyle Netrunner / Icebreaker varyantı.',
      rigMode: 'capri',
      spriteUrl: appUrl('assets/capri/capri-full.png'),
      previewUrl: appUrl('assets/capri/capri-full.png'),
      portraitUrl: appUrl('assets/capri/face-smug.png'),
      faces: defaultFaces(),
      cutins: defaultCutins(),
      shader: {
        grade: 1,
        sparkle: 1,
        hueShift: 0.52,
        rim: [0.05, 0.82, 1.0],
      },
      accent: '#00e5ff',
      persona: '',
      builtin: true,
    },
    {
      id: 'capri-relic',
      name: 'Relic Gold',
      characterName: 'Capri',
      category: 'variant',
      badge: 'VARYANT · GOLD',
      commit: 'theme',
      author: 'Capri Studio',
      description: 'Altın-amber yele ve parlak turuncu dış çizgiyle Arasaka Relic enerji varyantı.',
      rigMode: 'capri',
      spriteUrl: appUrl('assets/capri/capri-full.png'),
      previewUrl: appUrl('assets/capri/capri-full.png'),
      portraitUrl: appUrl('assets/capri/face-laugh.png'),
      faces: defaultFaces(),
      cutins: defaultCutins(),
      shader: {
        grade: 1,
        sparkle: 1,
        hueShift: 0.13,
        rim: [1.0, 0.65, 0.08],
      },
      accent: '#ffb300',
      persona: '',
      builtin: true,
    },
    {
      id: 'capri-ghost',
      name: 'Blackwall Ghost',
      characterName: 'Capri',
      category: 'variant',
      badge: 'VARYANT · VIOLET',
      commit: 'theme',
      author: 'Capri Studio',
      description: 'Blackwall moru yele ve yüksek kontrast neon kenarlarla derin siber uzay hayalet varyantı.',
      rigMode: 'capri',
      spriteUrl: appUrl('assets/capri/capri-full.png'),
      previewUrl: appUrl('assets/capri/capri-full.png'),
      portraitUrl: appUrl('assets/capri/face-many.png'),
      faces: defaultFaces(),
      cutins: defaultCutins(),
      shader: {
        grade: 1,
        sparkle: 1.2,
        hueShift: 0.78,
        rim: [0.85, 0.2, 1.0],
      },
      accent: '#d500f9',
      persona: '',
      builtin: true,
    },
  ]);
}

function userSkinsDir(overrideDir = null) {
  if (overrideDir) return overrideDir;
  const base = (app && typeof app.getPath === 'function')
    ? app.getPath('userData')
    : path.join(process.env.APPDATA || process.env.HOME || '.', 'capri-desktop');
  return path.join(base, 'skins');
}

const GUIDE_TEXT = `CAPRI DESKTOP — KARAKTER VE SKİN EKLEME REHBERİ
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
3. Bu klasörün içine karakterin için yeni bir klasör aç (örn. "lucy")
   veya uygulamadaki "Karakter & Skin Yöneticisi > Yeni Karakter Ekle" sekmesini kullan.
4. skin.json dosyasını ekle (örnek):

{
  "name": "Yeni Karakterim",
  "characterName": "Nova",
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
  "persona": "Kısa, esprili ve cyberpunk tarzda konuş.",
  "shader": {
    "grade": 0,
    "sparkle": 0,
    "hueShift": 0,
    "rim": [0.48, 0.24, 1.0]
  }
}

RIG MODLARI:
  • "custom"  -> Kendi karakterin için EN UYGUN mod! Görseli kesmeden tam korur,
                 nefes alma, üst gövde salınımı, oturma, glitch ve teleport efektlerini uygular.
  • "classic" -> Capri orijinal kesim (220x420 / 240x420) uyumlu skinler için.
  • "capri"   -> Capri aynalı kol rig'i (tools/build-sprite.py) uyumlu skinler için.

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

function defaultAngleRig(angle = 'front') {
  if (angle === 'left') {
    return {
      profile: 'side',
      face: { x: 0.45, y: 0.23 },
      neck: { x: 0.48, y: 0.32 },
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
    face: normPoint(raw.face, fb.face),
    neck: normPoint(raw.neck, fb.neck),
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
      const candidate = files.find((f) => !/^(face|cutin|intro|sprite-left|sprite-right|(left|right)(-body)?\.)/i.test(f)) || files[0];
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
    const sprites = {
      front: spriteUrl,
      left: leftMatch ? userSkinUrl(folderName, leftMatch.file, leftMatch.mtime) : null,
      right: rightMatch ? userSkinUrl(folderName, rightMatch.file, rightMatch.mtime) : null,
      leftBody: leftBodyMatch ? userSkinUrl(folderName, leftBodyMatch.file, leftBodyMatch.mtime) : null,
      rightBody: rightBodyMatch ? userSkinUrl(folderName, rightBodyMatch.file, rightBodyMatch.mtime) : null,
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
    characterName: 'Nova',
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
    persona: 'Cyberpunk tarzında kısa, enerjik ve esprili cevaplar ver.',
    shader: {
      grade: 0,
      sparkle: 0,
      hueShift: 0,
      rim: [0.48, 0.24, 1.0],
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

// Character & Skin Studio renderer controller.
import {
  DEFAULT_EYELID_COLOR,
  DEFAULT_MOUTH_COLOR,
  EYE_L_JOINT_DEF,
  EYE_R_JOINT_DEF,
  MOUTH_JOINT_DEF,
  defaultAngleRig,
  defaultEyesFor,
  defaultMouthFor,
  jointsForAngle,
  mirrorAngleRig,
  normalizeAngleRig,
  normalizeEyelidColor,
  normalizeMouthColor,
  normalizeRig,
} from './rig.js';
import { detectRigFromImage } from './autorig.js';
import { SpriteRenderer } from './sprite.js';
import { NEUTRAL, Player } from './acting.js';

const host = window.host;

let allSkins = [];
let activeSkinId = 'miyori-default';
let currentFilter = 'all';

// Studio / Editor state
let editingSkinId = null;
let editorStep = 'media'; // 'media' | 'rig' | 'style'
let selectedSpritePath = '';
let selectedLeftPath = '';
let selectedRightPath = '';
let selectedLeftBodyPath = '';
let selectedRightBodyPath = '';
let selectedFacePath = '';
let previewSprites = { front: '', left: '', right: '', leftBody: '', rightBody: '', leftArm: '', rightArm: '', face: '' };
let clearAngleFlags = { left: false, right: false, leftBody: false, rightBody: false, face: false };
let previewAngle = 'all'; // 'all' | 'front' | 'left' | 'right'
let sideWizardStep = 'arms'; // 'arms' | 'body' | 'merge'

// Rig Editor & Live WebGL Tester state
const MIN_ZOOM = 1;
const MAX_ZOOM = 6;
const DEFAULT_RIM_HEX = '#f0b94a';
let rigData = { front: null, left: null, right: null };
let pinsEnabled = false;
let selectedJointKey = 'neck';
let activeDrag = null;
let previewZoom = 1;
let previewPanX = 0;
let previewPanY = 0;
let activePan = null;
let spacePanHeld = false;
let activeTestAnim = 'stop';
let previewWebglMirrored = false;
let previewRenderer = null;
let previewPlayer = null;
let previewRaf = 0;
let previewPointerLook = null;

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

function showToast(msg) {
  const el = $('#status-toast');
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => { el.hidden = true; }, 3200);
}

function rimArrToHex(rim) {
  if (!Array.isArray(rim) || rim.length !== 3) return DEFAULT_RIM_HEX;
  return '#' + rim.map((c) => Math.max(0, Math.min(255, Math.round(c * 255))).toString(16).padStart(2, '0')).join('');
}

function suggestNameFromFile(fileName) {
  const base = String(fileName || '')
    .replace(/\.[^.]+$/, '')
    .replace(/(?:^|[-_\s])(sprite|front|left|right|character|char|idle|pose|v\d+)(?=$|[-_\s])/gi, ' ')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!base) return '';
  return base.slice(0, 40).replace(/\b\w/g, (m) => m.toUpperCase());
}

function skinAngles(skin) {
  const sp = skin?.sprites || {};
  return {
    front: sp.front || skin?.previewUrl || skin?.spriteUrl || '',
    left: sp.left || '',
    right: sp.right || '',
    leftBody: sp.leftBody || '',
    rightBody: sp.rightBody || '',
    leftArm: sp.leftArm || '',
    rightArm: sp.rightArm || '',
  };
}

function previewFilterFor(skin) {
  const sh = skin?.shader || {};
  const parts = [];
  if (typeof sh.hueShift === 'number' && Math.abs(sh.hueShift) > 0.001) {
    parts.push(`hue-rotate(${Math.round(sh.hueShift * 360)}deg)`);
  }
  if (skin?.rigMode !== 'custom' && skin?.rigMode !== 'rigged') {
    if (sh.grade === 0) parts.push('saturate(0.72) brightness(0.9)');
    else if (sh.grade >= 1) parts.push('saturate(1.25) brightness(1.08)');
  }
  if (Array.isArray(sh.rim) && sh.rim.length === 3) {
    const [r, g, b] = sh.rim.map((c) => Math.round(c * 255));
    parts.push(`drop-shadow(-2px 2px 0 rgb(${r},${g},${b}))`);
  }
  return parts.join(' ');
}

function switchTab(name) {
  if (name !== 'create') stopRigTest();
  for (const btn of $$('.tab')) {
    const on = btn.dataset.tab === name;
    btn.classList.toggle('is-active', on);
    btn.setAttribute('aria-selected', String(on));
  }
  for (const panel of $$('.tab-panel')) {
    const on = panel.id === `tab-${name}`;
    panel.hidden = !on;
    panel.classList.toggle('is-active', on);
  }
}

function setEditorStep(step) {
  editorStep = step;
  for (const btn of $$('.step-tab')) {
    const on = btn.dataset.step === step;
    btn.classList.toggle('is-active', on);
    btn.setAttribute('aria-selected', String(on));
  }
  for (const panel of $$('.step-panel')) {
    const on = panel.id === `step-${step}`;
    panel.hidden = !on;
    panel.classList.toggle('is-active', on);
  }
  if (step === 'rig' && previewSprites.front) {
    const mode = $('#f-rig').value;
    if (mode === 'rigged') {
      if (previewAngle === 'all') setAngleTab('front');
      if (!pinsEnabled && activeTestAnim === 'stop') {
        pinsEnabled = true;
      }
    } else if (mode === 'custom' && (rigData[activeRigAngle()]?.mouthEnabled || rigData[activeRigAngle()]?.eyesEnabled) && previewAngle === 'all') {
      setAngleTab('front');
    }
  }
  updateCreatorPreview();
}

function renderActiveBanner() {
  const skin = allSkins.find((s) => s.id === activeSkinId) || allSkins[0];
  if (!skin) return;
  const spriteImg = $('#active-sprite');
  if (spriteImg) {
    spriteImg.src = skin.previewUrl || skin.spriteUrl;
    spriteImg.style.filter = previewFilterFor(skin);
  }
  const portraitSrc = skin.portraitUrl || skin.spriteUrl;
  if ($('#active-portrait')) $('#active-portrait').src = portraitSrc;
  if ($('#active-badge')) $('#active-badge').textContent = skin.badge || skin.category.toUpperCase();
  if ($('#active-rig')) $('#active-rig').textContent = `RIG: ${String(skin.rigMode || 'rigged').toUpperCase()}`;
  if ($('#active-name')) $('#active-name').textContent = skin.name;
  if ($('#active-desc')) $('#active-desc').textContent = skin.description || '';

  if ($('#active-pill-img')) $('#active-pill-img').src = portraitSrc;
  if ($('#active-pill-name')) $('#active-pill-name').textContent = skin.characterName || skin.name;
}

function updateCounts() {
  const prevCount = allSkins.filter((s) => s.category === 'previous').length;
  $('#count-all').textContent = String(allSkins.length);
  $('#count-previous').textContent = String(prevCount);
  $('#count-variant').textContent = String(allSkins.filter((s) => s.category === 'variant').length);
  $('#count-custom').textContent = String(allSkins.filter((s) => s.category === 'custom').length);
  const prevBtn = $('#filter-previous');
  if (prevBtn) prevBtn.hidden = prevCount === 0;
  if (prevCount === 0 && currentFilter === 'previous') {
    currentFilter = 'all';
    for (const b of $$('.filter-btn')) b.classList.toggle('is-active', b.dataset.filter === 'all');
  }
}

function createSkinCard(skin) {
  const isSelected = skin.id === activeSkinId;
  const card = document.createElement('article');
  card.className = isSelected ? 'skin-card is-selected' : 'skin-card';
  if (skin.accent && /^#[0-9a-f]{6}$/i.test(skin.accent)) {
    card.style.setProperty('--card-accent', skin.accent);
  }

  const visual = document.createElement('div');
  visual.className = 'skin-card__visual';

  const badge = document.createElement('span');
  badge.className = `pill skin-card__badge ${
    skin.category === 'current' ? 'pill--success'
      : skin.category === 'previous' ? 'pill--bronze'
        : skin.category === 'custom' ? 'pill--sky'
          : 'pill--gold'
  }`;
  if (skin.accent && /^#[0-9a-f]{6}$/i.test(skin.accent)) {
    const dot = document.createElement('span');
    dot.className = 'skin-card__swatch';
    dot.style.background = skin.accent;
    dot.setAttribute('aria-hidden', 'true');
    badge.append(dot);
  }
  badge.append(document.createTextNode(skin.badge || skin.category.toUpperCase()));
  visual.append(badge);

  const sprite = document.createElement('img');
  sprite.className = 'skin-card__sprite';
  sprite.src = skin.previewUrl || skin.spriteUrl;
  sprite.alt = skin.name;
  sprite.style.filter = previewFilterFor(skin);
  visual.append(sprite);

  if (skin.portraitUrl) {
    const face = document.createElement('img');
    face.className = 'skin-card__face';
    face.src = skin.portraitUrl;
    face.alt = '';
    visual.append(face);
  }

  const angles = skinAngles(skin);
  if (angles.left || angles.right) {
    const bar = document.createElement('div');
    bar.className = 'skin-card__angles';
    const defs = [
      ['left', 'Sol', angles.left],
      ['front', 'Ön', angles.front],
      ['right', 'Sağ', angles.right],
    ];
    for (const [key, label, url] of defs) {
      if (!url) continue;
      const abtn = document.createElement('button');
      abtn.type = 'button';
      abtn.className = key === 'front' ? 'skin-card__angle-btn is-active' : 'skin-card__angle-btn';
      abtn.textContent = label;
      abtn.title = `${label} açıyı önizle`;
      abtn.addEventListener('click', (e) => {
        e.stopPropagation();
        sprite.src = url;
        for (const b of bar.querySelectorAll('.skin-card__angle-btn')) {
          b.classList.toggle('is-active', b === abtn);
        }
      });
      bar.append(abtn);
    }
    visual.append(bar);
  }

  card.append(visual);

  const body = document.createElement('div');
  body.className = 'skin-card__body';

  const title = document.createElement('h4');
  title.className = 'skin-card__name';
  title.textContent = skin.name;

  const desc = document.createElement('p');
  desc.className = 'skin-card__desc';
  desc.textContent = skin.description || '';

  const meta = document.createElement('div');
  meta.className = 'skin-card__meta';
  const leftMeta = document.createElement('span');
  leftMeta.textContent = `RIG: ${String(skin.rigMode || 'rigged').toUpperCase()}`;
  const rightMeta = document.createElement('span');
  rightMeta.textContent = skin.commit && skin.commit !== 'theme' && skin.commit !== 'custom'
    ? `git:${skin.commit}`
    : (skin.author || '');
  meta.append(leftMeta, rightMeta);

  const actions = document.createElement('div');
  actions.className = 'skin-card__actions';

  const selectBtn = document.createElement('button');
  selectBtn.type = 'button';
  selectBtn.className = isSelected ? 'btn btn--success btn--small' : 'btn btn--primary btn--small';
  selectBtn.textContent = isSelected ? 'Aktif' : 'Uygula';
  selectBtn.disabled = isSelected;
  selectBtn.addEventListener('click', () => selectSkin(skin.id));
  actions.append(selectBtn);

  if (!skin.builtin) {
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn btn--small';
    editBtn.textContent = 'Düzenle';
    editBtn.title = 'Görselleri, rig ve ayarları düzenle';
    editBtn.addEventListener('click', () => startEditSkin(skin));
    actions.append(editBtn);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn--danger btn--small';
    delBtn.textContent = 'Sil';
    delBtn.title = 'Bu özel karakteri sil';
    delBtn.addEventListener('click', () => deleteSkin(skin));
    actions.append(delBtn);
  }

  body.append(title, desc, meta, actions);
  card.append(body);
  return card;
}

function renderSections() {
  const container = $('#skins-sections');
  container.replaceChildren();

  const sections = [
    {
      key: 'current',
      title: 'Varsayılan Karakter',
      sub: 'Miyori v1.0 tam rig sürümü',
      items: allSkins.filter((s) => s.category === 'current'),
    },
    {
      key: 'custom',
      title: 'Özel Karakterlerim',
      sub: 'Senin oluşturduğun karakter paketleri',
      items: allSkins.filter((s) => s.category === 'custom'),
    },
    {
      key: 'variant',
      title: 'Miyori Renk & Tema Skinleri',
      sub: 'Farklı saç, göz ve kıyafet renk paletleri',
      items: allSkins.filter((s) => s.category === 'variant'),
    },
    {
      key: 'previous',
      title: 'Arşiv Skinler',
      sub: 'Önceki sürümler',
      items: allSkins.filter((s) => s.category === 'previous'),
    },
  ];

  for (const sec of sections) {
    if (currentFilter !== 'all' && currentFilter !== sec.key) continue;
    if (sec.items.length === 0 && sec.key !== 'custom') continue;

    const wrap = document.createElement('section');
    wrap.className = 'skin-section';

    const head = document.createElement('div');
    head.className = 'skin-section__head';
    const h3 = document.createElement('h3');
    h3.className = 'skin-section__title';
    h3.textContent = `${sec.title} (${sec.items.length})`;
    const sub = document.createElement('span');
    sub.className = 'skin-section__sub';
    sub.textContent = sec.sub;
    head.append(h3, sub);
    wrap.append(head);

    if (sec.items.length === 0 && sec.key === 'custom') {
      const empty = document.createElement('div');
      empty.className = 'empty-custom';
      const p = document.createElement('p');
      p.textContent = 'Henüz özel bir karakter eklemedin. Şeffaf bir PNG sürükleyip bırakarak hemen oluşturabilirsin.';
      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'btn btn--primary btn--small';
      addBtn.textContent = '+ Yeni Karakter';
      addBtn.addEventListener('click', () => openNewCreator());
      empty.append(p, addBtn);
      wrap.append(empty);
    } else {
      const grid = document.createElement('div');
      grid.className = 'skin-grid';
      for (const skin of sec.items) grid.append(createSkinCard(skin));
      wrap.append(grid);
    }

    container.append(wrap);
  }
}

async function selectSkin(skinId) {
  await host.selectSkin(skinId);
  activeSkinId = skinId;
  renderActiveBanner();
  renderSections();
  const chosen = allSkins.find((s) => s.id === skinId);
  showToast(`Aktif karakter: ${chosen?.name || skinId}`);
}

async function deleteSkin(skin) {
  if (!window.confirm(`"${skin.name}" özel karakterini silmek istediğine emin misin?`)) return;
  const res = await host.deleteSkin(skin.id);
  if (!res?.ok) {
    showToast(`Silinemedi: ${res?.error || 'Bilinmeyen hata'}`);
    return;
  }
  if (editingSkinId === skin.id) resetCreatorForm();
  showToast(`Silindi: ${skin.name}`);
  await refresh();
}

async function refresh() {
  const [list, cfg, dir] = await Promise.all([
    host.listSkins(),
    host.getConfig(),
    host.skinsDir(),
  ]);
  allSkins = list || [];
  activeSkinId = cfg?.skin || 'miyori-default';
  if ($('#skins-dir-path')) $('#skins-dir-path').textContent = dir || '';
  updateCounts();
  renderActiveBanner();
  renderSections();
}

function setRigStatus(msg, isError = false, sticky = false) {
  const el = $('#rig-status');
  if (!el) return;
  clearTimeout(setRigStatus._t);
  if (!msg) {
    el.hidden = true;
    return;
  }
  el.textContent = msg;
  el.classList.toggle('is-error', isError);
  el.hidden = false;
  if (!sticky && !isError) {
    setRigStatus._t = setTimeout(() => { el.hidden = true; }, 4500);
  }
}

function loadImg(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function imageToResizedPngDataUrl(img, maxDim = 512) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  const scale = Math.min(1, maxDim / Math.max(iw, ih));
  const w = Math.max(16, Math.round(iw * scale));
  const h = Math.max(16, Math.round(ih * scale));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return c.toDataURL('image/png');
}

function activeRigAngle() {
  if (previewAngle === 'left' || previewAngle === 'right' || previewAngle === 'front') return previewAngle;
  return 'front';
}

function ensureAngleRig(angle) {
  if (!rigData[angle]) {
    if (angle === 'right' && rigData.left) rigData[angle] = mirrorAngleRig(rigData.left, 'right');
    else if (angle === 'left' && rigData.right) rigData[angle] = mirrorAngleRig(rigData.right, 'left');
    else rigData[angle] = defaultAngleRig(angle);
  }
  return rigData[angle];
}

function activeZoomTarget() {
  if (activeTestAnim !== 'stop') return $('#preview-webgl');
  const vp = $('#rig-viewport');
  return vp && !vp.hidden ? vp : null;
}

function applyZoomTransform() {
  previewZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, previewZoom));
  if (previewZoom <= 1.001) {
    previewZoom = 1;
    previewPanX = 0;
    previewPanY = 0;
  } else {
    const stage = $('#preview-stage');
    const target = activeZoomTarget();
    if (stage && target) {
      const baseW = target.offsetWidth || stage.clientWidth;
      const baseH = target.offsetHeight || stage.clientHeight;
      const maxX = Math.max(40, (baseW * previewZoom - stage.clientWidth * 0.35) * 0.5 + 40);
      const maxY = Math.max(40, (baseH * previewZoom - stage.clientHeight * 0.35) * 0.5 + 40);
      previewPanX = Math.max(-maxX, Math.min(maxX, previewPanX));
      previewPanY = Math.max(-maxY, Math.min(maxY, previewPanY));
    }
  }
  const tf = (previewZoom === 1 && previewPanX === 0 && previewPanY === 0)
    ? ''
    : `translate(${previewPanX.toFixed(1)}px, ${previewPanY.toFixed(1)}px) scale(${previewZoom.toFixed(3)})`;
  const vp = $('#rig-viewport');
  if (vp) vp.style.transform = tf;
  const webgl = $('#preview-webgl');
  if (webgl) {
    webgl.style.transform = previewWebglMirrored
      ? `${tf ? `${tf} ` : ''}scaleX(-1)`
      : tf;
  }
  const readout = $('#btn-zoom-reset');
  if (readout) readout.textContent = `${Math.round(previewZoom * 100)}%`;
}

function zoomAt(nextZoom, clientX = null, clientY = null) {
  if (previewAngle === 'all' && activeTestAnim === 'stop') {
    if (!previewSprites.front) return;
    setAngleTab('front');
  }
  const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom));
  const oldZoom = previewZoom;
  const target = activeZoomTarget();
  if (clientX !== null && clientY !== null && target && oldZoom > 0) {
    const rect = target.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const dx = clientX - cx;
      const dy = clientY - cy;
      const ratio = clamped / oldZoom;
      previewPanX += dx * (1 - ratio);
      previewPanY += dy * (1 - ratio);
    }
  }
  previewZoom = clamped;
  applyZoomTransform();
  if (canShowRigOverlay()) {
    renderRigOverlay();
  }
}

function resetZoom() {
  previewZoom = 1;
  previewPanX = 0;
  previewPanY = 0;
  applyZoomTransform();
  if (canShowRigOverlay()) {
    renderRigOverlay();
  }
}

const SIDE_ARM_KEYS = new Set(['shoulderL', 'elbowL', 'handL', 'shoulderR', 'elbowR', 'handR']);

function isSideAngle(angle = previewAngle) {
  return angle === 'left' || angle === 'right';
}

function bodySpriteKey(angle) {
  return angle === 'left' ? 'leftBody' : angle === 'right' ? 'rightBody' : '';
}

function activeStageLayer(angle = previewAngle) {
  if (angle === 'all' || angle === 'front') {
    return { directUrl: previewSprites.front || '', mirrorUrl: '', isBodyLayer: false };
  }
  if (sideWizardStep === 'body') {
    const key = bodySpriteKey(angle);
    const otherKey = angle === 'left' ? 'rightBody' : 'leftBody';
    const directUrl = previewSprites[key] || '';
    const mirrorUrl = !directUrl && previewSprites[otherKey] ? previewSprites[otherKey] : '';
    return { directUrl, mirrorUrl, isBodyLayer: true };
  }
  const other = angle === 'left' ? 'right' : 'left';
  const directUrl = previewSprites[angle] || '';
  const mirrorUrl = !directUrl && previewSprites[other] ? previewSprites[other] : '';
  return { directUrl, mirrorUrl, isBodyLayer: false };
}

function canShowRigOverlay() {
  if (editorStep !== 'rig' || previewAngle === 'all' || activeTestAnim !== 'stop') return false;
  const layer = activeStageLayer(previewAngle);
  if (!layer.directUrl && !layer.mirrorUrl) return false;
  const mode = $('#f-rig')?.value || 'custom';
  if (mode === 'rigged') return pinsEnabled;
  if (mode === 'custom') {
    const ar = rigData[activeRigAngle()];
    return Boolean(ar?.mouthEnabled || ar?.eyesEnabled);
  }
  return false;
}

function activeJointDefs(angle = activeRigAngle()) {
  const mode = $('#f-rig')?.value || 'custom';
  const ar = rigData[angle];
  const mouthOn = Boolean(ar?.mouthEnabled);
  const eyesOn = Boolean(ar?.eyesEnabled);
  if (mode !== 'rigged') {
    const out = [];
    if (eyesOn) {
      if (angle === 'left') out.push({ ...EYE_L_JOINT_DEF, label: EYE_L_JOINT_DEF.sideLabel });
      else if (angle === 'right') out.push({ ...EYE_R_JOINT_DEF, label: EYE_R_JOINT_DEF.sideLabel });
      else out.push({ ...EYE_L_JOINT_DEF }, { ...EYE_R_JOINT_DEF });
    }
    if (mouthOn) out.push({ ...MOUTH_JOINT_DEF });
    return out;
  }
  const defs = jointsForAngle(angle, { includeMouth: mouthOn, includeEyes: eyesOn });
  if (!isSideAngle(angle)) return defs;
  if (sideWizardStep === 'arms') return defs.filter((d) => SIDE_ARM_KEYS.has(d.key));
  if (sideWizardStep === 'body') return defs.filter((d) => !SIDE_ARM_KEYS.has(d.key));
  return defs;
}

function sampleEyelidColorFromSprite(angle = activeRigAngle()) {
  const candidates = [$('#preview-sprite'), $(`#preview-trio-${angle}`)];
  const img = candidates.find((el) => el && el.src && el.complete && el.naturalWidth > 0);
  const rig = rigData[angle];
  if (!img || !rig) return null;
  const eyePt = angle === 'right' ? (rig.eyeR || rig.eyeL) : (rig.eyeL || rig.eyeR);
  if (!eyePt) return null;
  try {
    const w = Math.min(256, img.naturalWidth);
    const h = Math.min(256, img.naturalHeight);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);
    // Sample cheek skin directly below the eye opening (avoids bangs above eye)
    const sampleY = Math.min(h - 2, Math.max(1, Math.round((eyePt.y + (rig.eyeHeight || 0.022) * 0.95) * h)));
    const sampleX = Math.min(w - 2, Math.max(1, Math.round(eyePt.x * w)));
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let count = 0;
    for (let dy = -1; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const px = Math.min(w - 1, Math.max(0, sampleX + dx));
        const py = Math.min(h - 1, Math.max(0, sampleY + dy));
        const idx = (py * w + px) * 4;
        const a = data[idx + 3];
        if (a < 200) continue;
        rSum += data[idx];
        gSum += data[idx + 1];
        bSum += data[idx + 2];
        count++;
      }
    }
    if (!count) return null;
    const hex = '#' + [rSum, gSum, bSum]
      .map((s) => Math.max(0, Math.min(255, Math.round(s / count))).toString(16).padStart(2, '0'))
      .join('');
    return normalizeEyelidColor(hex, DEFAULT_EYELID_COLOR);
  } catch {
    return null;
  }
}

function syncEyeRigUI() {
  const card = $('#eye-rig-card');
  if (!card) return;
  const mode = $('#f-rig')?.value || 'custom';
  const supported = mode === 'custom' || mode === 'rigged';
  card.hidden = !supported;
  if (!supported) return;

  const angle = activeRigAngle();
  const angleLabel = angle === 'left' ? 'Sol' : angle === 'right' ? 'Sağ' : 'Ön';
  const angleBadge = $('#eye-rig-angle-badge');
  if (angleBadge) angleBadge.textContent = angleLabel;

  const rig = rigData[angle];
  const enabled = Boolean(rig?.eyesEnabled);
  card.classList.toggle('is-enabled', enabled);

  const checkbox = $('#f-eyes-enabled');
  if (checkbox) checkbox.checked = enabled;

  const controls = $('#eye-rig-controls');
  if (controls) controls.hidden = !enabled;

  const hint = $('#eye-rig-hint');
  if (hint) {
    hint.textContent = enabled
      ? (angle === 'front'
        ? `${angleLabel} açıda mavi göz pinlerini göz bebeklerinin ortasına sürükle. Testte imleci gezdirerek bakış takibini gör.`
        : `${angleLabel} açıda mavi göz pinini görünen gözün ortasına sürükle. İstersen ok tuşlarıyla ince ayar yap.`)
      : 'Kapalı. İstersen açıp göz pinlerini yerleştirerek doğal göz kırpma ve imleç takibi ekleyebilirsin.';
  }

  const ew = rig?.eyeWidth ?? (angle === 'front' ? 0.064 : 0.048);
  const eh = rig?.eyeHeight ?? (angle === 'front' ? 0.024 : 0.022);
  const ec = normalizeEyelidColor(rig?.eyelidColor, DEFAULT_EYELID_COLOR);

  const wInput = $('#f-eye-width');
  const hInput = $('#f-eye-height');
  const cInput = $('#f-eyelid-color');
  if (wInput) wInput.value = ew.toFixed(3);
  if ($('#v-eye-width')) $('#v-eye-width').textContent = ew.toFixed(3);
  if (hInput) hInput.value = eh.toFixed(3);
  if ($('#v-eye-height')) $('#v-eye-height').textContent = eh.toFixed(3);
  if (cInput) cInput.value = ec;

  for (const sw of $$('.swatch[data-eyelid-color]')) {
    sw.classList.toggle('is-active', (sw.dataset.eyelidColor || '').toLowerCase() === ec.toLowerCase());
  }

  const testBtn = $('#btn-eye-test');
  if (testBtn) {
    const blinking = activeTestAnim === 'blink';
    testBtn.textContent = blinking ? 'Testi Durdur' : 'Gözleri Test Et';
    testBtn.classList.toggle('is-toggled', blinking);
    testBtn.disabled = !previewSprites.front && !previewSprites.left && !previewSprites.right;
  }
}

function syncMouthRigUI() {
  const card = $('#mouth-rig-card');
  if (!card) return;
  const mode = $('#f-rig')?.value || 'custom';
  const supported = mode === 'custom' || mode === 'rigged';
  card.hidden = !supported;
  if (!supported) return;

  const angle = activeRigAngle();
  const angleLabel = angle === 'left' ? 'Sol' : angle === 'right' ? 'Sağ' : 'Ön';
  const angleBadge = $('#mouth-rig-angle-badge');
  if (angleBadge) angleBadge.textContent = angleLabel;

  const rig = rigData[angle];
  const enabled = Boolean(rig?.mouthEnabled);
  card.classList.toggle('is-enabled', enabled);

  const checkbox = $('#f-mouth-enabled');
  if (checkbox) checkbox.checked = enabled;

  const controls = $('#mouth-rig-controls');
  if (controls) controls.hidden = !enabled;

  const hint = $('#mouth-rig-hint');
  if (hint) {
    hint.textContent = enabled
      ? `${angleLabel} açıda pembe ağız pinini dudağın ortasına sürükle. İstersen ok tuşlarıyla ince ayar yap.`
      : 'Kapalı. İstersen açıp ağız pinini yerleştirerek konuşma animasyonu ekleyebilirsin.';
  }

  const mw = rig?.mouthWidth ?? (angle === 'front' ? 0.070 : 0.050);
  const mh = rig?.mouthHeight ?? 0.032;
  const mc = normalizeMouthColor(rig?.mouthColor, DEFAULT_MOUTH_COLOR);

  const wInput = $('#f-mouth-width');
  const hInput = $('#f-mouth-height');
  const cInput = $('#f-mouth-color');
  if (wInput) wInput.value = mw.toFixed(3);
  if ($('#v-mouth-width')) $('#v-mouth-width').textContent = mw.toFixed(3);
  if (hInput) hInput.value = mh.toFixed(3);
  if ($('#v-mouth-height')) $('#v-mouth-height').textContent = mh.toFixed(3);
  if (cInput) cInput.value = mc;

  for (const sw of $$('.swatch[data-mouth-color]')) {
    sw.classList.toggle('is-active', (sw.dataset.mouthColor || '').toLowerCase() === mc.toLowerCase());
  }

  const testBtn = $('#btn-mouth-test');
  if (testBtn) {
    const talking = activeTestAnim === 'talk';
    testBtn.textContent = talking ? 'Testi Durdur' : 'Konuşmayı Test Et';
    testBtn.classList.toggle('is-toggled', talking);
    testBtn.disabled = !previewSprites.front && !previewSprites.left && !previewSprites.right;
  }
}

function syncRigModeUI(mode) {
  const sel = $('#f-rig');
  if (sel && sel.value !== mode) sel.value = mode;
  for (const card of $$('.mode-card')) {
    card.classList.toggle('is-active', card.dataset.rigMode === mode);
  }
  const badge = $('#rig-mode-badge');
  if (badge) {
    badge.textContent = mode === 'rigged'
      ? 'İskelet Rig'
      : mode === 'custom'
        ? 'Esnek Salınım'
        : mode === 'classic'
          ? 'Klasik Kesim'
          : 'Eski Tam Rig';
  }
  const panel = $('#rig-controls-panel');
  if (panel) panel.hidden = mode !== 'rigged';
  const legacy = $('#legacy-rig-details');
  if (legacy && (mode === 'classic' || mode === 'capri')) legacy.open = true;
  syncEyeRigUI();
  syncMouthRigUI();
}

async function setRigMode(mode, { autoDetect = false } = {}) {
  syncRigModeUI(mode);
  if (mode === 'rigged') {
    if (previewSprites.front) {
      if (previewAngle === 'all') setAngleTab('front');
      if (autoDetect && !rigData.front) {
        const img = await loadImg(previewSprites.front).catch(() => null);
        if (img) {
          rigData.front = detectRigFromImage(img, 'front');
          setRigStatus('Silüetten başlangıç eklemleri otomatik yerleştirildi.');
        }
      }
      pinsEnabled = true;
    }
  } else {
    pinsEnabled = false;
  }
  updateCreatorPreview();
}

function updateSideWizardUI() {
  const wizard = $('#side-layer-wizard');
  if (!wizard) return;
  const show = isSideAngle(previewAngle) && $('#f-rig').value === 'rigged';
  wizard.hidden = !show;
  if (!show) return;

  const angle = previewAngle;
  const bKey = bodySpriteKey(angle);
  const sideLabel = angle === 'left' ? 'Sol' : 'Sağ';
  const hasArms = Boolean(previewSprites[angle] || previewSprites[angle === 'left' ? 'right' : 'left']);
  const hasBody = Boolean(previewSprites[bKey]);

  for (const btn of $$('.side-step-btn')) {
    const s = btn.dataset.step;
    btn.classList.toggle('is-active', s === sideWizardStep);
    btn.classList.toggle('is-done', (s === 'arms' && hasArms) || (s === 'body' && hasBody) || (s === 'merge' && hasArms && hasBody));
  }

  const descEl = $('#side-wizard-desc');
  const pickBtn = $('#btn-pick-side-layer');
  const clearBodyBtn = $('#btn-clear-side-body');
  const nextBtn = $('#btn-side-next');

  if (sideWizardStep === 'arms') {
    descEl.textContent = `${sideLabel} kol görselini seçip omuz, dirsek ve el pinlerini yerleştir.`;
    pickBtn.hidden = false;
    pickBtn.textContent = previewSprites[angle] ? `${sideLabel} Görseli Değiştir` : `${sideLabel} Görseli Seç`;
    clearBodyBtn.hidden = true;
    nextBtn.textContent = '2. Kolsuz Gövde →';
  } else if (sideWizardStep === 'body') {
    descEl.textContent = hasBody
      ? 'Kolsuz gövde yüklü. Kafa, boyun, kalça, diz ve ayak bileğini ayarla.'
      : 'Kolların altındaki göğüs/omuz için opsiyonel kolsuz yan görsel ekleyebilirsin.';
    pickBtn.hidden = false;
    pickBtn.textContent = hasBody ? 'Kolsuz Görseli Değiştir' : 'Kolsuz Görsel Seç';
    clearBodyBtn.hidden = !hasBody;
    nextBtn.textContent = '3. Birleştir →';
  } else {
    descEl.textContent = hasBody
      ? 'Kolsuz gövde ve kollar birleştirildi. Yukarıdan animasyonlarla test edebilirsin.'
      : 'Önizleme aktif. Daha temiz omuz geçişi için 2. adıma kolsuz gövde ekleyebilirsin.';
    pickBtn.hidden = true;
    clearBodyBtn.hidden = true;
    nextBtn.textContent = '← 1. Kollar';
  }
}

function setSideWizardStep(step) {
  sideWizardStep = step;
  if (step === 'arms' || step === 'body') {
    stopRigTest();
    pinsEnabled = true;
    selectedJointKey = step === 'arms'
      ? (previewAngle === 'right' ? 'shoulderR' : 'shoulderL')
      : 'neck';
    updateCreatorPreview();
  } else if (step === 'merge') {
    if ($('#f-rig').value === 'custom') syncRigModeUI('rigged');
    updateCreatorPreview();
    startRigTest(activeTestAnim !== 'stop' ? activeTestAnim : 'stand');
  }
}

function setAngleTab(angle) {
  previewAngle = angle;
  for (const b of $$('.angle-tab')) b.classList.toggle('is-active', b.dataset.angle === angle);
  if (!isSideAngle(angle)) sideWizardStep = 'arms';
  previewZoom = 1;
  previewPanX = 0;
  previewPanY = 0;
  updateCreatorPreview();
  applyZoomTransform();
}

const SIDE_PAIR_MAP = {
  eyeL: 'eyeR', eyeR: 'eyeL',
  shoulderL: 'shoulderR', shoulderR: 'shoulderL',
  elbowL: 'elbowR', elbowR: 'elbowL',
  handL: 'handR', handR: 'handL',
  kneeL: 'kneeR', kneeR: 'kneeL',
  ankleL: 'ankleR', ankleR: 'ankleL',
};

function syncSelectedJointForAngle(angle) {
  const defs = activeJointDefs(angle);
  if (defs.some((d) => d.key === selectedJointKey)) return defs;
  const swapped = SIDE_PAIR_MAP[selectedJointKey];
  if (swapped && defs.some((d) => d.key === swapped)) {
    selectedJointKey = swapped;
  } else {
    selectedJointKey = defs[0]?.key || 'neck';
  }
  return defs;
}

function buildPinChips(angle = activeRigAngle()) {
  const wrap = $('#rig-joint-chips');
  if (!wrap) return;
  const defs = syncSelectedJointForAngle(angle);
  wrap.replaceChildren();
  for (const def of defs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = def.key === selectedJointKey ? 'rig-chip is-active' : 'rig-chip';
    btn.dataset.joint = def.key;
    const dot = document.createElement('span');
    dot.className = 'rig-chip__dot';
    dot.style.background = def.color;
    btn.append(dot, document.createTextNode(def.label));
    btn.addEventListener('click', () => {
      selectedJointKey = def.key;
      for (const c of wrap.querySelectorAll('.rig-chip')) {
        c.classList.toggle('is-active', c.dataset.joint === def.key);
      }
      renderRigOverlay();
    });
    wrap.append(btn);
  }
}

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

function renderRigOverlay() {
  const svg = $('#rig-overlay');
  const pinBar = $('#rig-pin-bar');
  const toggleBtn = $('#btn-toggle-pins');
  if (!svg) return;

  const isRigged = $('#f-rig').value === 'rigged';
  const canShowPins = canShowRigOverlay();
  svg.toggleAttribute('hidden', !canShowPins);
  if (pinBar) pinBar.hidden = !(canShowPins && isRigged);
  toggleBtn?.classList.toggle('is-toggled', canShowPins && isRigged);

  const isSideArmOnly = isSideAngle(previewAngle) && sideWizardStep === 'arms';
  const isSideBodyOnly = isSideAngle(previewAngle) && sideWizardStep === 'body';

  const mirrorBtn = $('#btn-mirror-rig');
  if (mirrorBtn) {
    const showMirror = isRigged && isSideAngle(previewAngle);
    mirrorBtn.hidden = !showMirror;
    if (showMirror) {
      mirrorBtn.textContent = previewAngle === 'left' ? 'Sağdan Aynala' : 'Soldan Aynala';
    }
  }
  const tposeWrap = $('#rig-tpose-wrap');
  const tposeBtn = $('#btn-rig-tpose');
  if (tposeWrap) tposeWrap.hidden = isSideBodyOnly;

  const angle = activeRigAngle();
  tposeBtn?.classList.toggle('is-toggled', Boolean(rigData[angle]?.tPose));
  syncEyeRigUI();
  syncMouthRigUI();

  if (!canShowPins) return;

  const rig = ensureAngleRig(angle);
  const tposeCheck = $('#f-tpose');
  if (tposeCheck) tposeCheck.checked = Boolean(rig.tPose);
  tposeBtn?.classList.toggle('is-toggled', Boolean(rig.tPose));
  if (isRigged) buildPinChips(angle);
  else syncSelectedJointForAngle(angle);
  const defs = activeJointDefs(angle);
  const shR = rig.shoulderRadius ?? rig.armRadius ?? 0.10;
  const elR = rig.elbowRadius ?? rig.armRadius ?? 0.09;
  const haR = rig.handRadius ?? rig.armRadius ?? 0.08;
  $('#f-shoulder-radius').value = String(shR.toFixed(3));
  $('#v-shoulder-radius').textContent = shR.toFixed(3);
  $('#f-elbow-radius').value = String(elR.toFixed(3));
  $('#v-elbow-radius').textContent = elR.toFixed(3);
  $('#f-hand-radius').value = String(haR.toFixed(3));
  $('#v-hand-radius').textContent = haR.toFixed(3);

  const img = $('#preview-sprite');
  const nw = img?.naturalWidth || 240;
  const nh = img?.naturalHeight || 420;
  const vw = +(100 * (nw / Math.max(1, nh))).toFixed(3);
  const vh = 100;
  svg.setAttribute('viewBox', `0 0 ${vw} ${vh}`);

  svg.replaceChildren();
  const PX = (v) => (v * vw).toFixed(2);
  const PY = (v) => (v * vh).toFixed(2);
  const zScale = 1 / Math.max(1, previewZoom);
  const showLeft = angle === 'front' || angle === 'left';
  const showRight = angle === 'front' || angle === 'right';

  const addTaperedSeg = (grp, a, b, rA, rB) => {
    const ax = a.x * vw;
    const ay = a.y * vh;
    const bx = b.x * vw;
    const by = b.y * vh;
    const ra = rA * vw;
    const rb = rB * vw;
    grp.append(svgEl('circle', { cx: ax.toFixed(2), cy: ay.toFixed(2), r: ra.toFixed(2) }));
    grp.append(svgEl('circle', { cx: bx.toFixed(2), cy: by.toFixed(2), r: rb.toFixed(2) }));
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy);
    if (len > 0.01) {
      const nx = -dy / len;
      const ny = dx / len;
      const pts = [
        `${(ax + nx * ra).toFixed(2)},${(ay + ny * ra).toFixed(2)}`,
        `${(bx + nx * rb).toFixed(2)},${(by + ny * rb).toFixed(2)}`,
        `${(bx - nx * rb).toFixed(2)},${(by - ny * rb).toFixed(2)}`,
        `${(ax - nx * ra).toFixed(2)},${(ay - ny * ra).toFixed(2)}`,
      ].join(' ');
      grp.append(svgEl('polygon', { points: pts }));
    }
  };
  const armGuide = (sh, el, ha, color) => {
    const grp = svgEl('g', { fill: color, opacity: 0.16, 'pointer-events': 'none' });
    addTaperedSeg(grp, sh, el, shR, elR);
    addTaperedSeg(grp, el, ha, elR, haR);
    svg.append(grp);
  };

  const bone = (a, b, color, width = 1.05) => svg.append(svgEl('line', {
    x1: PX(a.x), y1: PY(a.y), x2: PX(b.x), y2: PY(b.y),
    stroke: color, 'stroke-width': (width * zScale).toFixed(2), 'stroke-linecap': 'round', opacity: 0.85,
    'pointer-events': 'none',
  }));

  if (isRigged) {
    const showArmGuides = !isSideBodyOnly;
    const showBodyGuides = !isSideArmOnly;
    if (showArmGuides && showLeft) armGuide(rig.shoulderL, rig.elbowL, rig.handL, '#ff5c7c');
    if (showArmGuides && showRight) armGuide(rig.shoulderR, rig.elbowR, rig.handR, '#f0b94a');

    if (showBodyGuides) {
      svg.append(svgEl('line', {
        x1: (0.08 * vw).toFixed(2), y1: PY(rig.hipY), x2: (0.92 * vw).toFixed(2), y2: PY(rig.hipY),
        stroke: '#caa8ff', 'stroke-width': (0.85 * zScale).toFixed(2), 'stroke-dasharray': `${(2.5 * zScale).toFixed(2)} ${(2 * zScale).toFixed(2)}`, opacity: 0.85,
        'pointer-events': 'none',
      }));
    }
    if (angle === 'front') {
      svg.append(svgEl('line', {
        x1: PX(rig.legSplitX), y1: PY(rig.hipY), x2: PX(rig.legSplitX), y2: (0.96 * vh).toFixed(2),
        stroke: '#9d75ff', 'stroke-width': (0.85 * zScale).toFixed(2), 'stroke-dasharray': `${(2 * zScale).toFixed(2)} ${(2 * zScale).toFixed(2)}`, opacity: 0.8,
        'pointer-events': 'none',
      }));
    }

    if (showBodyGuides) bone(rig.face, rig.neck, '#62d68d');
    if (angle === 'front') {
      bone(rig.neck, { x: (rig.shoulderL.x + rig.shoulderR.x) * 0.5, y: (rig.shoulderL.y + rig.shoulderR.y) * 0.5 }, '#8bc2ff');
      bone(rig.shoulderL, rig.shoulderR, '#f0b94a');
    } else if (angle === 'left') {
      bone(rig.neck, rig.shoulderL, '#8bc2ff');
    } else {
      bone(rig.neck, rig.shoulderR, '#8bc2ff');
    }
    if (showLeft) {
      if (showArmGuides) {
        bone(rig.shoulderL, rig.elbowL, '#ff5c7c', 1.3);
        bone(rig.elbowL, rig.handL, '#ff8ca3', 1.2);
      }
      if (showBodyGuides) {
        bone({ x: rig.kneeL.x, y: rig.hipY }, rig.kneeL, '#38bdf8', 1.2);
        bone(rig.kneeL, rig.ankleL, '#7dd3fc', 1.15);
      }
    }
    if (showRight) {
      if (showArmGuides) {
        bone(rig.shoulderR, rig.elbowR, '#f0b94a', 1.3);
        bone(rig.elbowR, rig.handR, '#ffe08a', 1.2);
      }
      if (showBodyGuides) {
        bone({ x: rig.kneeR.x, y: rig.hipY }, rig.kneeR, '#fb923c', 1.2);
        bone(rig.kneeR, rig.ankleR, '#fdba74', 1.15);
      }
    }
  }

  // Optional eye rig zone ellipses & closed-lid preview arcs
  if (rig.eyesEnabled) {
    const eyeKeys = defs.filter((d) => d.key === 'eyeL' || d.key === 'eyeR');
    const erx = (rig.eyeWidth * 0.5) * vw;
    const ery = (rig.eyeHeight * 0.5) * vh;
    const lidHex = normalizeEyelidColor(rig.eyelidColor, DEFAULT_EYELID_COLOR);
    for (const def of eyeKeys) {
      const pt = rig[def.key];
      if (!pt) continue;
      const ecx = pt.x * vw;
      const ecy = pt.y * vh;
      svg.append(svgEl('ellipse', {
        cx: ecx.toFixed(2),
        cy: ecy.toFixed(2),
        rx: Math.max(0.7, erx).toFixed(2),
        ry: Math.max(0.5, ery).toFixed(2),
        fill: lidHex,
        'fill-opacity': '0.32',
        stroke: def.color,
        'stroke-width': (0.62 * zScale).toFixed(2),
        'stroke-dasharray': `${(1.3 * zScale).toFixed(2)} ${(1.0 * zScale).toFixed(2)}`,
        'pointer-events': 'none',
      }));
      // Subtle curved closed-eyelash preview line inside the eye zone
      const lx0 = (ecx - erx * 0.92).toFixed(2);
      const lx1 = (ecx + erx * 0.92).toFixed(2);
      const lyEdge = (ecy + ery * 0.28).toFixed(2);
      const lyCtrl = (ecy + ery * 0.62).toFixed(2);
      svg.append(svgEl('path', {
        d: `M ${lx0} ${lyEdge} Q ${ecx.toFixed(2)} ${lyCtrl} ${lx1} ${lyEdge}`,
        fill: 'none',
        stroke: '#7dd3fc',
        'stroke-width': (0.55 * zScale).toFixed(2),
        opacity: '0.88',
        'pointer-events': 'none',
      }));
    }
  }

  // Optional mouth rig zone ellipse preview
  if (rig.mouthEnabled && rig.mouth && defs.some((d) => d.key === 'mouth')) {
    const mcx = rig.mouth.x * vw;
    const mcy = rig.mouth.y * vh;
    const mrx = (rig.mouthWidth * 0.5) * vw;
    const mry = (rig.mouthHeight * 0.5) * vh;
    const mouthCy = mcy + mry * 0.44;
    svg.append(svgEl('ellipse', {
      cx: mcx.toFixed(2),
      cy: mouthCy.toFixed(2),
      rx: Math.max(0.6, mrx).toFixed(2),
      ry: Math.max(0.4, mry * 0.72).toFixed(2),
      fill: normalizeMouthColor(rig.mouthColor, DEFAULT_MOUTH_COLOR),
      'fill-opacity': '0.38',
      stroke: '#ff6b9d',
      'stroke-width': (0.65 * zScale).toFixed(2),
      'stroke-dasharray': `${(1.4 * zScale).toFixed(2)} ${(1.1 * zScale).toFixed(2)}`,
      'pointer-events': 'none',
    }));
    // Horizontal lip anchor line at mouth center
    svg.append(svgEl('line', {
      x1: (mcx - mrx).toFixed(2),
      y1: mcy.toFixed(2),
      x2: (mcx + mrx).toFixed(2),
      y2: mcy.toFixed(2),
      stroke: '#ff8fb4',
      'stroke-width': (0.55 * zScale).toFixed(2),
      opacity: '0.88',
      'pointer-events': 'none',
    }));
  }

  for (const def of defs) {
    const cx = def.type === 'lineY' ? 0.88 * vw : def.type === 'lineX' ? rig.legSplitX * vw : rig[def.key].x * vw;
    const cy = def.type === 'lineY' ? rig.hipY * vh : def.type === 'lineX' ? Math.min(0.93 * vh, rig.hipY * vh + 10) : rig[def.key].y * vh;
    const isSel = def.key === selectedJointKey;
    const grp = svgEl('g', {
      'data-joint': def.key,
      style: 'cursor: grab;',
    });
    grp.append(svgEl('circle', {
      cx: cx.toFixed(2),
      cy: cy.toFixed(2),
      r: (5.2 * zScale).toFixed(2),
      fill: 'transparent',
      'pointer-events': 'all',
      'data-joint': def.key,
    }));
    if (isSel) {
      grp.append(svgEl('circle', {
        cx: cx.toFixed(2),
        cy: cy.toFixed(2),
        r: (3.6 * zScale).toFixed(2),
        fill: 'none',
        stroke: '#ffffff',
        'stroke-width': (0.55 * zScale).toFixed(2),
        opacity: 0.92,
        'pointer-events': 'none',
      }));
    }
    grp.append(svgEl('circle', {
      cx: cx.toFixed(2),
      cy: cy.toFixed(2),
      r: ((isSel ? 2.4 : 1.85) * zScale).toFixed(2),
      fill: def.color,
      stroke: '#121015',
      'stroke-width': (0.7 * zScale).toFixed(2),
      'pointer-events': 'none',
    }));
    const title = svgEl('title');
    title.textContent = def.label;
    grp.append(title);
    svg.append(grp);
  }
}

function applyJointCoord(angle, key, nx, ny) {
  const rig = ensureAngleRig(angle);
  const cx = Math.max(0.02, Math.min(0.98, nx));
  const cy = Math.max(0.02, Math.min(0.98, ny));
  if (key === 'hipY') rig.hipY = Math.max(0.32, Math.min(0.82, cy));
  else if (key === 'legSplitX') rig.legSplitX = cx;
  else if (rig[key] && typeof rig[key] === 'object') {
    rig[key].x = cx;
    rig[key].y = cy;
  }
  rig.profile = angle === 'front' ? 'front' : 'side';
  const isFaceOptional = key === 'mouth' || key === 'eyeL' || key === 'eyeR';
  if (!isFaceOptional && (angle === 'left' || angle === 'right')) {
    const shPt = angle === 'left' ? rig.shoulderL : rig.shoulderR;
    const haPt = angle === 'left' ? rig.handL : rig.handR;
    const dx = angle === 'left' ? (shPt.x - haPt.x) : (haPt.x - shPt.x);
    const dy = haPt.y - shPt.y;
    if (Math.hypot(dx, dy) > 0.12 && Math.atan2(dy, dx) < 0.48) rig.tPose = true;
  }
  if (!isFaceOptional && $('#f-rig').value === 'custom') syncRigModeUI('rigged');
  renderRigOverlay();
}

function nudgeSelectedJoint(dx, dy) {
  const angle = activeRigAngle();
  const rig = ensureAngleRig(angle);
  const key = selectedJointKey;
  if (key === 'hipY') {
    applyJointCoord(angle, key, 0.5, rig.hipY + dy);
  } else if (key === 'legSplitX') {
    applyJointCoord(angle, key, rig.legSplitX + dx, rig.hipY);
  } else if (rig[key] && typeof rig[key] === 'object') {
    applyJointCoord(angle, key, rig[key].x + dx, rig[key].y + dy);
  }
}

function stopRigTest() {
  activeTestAnim = 'stop';
  previewWebglMirrored = false;
  cancelAnimationFrame(previewRaf);
  previewRaf = 0;
  for (const b of $$('.rig-test-btn')) b.classList.toggle('is-active', b.dataset.anim === 'stop');
  const wrap = $('#preview-webgl-wrap');
  if (wrap) {
    wrap.hidden = true;
    wrap.style.transform = '';
  }
  previewPointerLook = null;
  syncEyeRigUI();
  syncMouthRigUI();
}

function currentShaderForPreview() {
  const hex = $('#f-rim').value || DEFAULT_RIM_HEX;
  const clean = hex.replace('#', '');
  const rim = clean.length === 6
    ? [parseInt(clean.slice(0, 2), 16) / 255, parseInt(clean.slice(2, 4), 16) / 255, parseInt(clean.slice(4, 6), 16) / 255]
    : [0.94, 0.73, 0.29];
  return {
    hueShift: Number($('#f-hue').value) || 0,
    sparkle: Number($('#f-sparkle').value) || 0,
    grade: Number($('#f-grade').value) || 0,
    rim,
  };
}

function serializeRigPayload() {
  if (!rigData.front && !rigData.left && !rigData.right) return null;
  const out = normalizeRig(rigData);
  if (out.left && !out.right && previewSprites.right) {
    out.right = mirrorAngleRig(out.left, 'right');
  } else if (out.right && !out.left && previewSprites.left) {
    out.left = mirrorAngleRig(out.right, 'left');
  }
  return out;
}

async function startRigTest(anim) {
  if (anim === 'stop') {
    stopRigTest();
    updateCreatorPreview();
    return;
  }

  const targetAngle = previewAngle === 'all' ? 'front' : previewAngle;
  const isMirroredFallback = (targetAngle === 'right' && !previewSprites.right && Boolean(previewSprites.left))
    || (targetAngle === 'left' && !previewSprites.left && Boolean(previewSprites.right));
  const effectiveAngle = isMirroredFallback
    ? (targetAngle === 'right' ? 'left' : 'right')
    : targetAngle;
  const srcUrl = previewSprites[effectiveAngle] || previewSprites.front;
  if (!srcUrl) {
    setRigStatus('Önizleme için önce bir ön görsel seç.', true);
    return;
  }

  if (isSideAngle(targetAngle) && sideWizardStep !== 'merge') {
    sideWizardStep = 'merge';
    updateSideWizardUI();
  }

  activeTestAnim = anim;
  previewWebglMirrored = isMirroredFallback;
  for (const b of $$('.rig-test-btn')) b.classList.toggle('is-active', b.dataset.anim === anim);

  const img = await loadImg(srcUrl).catch(() => null);
  if (!img) return;
  const bodyKey = bodySpriteKey(effectiveAngle);
  const bodyUrl = bodyKey ? previewSprites[bodyKey] : '';
  const bodyImg = bodyUrl ? await loadImg(bodyUrl).catch(() => null) : null;
  const armKey = effectiveAngle === 'left' ? 'leftArm' : effectiveAngle === 'right' ? 'rightArm' : '';
  const armUrl = armKey ? previewSprites[armKey] : '';
  const armImg = armUrl ? await loadImg(armUrl).catch(() => null) : null;

  const rigMode = $('#f-rig').value;
  const skinCfg = {
    rigMode,
    shader: currentShaderForPreview(),
    rig: serializeRigPayload() || { front: ensureAngleRig('front'), left: ensureAngleRig('left'), right: ensureAngleRig('right') },
  };

  $('#preview-trio').hidden = true;
  $('#preview-single').hidden = true;
  const wrap = $('#preview-webgl-wrap');
  const canvas = $('#preview-webgl');
  wrap.hidden = false;

  const sprites = {
    front: effectiveAngle === 'front' ? img : (previewSprites.front ? await loadImg(previewSprites.front).catch(() => img) : img),
    left: effectiveAngle === 'left' ? img : null,
    right: effectiveAngle === 'right' ? img : null,
    leftBody: effectiveAngle === 'left' ? bodyImg : null,
    rightBody: effectiveAngle === 'right' ? bodyImg : null,
    leftArm: effectiveAngle === 'left' ? armImg : null,
    rightArm: effectiveAngle === 'right' ? armImg : null,
  };

  if (!previewRenderer) {
    previewRenderer = new SpriteRenderer(canvas, sprites, skinCfg);
    previewRenderer.resize(0.5);
  } else {
    previewRenderer.setImage(sprites, skinCfg);
    previewRenderer.resize(0.5);
  }
  previewRenderer.setAngle(effectiveAngle);
  updateStageHud();
  syncEyeRigUI();
  syncMouthRigUI();
  applyZoomTransform();

  const loopAct = anim;
  const resolveFacing = isMirroredFallback ? -1 : 1;
  previewPlayer = new Player(loopAct, { dir: targetAngle === 'left' ? -1 : 1 });

  cancelAnimationFrame(previewRaf);
  const tick = (now) => {
    if (activeTestAnim === 'stop') return;
    let d = previewPlayer.sample(now);
    if (!d) {
      previewPlayer = new Player(loopAct, { dir: targetAngle === 'left' ? -1 : 1 });
      d = previewPlayer.sample(now);
    }
    const pose = { ...NEUTRAL, ...(d ? previewPlayer.resolve(d.pose, resolveFacing) : {}) };
    const talkWave = anim === 'talk'
      ? Math.max(
          pose.mouth || 0,
          (0.18 + 0.72 * Math.abs(Math.sin(now * 0.0135))) * (0.55 + 0.45 * Math.sin(now * 0.0048) > 0.2 ? 1 : 0.12),
        )
      : (pose.mouth || 0);
    // Natural periodic blink during non-blink previews + live cursor gaze tracking on stage
    let previewBlink = pose.blink || 0;
    if (anim !== 'blink' && previewBlink < 0.01) {
      const cycle = now % 3400;
      if (cycle < 150) {
        const t = cycle / 150;
        previewBlink = t < 0.45 ? t / 0.45 : (t < 0.58 ? 1 : Math.max(0, 1 - (t - 0.58) / 0.42));
      }
    }
    const poseLook = Array.isArray(pose.eyeLook) ? pose.eyeLook : [0, 0];
    const hasPoseLook = Math.abs(poseLook[0]) > 0.01 || Math.abs(poseLook[1]) > 0.01;
    let previewLook = hasPoseLook ? poseLook : (previewPointerLook || [0, 0]);
    if (previewPointerLook && anim === 'blink') {
      previewLook = previewPointerLook;
    }
    if (isMirroredFallback) {
      previewLook = [-previewLook[0], previewLook[1]];
    }
    previewRenderer.draw({
      seed: (now * 0.01) % 100,
      boil: 0.35,
      hair: pose.hair,
      head: pose.head,
      mane: pose.mane,
      armL: pose.armL,
      armR: pose.armR,
      longL: pose.longL,
      longR: pose.longR,
      sit: pose.sit ?? (anim === 'sit' ? 1 : 0),
      kickL: pose.kickL,
      kickR: pose.kickR,
      mouth: talkWave,
      blink: previewBlink,
      eyeLook: previewLook,
      eyeSmile: pose.eyeSmile || 0,
      smear: pose.smear || [0, 0],
      echo: pose.echo || [0, 0],
      glitch: 0,
      glitchSeed: 0,
      split: 0,
      collapse: 0,
      dissolve: 0,
      sparkle: 1,
      grade: 1,
      sil: [0, 0, 0],
      silAmount: 0,
      misreg: [-2, 2],
      alpha: 1,
    });
    const wrapEl = $('#preview-webgl-wrap');
    if (wrapEl) {
      const bobPx = (pose.bob || 0) * 0.5;
      const tiltDeg = (pose.tilt || 0) * 0.8;
      wrapEl.style.transform = `translateY(${bobPx.toFixed(1)}px) rotate(${tiltDeg.toFixed(2)}deg) scale(${(pose.sx ?? 1).toFixed(3)}, ${(pose.sy ?? 1).toFixed(3)})`;
    }
    previewRaf = requestAnimationFrame(tick);
  };
  previewRaf = requestAnimationFrame(tick);
}

async function applyTPoseRig() {
  stopRigTest();
  if (previewAngle === 'all') setAngleTab('front');
  const angle = activeRigAngle();
  if (isSideAngle(angle)) sideWizardStep = 'arms';
  pinsEnabled = true;
  if ($('#f-rig').value === 'custom') syncRigModeUI('rigged');

  const rig = ensureAngleRig(angle);
  const defaultShY = angle === 'front' ? (rig.shoulderL.y + rig.shoulderR.y) * 0.5 : (angle === 'left' ? rig.shoulderL.y : rig.shoulderR.y);
  const shY = Math.max(0.24, Math.min(0.55, defaultShY));
  let leftTipX = 0.11;
  let rightTipX = 0.89;

  const spriteUrl = previewSprites[angle];
  if (spriteUrl) {
    const img = await loadImg(spriteUrl).catch(() => null);
    if (img) {
      const iw = img.naturalWidth || img.width || 0;
      const ih = img.naturalHeight || img.height || 0;
      if (iw >= 16 && ih >= 16) {
        const scale = Math.min(1, 256 / Math.max(iw, ih));
        const w = Math.max(16, Math.round(iw * scale));
        const h = Math.max(16, Math.round(ih * scale));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, w, h);
        const { data } = ctx.getImageData(0, 0, w, h);
        const y0 = Math.max(0, Math.round((shY - 0.07) * h));
        const y1 = Math.min(h - 1, Math.round((shY + 0.07) * h));
        let minX = w;
        let maxX = -1;
        for (let y = y0; y <= y1; y++) {
          for (let x = 0; x < w; x++) {
            if (data[(y * w + x) * 4 + 3] > 24) {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
            }
          }
        }
        if (minX < w && maxX > minX) {
          if (minX / w < rig.shoulderL.x - 0.10) leftTipX = Math.max(0.03, minX / w + 0.015);
          if (maxX / w > rig.shoulderR.x + 0.10) rightTipX = Math.min(0.97, maxX / w - 0.015);
        }
      }
    }
  }

  if (angle === 'front') {
    rig.shoulderL = { x: Math.min(rig.neck.x - 0.07, rig.shoulderL.x), y: shY };
    rig.handL = { x: leftTipX, y: shY };
    rig.elbowL = { x: (rig.shoulderL.x + leftTipX) * 0.5, y: shY };
    rig.shoulderR = { x: Math.max(rig.neck.x + 0.07, rig.shoulderR.x), y: shY };
    rig.handR = { x: rightTipX, y: shY };
    rig.elbowR = { x: (rig.shoulderR.x + rightTipX) * 0.5, y: shY };
    rig.profile = 'front';
  } else if (angle === 'left') {
    const shX = Math.max(0.25, Math.min(0.75, rig.shoulderL.x));
    rig.shoulderL = { x: shX, y: shY };
    rig.handL = { x: Math.min(shX - 0.12, leftTipX), y: shY };
    rig.elbowL = { x: (shX + rig.handL.x) * 0.5, y: shY };
    rig.profile = 'side';
  } else {
    const shX = Math.max(0.25, Math.min(0.75, rig.shoulderR.x));
    rig.shoulderR = { x: shX, y: shY };
    rig.handR = { x: Math.max(shX + 0.12, rightTipX), y: shY };
    rig.elbowR = { x: (shX + rig.handR.x) * 0.5, y: shY };
    rig.profile = 'side';
  }
  rig.tPose = true;

  updateCreatorPreview();
  const label = angle === 'front' ? 'Ön' : angle === 'left' ? 'Sol' : 'Sağ';
  setRigStatus(`${label} açı T-Pose olarak hizalandı. Duruş veya Yürü ile test edebilirsin.`);
}

function mergeBodyJoints(angle, detected) {
  const cur = ensureAngleRig(angle);
  rigData[angle] = normalizeAngleRig({
    ...cur,
    face: detected.face,
    neck: detected.neck,
    ...(detected.mouth ? { mouth: detected.mouth } : {}),
    mouthEnabled: Boolean(cur.mouthEnabled),
    mouthWidth: cur.mouthWidth,
    mouthHeight: cur.mouthHeight,
    mouthColor: cur.mouthColor,
    ...(detected.eyeL ? { eyeL: detected.eyeL } : {}),
    ...(detected.eyeR ? { eyeR: detected.eyeR } : {}),
    eyesEnabled: Boolean(cur.eyesEnabled),
    eyeWidth: cur.eyeWidth,
    eyeHeight: cur.eyeHeight,
    eyelidColor: cur.eyelidColor,
    hipY: detected.hipY,
    legSplitX: detected.legSplitX,
    kneeL: detected.kneeL,
    ankleL: detected.ankleL,
    kneeR: detected.kneeR,
    ankleR: detected.ankleR,
  }, angle);
}

function preserveFaceSettings(prev, detected, angle) {
  if (!prev) return normalizeAngleRig(detected, angle);
  return normalizeAngleRig({
    ...detected,
    mouthEnabled: Boolean(prev.mouthEnabled),
    mouthWidth: prev.mouthWidth,
    mouthHeight: prev.mouthHeight,
    mouthColor: prev.mouthColor,
    eyesEnabled: Boolean(prev.eyesEnabled),
    eyeWidth: prev.eyeWidth,
    eyeHeight: prev.eyeHeight,
    eyelidColor: prev.eyelidColor,
  }, angle);
}

async function runAutoRigSilhouette() {
  if (isSideAngle(previewAngle) && sideWizardStep === 'body') {
    const bKey = bodySpriteKey(previewAngle);
    const bodyUrl = previewSprites[bKey];
    if (!bodyUrl) {
      setRigStatus('Önce 2. adım için kolsuz yan görseli seç.', true);
      return;
    }
    const img = await loadImg(bodyUrl);
    mergeBodyJoints(previewAngle, detectRigFromImage(img, previewAngle));
    syncRigModeUI('rigged');
    pinsEnabled = true;
    stopRigTest();
    updateCreatorPreview();
    setRigStatus('Kolsuz gövdeden gövde/bacak noktaları bulundu (kol pinleri korundu).');
    return;
  }

  const targets = previewAngle === 'all'
    ? ['front', 'left', 'right'].filter((a) => Boolean(previewSprites[a]))
    : previewAngle === 'front'
      ? ['front', 'left', 'right'].filter((a) => Boolean(previewSprites[a]) && (a === 'front' || !rigData[a]))
      : (previewSprites[previewAngle] ? [previewAngle] : []);

  if (!targets.length) {
    setRigStatus('Otomatik rig için önce en az bir görsel seç.', true);
    return;
  }

  for (const angle of targets) {
    const img = await loadImg(previewSprites[angle]);
    rigData[angle] = preserveFaceSettings(rigData[angle], detectRigFromImage(img, angle), angle);
  }
  syncRigModeUI('rigged');
  if (previewAngle === 'all') setAngleTab('front');
  pinsEnabled = true;
  stopRigTest();
  updateCreatorPreview();
  const labels = targets.map((a) => (a === 'front' ? 'Ön' : a === 'left' ? 'Sol' : 'Sağ')).join(', ');
  setRigStatus(`Silüetten otomatik rig oluşturuldu (${labels}).`);
}

async function runAutoRigAI() {
  if (isSideAngle(previewAngle) && sideWizardStep === 'body') {
    const bKey = bodySpriteKey(previewAngle);
    const bodyUrl = previewSprites[bKey];
    if (!bodyUrl) {
      setRigStatus('Önce 2. adım için kolsuz yan görseli seç.', true);
      return;
    }
    const btn = $('#btn-autorig-ai');
    btn.disabled = true;
    setRigStatus('Kolsuz gövde AI ile analiz ediliyor…', false, true);
    try {
      const img = await loadImg(bodyUrl);
      const res = await host.detectSkinPoseAI({ dataUrl: imageToResizedPngDataUrl(img, 512), angle: previewAngle });
      if (!res?.ok) {
        setRigStatus(res?.error || 'AI Pose Tespiti başarısız.', true);
        return;
      }
      mergeBodyJoints(previewAngle, normalizeAngleRig(res.rig, previewAngle));
      syncRigModeUI('rigged');
      pinsEnabled = true;
      stopRigTest();
      updateCreatorPreview();
      setRigStatus(`Kolsuz gövde AI tespiti tamamlandı (${res.provider}).`);
    } finally {
      btn.disabled = false;
    }
    return;
  }

  const targets = previewAngle === 'all'
    ? ['front', 'left', 'right'].filter((a) => Boolean(previewSprites[a]))
    : (previewSprites[previewAngle] ? [previewAngle] : []);

  if (!targets.length) {
    setRigStatus('AI Pose Tespiti için önce bir görsel seç.', true);
    return;
  }

  const btn = $('#btn-autorig-ai');
  btn.disabled = true;
  setRigStatus('AI Pose Tespiti çalışıyor…', false, true);
  try {
    let lastMeta = '';
    for (const angle of targets) {
      const img = await loadImg(previewSprites[angle]);
      const dataUrl = imageToResizedPngDataUrl(img, 512);
      const res = await host.detectSkinPoseAI({ dataUrl, angle });
      if (!res?.ok) {
        setRigStatus(res?.error || 'AI Pose Tespiti başarısız.', true);
        return;
      }
      rigData[angle] = preserveFaceSettings(rigData[angle], res.rig, angle);
      lastMeta = res.provider || 'AI';
    }
    syncRigModeUI('rigged');
    if (previewAngle === 'all') setAngleTab('front');
    pinsEnabled = true;
    stopRigTest();
    updateCreatorPreview();
    const labels = targets.map((a) => (a === 'front' ? 'Ön' : a === 'left' ? 'Sol' : 'Sağ')).join(', ');
    setRigStatus(`AI Pose Tespiti tamamlandı (${labels} · ${lastMeta}).`);
  } finally {
    btn.disabled = false;
  }
}

// ---------- Creator / Studio Preview & Slot Helpers ----------
function computePreviewFilter() {
  const hue = Number($('#f-hue').value) || 0;
  const grade = Number($('#f-grade').value) || 0;
  const rimHex = $('#f-rim').value || DEFAULT_RIM_HEX;
  const filters = [];
  if (Math.abs(hue) > 0.001) filters.push(`hue-rotate(${Math.round(hue * 360)}deg)`);
  if (grade > 0.01) filters.push(`saturate(${(1 + grade * 0.35).toFixed(2)})`);
  filters.push(`drop-shadow(-2px 2px 0 ${rimHex})`);
  return filters.join(' ');
}

function syncSwatches() {
  const val = ($('#f-rim').value || '').toLowerCase();
  for (const sw of $$('.swatch[data-rim]')) {
    sw.classList.toggle('is-active', (sw.dataset.rim || '').toLowerCase() === val);
  }
}

function updateStageHud() {
  const showZoom = activeTestAnim !== 'stop' || (previewAngle !== 'all' && Boolean(activeStageLayer(previewAngle).directUrl || activeStageLayer(previewAngle).mirrorUrl));
  const zoomBar = $('#preview-zoom-bar');
  if (zoomBar) zoomBar.hidden = !showZoom;
  const hint = $('#stage-hint');
  if (hint) {
    if (!showZoom) {
      hint.textContent = 'Görselleri sürükleyip bırakabilir veya açıya tıklayabilirsin';
    } else if (canShowRigOverlay()) {
      hint.textContent = 'Pinleri sürükle · Tekerlek: Yakınlaştır · Sağ sürükle: Kaydır';
    } else {
      hint.textContent = 'Tekerlek: Yakınlaştır · Sürükle: Kaydır';
    }
  }
}

function updateReadiness() {
  const el = $('#editor-readiness');
  if (!el) return;
  const hasName = Boolean($('#f-name').value.trim());
  const hasFront = Boolean(previewSprites.front);
  const count = (previewSprites.front ? 1 : 0) + (previewSprites.left ? 1 : 0) + (previewSprites.right ? 1 : 0);

  if (hasName && hasFront) {
    el.textContent = `Hazır · ${count}/3 açı`;
    el.classList.add('is-ready');
  } else if (!hasFront && !hasName) {
    el.textContent = 'Ad ve ön görsel gerekli';
    el.classList.remove('is-ready');
  } else if (!hasFront) {
    el.textContent = 'Ön görsel gerekli';
    el.classList.remove('is-ready');
  } else {
    el.textContent = 'Karakter adı gerekli';
    el.classList.remove('is-ready');
  }
}

function updateSlotThumbs(filterCss) {
  const { front, left, right, face } = previewSprites;

  const setThumb = (imgId, emptyId, src, applyFilter = true) => {
    const img = $(imgId);
    const empty = $(emptyId);
    if (!img || !empty) return;
    if (src) {
      img.src = src;
      img.style.filter = applyFilter ? filterCss : '';
      img.hidden = false;
      empty.hidden = true;
    } else {
      img.hidden = true;
      empty.hidden = false;
    }
  };

  setThumb('#thumb-front', '#thumb-front-empty', front, true);
  setThumb('#thumb-left', '#thumb-left-empty', left, true);
  setThumb('#thumb-right', '#thumb-right-empty', right, true);
  setThumb('#preview-face', '#preview-face-empty', face || front, false);

  $('#btn-clear-left').hidden = !left;
  $('#btn-clear-right').hidden = !right;
  $('#btn-clear-face').hidden = !face;
}

function updateCreatorPreview() {
  const hue = Number($('#f-hue').value) || 0;
  const sparkle = Number($('#f-sparkle').value) || 0;
  const grade = Number($('#f-grade').value) || 0;

  $('#v-hue').textContent = `${Math.round(hue * 360)}°`;
  $('#v-sparkle').textContent = sparkle.toFixed(2);
  $('#v-grade').textContent = grade.toFixed(2);
  syncSwatches();

  const filterCss = computePreviewFilter();
  const { front, left, right } = previewSprites;

  // Enable/disable animation buttons when no sprite is present
  const hasAnySprite = Boolean(front || left || right);
  for (const b of $$('.rig-test-btn')) {
    if (b.dataset.anim !== 'stop') b.disabled = !hasAnySprite;
  }

  updateSlotThumbs(filterCss);
  updateSideWizardUI();
  syncEyeRigUI();
  syncMouthRigUI();
  updateReadiness();

  if (activeTestAnim !== 'stop') {
    startRigTest(activeTestAnim);
    return;
  }

  const trioEl = $('#preview-trio');
  const singleEl = $('#preview-single');
  const webglWrap = $('#preview-webgl-wrap');
  if (webglWrap) webglWrap.hidden = true;

  if (previewAngle === 'all') {
    trioEl.hidden = false;
    singleEl.hidden = true;

    const frontImg = $('#preview-trio-front');
    const frontEmpty = $('#preview-trio-front-empty');
    if (front) {
      frontImg.src = front;
      frontImg.style.filter = filterCss;
      frontImg.hidden = false;
      frontEmpty.hidden = true;
    } else {
      frontImg.hidden = true;
      frontEmpty.hidden = false;
    }

    const leftImg = $('#preview-trio-left');
    const leftEmpty = $('#preview-trio-left-empty');
    const leftTag = leftImg.parentElement.querySelector('.preview-slot__tag');
    if (left) {
      leftImg.src = left;
      leftImg.classList.remove('is-mirrored');
      leftImg.style.filter = filterCss;
      leftImg.hidden = false;
      leftEmpty.hidden = true;
      if (leftTag) leftTag.textContent = 'SOL';
    } else if (right) {
      leftImg.src = right;
      leftImg.classList.add('is-mirrored');
      leftImg.style.filter = filterCss;
      leftImg.hidden = false;
      leftEmpty.hidden = true;
      if (leftTag) leftTag.textContent = 'SOL (AYNA)';
    } else {
      leftImg.hidden = true;
      leftImg.classList.remove('is-mirrored');
      leftEmpty.hidden = false;
      if (leftTag) leftTag.textContent = 'SOL';
    }

    const rightImg = $('#preview-trio-right');
    const rightEmpty = $('#preview-trio-right-empty');
    const rightTag = rightImg.parentElement.querySelector('.preview-slot__tag');
    if (right) {
      rightImg.src = right;
      rightImg.classList.remove('is-mirrored');
      rightImg.style.filter = filterCss;
      rightImg.hidden = false;
      rightEmpty.hidden = true;
      if (rightTag) rightTag.textContent = 'SAĞ';
    } else if (left) {
      rightImg.src = left;
      rightImg.classList.add('is-mirrored');
      rightImg.style.filter = filterCss;
      rightImg.hidden = false;
      rightEmpty.hidden = true;
      if (rightTag) rightTag.textContent = 'SAĞ (AYNA)';
    } else {
      rightImg.hidden = true;
      rightImg.classList.remove('is-mirrored');
      rightEmpty.hidden = false;
      if (rightTag) rightTag.textContent = 'SAĞ';
    }
  } else {
    trioEl.hidden = true;
    singleEl.hidden = false;
    const { directUrl, mirrorUrl, isBodyLayer } = activeStageLayer(previewAngle);
    const targetUrl = directUrl || mirrorUrl;
    const spriteEl = $('#preview-sprite');
    const viewportEl = $('#rig-viewport');
    const placeholderEl = $('#preview-placeholder');
    if (targetUrl) {
      spriteEl.src = targetUrl;
      spriteEl.style.filter = filterCss;
      spriteEl.classList.toggle('is-mirrored', Boolean(mirrorUrl));
      viewportEl.hidden = false;
      placeholderEl.hidden = true;
    } else {
      spriteEl.classList.remove('is-mirrored');
      viewportEl.hidden = true;
      placeholderEl.hidden = false;
      const angleLabel = previewAngle === 'left' ? 'Sol' : previewAngle === 'right' ? 'Sağ' : 'Ön';
      $('#preview-placeholder-title').textContent = isBodyLayer ? `${angleLabel} Kolsuz Gövde Yükle` : `${angleLabel} Açı Görseli Yükle`;
      $('#preview-placeholder-text').textContent = isBodyLayer
        ? 'Kolların altındaki gövde PNG dosyasını buraya bırak veya tıkla.'
        : 'Şeffaf PNG veya WEBP dosyasını buraya bırak ya da tıkla.';
    }
  }

  renderRigOverlay();
  updateStageHud();
}

function applyPickedToSlot(slot, picked) {
  if (!picked || !picked.filePath || !picked.dataUrl) return;
  if (slot === 'front') {
    selectedSpritePath = picked.filePath;
    previewSprites.front = picked.dataUrl;
    $('#f-sprite-label').textContent = picked.name;
    $('#f-sprite-label').title = picked.filePath;
    if (!$('#f-name').value.trim()) {
      const guess = suggestNameFromFile(picked.name);
      if (guess) $('#f-name').value = guess;
    }
  } else if (slot === 'left') {
    selectedLeftPath = picked.filePath;
    previewSprites.left = picked.dataUrl;
    clearAngleFlags.left = false;
    rigData.left = null;
    $('#f-left-label').textContent = picked.name;
    $('#f-left-label').title = picked.filePath;
  } else if (slot === 'right') {
    selectedRightPath = picked.filePath;
    previewSprites.right = picked.dataUrl;
    clearAngleFlags.right = false;
    rigData.right = null;
    $('#f-right-label').textContent = picked.name;
    $('#f-right-label').title = picked.filePath;
  } else if (slot === 'face') {
    selectedFacePath = picked.filePath;
    previewSprites.face = picked.dataUrl;
    clearAngleFlags.face = false;
    $('#f-face-label').textContent = picked.name;
    $('#f-face-label').title = picked.filePath;
  } else if (slot === 'leftBody') {
    selectedLeftBodyPath = picked.filePath;
    previewSprites.leftBody = picked.dataUrl;
    clearAngleFlags.leftBody = false;
    pinsEnabled = true;
    stopRigTest();
    setRigStatus('Sol kolsuz gövde yüklendi.');
  } else if (slot === 'rightBody') {
    selectedRightBodyPath = picked.filePath;
    previewSprites.rightBody = picked.dataUrl;
    clearAngleFlags.rightBody = false;
    pinsEnabled = true;
    stopRigTest();
    setRigStatus('Sağ kolsuz gövde yüklendi.');
  }
  $('#create-error').hidden = true;
  updateCreatorPreview();
}

async function pickImageForSlot(slot) {
  const titles = {
    front: 'Ön Açı Karakter Sprite Seç (PNG / WEBP)',
    left: 'Sol Açı Karakter Sprite Seç (PNG / WEBP)',
    right: 'Sağ Açı Karakter Sprite Seç (PNG / WEBP)',
    face: 'Sohbet Portresi Seç (256×256 PNG)',
    leftBody: 'Sol Kolsuz Gövde Sprite Seç (PNG / WEBP)',
    rightBody: 'Sağ Kolsuz Gövde Sprite Seç (PNG / WEBP)',
  };
  const picked = await host.pickSkinImage(titles[slot] || 'Görsel Seç');
  if (picked) applyPickedToSlot(slot, picked);
}

async function handleDroppedFiles(slot, files) {
  const file = files && files[0];
  if (!file) return;
  const filePath = host.getFilePath?.(file) || file.path || '';
  if (!filePath) {
    showToast('Sürüklenen dosya yolu alınamadı, lütfen "Görsel Seç" kullanın.');
    return;
  }
  const res = await host.readSkinImage(filePath);
  if (!res?.ok) {
    showToast(res?.error || 'Görsel yüklenemedi.');
    return;
  }
  applyPickedToSlot(slot, res);
  showToast(`Yüklendi: ${res.name}`);
}

function resetCreatorForm() {
  stopRigTest();
  editingSkinId = null;
  $('#create-form').reset();
  $('#f-rim').value = DEFAULT_RIM_HEX;
  selectedSpritePath = '';
  selectedLeftPath = '';
  selectedRightPath = '';
  selectedLeftBodyPath = '';
  selectedRightBodyPath = '';
  selectedFacePath = '';
  previewSprites = { front: '', left: '', right: '', leftBody: '', rightBody: '', leftArm: '', rightArm: '', face: '' };
  clearAngleFlags = { left: false, right: false, leftBody: false, rightBody: false, face: false };
  rigData = { front: null, left: null, right: null };
  sideWizardStep = 'arms';
  pinsEnabled = false;
  previewAngle = 'all';
  for (const b of $$('.angle-tab')) b.classList.toggle('is-active', b.dataset.angle === 'all');
  resetZoom();
  setRigStatus('');
  syncRigModeUI('custom');
  setEditorStep('media');
  $('#edit-banner').hidden = true;
  $('#btn-create-submit').textContent = 'Karakteri Kaydet';
  $('#f-sprite-label').textContent = 'PNG veya WEBP seçin';
  $('#f-sprite-label').title = '';
  $('#f-left-label').textContent = 'Yoksa aynalanır';
  $('#f-left-label').title = '';
  $('#f-right-label').textContent = 'Yoksa aynalanır';
  $('#f-right-label').title = '';
  $('#f-face-label').textContent = 'Yoksa ön görsel kullanılır';
  $('#f-face-label').title = '';
  $('#create-error').hidden = true;
  updateCreatorPreview();
}

function openNewCreator() {
  if (editingSkinId) resetCreatorForm();
  switchTab('create');
  setEditorStep('media');
  $('#f-name')?.focus();
}

function startEditSkin(skin) {
  resetCreatorForm();
  editingSkinId = skin.id;
  $('#edit-banner').hidden = false;
  $('#edit-banner-name').textContent = skin.name;
  $('#btn-create-submit').textContent = 'Değişiklikleri Kaydet';

  $('#f-name').value = skin.name || '';
  $('#f-charname').value = skin.characterName || '';
  $('#f-desc').value = skin.description || '';
  $('#f-persona').value = skin.persona || '';
  syncRigModeUI(skin.rigMode || 'custom');
  $('#f-rim').value = rimArrToHex(skin.shader?.rim);
  $('#f-hue').value = String(skin.shader?.hueShift ?? 0);
  $('#f-sparkle').value = String(skin.shader?.sparkle ?? 0);
  $('#f-grade').value = String(skin.shader?.grade ?? 0);
  $('#f-apply-now').checked = skin.id === activeSkinId;

  const angles = skinAngles(skin);
  previewSprites.front = angles.front;
  previewSprites.left = angles.left;
  previewSprites.right = angles.right;
  previewSprites.leftBody = angles.leftBody;
  previewSprites.rightBody = angles.rightBody;
  previewSprites.leftArm = angles.leftArm || '';
  previewSprites.rightArm = angles.rightArm || '';
  previewSprites.face = (skin.portraitUrl && skin.portraitUrl !== angles.front) ? skin.portraitUrl : '';
  rigData = normalizeRig(skin.rig);
  pinsEnabled = skin.rigMode === 'rigged';

  $('#f-sprite-label').textContent = angles.front ? 'Mevcut görsel yüklü' : 'PNG veya WEBP seçin';
  $('#f-left-label').textContent = angles.left ? 'Mevcut sol açı yüklü' : 'Yoksa aynalanır';
  $('#f-right-label').textContent = angles.right ? 'Mevcut sağ açı yüklü' : 'Yoksa aynalanır';
  $('#f-face-label').textContent = previewSprites.face ? 'Mevcut portre yüklü' : 'Yoksa ön görsel kullanılır';

  updateCreatorPreview();
  switchTab('create');
}

function wireDropTarget(el, getSlot) {
  if (!el) return;
  let depth = 0;
  el.addEventListener('dragenter', (e) => {
    e.preventDefault();
    depth++;
    el.classList.add('is-dragover');
  });
  el.addEventListener('dragover', (e) => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  });
  el.addEventListener('dragleave', (e) => {
    e.preventDefault();
    depth = Math.max(0, depth - 1);
    if (depth === 0) el.classList.remove('is-dragover');
  });
  el.addEventListener('drop', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    depth = 0;
    el.classList.remove('is-dragover');
    const slot = typeof getSlot === 'function' ? getSlot(e) : getSlot;
    if (slot) await handleDroppedFiles(slot, e.dataTransfer?.files);
  });
}

async function bindEvents() {
  // Top nav tabs
  for (const btn of $$('.tab')) {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  }
  $('#active-pill')?.addEventListener('click', () => switchTab('select'));
  $('#btn-new-skin')?.addEventListener('click', () => openNewCreator());

  // Inspector step tabs & next/prev buttons
  for (const btn of $$('.step-tab')) {
    btn.addEventListener('click', () => setEditorStep(btn.dataset.step));
  }
  for (const btn of $$('[data-goto-step]')) {
    btn.addEventListener('click', () => setEditorStep(btn.dataset.gotoStep));
  }

  // Collection filters
  for (const btn of $$('.filter-btn')) {
    btn.addEventListener('click', () => {
      currentFilter = btn.dataset.filter;
      for (const b of $$('.filter-btn')) b.classList.toggle('is-active', b === btn);
      renderSections();
    });
  }

  $('#btn-refresh').addEventListener('click', async () => {
    await refresh();
    showToast('Skin listesi güncellendi');
  });

  $('#btn-folder').addEventListener('click', () => host.openSkinsDir());
  $('#btn-open-folder-guide').addEventListener('click', () => host.openSkinsDir());
  $('#btn-go-create').addEventListener('click', () => openNewCreator());

  $('#btn-make-template').addEventListener('click', async () => {
    const res = await host.createSkinTemplate();
    if (res?.ok) showToast('Örnek şablon klasörü oluşturuldu ve açıldı');
  });

  $('#btn-copy-json').addEventListener('click', async () => {
    const text = $('#sample-json').textContent;
    await navigator.clipboard.writeText(text).catch(() => {});
    const btn = $('#btn-copy-json');
    btn.textContent = 'Kopyalandı';
    setTimeout(() => { btn.textContent = 'Kopyala'; }, 1600);
  });

  // Angle switcher & clickable trio slots
  for (const btn of $$('.angle-tab')) {
    btn.addEventListener('click', () => {
      stopRigTest();
      setAngleTab(btn.dataset.angle || 'all');
    });
  }
  for (const slot of $$('.preview-slot[data-angle]')) {
    slot.addEventListener('click', () => {
      const ang = slot.dataset.angle || 'front';
      if (!previewSprites[ang]) {
        pickImageForSlot(ang);
        return;
      }
      stopRigTest();
      setAngleTab(ang);
    });
  }

  // Click empty stage placeholder to upload
  $('#preview-placeholder')?.addEventListener('click', () => {
    if (isSideAngle(previewAngle) && sideWizardStep === 'body') {
      pickImageForSlot(bodySpriteKey(previewAngle));
    } else {
      pickImageForSlot(activeRigAngle());
    }
  });

  // Drag & drop on slot cards and stage
  for (const card of $$('[data-drop-slot]')) {
    wireDropTarget(card, card.dataset.dropSlot);
  }
  wireDropTarget($('#preview-stage'), () => {
    if (isSideAngle(previewAngle) && sideWizardStep === 'body') return bodySpriteKey(previewAngle);
    return activeRigAngle();
  });

  // Prevent Electron window navigation on stray drops
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());

  // Re-sync SVG aspect & zoom clamp once sprite finishes loading
  $('#preview-sprite')?.addEventListener('load', () => {
    renderRigOverlay();
    applyZoomTransform();
  });

  // Zoom & Pan controls
  $('#btn-zoom-in')?.addEventListener('click', () => zoomAt(previewZoom * 1.3));
  $('#btn-zoom-out')?.addEventListener('click', () => zoomAt(previewZoom / 1.3));
  $('#btn-zoom-reset')?.addEventListener('click', () => resetZoom());

  const previewStage = $('#preview-stage');
  previewStage?.addEventListener('wheel', (e) => {
    if (previewAngle === 'all' && activeTestAnim === 'stop' && !previewSprites.front) return;
    if (previewAngle !== 'all' && activeTestAnim === 'stop') {
      const layer = activeStageLayer(previewAngle);
      if (!layer.directUrl && !layer.mirrorUrl) return;
    }
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
    zoomAt(previewZoom * factor, e.clientX, e.clientY);
  }, { passive: false });

  previewStage?.addEventListener('contextmenu', (e) => {
    if (previewAngle !== 'all' || activeTestAnim !== 'stop') e.preventDefault();
  });

  const pinsActive = () => canShowRigOverlay();

  previewStage?.addEventListener('pointerdown', (e) => {
    if (previewAngle === 'all' && activeTestAnim === 'stop') return;
    const canLeftPan = e.button === 0 && (spacePanHeld || !pinsActive() || activeTestAnim !== 'stop');
    const isPanBtn = e.button === 1 || e.button === 2 || canLeftPan;
    if (!isPanBtn) return;
    if (e.button === 0 && !spacePanHeld && previewZoom <= 1.001) return;
    e.preventDefault();
    activePan = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: previewPanX,
      origY: previewPanY,
    };
    previewStage.classList.add('is-panning');
    previewStage.setPointerCapture?.(e.pointerId);
  });

  previewStage?.addEventListener('pointermove', (e) => {
    if (activeTestAnim !== 'stop') {
      const rect = previewStage.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2.2;
        const ny = ((e.clientY - rect.top) / rect.height - 0.34) * 2.2;
        previewPointerLook = [
          Math.max(-1, Math.min(1, nx)),
          Math.max(-1, Math.min(1, ny)),
        ];
      }
    }
    if (!activePan) return;
    previewPanX = activePan.origX + (e.clientX - activePan.startX);
    previewPanY = activePan.origY + (e.clientY - activePan.startY);
    applyZoomTransform();
  });

  previewStage?.addEventListener('pointerleave', () => {
    previewPointerLook = null;
  });

  const endPan = () => {
    if (!activePan) return;
    activePan = null;
    previewStage?.classList.remove('is-panning');
  };
  previewStage?.addEventListener('pointerup', endPan);
  previewStage?.addEventListener('pointercancel', endPan);

  // Keyboard shortcuts: Space for pan, Arrow keys for fine pin nudge
  window.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;
    if ($('#tab-create')?.hidden) return;

    if (e.code === 'Space') {
      if (previewAngle === 'all' && activeTestAnim === 'stop') return;
      e.preventDefault();
      spacePanHeld = true;
      previewStage?.classList.add('is-space-pan');
      return;
    }

    if (pinsActive()) {
      const step = e.shiftKey ? 0.012 : 0.003;
      if (e.key === 'ArrowLeft') { e.preventDefault(); nudgeSelectedJoint(-step, 0); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); nudgeSelectedJoint(step, 0); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); nudgeSelectedJoint(0, -step); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); nudgeSelectedJoint(0, step); }
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.code !== 'Space') return;
    spacePanHeld = false;
    previewStage?.classList.remove('is-space-pan');
  });

  window.addEventListener('blur', () => {
    spacePanHeld = false;
    activePan = null;
    activeDrag = null;
    previewStage?.classList.remove('is-space-pan', 'is-panning');
  });

  // Mode cards & legacy rig selector
  for (const card of $$('.mode-card')) {
    card.addEventListener('click', () => {
      setRigMode(card.dataset.rigMode, { autoDetect: card.dataset.rigMode === 'rigged' });
    });
  }
  $('#f-rig')?.addEventListener('change', (e) => {
    setRigMode(e.target.value, { autoDetect: e.target.value === 'rigged' });
  });

  // Auto-rigging & Pin Controls
  buildPinChips();
  $('#btn-autorig-silhouette').addEventListener('click', () => runAutoRigSilhouette());
  $('#btn-autorig-ai').addEventListener('click', () => runAutoRigAI());
  $('#btn-rig-tpose')?.addEventListener('click', () => applyTPoseRig());
  $('#f-tpose')?.addEventListener('change', (e) => {
    const rig = ensureAngleRig(activeRigAngle());
    rig.tPose = Boolean(e.target.checked);
    if ($('#f-rig').value === 'custom') syncRigModeUI('rigged');
    renderRigOverlay();
  });
  $('#btn-toggle-pins').addEventListener('click', () => {
    stopRigTest();
    if (previewAngle === 'all') {
      pinsEnabled = true;
      setAngleTab('front');
    } else {
      pinsEnabled = !pinsEnabled;
    }
    if (pinsEnabled) {
      ensureAngleRig(activeRigAngle());
      if ($('#f-rig').value === 'custom') syncRigModeUI('rigged');
    }
    updateCreatorPreview();
  });
  $('#btn-rig-reset').addEventListener('click', () => {
    const angle = activeRigAngle();
    rigData[angle] = defaultAngleRig(angle);
    stopRigTest();
    updateCreatorPreview();
    setRigStatus(`${angle === 'front' ? 'Ön' : angle === 'left' ? 'Sol' : 'Sağ'} açı rig noktaları sıfırlandı.`);
  });
  $('#btn-mirror-rig')?.addEventListener('click', () => {
    const angle = activeRigAngle();
    if (angle !== 'left' && angle !== 'right') return;
    const other = angle === 'left' ? 'right' : 'left';
    const source = rigData[other] || rigData.front || defaultAngleRig(other);
    rigData[angle] = mirrorAngleRig(source, angle);
    if ($('#f-rig').value === 'custom') syncRigModeUI('rigged');
    stopRigTest();
    renderRigOverlay();
    setRigStatus(`${other === 'left' ? 'Sol' : 'Sağ'} açı noktaları aynalandı.`);
  });

  for (const [inputId, field, readoutId] of [
    ['#f-shoulder-radius', 'shoulderRadius', '#v-shoulder-radius'],
    ['#f-elbow-radius', 'elbowRadius', '#v-elbow-radius'],
    ['#f-hand-radius', 'handRadius', '#v-hand-radius'],
  ]) {
    $(inputId)?.addEventListener('input', (e) => {
      const angle = activeRigAngle();
      const rig = ensureAngleRig(angle);
      const val = Number(e.target.value) || 0.015;
      rig[field] = val;
      rig.armRadius = +(((rig.shoulderRadius ?? val) + (rig.elbowRadius ?? val) + (rig.handRadius ?? val)) / 3).toFixed(4);
      $(readoutId).textContent = val.toFixed(3);
      if ($('#f-rig').value === 'custom') syncRigModeUI('rigged');
      renderRigOverlay();
    });
  }

  // Optional Eye Rig controls
  $('#f-eyes-enabled')?.addEventListener('change', (e) => {
    const enabled = Boolean(e.target.checked);
    if (enabled && previewAngle === 'all' && previewSprites.front) {
      setAngleTab('front');
    }
    const angle = activeRigAngle();
    const rig = ensureAngleRig(angle);
    rig.eyesEnabled = enabled;
    if (enabled) {
      if (!rig.eyeL || !rig.eyeR) {
        const defEyes = defaultEyesFor(angle, rig.face, rig.neck);
        rig.eyeL = rig.eyeL || defEyes.eyeL;
        rig.eyeR = rig.eyeR || defEyes.eyeR;
      }
      if (rig.eyelidColor === DEFAULT_EYELID_COLOR) {
        const sampled = sampleEyelidColorFromSprite(angle);
        if (sampled) rig.eyelidColor = sampled;
      }
      if (isSideAngle(angle) && sideWizardStep === 'arms') sideWizardStep = 'body';
      if ($('#f-rig').value === 'rigged') pinsEnabled = true;
      selectedJointKey = angle === 'right' ? 'eyeR' : 'eyeL';
      stopRigTest();
      setRigStatus('Göz rigi açıldı. Mavi göz pinlerini göz bebeklerine sürükleyip "Göz Kırp" ile test edebilirsin.');
    } else {
      if (selectedJointKey === 'eyeL' || selectedJointKey === 'eyeR') selectedJointKey = 'neck';
      if (activeTestAnim === 'blink') stopRigTest();
      setRigStatus('Göz rigi kapatıldı.');
    }
    updateCreatorPreview();
  });

  const syncLiveEyePreview = () => {
    syncEyeRigUI();
    if (activeTestAnim !== 'stop' && previewRenderer) {
      previewRenderer.skinConfig.rig = normalizeRig(serializeRigPayload());
      previewRenderer.applyEyeUniforms();
    } else {
      renderRigOverlay();
    }
  };

  $('#f-eye-width')?.addEventListener('input', (e) => {
    const rig = ensureAngleRig(activeRigAngle());
    const val = Number(e.target.value) || 0.064;
    rig.eyeWidth = val;
    if ($('#v-eye-width')) $('#v-eye-width').textContent = val.toFixed(3);
    syncLiveEyePreview();
  });

  $('#f-eye-height')?.addEventListener('input', (e) => {
    const rig = ensureAngleRig(activeRigAngle());
    const val = Number(e.target.value) || 0.024;
    rig.eyeHeight = val;
    if ($('#v-eye-height')) $('#v-eye-height').textContent = val.toFixed(3);
    syncLiveEyePreview();
  });

  const applyEyelidColor = (hex) => {
    const rig = ensureAngleRig(activeRigAngle());
    rig.eyelidColor = normalizeEyelidColor(hex, DEFAULT_EYELID_COLOR);
    syncLiveEyePreview();
  };
  for (const sw of $$('.swatch[data-eyelid-color]')) {
    sw.addEventListener('click', () => applyEyelidColor(sw.dataset.eyelidColor));
  }
  $('#f-eyelid-color')?.addEventListener('input', (e) => applyEyelidColor(e.target.value));
  $('#f-eyelid-color')?.addEventListener('change', (e) => applyEyelidColor(e.target.value));

  $('#btn-eye-sample')?.addEventListener('click', () => {
    const angle = activeRigAngle();
    const sampled = sampleEyelidColorFromSprite(angle);
    if (!sampled) {
      setRigStatus('Ten rengi örneklemek için önce statik görünümde görselin yüklenmesini bekle.', true);
      return;
    }
    applyEyelidColor(sampled);
    setRigStatus(`Göz kapağı rengi yanaktan alındı (${sampled}).`);
  });

  $('#btn-eye-test')?.addEventListener('click', () => {
    if (activeTestAnim === 'blink') {
      stopRigTest();
      updateCreatorPreview();
    } else {
      startRigTest('blink');
    }
  });

  $('#btn-eye-center')?.addEventListener('click', () => {
    const angle = activeRigAngle();
    const rig = ensureAngleRig(angle);
    const defEyes = defaultEyesFor(angle, rig.face, rig.neck);
    rig.eyeL = defEyes.eyeL;
    rig.eyeR = defEyes.eyeR;
    selectedJointKey = angle === 'right' ? 'eyeR' : 'eyeL';
    stopRigTest();
    updateCreatorPreview();
    setRigStatus('Göz pinleri yüzün hizasına sıfırlandı.');
  });

  // Optional Mouth Rig controls
  $('#f-mouth-enabled')?.addEventListener('change', (e) => {
    const enabled = Boolean(e.target.checked);
    if (enabled && previewAngle === 'all' && previewSprites.front) {
      setAngleTab('front');
    }
    const angle = activeRigAngle();
    const rig = ensureAngleRig(angle);
    rig.mouthEnabled = enabled;
    if (enabled) {
      if (!rig.mouth) rig.mouth = defaultMouthFor(angle, rig.face, rig.neck);
      if (isSideAngle(angle) && sideWizardStep === 'arms') sideWizardStep = 'body';
      if ($('#f-rig').value === 'rigged') pinsEnabled = true;
      selectedJointKey = 'mouth';
      stopRigTest();
      setRigStatus('Ağız rigi açıldı. Pembe ağız pinini dudağa sürükleyip "Konuş" ile test edebilirsin.');
    } else {
      if (selectedJointKey === 'mouth') selectedJointKey = 'neck';
      if (activeTestAnim === 'talk') stopRigTest();
      setRigStatus('Ağız rigi kapatıldı.');
    }
    updateCreatorPreview();
  });

  const syncLiveMouthPreview = () => {
    syncMouthRigUI();
    if (activeTestAnim !== 'stop' && previewRenderer) {
      previewRenderer.skinConfig.rig = normalizeRig(serializeRigPayload());
      previewRenderer.applyMouthUniforms();
    } else {
      renderRigOverlay();
    }
  };

  $('#f-mouth-width')?.addEventListener('input', (e) => {
    const rig = ensureAngleRig(activeRigAngle());
    const val = Number(e.target.value) || 0.07;
    rig.mouthWidth = val;
    if ($('#v-mouth-width')) $('#v-mouth-width').textContent = val.toFixed(3);
    syncLiveMouthPreview();
  });

  $('#f-mouth-height')?.addEventListener('input', (e) => {
    const rig = ensureAngleRig(activeRigAngle());
    const val = Number(e.target.value) || 0.032;
    rig.mouthHeight = val;
    if ($('#v-mouth-height')) $('#v-mouth-height').textContent = val.toFixed(3);
    syncLiveMouthPreview();
  });

  const applyMouthColor = (hex) => {
    const rig = ensureAngleRig(activeRigAngle());
    rig.mouthColor = normalizeMouthColor(hex, DEFAULT_MOUTH_COLOR);
    syncLiveMouthPreview();
  };
  for (const sw of $$('.swatch[data-mouth-color]')) {
    sw.addEventListener('click', () => applyMouthColor(sw.dataset.mouthColor));
  }
  $('#f-mouth-color')?.addEventListener('input', (e) => applyMouthColor(e.target.value));
  $('#f-mouth-color')?.addEventListener('change', (e) => applyMouthColor(e.target.value));

  $('#btn-mouth-test')?.addEventListener('click', () => {
    if (activeTestAnim === 'talk') {
      stopRigTest();
      updateCreatorPreview();
    } else {
      startRigTest('talk');
    }
  });

  $('#btn-mouth-center')?.addEventListener('click', () => {
    const angle = activeRigAngle();
    const rig = ensureAngleRig(angle);
    rig.mouth = defaultMouthFor(angle, rig.face, rig.neck);
    selectedJointKey = 'mouth';
    stopRigTest();
    updateCreatorPreview();
    setRigStatus('Ağız pini yüzün altına hizalandı.');
  });

  // Side Profile Layered Wizard
  for (const btn of $$('.side-step-btn')) {
    btn.addEventListener('click', () => setSideWizardStep(btn.dataset.step || 'arms'));
  }
  $('#btn-pick-side-layer')?.addEventListener('click', () => {
    if (!isSideAngle(previewAngle)) return;
    if (sideWizardStep === 'arms') pickImageForSlot(previewAngle);
    else pickImageForSlot(bodySpriteKey(previewAngle));
  });
  $('#btn-clear-side-body')?.addEventListener('click', () => {
    if (!isSideAngle(previewAngle)) return;
    const bKey = bodySpriteKey(previewAngle);
    if (previewAngle === 'left') selectedLeftBodyPath = '';
    else selectedRightBodyPath = '';
    previewSprites[bKey] = '';
    clearAngleFlags[bKey] = true;
    stopRigTest();
    updateCreatorPreview();
  });
  $('#btn-side-next')?.addEventListener('click', () => {
    if (sideWizardStep === 'arms') setSideWizardStep('body');
    else if (sideWizardStep === 'body') setSideWizardStep('merge');
    else setSideWizardStep('arms');
  });

  // Animation test buttons
  for (const btn of $$('.rig-test-btn')) {
    btn.addEventListener('click', () => startRigTest(btn.dataset.anim));
  }

  // Interactive SVG Pin Dragging
  const rigSvg = $('#rig-overlay');
  const svgCoords = (e) => {
    const rect = rigSvg.getBoundingClientRect();
    return {
      nx: (e.clientX - rect.left) / Math.max(1, rect.width),
      ny: (e.clientY - rect.top) / Math.max(1, rect.height),
    };
  };
  rigSvg.addEventListener('pointerdown', (e) => {
    if (!canShowRigOverlay()) return;
    if (e.button !== 0 || spacePanHeld) return;
    e.preventDefault();
    e.stopPropagation();
    const hit = e.target?.closest?.('[data-joint]');
    const joint = hit?.getAttribute?.('data-joint');
    const key = joint || selectedJointKey;
    selectedJointKey = key;
    for (const c of $$('.rig-chip')) c.classList.toggle('is-active', c.dataset.joint === key);
    activeDrag = { key, angle: activeRigAngle(), pointerId: e.pointerId };
    rigSvg.setPointerCapture?.(e.pointerId);
    const { nx, ny } = svgCoords(e);
    applyJointCoord(activeDrag.angle, key, nx, ny);
  });
  rigSvg.addEventListener('pointermove', (e) => {
    if (!activeDrag) return;
    const { nx, ny } = svgCoords(e);
    applyJointCoord(activeDrag.angle, activeDrag.key, nx, ny);
  });
  const endDrag = () => { activeDrag = null; };
  rigSvg.addEventListener('pointerup', endDrag);
  rigSvg.addEventListener('pointercancel', endDrag);
  window.addEventListener('pointerup', endDrag);

  $('#btn-cancel-edit').addEventListener('click', () => {
    resetCreatorForm();
    switchTab('select');
  });

  // Media slot buttons
  $('#btn-pick-sprite').addEventListener('click', () => pickImageForSlot('front'));
  $('#btn-pick-left').addEventListener('click', () => pickImageForSlot('left'));
  $('#btn-pick-right').addEventListener('click', () => pickImageForSlot('right'));
  $('#btn-pick-face').addEventListener('click', () => pickImageForSlot('face'));

  $('#btn-clear-left').addEventListener('click', () => {
    selectedLeftPath = '';
    previewSprites.left = '';
    clearAngleFlags.left = true;
    rigData.left = null;
    $('#f-left-label').textContent = 'Yoksa aynalanır';
    $('#f-left-label').title = '';
    updateCreatorPreview();
  });

  $('#btn-clear-right').addEventListener('click', () => {
    selectedRightPath = '';
    previewSprites.right = '';
    clearAngleFlags.right = true;
    rigData.right = null;
    $('#f-right-label').textContent = 'Yoksa aynalanır';
    $('#f-right-label').title = '';
    updateCreatorPreview();
  });

  $('#btn-clear-face').addEventListener('click', () => {
    selectedFacePath = '';
    previewSprites.face = '';
    clearAngleFlags.face = true;
    $('#f-face-label').textContent = 'Yoksa ön görsel kullanılır';
    $('#f-face-label').title = '';
    updateCreatorPreview();
  });

  // Rim swatches & shader reset
  for (const sw of $$('.swatch[data-rim]')) {
    sw.addEventListener('click', () => {
      $('#f-rim').value = sw.dataset.rim;
      updateCreatorPreview();
    });
  }
  $('#btn-reset-shader')?.addEventListener('click', () => {
    $('#f-rim').value = DEFAULT_RIM_HEX;
    $('#f-hue').value = '0';
    $('#f-sparkle').value = '0';
    $('#f-grade').value = '0';
    updateCreatorPreview();
  });

  for (const id of ['#f-name', '#f-charname', '#f-hue', '#f-sparkle', '#f-grade', '#f-rim']) {
    $(id)?.addEventListener('input', updateCreatorPreview);
    $(id)?.addEventListener('change', updateCreatorPreview);
  }

  // Save form
  $('#create-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('#create-error');
    errEl.hidden = true;

    const name = $('#f-name').value.trim();
    if (!name) {
      setEditorStep('media');
      errEl.textContent = 'Lütfen bir karakter adı gir.';
      errEl.hidden = false;
      $('#f-name').focus();
      return;
    }
    if (!editingSkinId && !selectedSpritePath) {
      setEditorStep('media');
      errEl.textContent = 'Lütfen şeffaf arka planlı bir ön açı görseli seç.';
      errEl.hidden = false;
      return;
    }

    const submitBtn = $('#btn-create-submit');
    submitBtn.disabled = true;
    try {
      const payload = {
        name,
        characterName: $('#f-charname').value.trim() || name,
        description: $('#f-desc').value.trim(),
        persona: $('#f-persona').value.trim(),
        rigMode: $('#f-rig').value,
        ...(serializeRigPayload() ? { rig: serializeRigPayload() } : {}),
        spritePath: selectedSpritePath,
        spriteLeftPath: selectedLeftPath,
        spriteRightPath: selectedRightPath,
        spriteLeftBodyPath: selectedLeftBodyPath,
        spriteRightBodyPath: selectedRightBodyPath,
        facePath: selectedFacePath,
        clearLeft: clearAngleFlags.left,
        clearRight: clearAngleFlags.right,
        clearLeftBody: clearAngleFlags.leftBody,
        clearRightBody: clearAngleFlags.rightBody,
        clearFace: clearAngleFlags.face,
        applyNow: $('#f-apply-now').checked,
        shader: {
          hueShift: Number($('#f-hue').value) || 0,
          sparkle: Number($('#f-sparkle').value) || 0,
          grade: Number($('#f-grade').value) || 0,
          rim: $('#f-rim').value,
        },
      };

      const isEdit = Boolean(editingSkinId);
      const res = isEdit
        ? await host.updateSkin(editingSkinId, payload)
        : await host.importSkin(payload);

      if (!res?.ok) {
        errEl.textContent = res?.error || 'Karakter kaydedilemedi.';
        errEl.hidden = false;
        return;
      }

      resetCreatorForm();
      await refresh();
      switchTab('select');
      showToast(isEdit ? `Güncellendi: ${res.skin.name}` : `Yeni karakter eklendi: ${res.skin.name}`);
    } finally {
      submitBtn.disabled = false;
    }
  });

  // Live sync if skin is switched from Tray Menu or Telegram
  host.onConfig?.((cfg) => {
    if (cfg?.skin && cfg.skin !== activeSkinId) {
      activeSkinId = cfg.skin;
      renderActiveBanner();
      renderSections();
    }
  });
}

bindEvents();
resetCreatorForm();
refresh();

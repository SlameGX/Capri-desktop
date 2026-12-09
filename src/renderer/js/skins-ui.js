// Character & Skin Studio renderer controller.
import { JOINT_DEFS, defaultAngleRig, jointsForAngle, mirrorAngleRig, normalizeAngleRig, normalizeRig } from './rig.js';
import { detectRigFromImage } from './autorig.js';
import { SpriteRenderer } from './sprite.js';
import { NEUTRAL, Player } from './acting.js';

const host = window.host;

let allSkins = [];
let activeSkinId = 'capri-default';
let currentFilter = 'all';

// Creator / Editor form state
let editingSkinId = null;
let selectedSpritePath = '';
let selectedLeftPath = '';
let selectedRightPath = '';
let selectedLeftBodyPath = '';
let selectedRightBodyPath = '';
let selectedFacePath = '';
let previewSprites = { front: '', left: '', right: '', leftBody: '', rightBody: '', face: '' };
let clearAngleFlags = { left: false, right: false, leftBody: false, rightBody: false, face: false };
let previewAngle = 'all'; // 'all' | 'front' | 'left' | 'right'
let sideWizardStep = 'arms'; // 'arms' | 'body' | 'merge'

// Rig Editor & Live WebGL Tester state
const MIN_ZOOM = 1;
const MAX_ZOOM = 6;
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
  if (!Array.isArray(rim) || rim.length !== 3) return '#7b3dff';
  return '#' + rim.map((c) => Math.max(0, Math.min(255, Math.round(c * 255))).toString(16).padStart(2, '0')).join('');
}

function skinAngles(skin) {
  const sp = skin?.sprites || {};
  return {
    front: sp.front || skin?.previewUrl || skin?.spriteUrl || '',
    left: sp.left || '',
    right: sp.right || '',
    leftBody: sp.leftBody || '',
    rightBody: sp.rightBody || '',
  };
}
// Approximate CSS preview filter so hue-shifted & raw shader skins look distinct on cards too.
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
    parts.push(`drop-shadow(-3px 3px 0 rgb(${r},${g},${b}))`);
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

function renderActiveBanner() {
  const skin = allSkins.find((s) => s.id === activeSkinId) || allSkins[0];
  if (!skin) return;
  const spriteImg = $('#active-sprite');
  spriteImg.src = skin.previewUrl || skin.spriteUrl;
  spriteImg.style.filter = previewFilterFor(skin);
  $('#active-portrait').src = skin.portraitUrl || skin.spriteUrl;
  $('#active-badge').textContent = skin.badge || skin.category.toUpperCase();
  $('#active-rig').textContent = `RIG: ${String(skin.rigMode || 'capri').toUpperCase()}`;
  $('#active-name').textContent = skin.name;
  $('#active-desc').textContent = skin.description || '';
}

function updateCounts() {
  $('#count-all').textContent = String(allSkins.length);
  $('#count-previous').textContent = String(allSkins.filter((s) => s.category === 'previous').length);
  $('#count-variant').textContent = String(allSkins.filter((s) => s.category === 'variant').length);
  $('#count-custom').textContent = String(allSkins.filter((s) => s.category === 'custom').length);
}

function createSkinCard(skin) {
  const isSelected = skin.id === activeSkinId;
  const card = document.createElement('article');
  card.className = isSelected ? 'skin-card is-selected' : 'skin-card';

  const visual = document.createElement('div');
  visual.className = 'skin-card__visual';

  const badge = document.createElement('span');
  badge.className = `pill skin-card__badge ${
    skin.category === 'current' ? 'pill--green'
      : skin.category === 'previous' ? 'pill--amber'
        : skin.category === 'custom' ? 'pill--violet'
          : 'pill--red'
  }`;
  badge.textContent = skin.badge || skin.category.toUpperCase();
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

  if (skin.stripPreviewUrl) {
    const strip = document.createElement('img');
    strip.className = 'skin-card__strip';
    strip.src = skin.stripPreviewUrl;
    strip.title = 'Arşivlenmiş v0.3 köşe intro şeridi (intro-face.webp)';
    strip.alt = 'v0.3 intro strip';
    card.append(strip);
  }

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
  leftMeta.textContent = `RIG: ${String(skin.rigMode || 'capri').toUpperCase()}`;
  const rightMeta = document.createElement('span');
  rightMeta.textContent = skin.commit && skin.commit !== 'theme' && skin.commit !== 'custom'
    ? `git:${skin.commit}`
    : (skin.author || '');
  meta.append(leftMeta, rightMeta);

  const actions = document.createElement('div');
  actions.className = 'skin-card__actions';

  const selectBtn = document.createElement('button');
  selectBtn.type = 'button';
  selectBtn.className = isSelected ? 'btn btn--green' : 'btn btn--primary';
  selectBtn.textContent = isSelected ? '✓ Aktif Skin' : 'Seç ve Uygula';
  selectBtn.disabled = isSelected;
  selectBtn.addEventListener('click', () => selectSkin(skin.id));
  actions.append(selectBtn);

  if (!skin.builtin) {
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn btn--small';
    editBtn.textContent = '✎ Düzenle';
    editBtn.title = 'Açıları ve ayarları düzenle';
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
      title: 'Güncel Varsayılan',
      sub: 'Güncel v0.4.3 Capri',
      items: allSkins.filter((s) => s.category === 'current'),
    },
    {
      key: 'previous',
      title: 'Önceki Skinler (Git Sürüm Geçmişi)',
      sub: 'v0.1.0 ilk kesim, ham palet, v0.2 retro portreler ve v0.3 köşe introsu',
      items: allSkins.filter((s) => s.category === 'previous'),
    },
    {
      key: 'variant',
      title: 'Cyberpunk Tema Varyantları',
      sub: 'Anında renk & dış çizgi değiştiren yerleşik temalar',
      items: allSkins.filter((s) => s.category === 'variant'),
    },
    {
      key: 'custom',
      title: 'Özel Karakterlerim',
      sub: 'Senin eklediğin özel PNG karakterler ve skin paketleri',
      items: allSkins.filter((s) => s.category === 'custom'),
    },
  ];

  for (const sec of sections) {
    if (currentFilter !== 'all' && currentFilter !== sec.key) continue;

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
      p.textContent = 'Henüz özel bir karakter eklemedin. Kendi şeffaf PNG karakterini saniyeler içinde ekleyebilirsin!';
      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'btn btn--primary';
      addBtn.textContent = '＋ Yeni Karakter Ekle';
      addBtn.addEventListener('click', () => switchTab('create'));
      empty.append(p, addBtn);
      wrap.append(empty);
    } else if (sec.items.length > 0) {
      const grid = document.createElement('div');
      grid.className = 'skin-grid';
      for (const skin of sec.items) {
        grid.append(createSkinCard(skin));
      }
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
  showToast(`✓ Aktif karakter değiştirildi: ${chosen?.name || skinId}`);
}

async function deleteSkin(skin) {
  if (!window.confirm(`"${skin.name}" özel karakterini silmek istediğine emin misin?`)) return;
  const res = await host.deleteSkin(skin.id);
  if (!res?.ok) {
    showToast(`Hata: ${res?.error || 'Silinemedi'}`);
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
  activeSkinId = cfg?.skin || 'capri-default';
  if ($('#skins-dir-path')) $('#skins-dir-path').textContent = dir || '';
  updateCounts();
  renderActiveBanner();
  renderSections();
}

function setRigStatus(msg, isError = false) {
  const el = $('#rig-status');
  if (!el) return;
  if (!msg) {
    el.hidden = true;
    return;
  }
  el.textContent = msg;
  el.classList.toggle('is-error', isError);
  el.hidden = false;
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
  if (pinsEnabled && previewAngle !== 'all' && activeTestAnim === 'stop') {
    renderRigOverlay();
  }
}

function resetZoom() {
  previewZoom = 1;
  previewPanX = 0;
  previewPanY = 0;
  applyZoomTransform();
  if (pinsEnabled && previewAngle !== 'all' && activeTestAnim === 'stop') {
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

function activeJointDefs(angle = activeRigAngle()) {
  const defs = jointsForAngle(angle);
  if (!isSideAngle(angle)) return defs;
  if (sideWizardStep === 'arms') return defs.filter((d) => SIDE_ARM_KEYS.has(d.key));
  if (sideWizardStep === 'body') return defs.filter((d) => !SIDE_ARM_KEYS.has(d.key));
  return defs;
}

function updateSideWizardUI() {
  const wizard = $('#side-layer-wizard');
  if (!wizard) return;
  const show = isSideAngle(previewAngle);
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
    descEl.textContent = `Adım 1/3 (${sideLabel}): Kollar olan (T-Pose) yan görseli seç; omuz, dirsek, el ve kol kalınlıklarını ayarla.`;
    pickBtn.hidden = false;
    pickBtn.textContent = previewSprites[angle] ? `🖼️ ${sideLabel} T-Pose Değiştir…` : `🖼️ ${sideLabel} T-Pose Seç…`;
    clearBodyBtn.hidden = true;
    nextBtn.textContent = 'Sonraki: Kolsuz Gövde →';
  } else if (sideWizardStep === 'body') {
    descEl.textContent = hasBody
      ? `Adım 2/3 (${sideLabel}): Kolsuz görsel yüklü. Yüz, boyun, kalça, diz ve ayak bileğini ayarla.`
      : `Adım 2/3 (${sideLabel}): Kolların altındaki göğüs/omzun görünmesi için kolsuz yan görseli yükle.`;
    pickBtn.hidden = false;
    pickBtn.textContent = hasBody ? '🦴 Kolsuz Görseli Değiştir…' : '🦴 Kolsuz Görsel Seç…';
    clearBodyBtn.hidden = !hasBody;
    nextBtn.textContent = 'Sonraki: Birleştir ✓';
  } else {
    descEl.textContent = hasBody
      ? `Adım 3/3 (${sideLabel}): Kolsuz gövde + kollar birleştirildi! Animasyonlarla test edebilirsin.`
      : `Adım 3/3 (${sideLabel}): Ön izleme aktif. Daha temiz göğüs/omuz için 2. adıma kolsuz gövde ekleyebilirsin.`;
    pickBtn.hidden = true;
    clearBodyBtn.hidden = true;
    nextBtn.textContent = '← Adım 1: Kollar';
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
    if ($('#f-rig').value === 'custom') $('#f-rig').value = 'rigged';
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

  const layer = activeStageLayer(previewAngle);
  const canShowPins = pinsEnabled && previewAngle !== 'all' && Boolean(layer.directUrl || layer.mirrorUrl) && activeTestAnim === 'stop';
  // SVGElement does not implement HTMLElement.hidden, so toggle the HTML attribute directly.
  svg.toggleAttribute('hidden', !canShowPins);
  pinBar.hidden = !canShowPins;
  toggleBtn?.classList.toggle('is-toggled', pinsEnabled && previewAngle !== 'all');

  const isSideArmOnly = isSideAngle(previewAngle) && sideWizardStep === 'arms';
  const isSideBodyOnly = isSideAngle(previewAngle) && sideWizardStep === 'body';

  const mirrorBtn = $('#btn-mirror-rig');
  if (mirrorBtn) {
    const showMirror = canShowPins && isSideAngle(previewAngle);
    mirrorBtn.hidden = !showMirror;
    if (showMirror) {
      mirrorBtn.textContent = previewAngle === 'left' ? '⇄ Sağdan Aynala' : '⇄ Soldan Aynala';
    }
  }
  const tposeWrap = $('#rig-tpose-wrap');
  const tposeBtn = $('#btn-rig-tpose');
  if (tposeWrap) {
    tposeWrap.hidden = !canShowPins || isSideBodyOnly;
  }
  const radiiRow = $('.rig-radii-row');
  if (radiiRow) {
    radiiRow.hidden = isSideBodyOnly;
  }

  if (!canShowPins) {
    tposeBtn?.classList.toggle('is-toggled', Boolean(rigData[activeRigAngle()]?.tPose));
    return;
  }

  const angle = activeRigAngle();
  const rig = ensureAngleRig(angle);
  const tposeCheck = $('#f-tpose');
  if (tposeCheck) tposeCheck.checked = Boolean(rig.tPose);
  tposeBtn?.classList.toggle('is-toggled', Boolean(rig.tPose));
  buildPinChips(angle);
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

  // Tapered arm coverage guides (separate radius at shoulder, elbow, and hand)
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
    const grp = svgEl('g', { fill: color, opacity: 0.18, 'pointer-events': 'none' });
    addTaperedSeg(grp, sh, el, shR, elR);
    addTaperedSeg(grp, el, ha, elR, haR);
    svg.append(grp);
  };
  const showArmGuides = !isSideBodyOnly;
  const showBodyGuides = !isSideArmOnly;
  if (showArmGuides && showLeft) armGuide(rig.shoulderL, rig.elbowL, rig.handL, '#ff2152');
  if (showArmGuides && showRight) armGuide(rig.shoulderR, rig.elbowR, rig.handR, '#ffb300');

  // Skeleton guide lines
  const bone = (a, b, color, width = 1.05) => svg.append(svgEl('line', {
    x1: PX(a.x), y1: PY(a.y), x2: PX(b.x), y2: PY(b.y),
    stroke: color, 'stroke-width': (width * zScale).toFixed(2), 'stroke-linecap': 'round', opacity: 0.85,
    'pointer-events': 'none',
  }));

  // Hip horizontal guide (and leg split vertical guide on front view only)
  if (showBodyGuides) {
    svg.append(svgEl('line', {
      x1: (0.08 * vw).toFixed(2), y1: PY(rig.hipY), x2: (0.92 * vw).toFixed(2), y2: PY(rig.hipY),
      stroke: '#caa8ff', 'stroke-width': (0.9 * zScale).toFixed(2), 'stroke-dasharray': `${(2.5 * zScale).toFixed(2)} ${(2 * zScale).toFixed(2)}`, opacity: 0.9,
      'pointer-events': 'none',
    }));
  }
  if (angle === 'front') {
    svg.append(svgEl('line', {
      x1: PX(rig.legSplitX), y1: PY(rig.hipY), x2: PX(rig.legSplitX), y2: (0.96 * vh).toFixed(2),
      stroke: '#9d75ff', 'stroke-width': (0.9 * zScale).toFixed(2), 'stroke-dasharray': `${(2 * zScale).toFixed(2)} ${(2 * zScale).toFixed(2)}`, opacity: 0.85,
      'pointer-events': 'none',
    }));
  }

  if (showBodyGuides) bone(rig.face, rig.neck, '#36ff7a');
  if (angle === 'front') {
    bone(rig.neck, { x: (rig.shoulderL.x + rig.shoulderR.x) * 0.5, y: (rig.shoulderL.y + rig.shoulderR.y) * 0.5 }, '#00e5ff');
    bone(rig.shoulderL, rig.shoulderR, '#ffb300');
  } else if (angle === 'left') {
    bone(rig.neck, rig.shoulderL, '#00e5ff');
  } else {
    bone(rig.neck, rig.shoulderR, '#00e5ff');
  }
  if (showLeft) {
    if (showArmGuides) {
      bone(rig.shoulderL, rig.elbowL, '#ff2152', 1.3);
      bone(rig.elbowL, rig.handL, '#ff7096', 1.25);
    }
    if (showBodyGuides) {
      bone({ x: rig.kneeL.x, y: rig.hipY }, rig.kneeL, '#38bdf8', 1.25);
      bone(rig.kneeL, rig.ankleL, '#7dd3fc', 1.15);
    }
  }
  if (showRight) {
    if (showArmGuides) {
      bone(rig.shoulderR, rig.elbowR, '#ffb300', 1.3);
      bone(rig.elbowR, rig.handR, '#ffe066', 1.25);
    }
    if (showBodyGuides) {
      bone({ x: rig.kneeR.x, y: rig.hipY }, rig.kneeR, '#fb923c', 1.25);
      bone(rig.kneeR, rig.ankleR, '#fdba74', 1.15);
    }
  }

  // Draggable joint pins (only joints relevant to the active angle)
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
      stroke: '#120e1a',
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
  if (angle === 'left' || angle === 'right') {
    const shPt = angle === 'left' ? rig.shoulderL : rig.shoulderR;
    const haPt = angle === 'left' ? rig.handL : rig.handR;
    const dx = angle === 'left' ? (shPt.x - haPt.x) : (haPt.x - shPt.x);
    const dy = haPt.y - shPt.y;
    if (Math.hypot(dx, dy) > 0.12 && Math.atan2(dy, dx) < 0.48) rig.tPose = true;
  }
  if ($('#f-rig').value === 'custom') $('#f-rig').value = 'rigged';
  renderRigOverlay();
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
}

function currentShaderForPreview() {
  const hex = $('#f-rim').value || '#7b3dff';
  const clean = hex.replace('#', '');
  const rim = clean.length === 6
    ? [parseInt(clean.slice(0, 2), 16) / 255, parseInt(clean.slice(2, 4), 16) / 255, parseInt(clean.slice(4, 6), 16) / 255]
    : [0.48, 0.24, 1.0];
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
    setRigStatus('Önce bir sprite görseli seçmelisin.', true);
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
  };

  if (!previewRenderer) {
    previewRenderer = new SpriteRenderer(canvas, sprites, skinCfg);
    previewRenderer.resize(0.5);
  } else {
    previewRenderer.setImage(sprites, skinCfg);
    previewRenderer.resize(0.5);
  }
  previewRenderer.setAngle(effectiveAngle);
  applyZoomTransform();

  const loopAct = anim === 'walk' || anim === 'sit' ? anim : anim;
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
  if ($('#f-rig').value === 'custom') $('#f-rig').value = 'rigged';

  const rig = ensureAngleRig(angle);
  const defaultShY = angle === 'front' ? (rig.shoulderL.y + rig.shoulderR.y) * 0.5 : (angle === 'left' ? rig.shoulderL.y : rig.shoulderR.y);
  const shY = Math.max(0.24, Math.min(0.55, defaultShY));
  let leftTipX = 0.11;
  let rightTipX = 0.89;

  // Detect horizontal arm reach around shoulder height from the active sprite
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
  setRigStatus(`🧍 ${label} açı T-Pose olarak hizalandı. "Duruş" veya "Yürü" ile normal animasyonu test edebilirsin.`);
}

function mergeBodyJoints(angle, detected) {
  const cur = ensureAngleRig(angle);
  rigData[angle] = normalizeAngleRig({
    ...cur,
    face: detected.face,
    neck: detected.neck,
    hipY: detected.hipY,
    legSplitX: detected.legSplitX,
    kneeL: detected.kneeL,
    ankleL: detected.ankleL,
    kneeR: detected.kneeR,
    ankleR: detected.ankleR,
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
    $('#f-rig').value = 'rigged';
    pinsEnabled = true;
    stopRigTest();
    updateCreatorPreview();
    setRigStatus('✓ Kolsuz gövdeden kafa, kalça, diz ve ayak bileği noktaları bulundu (kol pinlerin korundu).');
    return;
  }

  const targets = previewAngle === 'all'
    ? ['front', 'left', 'right'].filter((a) => Boolean(previewSprites[a]))
    : previewAngle === 'front'
      ? ['front', 'left', 'right'].filter((a) => Boolean(previewSprites[a]) && (a === 'front' || !rigData[a]))
      : (previewSprites[previewAngle] ? [previewAngle] : []);

  if (!targets.length) {
    setRigStatus('Otomatik rig için önce en az bir açı görseli seç.', true);
    return;
  }

  for (const angle of targets) {
    const img = await loadImg(previewSprites[angle]);
    rigData[angle] = detectRigFromImage(img, angle);
  }
  $('#f-rig').value = 'rigged';
  if (previewAngle === 'all') setAngleTab('front');
  pinsEnabled = true;
  stopRigTest();
  updateCreatorPreview();
  const labels = targets.map((a) => (a === 'front' ? 'Ön' : a === 'left' ? 'Sol' : 'Sağ')).join(', ');
  setRigStatus(`✓ Silüet analiziyle otomatik rig oluşturuldu (${labels}). Pinleri sürükleyerek ince ayar yapabilirsin.`);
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
    setRigStatus('🤖 Kolsuz gövde AI ile analiz ediliyor…');
    try {
      const img = await loadImg(bodyUrl);
      const res = await host.detectSkinPoseAI({ dataUrl: imageToResizedPngDataUrl(img, 512), angle: previewAngle });
      if (!res?.ok) {
        setRigStatus(res?.error || 'AI Pose Tespiti başarısız.', true);
        return;
      }
      mergeBodyJoints(previewAngle, normalizeAngleRig(res.rig, previewAngle));
      $('#f-rig').value = 'rigged';
      pinsEnabled = true;
      stopRigTest();
      updateCreatorPreview();
      setRigStatus(`✓ Kolsuz gövde AI Tespiti tamamlandı (${res.provider} / ${res.model}). Kol pinlerin korundu.`);
    } finally {
      btn.disabled = false;
    }
    return;
  }

  const targets = previewAngle === 'all'
    ? ['front', 'left', 'right'].filter((a) => Boolean(previewSprites[a]))
    : (previewSprites[previewAngle] ? [previewAngle] : []);

  if (!targets.length) {
    setRigStatus('AI Pose Tespiti için önce en az bir açı görseli seç.', true);
    return;
  }

  const btn = $('#btn-autorig-ai');
  btn.disabled = true;
  setRigStatus('🤖 AI Pose Tespiti çalışıyor, lütfen bekle…');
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
      rigData[angle] = normalizeAngleRig(res.rig, angle);
      lastMeta = `${res.provider} / ${res.model}`;
    }
    $('#f-rig').value = 'rigged';
    if (previewAngle === 'all') setAngleTab('front');
    pinsEnabled = true;
    stopRigTest();
    updateCreatorPreview();
    const labels = targets.map((a) => (a === 'front' ? 'Ön' : a === 'left' ? 'Sol' : 'Sağ')).join(', ');
    setRigStatus(`✓ AI Pose Tespiti tamamlandı (${labels} · ${lastMeta}).`);
  } finally {
    btn.disabled = false;
  }
}

// ---------- Creator / Editor Preview ----------
function computePreviewFilter() {
  const hue = Number($('#f-hue').value) || 0;
  const grade = Number($('#f-grade').value) || 0;
  const rimHex = $('#f-rim').value || '#7b3dff';
  const filters = [];
  if (Math.abs(hue) > 0.001) filters.push(`hue-rotate(${Math.round(hue * 360)}deg)`);
  if (grade > 0.01) filters.push(`saturate(${(1 + grade * 0.35).toFixed(2)})`);
  filters.push(`drop-shadow(-3px 3px 0 ${rimHex})`);
  return filters.join(' ');
}

function updateCreatorPreview() {
  const name = $('#f-name').value.trim() || 'Yeni Karakter';
  const rig = $('#f-rig').value;
  const hue = Number($('#f-hue').value) || 0;
  const sparkle = Number($('#f-sparkle').value) || 0;
  const grade = Number($('#f-grade').value) || 0;

  $('#v-hue').textContent = `${Math.round(hue * 360)}°`;
  $('#v-sparkle').textContent = sparkle.toFixed(2);
  $('#v-grade').textContent = grade.toFixed(2);
  $('#preview-name').textContent = $('#f-charname').value.trim() || name;
  $('#preview-rig').textContent = `RIG: ${rig.toUpperCase()}`;

  const filterCss = computePreviewFilter();
  const { front, left, right, face } = previewSprites;

  const activeAngles = ['Ön', left ? 'Sol' : null, right ? 'Sağ' : null].filter(Boolean);
  const count = (front ? 1 : 0) + (left ? 1 : 0) + (right ? 1 : 0);
  $('#preview-angles-summary').textContent = `Açılar: ${front ? activeAngles.join(' · ') : 'Yok'} (${count}/3)`;
  updateSideWizardUI();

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
      $('#preview-placeholder-text').textContent = isBodyLayer
        ? `${angleLabel} açı için henüz kolsuz gövde görseli yüklenmedi (yukarıdan seçebilirsin).`
        : `${angleLabel} açı görseli henüz seçilmedi.`;
    }
  }
  renderRigOverlay();

  const faceImg = $('#preview-face');
  const faceEmpty = $('#preview-face-empty');
  const faceSrc = face || front;
  if (faceSrc) {
    faceImg.src = faceSrc;
    faceImg.hidden = false;
    faceEmpty.hidden = true;
  } else {
    faceImg.hidden = true;
    faceEmpty.hidden = false;
  }

  $('#btn-clear-left').hidden = !previewSprites.left;
  $('#btn-clear-right').hidden = !previewSprites.right;
  $('#btn-clear-face').hidden = !previewSprites.face;
}

function resetCreatorForm() {
  stopRigTest();
  editingSkinId = null;
  $('#create-form').reset();
  selectedSpritePath = '';
  selectedLeftPath = '';
  selectedRightPath = '';
  selectedLeftBodyPath = '';
  selectedRightBodyPath = '';
  selectedFacePath = '';
  previewSprites = { front: '', left: '', right: '', leftBody: '', rightBody: '', face: '' };
  clearAngleFlags = { left: false, right: false, leftBody: false, rightBody: false, face: false };
  rigData = { front: null, left: null, right: null };
  sideWizardStep = 'arms';
  pinsEnabled = false;
  resetZoom();
  setRigStatus('');
  $('#creator-title').textContent = 'Skin Editörü — Yeni Karakter Oluştur';
  $('#btn-cancel-edit').hidden = true;
  $('#edit-banner').hidden = true;
  $('#btn-create-submit').textContent = '✓ Karakteri Kaydet ve Ekle';
  $('#f-sprite-label').textContent = 'Henüz seçilmedi';
  $('#f-sprite-label').title = '';
  $('#f-left-label').textContent = 'Opsiyonel (yoksa ön/sağ aynalanır)';
  $('#f-left-label').title = '';
  $('#f-right-label').textContent = 'Opsiyonel (yoksa ön/sol aynalanır)';
  $('#f-right-label').title = '';
  $('#f-face-label').textContent = 'Opsiyonel (yoksa ön sprite kullanılır)';
  $('#f-face-label').title = '';
  $('#create-error').hidden = true;
  updateCreatorPreview();
}

function startEditSkin(skin) {
  resetCreatorForm();
  editingSkinId = skin.id;
  $('#creator-title').textContent = 'Skin Editörü — Karakteri Düzenle';
  $('#btn-cancel-edit').hidden = false;
  $('#edit-banner').hidden = false;
  $('#edit-banner-name').textContent = skin.name;
  $('#btn-create-submit').textContent = '✓ Değişiklikleri Kaydet';

  $('#f-name').value = skin.name || '';
  $('#f-charname').value = skin.characterName || '';
  $('#f-desc').value = skin.description || '';
  $('#f-persona').value = skin.persona || '';
  $('#f-rig').value = skin.rigMode || 'custom';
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
  previewSprites.face = (skin.portraitUrl && skin.portraitUrl !== angles.front) ? skin.portraitUrl : '';
  rigData = normalizeRig(skin.rig);
  pinsEnabled = skin.rigMode === 'rigged';

  $('#f-sprite-label').textContent = angles.front ? 'Mevcut ön görsel korunuyor' : 'Henüz seçilmedi';
  $('#f-left-label').textContent = angles.left ? 'Mevcut sol açı yüklü' : 'Opsiyonel (yoksa ön/sağ aynalanır)';
  $('#f-right-label').textContent = angles.right ? 'Mevcut sağ açı yüklü' : 'Opsiyonel (yoksa ön/sol aynalanır)';
  $('#f-face-label').textContent = previewSprites.face ? 'Mevcut portre yüklü' : 'Opsiyonel (yoksa ön sprite kullanılır)';

  updateCreatorPreview();
  switchTab('create');
}

async function bindEvents() {
  // Tabs
  for (const btn of $$('.tab')) {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  }

  // Filters
  for (const btn of $$('.filter-btn')) {
    btn.addEventListener('click', () => {
      currentFilter = btn.dataset.filter;
      for (const b of $$('.filter-btn')) b.classList.toggle('is-active', b === btn);
      renderSections();
    });
  }

  $('#btn-refresh').addEventListener('click', async () => {
    await refresh();
    showToast('✓ Skin listesi güncellendi');
  });

  $('#btn-folder').addEventListener('click', () => host.openSkinsDir());
  $('#btn-open-folder-guide').addEventListener('click', () => host.openSkinsDir());
  $('#btn-go-create').addEventListener('click', () => switchTab('create'));

  $('#btn-make-template').addEventListener('click', async () => {
    const res = await host.createSkinTemplate();
    if (res?.ok) showToast(`✓ Şablon klasörü oluşturuldu ve açıldı!`);
  });

  $('#btn-copy-json').addEventListener('click', async () => {
    const text = $('#sample-json').textContent;
    await navigator.clipboard.writeText(text).catch(() => {});
    const btn = $('#btn-copy-json');
    btn.textContent = '✓ Kopyalandı';
    setTimeout(() => { btn.textContent = '📋 Kopyala'; }, 1600);
  });

  // Creator / Editor angle preview tabs & clickable trio slots
  for (const btn of $$('.angle-tab')) {
    btn.addEventListener('click', () => {
      stopRigTest();
      setAngleTab(btn.dataset.angle || 'all');
    });
  }
  for (const slot of $$('.preview-slot[data-angle]')) {
    slot.addEventListener('click', () => {
      stopRigTest();
      setAngleTab(slot.dataset.angle || 'front');
    });
  }

  // Re-sync SVG aspect & zoom clamp once sprite finishes loading
  $('#preview-sprite')?.addEventListener('load', () => {
    renderRigOverlay();
    applyZoomTransform();
  });

  // Zoom & Pan controls for preview stage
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

  previewStage?.addEventListener('pointerdown', (e) => {
    if (previewAngle === 'all' && activeTestAnim === 'stop') return;
    const canLeftPan = e.button === 0 && (spacePanHeld || !pinsEnabled || activeTestAnim !== 'stop');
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
    if (!activePan) return;
    previewPanX = activePan.origX + (e.clientX - activePan.startX);
    previewPanY = activePan.origY + (e.clientY - activePan.startY);
    applyZoomTransform();
  });

  const endPan = () => {
    if (!activePan) return;
    activePan = null;
    previewStage?.classList.remove('is-panning');
  };
  previewStage?.addEventListener('pointerup', endPan);
  previewStage?.addEventListener('pointercancel', endPan);

  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Space') return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;
    if ($('#tab-create')?.hidden) return;
    if (previewAngle === 'all' && activeTestAnim === 'stop') return;
    e.preventDefault();
    spacePanHeld = true;
    previewStage?.classList.add('is-space-pan');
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

  // Auto-rigging & Manual Pin Controls
  buildPinChips();
  $('#btn-autorig-silhouette').addEventListener('click', () => runAutoRigSilhouette());
  $('#btn-autorig-ai').addEventListener('click', () => runAutoRigAI());
  $('#btn-rig-tpose')?.addEventListener('click', () => applyTPoseRig());
  $('#f-tpose')?.addEventListener('change', (e) => {
    const rig = ensureAngleRig(activeRigAngle());
    rig.tPose = Boolean(e.target.checked);
    if ($('#f-rig').value === 'custom') $('#f-rig').value = 'rigged';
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
      if ($('#f-rig').value === 'custom') $('#f-rig').value = 'rigged';
    }
    updateCreatorPreview();
  });
  $('#btn-rig-reset').addEventListener('click', () => {
    const angle = activeRigAngle();
    rigData[angle] = defaultAngleRig(angle);
    stopRigTest();
    updateCreatorPreview();
    setRigStatus(`↺ ${angle === 'front' ? 'Ön' : angle === 'left' ? 'Sol' : 'Sağ'} açı rig noktaları varsayılana sıfırlandı.`);
  });
  $('#btn-mirror-rig')?.addEventListener('click', () => {
    const angle = activeRigAngle();
    if (angle !== 'left' && angle !== 'right') return;
    const other = angle === 'left' ? 'right' : 'left';
    const source = rigData[other] || rigData.front || defaultAngleRig(other);
    rigData[angle] = mirrorAngleRig(source, angle);
    if ($('#f-rig').value === 'custom') $('#f-rig').value = 'rigged';
    stopRigTest();
    renderRigOverlay();
    setRigStatus(`⇄ ${other === 'left' ? 'Sol' : 'Sağ'} açı rig noktaları ${angle === 'left' ? 'Sol' : 'Sağ'} açıya aynalandı.`);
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
      if ($('#f-rig').value === 'custom') $('#f-rig').value = 'rigged';
      renderRigOverlay();
    });
  }

  for (const btn of $$('.side-step-btn')) {
    btn.addEventListener('click', () => setSideWizardStep(btn.dataset.step || 'arms'));
  }

  $('#btn-pick-side-layer')?.addEventListener('click', async () => {
    if (!isSideAngle(previewAngle)) return;
    if (sideWizardStep === 'arms') {
      $(previewAngle === 'left' ? '#btn-pick-left' : '#btn-pick-right')?.click();
      return;
    }
    const sideLabel = previewAngle === 'left' ? 'Sol' : 'Sağ';
    const picked = await host.pickSkinImage(`${sideLabel} Kolsuz Gövde Sprite Seç (PNG / WEBP)`);
    if (!picked) return;
    const bKey = bodySpriteKey(previewAngle);
    if (previewAngle === 'left') selectedLeftBodyPath = picked.filePath;
    else selectedRightBodyPath = picked.filePath;
    previewSprites[bKey] = picked.dataUrl;
    clearAngleFlags[bKey] = false;
    pinsEnabled = true;
    stopRigTest();
    updateCreatorPreview();
    setRigStatus(`🦴 ${sideLabel} kolsuz gövde yüklendi. Şimdi kafa, boyun, kalça, diz ve ayak bileği pinlerini ayarlayabilirsin.`);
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

  for (const btn of $$('.rig-test-btn')) {
    btn.addEventListener('click', () => startRigTest(btn.dataset.anim));
  }

  const rigSvg = $('#rig-overlay');
  const svgCoords = (e) => {
    const rect = rigSvg.getBoundingClientRect();
    return {
      nx: (e.clientX - rect.left) / Math.max(1, rect.width),
      ny: (e.clientY - rect.top) / Math.max(1, rect.height),
    };
  };
  rigSvg.addEventListener('pointerdown', (e) => {
    if (!pinsEnabled || previewAngle === 'all') return;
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

  // Creator file pickers
  $('#btn-pick-sprite').addEventListener('click', async () => {
    const picked = await host.pickSkinImage('Ön Açı Karakter Sprite Seç (PNG / WEBP)');
    if (!picked) return;
    selectedSpritePath = picked.filePath;
    previewSprites.front = picked.dataUrl;
    $('#f-sprite-label').textContent = picked.name;
    $('#f-sprite-label').title = picked.filePath;
    updateCreatorPreview();
  });

  $('#btn-pick-left').addEventListener('click', async () => {
    const picked = await host.pickSkinImage('Sol Açı Karakter Sprite Seç (PNG / WEBP)');
    if (!picked) return;
    selectedLeftPath = picked.filePath;
    previewSprites.left = picked.dataUrl;
    clearAngleFlags.left = false;
    rigData.left = null;
    $('#f-left-label').textContent = picked.name;
    $('#f-left-label').title = picked.filePath;
    updateCreatorPreview();
  });

  $('#btn-clear-left').addEventListener('click', () => {
    selectedLeftPath = '';
    previewSprites.left = '';
    clearAngleFlags.left = true;
    rigData.left = null;
    $('#f-left-label').textContent = 'Kaldırıldı (opsiyonel)';
    $('#f-left-label').title = '';
    updateCreatorPreview();
  });

  $('#btn-pick-right').addEventListener('click', async () => {
    const picked = await host.pickSkinImage('Sağ Açı Karakter Sprite Seç (PNG / WEBP)');
    if (!picked) return;
    selectedRightPath = picked.filePath;
    previewSprites.right = picked.dataUrl;
    clearAngleFlags.right = false;
    rigData.right = null;
    $('#f-right-label').textContent = picked.name;
    $('#f-right-label').title = picked.filePath;
    updateCreatorPreview();
  });

  $('#btn-clear-right').addEventListener('click', () => {
    selectedRightPath = '';
    previewSprites.right = '';
    clearAngleFlags.right = true;
    rigData.right = null;
    $('#f-right-label').textContent = 'Kaldırıldı (opsiyonel)';
    $('#f-right-label').title = '';
    updateCreatorPreview();
  });

  $('#btn-pick-face').addEventListener('click', async () => {
    const picked = await host.pickSkinImage('Yüz Portresi Seç (256×256 PNG)');
    if (!picked) return;
    selectedFacePath = picked.filePath;
    previewSprites.face = picked.dataUrl;
    clearAngleFlags.face = false;
    $('#f-face-label').textContent = picked.name;
    $('#f-face-label').title = picked.filePath;
    updateCreatorPreview();
  });

  $('#btn-clear-face').addEventListener('click', () => {
    selectedFacePath = '';
    previewSprites.face = '';
    clearAngleFlags.face = true;
    $('#f-face-label').textContent = 'Kaldırıldı (opsiyonel)';
    $('#f-face-label').title = '';
    updateCreatorPreview();
  });

  for (const id of ['#f-name', '#f-charname', '#f-rig', '#f-hue', '#f-sparkle', '#f-grade', '#f-rim']) {
    $(id).addEventListener('input', updateCreatorPreview);
    $(id).addEventListener('change', updateCreatorPreview);
  }

  $('#create-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('#create-error');
    errEl.hidden = true;

    const name = $('#f-name').value.trim();
    if (!name) {
      errEl.textContent = 'Lütfen bir karakter / skin adı gir.';
      errEl.hidden = false;
      return;
    }
    if (!editingSkinId && !selectedSpritePath) {
      errEl.textContent = 'Lütfen şeffaf arka planlı bir ön açı sprite PNG/WEBP dosyası seç.';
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
      showToast(isEdit ? `✓ Karakter güncellendi: ${res.skin.name}` : `✓ Yeni karakter eklendi: ${res.skin.name}`);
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
refresh();

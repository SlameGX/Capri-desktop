// Normalized 2D Skeleton Rig schema & helpers (shared across Skin Studio & SpriteRenderer).
// All joint coordinates are normalized [0..1] in texture image space (0,0 = top-left, 1,1 = bottom-right).

export const RIG_ANGLES = ['front', 'left', 'right'];

export const DEFAULT_MOUTH_COLOR = '#521826';
export const DEFAULT_EYELID_COLOR = '#f6d7c3';
export const MOUTH_JOINT_DEF = { key: 'mouth', label: 'Ağız', color: '#ff6b9d', type: 'point', optional: true };
export const EYE_L_JOINT_DEF = { key: 'eyeL', label: 'Sol Göz', sideLabel: 'Göz', color: '#38bdf8', type: 'point', side: 'left', optional: true };
export const EYE_R_JOINT_DEF = { key: 'eyeR', label: 'Sağ Göz', sideLabel: 'Göz', color: '#22d3ee', type: 'point', side: 'right', optional: true };

export const JOINT_DEFS = [
  { key: 'face', label: 'Kafa / Yüz', color: '#36ff7a', type: 'point' },
  { key: 'neck', label: 'Boyun', color: '#00e5ff', type: 'point' },
  { key: 'shoulderL', label: 'Sol Omuz', sideLabel: 'Omuz', color: '#ff2152', type: 'point', side: 'left' },
  { key: 'elbowL', label: 'Sol Dirsek', sideLabel: 'Dirsek', color: '#ff4d79', type: 'point', side: 'left' },
  { key: 'handL', label: 'Sol El', sideLabel: 'El', color: '#ff7096', type: 'point', side: 'left' },
  { key: 'shoulderR', label: 'Sağ Omuz', sideLabel: 'Omuz', color: '#ffb300', type: 'point', side: 'right' },
  { key: 'elbowR', label: 'Sağ Dirsek', sideLabel: 'Dirsek', color: '#ffd166', type: 'point', side: 'right' },
  { key: 'handR', label: 'Sağ El', sideLabel: 'El', color: '#ffe066', type: 'point', side: 'right' },
  { key: 'hipY', label: 'Kalça Çizgisi', color: '#caa8ff', type: 'lineY' },
  { key: 'legSplitX', label: 'Bacak Ayrımı', color: '#9d75ff', type: 'lineX', side: 'front' },
  { key: 'kneeL', label: 'Sol Diz', sideLabel: 'Diz', color: '#38bdf8', type: 'point', side: 'left' },
  { key: 'ankleL', label: 'Sol Ayak Bileği', sideLabel: 'Ayak Bileği', color: '#7dd3fc', type: 'point', side: 'left' },
  { key: 'kneeR', label: 'Sağ Diz', sideLabel: 'Diz', color: '#fb923c', type: 'point', side: 'right' },
  { key: 'ankleR', label: 'Sağ Ayak Bileği', sideLabel: 'Ayak Bileği', color: '#fdba74', type: 'point', side: 'right' },
];

export function jointsForAngle(angle = 'front', { includeMouth = false, includeEyes = false } = {}) {
  let defs;
  if (angle === 'left') {
    defs = JOINT_DEFS
      .filter((d) => !d.side || d.side === 'left')
      .map((d) => ({ ...d, label: d.sideLabel || d.label }));
  } else if (angle === 'right') {
    defs = JOINT_DEFS
      .filter((d) => !d.side || d.side === 'right')
      .map((d) => ({ ...d, label: d.sideLabel || d.label }));
  } else {
    defs = [...JOINT_DEFS];
  }
  let insertAt = defs.findIndex((d) => d.key === 'face');
  insertAt = insertAt >= 0 ? insertAt + 1 : 0;
  if (includeEyes) {
    const eyeDefs = angle === 'left'
      ? [{ ...EYE_L_JOINT_DEF, label: EYE_L_JOINT_DEF.sideLabel }]
      : angle === 'right'
        ? [{ ...EYE_R_JOINT_DEF, label: EYE_R_JOINT_DEF.sideLabel }]
        : [{ ...EYE_L_JOINT_DEF }, { ...EYE_R_JOINT_DEF }];
    defs.splice(insertAt, 0, ...eyeDefs);
    insertAt += eyeDefs.length;
  }
  if (includeMouth) {
    defs.splice(insertAt, 0, { ...MOUTH_JOINT_DEF });
  }
  return defs;
}

export function normalizeHexColor(raw, fallback) {
  if (typeof raw === 'string' && /^#?[0-9a-f]{6}$/i.test(raw.trim())) {
    const clean = raw.trim().replace('#', '').toLowerCase();
    return `#${clean}`;
  }
  return fallback;
}

export function normalizeMouthColor(raw, fallback = DEFAULT_MOUTH_COLOR) {
  return normalizeHexColor(raw, fallback);
}

export function normalizeEyelidColor(raw, fallback = DEFAULT_EYELID_COLOR) {
  return normalizeHexColor(raw, fallback);
}

export function defaultMouthFor(angle = 'front', face = null, neck = null) {
  const f = face || (angle === 'left' ? { x: 0.45, y: 0.23 } : angle === 'right' ? { x: 0.55, y: 0.23 } : { x: 0.50, y: 0.23 });
  const n = neck || (angle === 'left' ? { x: 0.48, y: 0.32 } : angle === 'right' ? { x: 0.52, y: 0.32 } : { x: 0.50, y: 0.32 });
  const xOff = angle === 'left' ? -0.028 : angle === 'right' ? 0.028 : 0;
  return {
    x: clamp01(f.x + xOff, f.x),
    y: clamp01(f.y + Math.max(0.024, (n.y - f.y) * 0.42), 0.265),
  };
}

export function defaultEyesFor(angle = 'front', face = null, neck = null) {
  const f = face || (angle === 'left' ? { x: 0.45, y: 0.23 } : angle === 'right' ? { x: 0.55, y: 0.23 } : { x: 0.50, y: 0.23 });
  const n = neck || (angle === 'left' ? { x: 0.48, y: 0.32 } : angle === 'right' ? { x: 0.52, y: 0.32 } : { x: 0.50, y: 0.32 });
  const headSpan = Math.max(0.055, n.y - f.y);
  const eyeY = clamp01(f.y - headSpan * 0.04, 0.22);
  if (angle === 'left') {
    const pt = { x: clamp01(f.x - 0.004, 0.446), y: eyeY };
    return { eyeL: pt, eyeR: { ...pt } };
  }
  if (angle === 'right') {
    const pt = { x: clamp01(f.x + 0.004, 0.554), y: eyeY };
    return { eyeL: { ...pt }, eyeR: pt };
  }
  const dx = clampRange(headSpan * 0.52, 0.036, 0.072, 0.048);
  return {
    eyeL: { x: clamp01(f.x - dx, 0.452), y: eyeY },
    eyeR: { x: clamp01(f.x + dx, 0.548), y: eyeY },
  };
}

function clamp01(v, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0.01, Math.min(0.99, n));
}

function clampRange(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function normPt(pt, fb) {
  if (!pt || typeof pt !== 'object') return { x: fb.x, y: fb.y };
  return {
    x: clamp01(pt.x, fb.x),
    y: clamp01(pt.y, fb.y),
  };
}

export function defaultAngleRig(angle = 'front') {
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
  };
}

function midPt(a, b) {
  return { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
}

function defaultAnkleFromKnee(knee, fb) {
  return { x: knee.x, y: clamp01(Math.max(knee.y + 0.14, fb.y), fb.y) };
}

export function normalizeAngleRig(raw, angle = 'front') {
  const fb = defaultAngleRig(angle);
  if (!raw || typeof raw !== 'object') return fb;
  const profile = raw.profile === 'side' || raw.profile === 'front' ? raw.profile : fb.profile;
  const face = normPt(raw.face, fb.face);
  const neck = normPt(raw.neck, fb.neck);
  const fbMouth = defaultMouthFor(angle, face, neck);
  const fbEyes = defaultEyesFor(angle, face, neck);
  const shoulderL = normPt(raw.shoulderL, fb.shoulderL);
  const handL = normPt(raw.handL, fb.handL);
  const shoulderR = normPt(raw.shoulderR, fb.shoulderR);
  const handR = normPt(raw.handR, fb.handR);
  const kneeL = normPt(raw.kneeL, fb.kneeL);
  const kneeR = normPt(raw.kneeR, fb.kneeR);
  const armRadius = clampRange(raw.armRadius, 0.015, 0.28, fb.armRadius);
  const hasLegacyArmR = raw.armRadius !== undefined && Number.isFinite(Number(raw.armRadius));
  const shoulderRadius = clampRange(raw.shoulderRadius, 0.015, 0.28, hasLegacyArmR ? armRadius : fb.shoulderRadius);
  const elbowRadius = clampRange(raw.elbowRadius, 0.015, 0.28, hasLegacyArmR ? armRadius : fb.elbowRadius);
  const handRadius = clampRange(raw.handRadius, 0.015, 0.28, hasLegacyArmR ? armRadius : fb.handRadius);
  return {
    profile,
    face,
    neck,
    mouthEnabled: Boolean(raw.mouthEnabled),
    mouth: normPt(raw.mouth, fbMouth),
    mouthWidth: clampRange(raw.mouthWidth, 0.015, 0.22, fb.mouthWidth),
    mouthHeight: clampRange(raw.mouthHeight, 0.008, 0.14, fb.mouthHeight),
    mouthColor: normalizeMouthColor(raw.mouthColor, fb.mouthColor),
    eyesEnabled: Boolean(raw.eyesEnabled),
    eyeL: normPt(raw.eyeL, fbEyes.eyeL),
    eyeR: normPt(raw.eyeR, fbEyes.eyeR),
    eyeWidth: clampRange(raw.eyeWidth, 0.015, 0.22, fb.eyeWidth),
    eyeHeight: clampRange(raw.eyeHeight, 0.008, 0.14, fb.eyeHeight),
    eyelidColor: normalizeEyelidColor(raw.eyelidColor, fb.eyelidColor),
    shoulderL,
    elbowL: normPt(raw.elbowL, midPt(shoulderL, handL)),
    handL,
    shoulderR,
    elbowR: normPt(raw.elbowR, midPt(shoulderR, handR)),
    handR,
    armRadius: +((shoulderRadius + elbowRadius + handRadius) / 3).toFixed(4),
    shoulderRadius,
    elbowRadius,
    handRadius,
    tPose: Boolean(raw.tPose),
    hipY: clampRange(raw.hipY, 0.32, 0.82, fb.hipY),
    legSplitX: clamp01(raw.legSplitX, fb.legSplitX),
    kneeL,
    ankleL: normPt(raw.ankleL, defaultAnkleFromKnee(kneeL, fb.ankleL)),
    kneeR,
    ankleR: normPt(raw.ankleR, defaultAnkleFromKnee(kneeR, fb.ankleR)),
  };
}

export function normalizeRig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    front: src.front ? normalizeAngleRig(src.front, 'front') : null,
    left: src.left ? normalizeAngleRig(src.left, 'left') : null,
    right: src.right ? normalizeAngleRig(src.right, 'right') : null,
  };
}

export function mirrorAngleRig(rig, targetAngle = 'right') {
  const base = normalizeAngleRig(rig, targetAngle);
  const mx = (pt) => ({ x: clamp01(1 - pt.x, pt.x), y: pt.y });
  return {
    ...base,
    profile: targetAngle === 'front' ? 'front' : 'side',
    tPose: Boolean(base.tPose),
    face: mx(base.face),
    neck: mx(base.neck),
    mouthEnabled: Boolean(base.mouthEnabled),
    mouth: mx(base.mouth),
    mouthWidth: base.mouthWidth,
    mouthHeight: base.mouthHeight,
    mouthColor: base.mouthColor,
    eyesEnabled: Boolean(base.eyesEnabled),
    eyeL: mx(base.eyeR),
    eyeR: mx(base.eyeL),
    eyeWidth: base.eyeWidth,
    eyeHeight: base.eyeHeight,
    eyelidColor: base.eyelidColor,
    shoulderL: mx(base.shoulderR),
    elbowL: mx(base.elbowR),
    handL: mx(base.handR),
    shoulderR: mx(base.shoulderL),
    elbowR: mx(base.elbowL),
    handR: mx(base.handL),
    legSplitX: clamp01(1 - base.legSplitX, 0.5),
    kneeL: mx(base.kneeR),
    ankleL: mx(base.ankleR),
    kneeR: mx(base.kneeL),
    ankleR: mx(base.ankleL),
  };
}

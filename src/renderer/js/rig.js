// Normalized 2D Skeleton Rig schema & helpers (shared across Skin Studio & SpriteRenderer).
// All joint coordinates are normalized [0..1] in texture image space (0,0 = top-left, 1,1 = bottom-right).

export const RIG_ANGLES = ['front', 'left', 'right'];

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

export function jointsForAngle(angle = 'front') {
  if (angle === 'left') {
    return JOINT_DEFS
      .filter((d) => !d.side || d.side === 'left')
      .map((d) => ({ ...d, label: d.sideLabel || d.label }));
  }
  if (angle === 'right') {
    return JOINT_DEFS
      .filter((d) => !d.side || d.side === 'right')
      .map((d) => ({ ...d, label: d.sideLabel || d.label }));
  }
  return JOINT_DEFS;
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
    face: normPt(raw.face, fb.face),
    neck: normPt(raw.neck, fb.neck),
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

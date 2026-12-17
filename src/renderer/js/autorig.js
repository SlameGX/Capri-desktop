// Local Silhouette & Anatomy Auto-Rigging Engine (0 external dependencies, runs offline in <50ms).
import { defaultAngleRig, normalizeAngleRig } from './rig.js';

const ALPHA_CUT = 24;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function extractIslands(rgba, width, y, minX, maxX) {
  const islands = [];
  let inRun = false;
  let start = 0;
  let count = 0;
  let sumX = 0;
  for (let x = minX; x <= maxX; x++) {
    const a = rgba[(y * width + x) * 4 + 3];
    const opaque = a > ALPHA_CUT;
    if (opaque) {
      count++;
      sumX += x;
      if (!inRun) {
        inRun = true;
        start = x;
      }
    } else if (inRun) {
      // Allow 1px anti-aliased gap inside a run? Keep strict >= 2px gap by merging 1px gaps later if needed
      inRun = false;
      islands.push({ start, end: x - 1, len: x - start, mid: (start + x - 1) * 0.5 });
    }
  }
  if (inRun) {
    islands.push({ start, end: maxX, len: maxX - start + 1, mid: (start + maxX) * 0.5 });
  }
  // Merge islands separated by only 1 transparent pixel (anti-aliased edge noise)
  const merged = [];
  for (const isl of islands) {
    const prev = merged[merged.length - 1];
    if (prev && isl.start - prev.end <= 2) {
      prev.end = isl.end;
      prev.len = prev.end - prev.start + 1;
      prev.mid = (prev.start + prev.end) * 0.5;
    } else {
      merged.push({ ...isl });
    }
  }
  return {
    islands: merged,
    count,
    left: merged.length ? merged[0].start : minX,
    right: merged.length ? merged[merged.length - 1].end : maxX,
    centerX: count > 0 ? sumX / count : (minX + maxX) * 0.5,
  };
}

export function detectRigFromRgba(rgba, width, height, angle = 'front') {
  if (!rgba || width < 8 || height < 12) return defaultAngleRig(angle);

  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rgba[(y * width + x) * 4 + 3] > ALPHA_CUT) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX <= minX || maxY <= minY) return defaultAngleRig(angle);

  const bodyW = maxX - minX + 1;
  const bodyH = maxY - minY + 1;
  if (bodyW < 8 || bodyH < 12) return defaultAngleRig(angle);

  const rows = new Array(height);
  for (let y = minY; y <= maxY; y++) {
    rows[y] = extractIslands(rgba, width, y, minX, maxX);
  }

  const smoothCount = (y, rad = 2) => {
    let s = 0;
    let n = 0;
    for (let dy = -rad; dy <= rad; dy++) {
      const yy = clamp(y + dy, minY, maxY);
      s += rows[yy].count;
      n++;
    }
    return s / Math.max(1, n);
  };

  const smoothCenter = (y, rad = 3) => {
    let s = 0;
    let w = 0;
    for (let dy = -rad; dy <= rad; dy++) {
      const yy = clamp(y + dy, minY, maxY);
      if (rows[yy].count > 0) {
        s += rows[yy].centerX * rows[yy].count;
        w += rows[yy].count;
      }
    }
    return w > 0 ? s / w : (minX + maxX) * 0.5;
  };

  // 1. Head & Neck detection
  let maxHeadCount = 1;
  const headScanEnd = Math.round(minY + bodyH * 0.30);
  for (let y = Math.round(minY + bodyH * 0.04); y <= headScanEnd; y++) {
    const c = smoothCount(y, 1);
    if (c > maxHeadCount) maxHeadCount = c;
  }

  let bestNeckY = Math.round(minY + bodyH * 0.30);
  let bestNeckScore = Infinity;
  const neckStart = Math.round(minY + bodyH * 0.16);
  const neckEnd = Math.round(minY + bodyH * 0.43);
  for (let y = neckStart; y <= neckEnd; y++) {
    const relY = (y - minY) / bodyH;
    const normWidth = smoothCount(y, 2) / maxHeadCount;
    const score = normWidth + 0.48 * Math.abs(relY - 0.29);
    if (score < bestNeckScore) {
      bestNeckScore = score;
      bestNeckY = y;
    }
  }

  const neckX = smoothCenter(bestNeckY, 3);
  const faceY = minY + (bestNeckY - minY) * 0.58;
  const faceX = smoothCenter(Math.round(faceY), 3);
  const mouthY = clamp(faceY + (bestNeckY - faceY) * 0.44, faceY + 2, bestNeckY - 1);
  const mouthRow = rows[clamp(Math.round(mouthY), minY, maxY)];
  const mouthX = angle === 'left'
    ? (mouthRow ? mouthRow.left + (mouthRow.right - mouthRow.left) * 0.26 : faceX)
    : angle === 'right'
      ? (mouthRow ? mouthRow.left + (mouthRow.right - mouthRow.left) * 0.74 : faceX)
      : faceX;
  const eyeY = clamp(faceY - (bestNeckY - faceY) * 0.06, minY + 2, mouthY - 2);
  const eyeRow = rows[clamp(Math.round(eyeY), minY, maxY)];
  const eyeSpan = eyeRow ? Math.max(4, eyeRow.right - eyeRow.left) : maxHeadCount;
  const eyeLX = angle === 'left'
    ? (eyeRow ? eyeRow.left + eyeSpan * 0.34 : faceX)
    : angle === 'right'
      ? (eyeRow ? eyeRow.left + eyeSpan * 0.66 : faceX)
      : clamp(faceX - eyeSpan * 0.20, minX + 2, faceX - 2);
  const eyeRX = angle === 'left'
    ? eyeLX
    : angle === 'right'
      ? eyeLX
      : clamp(faceX + eyeSpan * 0.20, faceX + 2, maxX - 2);

  // 2. Hip & Leg separation detection
  const minLegLen = Math.max(2, bodyW * 0.045);
  const legRows = [];
  const legScanStart = Math.round(minY + bodyH * 0.44);
  const legScanEnd = Math.round(minY + bodyH * 0.90);

  for (let y = legScanStart; y <= legScanEnd; y++) {
    const big = rows[y].islands.filter((isl) => isl.len >= minLegLen);
    if (big.length >= 2) {
      // Pick the two widest islands, ordered left to right
      const sorted = [...big].sort((a, b) => b.len - a.len).slice(0, 2).sort((a, b) => a.mid - b.mid);
      const gap = sorted[1].start - sorted[0].end;
      if (gap >= 2) {
        legRows.push({
          y,
          left: sorted[0],
          right: sorted[1],
          gapMid: (sorted[0].end + sorted[1].start) * 0.5,
        });
      }
    }
  }

  // Find first sustained 2-leg split (at least 3 rows within a 5px band)
  let splitEntry = null;
  for (let i = 0; i + 2 < legRows.length; i++) {
    if (legRows[i + 2].y - legRows[i].y <= 4) {
      splitEntry = legRows[i];
      break;
    }
  }

  let hipY = minY + bodyH * 0.55;
  let legSplitX = smoothCenter(Math.round(hipY), 3);
  let kneeY = hipY + (maxY - hipY) * 0.50;
  let kneeLX = legSplitX - bodyW * 0.14;
  let kneeRX = legSplitX + bodyW * 0.14;
  let ankleY = clamp(kneeY + (maxY - kneeY) * 0.78, kneeY + 4, maxY - 2);
  let ankleLX = kneeLX;
  let ankleRX = kneeRX;

  if (splitEntry) {
    hipY = clamp(splitEntry.y - bodyH * 0.06, minY + bodyH * 0.42, minY + bodyH * 0.68);
    const band = legRows.filter((r) => r.y >= splitEntry.y && r.y <= splitEntry.y + bodyH * 0.25);
    if (band.length) {
      legSplitX = band.reduce((acc, r) => acc + r.gapMid, 0) / band.length;
    } else {
      legSplitX = splitEntry.gapMid;
    }
    kneeY = hipY + (maxY - hipY) * 0.50;
    const kneeBand = legRows.filter((r) => Math.abs(r.y - kneeY) <= Math.max(4, bodyH * 0.05));
    if (kneeBand.length) {
      kneeLX = kneeBand.reduce((acc, r) => acc + r.left.mid, 0) / kneeBand.length;
      kneeRX = kneeBand.reduce((acc, r) => acc + r.right.mid, 0) / kneeBand.length;
    } else {
      kneeLX = splitEntry.left.mid;
      kneeRX = splitEntry.right.mid;
    }
    ankleY = clamp(kneeY + (maxY - kneeY) * 0.78, kneeY + 4, maxY - 2);
    const ankleBand = legRows.filter((r) => Math.abs(r.y - ankleY) <= Math.max(4, bodyH * 0.05));
    if (ankleBand.length) {
      ankleLX = ankleBand.reduce((acc, r) => acc + r.left.mid, 0) / ankleBand.length;
      ankleRX = ankleBand.reduce((acc, r) => acc + r.right.mid, 0) / ankleBand.length;
    } else {
      ankleLX = kneeLX;
      ankleRX = kneeRX;
    }
  } else {
    const ky = clamp(Math.round(kneeY), minY, maxY);
    const r = rows[ky];
    const span = Math.max(8, r.right - r.left);
    if (angle === 'front') {
      kneeLX = r.centerX - span * 0.24;
      kneeRX = r.centerX + span * 0.24;
    } else {
      kneeLX = r.centerX - span * 0.14;
      kneeRX = r.centerX + span * 0.14;
    }
    ankleY = clamp(kneeY + (maxY - kneeY) * 0.78, kneeY + 4, maxY - 2);
    const ay = clamp(Math.round(ankleY), minY, maxY);
    const ar = rows[ay];
    const aSpan = Math.max(8, ar.right - ar.left);
    if (angle === 'front') {
      ankleLX = ar.centerX - aSpan * 0.24;
      ankleRX = ar.centerX + aSpan * 0.24;
    } else {
      ankleLX = ar.centerX - aSpan * 0.14;
      ankleRX = ar.centerX + aSpan * 0.14;
    }
  }

  // 3. Shoulders & Hands detection
  const shoulderY = clamp(bestNeckY + bodyH * 0.06, bestNeckY + 2, hipY - 4);
  const midTorsoY = clamp(Math.round((shoulderY + hipY) * 0.5), minY, maxY);
  const midRow = rows[midTorsoY];
  const centerIsland = midRow.islands.find((isl) => isl.start <= neckX && isl.end >= neckX)
    || [...midRow.islands].sort((a, b) => b.len - a.len)[0];
  const torsoW = clamp(centerIsland ? centerIsland.len : bodyW * 0.4, bodyW * 0.18, bodyW * 0.72);

  let shoulderLX;
  let shoulderRX;
  let handLX;
  let handLY;
  let handRX;
  let handRY;

  const armEndY = Math.min(maxY, Math.round(hipY + bodyH * 0.16));
  const armStartY = Math.max(minY, Math.round(shoulderY));

  const measureSegRadius = (ax, ay, bx, by, samples = [0.25, 0.5, 0.75], fallbackFrac = 0.30) => {
    let maxHalfW = 0;
    for (const t of samples) {
      const sx = ax + (bx - ax) * t;
      const sy = clamp(Math.round(ay + (by - ay) * t), minY, maxY);
      const r = rows[sy];
      if (!r || !r.islands.length) continue;
      let isl = r.islands.find((it) => sx >= it.start - 2 && sx <= it.end + 2);
      if (!isl) {
        isl = [...r.islands].sort((a, b) => Math.abs(a.mid - sx) - Math.abs(b.mid - sx))[0];
      }
      if (isl && !(isl.start < neckX - torsoW * 0.25 && isl.end > neckX + torsoW * 0.25)) {
        maxHalfW = Math.max(maxHalfW, isl.len * 0.55);
      } else {
        const outerEdge = sx < neckX ? Math.abs(sx - r.left) : Math.abs(r.right - sx);
        maxHalfW = Math.max(maxHalfW, outerEdge * 1.1);
      }
    }
    return clamp((maxHalfW > 0 ? maxHalfW : torsoW * fallbackFrac) / width, 0.018, 0.17);
  };

  let shoulderRadius = clamp((torsoW * 0.32) / width, 0.02, 0.17);
  let elbowRadius = clamp((torsoW * 0.29) / width, 0.02, 0.17);
  let handRadius = clamp((torsoW * 0.26) / width, 0.02, 0.17);

  if (angle === 'front') {
    shoulderLX = clamp(neckX - torsoW * 0.44, minX + 2, neckX - 3);
    shoulderRX = clamp(neckX + torsoW * 0.44, neckX + 3, maxX - 2);

    let bestLX = shoulderLX;
    let bestLY = shoulderY + (hipY - shoulderY) * 0.82;
    let bestLScore = -Infinity;

    let bestRX = shoulderRX;
    let bestRY = shoulderY + (hipY - shoulderY) * 0.82;
    let bestRScore = -Infinity;

    for (let y = armStartY; y <= armEndY; y++) {
      const r = rows[y];
      if (!r || !r.count) continue;
      // Prefer separate lateral arm island if present, else outer silhouette reach
      const leftArmIsl = r.islands.find((it) => it.end < neckX - torsoW * 0.28);
      const lx = leftArmIsl ? leftArmIsl.mid : r.left + 2;
      if (lx < shoulderLX - 1) {
        const reach = shoulderLX - lx;
        const score = reach + (y - armStartY) * 0.45;
        if (score > bestLScore) {
          bestLScore = score;
          bestLX = lx;
          bestLY = y;
        }
      }
      const rightArmIsl = [...r.islands].reverse().find((it) => it.start > neckX + torsoW * 0.28);
      const rx = rightArmIsl ? rightArmIsl.mid : r.right - 2;
      if (rx > shoulderRX + 1) {
        const reach = rx - shoulderRX;
        const score = reach + (y - armStartY) * 0.45;
        if (score > bestRScore) {
          bestRScore = score;
          bestRX = rx;
          bestRY = y;
        }
      }
    }

    handLX = bestLScore > 0 ? bestLX : clamp(shoulderLX - bodyW * 0.08, minX + 1, shoulderLX - 2);
    handLY = bestLY;
    handRX = bestRScore > 0 ? bestRX : clamp(shoulderRX + bodyW * 0.08, shoulderRX + 2, maxX - 1);
    handRY = bestRY;
  } else {
    // Side profile (left or right): visible primary arm + subtle trailing arm
    shoulderLX = clamp(neckX - torsoW * 0.12, minX + 2, maxX - 2);
    shoulderRX = clamp(neckX + torsoW * 0.12, minX + 2, maxX - 2);

    let frontReachX = angle === 'left' ? shoulderLX - torsoW * 0.35 : shoulderRX + torsoW * 0.35;
    let frontReachY = shoulderY + (hipY - shoulderY) * 0.75;
    let maxReach = 0;

    for (let y = armStartY; y <= armEndY; y++) {
      const r = rows[y];
      if (!r || !r.count) continue;
      if (angle === 'left') {
        const reach = neckX - r.left;
        if (reach > maxReach) {
          maxReach = reach;
          frontReachX = r.left + 2;
          frontReachY = y;
        }
      } else {
        const reach = r.right - neckX;
        if (reach > maxReach) {
          maxReach = reach;
          frontReachX = r.right - 2;
          frontReachY = y;
        }
      }
    }

    if (angle === 'left') {
      handLX = frontReachX;
      handLY = frontReachY;
      handRX = clamp(shoulderRX + torsoW * 0.18, minX + 2, maxX - 2);
      handRY = shoulderY + (hipY - shoulderY) * 0.72;
    } else {
      handRX = frontReachX;
      handRY = frontReachY;
      handLX = clamp(shoulderLX - torsoW * 0.18, minX + 2, maxX - 2);
      handLY = shoulderY + (hipY - shoulderY) * 0.72;
    }
  }

  const detectElbow = (shX, shY, haX, haY, sideSign) => {
    const midX = (shX + haX) * 0.5;
    const midY = (shY + haY) * 0.5;
    const dx = haX - shX;
    const dy = haY - shY;
    const segLen = Math.hypot(dx, dy);
    if (segLen < 6) return { x: midX, y: midY };
    const yStart = clamp(Math.round(Math.min(shY, haY) + Math.abs(dy) * 0.22), minY, maxY);
    const yEnd = clamp(Math.round(Math.max(shY, haY) - Math.abs(dy) * 0.14), minY, maxY);
    let bestOut = 2.0;
    let bestX = midX;
    let bestY = midY;
    for (let y = yStart; y <= yEnd; y++) {
      const r = rows[y];
      if (!r || !r.islands.length) continue;
      const isl = sideSign < 0
        ? r.islands.find((it) => it.end < neckX - torsoW * 0.28)
        : [...r.islands].reverse().find((it) => it.start > neckX + torsoW * 0.28);
      if (!isl) continue;
      const t = Math.abs(dy) > 2 ? clamp((y - shY) / dy, 0, 1) : 0.5;
      const lineX = shX + dx * t;
      const outward = sideSign < 0 ? (lineX - isl.mid) : (isl.mid - lineX);
      if (outward > bestOut) {
        bestOut = outward;
        bestX = isl.mid;
        bestY = y;
      }
    }
    return { x: bestX, y: bestY };
  };

  const elbowL = detectElbow(shoulderLX, shoulderY, handLX, handLY, -1);
  const elbowR = detectElbow(shoulderRX, shoulderY, handRX, handRY, 1);

  if (angle === 'front') {
    shoulderRadius = Math.max(
      measureSegRadius(shoulderLX, shoulderY, elbowL.x, elbowL.y, [0.15, 0.35], 0.32),
      measureSegRadius(shoulderRX, shoulderY, elbowR.x, elbowR.y, [0.15, 0.35], 0.32),
    );
    elbowRadius = Math.max(
      measureSegRadius(shoulderLX, shoulderY, elbowL.x, elbowL.y, [0.75, 1.0], 0.28),
      measureSegRadius(shoulderRX, shoulderY, elbowR.x, elbowR.y, [0.75, 1.0], 0.28),
    );
    handRadius = Math.max(
      measureSegRadius(elbowL.x, elbowL.y, handLX, handLY, [0.55, 0.85], 0.25),
      measureSegRadius(elbowR.x, elbowR.y, handRX, handRY, [0.55, 0.85], 0.25),
    );
  } else if (angle === 'left') {
    shoulderRadius = measureSegRadius(shoulderLX, shoulderY, elbowL.x, elbowL.y, [0.15, 0.35], 0.32);
    elbowRadius = measureSegRadius(shoulderLX, shoulderY, elbowL.x, elbowL.y, [0.75, 1.0], 0.28);
    handRadius = measureSegRadius(elbowL.x, elbowL.y, handLX, handLY, [0.55, 0.85], 0.25);
  } else {
    shoulderRadius = measureSegRadius(shoulderRX, shoulderY, elbowR.x, elbowR.y, [0.15, 0.35], 0.32);
    elbowRadius = measureSegRadius(shoulderRX, shoulderY, elbowR.x, elbowR.y, [0.75, 1.0], 0.28);
    handRadius = measureSegRadius(elbowR.x, elbowR.y, handRX, handRY, [0.55, 0.85], 0.25);
  }

  const isTPose = (angle === 'front'
    && Math.abs(handLY - shoulderY) <= bodyH * 0.09
    && Math.abs(handRY - shoulderY) <= bodyH * 0.09
    && (shoulderLX - handLX) > torsoW * 0.45
    && (handRX - shoulderRX) > torsoW * 0.45)
    || (angle === 'left'
      && Math.abs(handLY - shoulderY) <= bodyH * 0.11
      && (shoulderLX - handLX) > torsoW * 0.45)
    || (angle === 'right'
      && Math.abs(handRY - shoulderY) <= bodyH * 0.11
      && (handRX - shoulderRX) > torsoW * 0.45);

  return normalizeAngleRig({
    profile: angle === 'front' ? 'front' : 'side',
    tPose: isTPose,
    face: { x: faceX / width, y: faceY / height },
    mouthEnabled: false,
    mouth: { x: mouthX / width, y: mouthY / height },
    eyesEnabled: false,
    eyeL: { x: eyeLX / width, y: eyeY / height },
    eyeR: { x: eyeRX / width, y: eyeY / height },
    neck: { x: neckX / width, y: bestNeckY / height },
    shoulderL: { x: shoulderLX / width, y: shoulderY / height },
    elbowL: { x: elbowL.x / width, y: elbowL.y / height },
    handL: { x: handLX / width, y: handLY / height },
    shoulderR: { x: shoulderRX / width, y: shoulderY / height },
    elbowR: { x: elbowR.x / width, y: elbowR.y / height },
    handR: { x: handRX / width, y: handRY / height },
    shoulderRadius,
    elbowRadius,
    handRadius,
    hipY: hipY / height,
    legSplitX: legSplitX / width,
    kneeL: { x: kneeLX / width, y: kneeY / height },
    ankleL: { x: ankleLX / width, y: ankleY / height },
    kneeR: { x: kneeRX / width, y: kneeY / height },
    ankleR: { x: ankleRX / width, y: ankleY / height },
  }, angle);
}

export function detectRigFromImage(image, angle = 'front') {
  const iw = image?.naturalWidth || image?.width || 0;
  const ih = image?.naturalHeight || image?.height || 0;
  if (!iw || !ih) return defaultAngleRig(angle);

  // Downsample large sprites to max 256px height for ultra-fast consistent analysis
  const scale = Math.min(1, 256 / Math.max(iw, ih));
  const w = Math.max(16, Math.round(iw * scale));
  const h = Math.max(16, Math.round(ih * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(image, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  return detectRigFromRgba(data, w, h, angle);
}

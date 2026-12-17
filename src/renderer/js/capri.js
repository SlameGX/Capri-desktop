// Capri herself: where she is, how she moves, how she reacts.
// She acts with her head and her mane like in the show, and she's timed like cel animation:
// pose-to-pose acts (acting.js) drawn on twos, on ones for the action beats.
//
// Stances: floating ("stand"), perched on a window ("sit"), peeking in from a screen edge
// ("peek"), and falling ("fall") when the window under her goes away or you drop her.

import { SpriteRenderer, SPRITE, computeSpriteFit, normalizeSpritesInput } from './sprite.js';
import { ACTS, NEUTRAL, Player } from './acting.js';
import { sleep, rand, pick, clamp, lerp, ease, tween, reducedMotion, today } from './util.js';

const ON_TWOS = 1000 / 12;
const ON_ONES = 1000 / 24;
const ASLEEP = 1000 / 6;
const SLEEP_AFTER = 10 * 60 * 1000;
const DOZE_AFTER = 20 * 1000; // asleep this long, she comes apart down to her mask
const GRAVITY = 2600; // px/s²
const THIGH = 73;     // hip to knee, sprite px (see sprite.js)

const UPLINK_DAY = 'miyori.uplinkDay'; // the last day she sent the starlight signal up

const GREEN = [1.0, 0.89, 0.58];   // Miyori starlight cream-gold
const INK = [0.10, 0.09, 0.11];    // Miyori charcoal obsidian
const RED = [0.94, 0.73, 0.29];    // Miyori honey-amber gold

const FAST_DRAG_DIST_PX = 135;
const FAST_DRAG_SPEED_PX_S = 820;
const RESIZE_DETACH_PX = 10;

export function normalizeRect(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const x = Number(raw.x);
  const y = Number(raw.y);
  const w = Number(raw.w ?? raw.width);
  const h = Number(raw.h ?? raw.height);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) return null;
  if (w <= 0 || h <= 0) return null;
  return { x, y, w, h, width: w, height: h };
}

/**
 * Computes a safe standing position next to or immediately above `rawRect`
 * so Capri's body never covers the target UI element and never leaves screen bounds.
 */
export function computeElementStandSpot(rawRect, { view, scale = 0.6, floor = null, currentX = null } = {}) {
  const rect = normalizeRect(rawRect);
  const vw = Math.max(320, Number(view?.w ?? view?.width) || 1920);
  const vh = Math.max(240, Number(view?.h ?? view?.height) || 1080);
  const groundY = Number.isFinite(floor) ? floor : (Number(view?.floor) || vh) - 6;

  const halfW = Math.round(58 * scale);
  const bodyH = Math.round(255 * scale);
  const minX = Math.round(40 * scale + 15);
  const maxX = Math.max(minX, vw - minX);
  const minY = Math.min(groundY, Math.round(SPRITE.feet.y * scale * 0.52 + 12));
  const maxY = Math.max(minY, groundY);

  if (!rect) {
    const fallbackX = clamp(Number.isFinite(currentX) ? currentX : vw * 0.5, minX, maxX);
    return { x: fallbackX, y: maxY, face: 1, placement: 'ground' };
  }

  const gap = Math.round(28 * scale + 18);
  const shoulderToFeet = (SPRITE.feet.y - SPRITE.shoulder.y) * scale;
  const rectCenterX = rect.x + rect.w * 0.5;
  const rectCenterY = rect.y + rect.h * 0.5;

  // Preferred foot Y when standing beside the element
  const sideY = rectCenterY > vh * 0.58
    ? maxY
    : clamp(Math.round(rectCenterY + shoulderToFeet * 0.65), minY, maxY);

  const leftX = Math.round(rect.x - halfW - gap);
  const rightX = Math.round(rect.x + rect.w + halfW + gap);
  const aboveY = Math.round(rect.y - 10);

  const canLeft = leftX >= minX && (leftX + halfW <= rect.x - 4);
  const canRight = rightX <= maxX && (rightX - halfW >= rect.x + rect.w + 4);
  const canAbove = aboveY >= minY && aboveY <= maxY;

  let chosenX;
  let chosenY = sideY;
  let placement = 'side';

  if (canLeft && canRight) {
    if (Number.isFinite(currentX)) {
      chosenX = Math.abs(currentX - leftX) <= Math.abs(currentX - rightX) ? leftX : rightX;
    } else {
      const roomLeft = rect.x;
      const roomRight = vw - (rect.x + rect.w);
      chosenX = roomRight >= roomLeft ? rightX : leftX;
    }
    placement = chosenX === leftX ? 'left' : 'right';
  } else if (canRight) {
    chosenX = rightX;
    placement = 'right';
  } else if (canLeft) {
    chosenX = leftX;
    placement = 'left';
  } else if (canAbove) {
    chosenX = clamp(Math.round(rectCenterX), minX, maxX);
    chosenY = aboveY;
    placement = 'above';
  } else {
    // Wide element near top of screen: stand below it or at unobtrusive side edge
    const belowY = Math.round(rect.y + rect.h + bodyH + 14);
    if (belowY <= maxY) {
      chosenX = clamp(Math.round(rectCenterX), minX, maxX);
      chosenY = clamp(belowY, minY, maxY);
      placement = 'below';
    } else {
      chosenX = rectCenterX < vw * 0.5 ? maxX : minX;
      chosenY = maxY;
      placement = chosenX === maxX ? 'right-edge' : 'left-edge';
    }
  }

  chosenX = clamp(chosenX, minX, maxX);
  chosenY = clamp(chosenY, minY, maxY);
  const face = rectCenterX < chosenX ? 1 : -1;

  return { x: chosenX, y: chosenY, face, placement };
}

const CLIMB_STEP_SPRITE_PX = 22.0; // exact vertical boot stroke in sprite.js sideLegCoordsFor (thigh 0.28..1.36)
const CLIMB_THIGH_LO = 0.28;
const CLIMB_THIGH_HI = 1.36;

function smoothstep01(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

// Inverse of sideLegCoordsFor vertical leg drop so the planted foot moves down in sprite space
// at the exact same rate the body rises in world space (zero foot slip along the wall).
function climbStanceKick(u) {
  const cHi = Math.cos(CLIMB_THIGH_HI);
  const cLo = Math.cos(CLIMB_THIGH_LO);
  const cTarget = cHi + (cLo - cHi) * clamp(u, 0, 1);
  const th = Math.acos(clamp(cTarget, -1, 1));
  const t = clamp((th - CLIMB_THIGH_LO) / (CLIMB_THIGH_HI - CLIMB_THIGH_LO), 0, 1);
  const invT = 0.5 - Math.sin(Math.asin(clamp(1 - 2 * t, -1, 1)) / 3);
  return clamp(-0.02 + 0.70 * invT, 0, 0.68);
}

// Continuous distance-locked climbing pose: 1.0 phase = 2 full steps (L-pull/R-push + R-pull/L-push).
export function sampleClimbPose(phase, dir = -1) {
  const p = ((phase % 1) + 1) % 1;
  const firstHalf = p < 0.5;
  const u = firstHalf ? p * 2 : (p - 0.5) * 2;
  const kStance = climbStanceKick(u);
  // Brief double-support overlap (0..0.12), smooth lift along wall (0.12..0.90), firm plant (0.90..1.0)
  const swingT = smoothstep01(0.12, 0.90, u);
  const kSwing = 0.68 * swingT;
  // Opposite hand pulls down in lockstep while reaching hand climbs to the next hold
  const aStance = 1.28 + (0.24 - 1.28) * clamp(u, 0, 1);
  const aSwing = 0.24 + (1.28 - 0.24) * swingT;

  const armL = firstHalf ? aStance : aSwing;
  const armR = firstHalf ? aSwing : aStance;
  const kickR = firstHalf ? kStance : kSwing;
  const kickL = firstHalf ? kSwing : kStance;
  const longL = 1 + 0.06 * Math.max(0, (armL - 0.6) / 0.68);
  const longR = 1 + 0.06 * Math.max(0, (armR - 0.6) / 0.68);
  const pull = Math.sin(Math.PI * u);

  return {
    armL,
    armR,
    longL,
    longR,
    kickL,
    kickR,
    sit: 0.23,
    bob: 0,
    tilt: (1.8 + 0.8 * pull) * dir,
    sy: 0.985 + 0.035 * pull,
    sx: 1.01 - 0.02 * pull,
    head: (0.02 - 0.04 * pull) * dir,
    hair: (firstHalf ? 1 : -1) * (-0.6 + 1.4 * pull),
    mane: 0.03 * (1 - pull),
  };
}

export function resolveAnglePose({
  hasLeft = false,
  hasRight = false,
  facing = 1,
  stance = 'stand',
  peekSide = null,
  vx = 0,
  pointing = false,
  actDirectional = false,
} = {}) {
  if (!hasLeft && !hasRight) {
    return { angle: 'front', flipX: facing };
  }
  const directional = stance !== 'fall' && (
    stance === 'walk'
    || stance === 'climb'
    || stance === 'wall_slide'
    || Boolean(pointing)
    || Boolean(actDirectional)
  );

  if (!directional) {
    return { angle: 'front', flipX: 1 };
  }
  if (facing > 0) {
    return hasLeft ? { angle: 'left', flipX: 1 } : { angle: 'right', flipX: -1 };
  }
  return hasRight ? { angle: 'right', flipX: 1 } : { angle: 'left', flipX: -1 };
}

export class Capri {
  constructor({ root, canvas, image, sprites = null, skin = null, fx, voice }) {
    this.root = root;
    this.canvas = canvas;
    this.skin = skin;
    this.sprites = normalizeSpritesInput(sprites || image);
    this.sprite = new SpriteRenderer(canvas, this.sprites, skin);
    this.fx = fx;
    this.voice = voice;

    this.scale = 0.6;
    this.view = { w: innerWidth, h: innerHeight, floor: innerHeight }; // floor: the top of the taskbar
    this.pos = { x: innerWidth - 200, y: this.floor }; // her feet
    this.facing = 1; // 1: as drawn (reaching left), -1: mirrored
    this.mode = 'idle'; // idle | work | alert | sleep
    this.stance = 'stand';
    this.perch = null;    // { id, dx }: the window she sits on, and where along it
    this.peekSide = null; // left | right | top
    this.windows = { fg: 0, wins: [] };
    this.busy = false;
    this.hidden = false;
    this.stowed = false;  // folded away in her biochip (Ctrl+Alt+C)
    this.dormant = false; // asleep, down to her mask
    this.wander = true;
    this.possessWindows = true; // tray: "Possess my windows"
    this.restOn = 'corner'; // where she rests when nothing's going on: her corner, or 'taskbar' (her menu)
    this.nextHome = 0;
    this.dragging = false;
    this.vx = 0;
    this.vy = 0;
    this.vRot = 0;
    this.bounces = 0;
    this.flung = false;
    this.edgeHits = 0;
    this.onFlingHit = null;
    this.wallSide = null;
    this.walkState = null;
    this.climbState = null;
    this.slideState = null;
    this.wallHangUntil = 0;

    // Spatial window tracking, smooth perch follow, fullscreen guard & AI target state
    this.perchFollowTarget = null;
    this.lastPerchFollowAt = 0;
    this._trackedWinSnap = null;
    this.autoFollowActiveWindow = false;
    this._activeFollowTimer = 0;
    this._lastActiveFollowAt = 0;
    this.fullscreenPassive = false;
    this.targetElement = null;
    this.onTargetChange = null;
    this.onDebugState = null;

    this.p = {
      seed: 0, boil: 0.9, hair: 0, head: 0, mane: 0, armL: 0, armR: 0, longL: 1, longR: 1, sit: 0, kickL: 0, kickR: 0,
      mouth: 0, blink: 0, eyeLook: [0, 0], eyeSmile: 0,
      smear: [0, 0], echo: [0, 0],
      glitch: 0, glitchSeed: 0, split: 0, collapse: 0, dissolve: 0, sparkle: 1, grade: 1,
      sil: INK, silAmount: 0, misreg: [-2.6, 2.2], alpha: 1,
    };
    this.talking = false;
    this.mouthPulse = 0;
    this.mouthPulseAt = -Infinity;
    this.mouthLevel = 0;
    this.blinkStart = -Infinity;
    this.blinkDur = 155;
    this.blinkLevel = 0;
    this.eyeLook = [0, 0];
    this.bob = 0;
    this.tilt = 0;
    this.sx = 1;
    this.sy = 1;
    this.base = new Player('stand');
    this.act = null;
    this.lastDraw = 0;

    const now = performance.now();
    this.lastActivity = now;
    this.nextBlink = now + rand(2200, 5200);
    this.nextTwitch = now + rand(4000, 9000);
    this.nextMove = now + rand(40000, 80000);
    this.nextGaze = now + rand(40000, 90000);
    this.nextShed = now + rand(3000, 8000);
    this.nextNotice = 0;
    this.peekUntil = 0;
    this.lastGlyph = 0;
    this.sleptAt = 0;
    this.uplinkDue = false;
    this.pointing = null; // what she's showing you: { rect, aim, dir, side, reach, label, pointer }
    this.mouse = null; // last pointer position seen

    this.onMove = null;     // her head moved on screen
    this.onTeleport = null; // ('start' | 'end')
    this.onClick = null;
    this.onMenu = null;   // right-click on her
    this.onGaze = null;
    this.onMode = null;   // (mode, previous)
    this.onStow = null;   // she's in her biochip
    this.onUnstow = null; // she's coming out of it
    this.chipAt = null;   // () => the biochip's middle on screen
    this.onDoze = null;   // ('start', face) | 'waking' | 'end': down to her mask and back

    // System audio / music reaction (only runs when idle & non-busy)
    this.musicPlaying = false;
    this.musicEnergy = 0;
    this.musicBands = { bass: 0, mid: 0, high: 0, vocal: 0 };
    this.musicBeatInterval = 500;
    this.musicSway = 0;
    this.musicTargetSway = 0;
    this.musicStyle = 'chill'; // chill | rap_flow | pump_hop | side_shuffle | cyber_groove
    this.musicSpin = null; // brief hype turnaround spin on big drops
    this._musicPhraseBeats = 0;
    this._musicStyleIdx = 0;
    this._lastGrooveAt = 0;
    this._lastBeatAt = 0;
    this._lastDropFxAt = -Infinity;
    this._lastSpinAt = -Infinity;
    this.musicBeat = null;
    this._musicBeatCount = 0;
    this._lastMusicNoteAt = -Infinity;
    this.canMusicReact = null; // optional external guard (e.g. dialogue/panel/session active)

    this.activeAngle = 'front';
    this.flipX = this.facing;
    this.alphaMaps = this.buildAlphaMaps(this.sprites, skin?.rigMode || 'rigged');
    this.alphaMap = this.alphaMaps.front;
    this.setScale(this.scale);
    this.bindPointer();
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  // ---------- geometry ----------

  // Her silhouette at rest, for hit tests: the cut-out (fitted to sprite space) plus the mirrored
  // right arm when running Capri's full rig.
  buildAlphaMap(image, rigMode = 'capri') {
    const { width: w, height: h, mirror } = SPRITE;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    const fit = computeSpriteFit(image, rigMode);
    ctx.drawImage(image, fit.ox, fit.oy, fit.sw, fit.sh);
    const data = ctx.getImageData(0, 0, w, h).data;
    if (rigMode === 'capri') {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (!SPRITE.armL(x, y) || mirror - x >= w) continue;
          const to = (y * w + mirror - x) * 4 + 3;
          data[to] = Math.max(data[to], data[(y * w + x) * 4 + 3]);
        }
      }
    }
    return data;
  }

  buildAlphaMaps(sprites, rigMode = 'capri') {
    const normalized = normalizeSpritesInput(sprites);
    return {
      front: this.buildAlphaMap(normalized.front, rigMode),
      left: normalized.left ? this.buildAlphaMap(normalized.left, rigMode) : null,
      right: normalized.right ? this.buildAlphaMap(normalized.right, rigMode) : null,
    };
  }

  // Hot-swap character/skin texture, rig mode, shader uniforms and hit mask with a glitch flash.
  setSkin(imageOrSprites, skin) {
    const wasOnFloor = this.stance === 'stand' && Math.abs(this.pos.y - this.floor) < 12;
    this.skin = skin;
    this.sprites = normalizeSpritesInput(imageOrSprites);
    this.sprite.setImage(this.sprites, skin);
    this.alphaMaps = this.buildAlphaMaps(this.sprites, skin?.rigMode || 'rigged');
    this.syncAnglePose();
    if (wasOnFloor) {
      this.pos.y = this.floor;
      this.place();
    }
    if (!reducedMotion.matches) {
      this.p.glitchSeed = Math.random() * 100;
      this.p.glitch = 0.75;
      this.p.split = 7;
      tween(this.p, { glitch: 0, split: 0 }, 360, ease.out);
      const h = this.head();
      this.fx?.burst?.(h.x, h.y, 12);
    }
    this.drawFrame();
  }

  setScale(scale) {
    this.scale = scale;
    this.sprite.resize(scale);
    this.pivot();
    this.place();
  }

  // Flip, lean and squash all pivot on her feet, or on her seat when she sits on a ledge
  // (so a squash presses her onto it instead of pulling her down through it).
  pivot() {
    const s = this.scale;
    const fx = (SPRITE.pad + SPRITE.feet.x) * s;
    const isHipStance = this.stance === 'sit' || this.stance === 'climb' || this.stance === 'wall_hang' || this.stance === 'wall_slide';
    const fy = (SPRITE.pad + (isHipStance ? SPRITE.hip : SPRITE.feet.y)) * s;
    this.canvas.style.transformOrigin = `${fx}px ${fy}px`;
  }

  get attachedWindowId() {
    return this.perch && this.perch.id !== 'taskbar' ? this.perch.id : null;
  }

  isCustomSkin() {
    const mode = this.skin?.rigMode;
    return mode === 'custom' || mode === 'rigged';
  }

  screenLimits() {
    const s = this.scale;
    const minX = Math.round(40 * s + 15);
    const maxX = Math.max(minX, this.view.w - minX);
    const minY = Math.min(this.floor, Math.round(SPRITE.feet.y * s * 0.45 + 8));
    const maxY = Math.max(minY, this.isCustomSkin() ? this.view.h : this.view.h - 2);
    return { minX, maxX, minY, maxY };
  }

  clampToScreen(pos = this.pos) {
    const { minX, maxX, minY, maxY } = this.screenLimits();
    pos.x = clamp(Number.isFinite(pos.x) ? pos.x : minX, minX, maxX);
    pos.y = clamp(Number.isFinite(pos.y) ? pos.y : this.floor, minY, maxY);
    return pos;
  }

  setView(w, h, floor = h) {
    this.view = { w, h, floor };
    if (this.stance !== 'peek') {
      this.clampToScreen(this.pos);
      if (this.stance === 'stand') {
        this.pos.y = Math.min(this.pos.y, this.floor);
      }
    }
    this.place();
  }

  get upside() {
    return this.stance === 'peek' && this.peekSide === 'top';
  }

  syncAnglePose() {
    const pose = resolveAnglePose({
      hasLeft: Boolean(this.sprites?.left),
      hasRight: Boolean(this.sprites?.right),
      facing: this.facing,
      stance: this.stance,
      peekSide: this.peekSide,
      vx: this.vx,
      pointing: Boolean(this.pointing),
      actDirectional: this.act?.player?.name === 'trip' || this.act?.player?.name === 'lose_balance',
    });
    this.activeAngle = pose.angle;
    this.flipX = pose.flipX;
    this.sprite.setAngle?.(pose.angle);
    this.alphaMap = this.alphaMaps?.[pose.angle] || this.alphaMaps?.front || this.alphaMap;
  }

  place(now = performance.now()) {
    if (this.stance !== 'peek') {
      this.clampToScreen(this.pos);
    }
    this.syncAnglePose();
    const beat = this.musicBeatOffset(now);
    const s = this.scale;
    const left = this.pos.x - (SPRITE.pad + SPRITE.feet.x) * s + (beat.dx || 0);
    const top = this.pos.y - (SPRITE.pad + SPRITE.feet.y) * s + this.bob + beat.bob;
    const turn = (this.upside ? 180 : 0) + this.tilt + beat.tilt;
    const sx = (this.flipX ?? this.facing) * this.sx * beat.sx;
    const sy = this.sy * beat.sy;
    const leftCss = beat.dx ? left.toFixed(2) : Math.round(left);
    const topCss = beat.bob ? top.toFixed(2) : Math.round(top);
    this.root.style.transform = `translate3d(${leftCss}px, ${topCss}px, 0)`;
    this.canvas.style.transform = `rotate(${turn.toFixed(2)}deg) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`;
    this.onMove?.(this.head());
    this.onDebugState?.();
  }

  // her face on screen, plus `top`: the tips of her mane
  head(at = this.pos, facing = this.facing) {
    const s = this.scale;
    const bob = at === this.pos ? this.bob : 0;
    let hx = SPRITE.head.x;
    let hy = SPRITE.head.y;
    if (this.skin?.rigMode === 'rigged' && this.sprite?.activeAngleRig && this.sprite?.fit) {
      const ar = this.sprite.activeAngleRig();
      const fit = this.sprite.fit;
      hx = fit.ox + ar.face.x * fit.sw;
      hy = fit.oy + ar.face.y * fit.sh;
    }
    const effFacing = at === this.pos ? (this.flipX ?? facing) : facing;
    const dx = (hx - SPRITE.feet.x) * s * effFacing;
    const dy = (SPRITE.feet.y - hy) * s;
    if (at === this.pos && this.upside) {
      const y = at.y + dy + bob;
      return { x: at.x - dx, y, top: y - 30 * s };
    }
    return { x: at.x + dx, y: at.y - dy + bob, top: at.y - SPRITE.feet.y * s + bob };
  }

  // Is this screen point on her body? Uses the cut-out's alpha so empty space stays click-through.
  hit(x, y) {
    if (this.hidden || this.p.alpha < 0.5) return false;
    if (this.perch?.id === 'taskbar' && y > this.view.floor) return false; // the taskbar under her legs stays clickable
    const s = this.scale;
    const fy = this.pos.y + this.bob;
    if (this.upside) {
      x = 2 * this.pos.x - x;
      y = 2 * fy - y;
    }
    if (this.tilt) {
      const rad = (-this.tilt * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const dx = x - this.pos.x;
      const dy = y - fy;
      x = this.pos.x + dx * cos - dy * sin;
      y = fy + dx * sin + dy * cos;
    }
    const sx = SPRITE.feet.x + ((x - this.pos.x) / s) * (this.flipX ?? this.facing);
    let sy = SPRITE.feet.y - (fy - y) / s;
    if (this.p.sit > 0 && sy > SPRITE.hip) {
      // same fold as the shader: short thighs, legs ridden up
      const c = lerp(1, 0.3, this.p.sit);
      sy = sy <= SPRITE.hip + THIGH * c ? SPRITE.hip + (sy - SPRITE.hip) / c : sy + THIGH * (1 - c);
    }
    for (const [dx, dy] of [[0, 0], [4, 0], [-4, 0], [0, 4], [0, -4]]) {
      const px = Math.round(sx + dx), py = Math.round(sy + dy);
      if (px < 0 || py < 0 || px >= SPRITE.width || py >= SPRITE.height) continue;
      if (this.alphaMap[(py * SPRITE.width + px) * 4 + 3] > 40) return true;
    }
    return false;
  }

  faceCenter() {
    this.facing = this.pos.x > this.view.w / 2 ? 1 : -1;
  }

  // Which way is the middle of the screen from her, -1 or 1.
  towardCenter() {
    return this.pos.x > this.view.w / 2 ? -1 : 1;
  }

  // the reaching side of the cut-out points toward screen x
  faceToward(x) {
    this.facing = x < this.pos.x ? 1 : -1;
  }

  get floor() {
    return this.isCustomSkin() ? this.view.floor : this.view.floor - 6;
  }

  spot(name) {
    const { w } = this.view;
    const s = this.scale;
    const side = 150 * s + 30;
    switch (name) {
      case 'post':
        return { x: w - side - 30, y: this.floor };
      case 'stage':
        return { x: w * 0.5 + rand(-w * 0.12, w * 0.12), y: this.floor };
      case 'chip': // next to her biochip, bottom left
        return { x: side + 30, y: this.floor };
      default: {
        const y = Math.random() < 0.65 ? this.floor : rand(SPRITE.height * s + 200, this.floor);
        let x = rand(side, w - side);
        if (Math.abs(x - this.pos.x) < w * 0.2) x = clamp(w - x, side, w - side);
        return { x, y };
      }
    }
  }

  // ---------- windows ----------

  setWindows(data) {
    if (!data || typeof data !== 'object') return;
    const now = performance.now();
    const prevFg = this.windows?.fg || 0;
    this.windows = {
      fg: data.fg || 0,
      taskbar: Boolean(data.taskbar),
      fullscreen: Boolean(data.fullscreen),
      activeWindow: data.activeWindow || null,
      wins: Array.isArray(data.wins) ? data.wins : [],
    };

    // 1. Fullscreen guard: step aside & go passive automatically when a fullscreen app covers the display
    const fgWinCandidate = this.windows.activeWindow || this.windows.wins.find((w) => w.id === this.windows.fg);
    const isFs = Boolean(this.windows.fullscreen || fgWinCandidate?.isFullscreen || fgWinCandidate?.fullscreen);
    if (isFs && !this.fullscreenPassive) {
      this.enterFullscreenPassive();
      return;
    }
    if (!isFs && this.fullscreenPassive) {
      this.exitFullscreenPassive();
    }
    if (this.fullscreenPassive) return;

    // 2. Attached window tracking (sitting OR walking along a window's top edge)
    const attachedId = this.attachedWindowId;
    const onWindowPerch = attachedId !== null && (this.stance === 'sit' || this.stance === 'walk');

    if (onWindowPerch && !this.busy && !this.dragging) {
      const win = this.perchWin(attachedId);
      const rawDx = this.stance === 'walk' && win ? (this.pos.x - (this._trackedWinSnap?.x ?? win.x)) : (this.perch?.dx ?? 60);
      const dx = win ? clamp(rawDx, 40, Math.max(40, win.w - 45)) : 0;

      if (!win || win.isMinimized || win.isFullscreen || !this.canSit(win) || this.covered(win, win.x + dx)) {
        this.loseBalanceAndFall({ reason: 'closed_or_hidden' });
        return;
      }

      const prev = this._trackedWinSnap;
      if (prev && prev.id === win.id) {
        const dw = Math.abs(win.w - prev.w);
        const dh = Math.abs(win.h - prev.h);
        if (dw > RESIZE_DETACH_PX || dh > RESIZE_DETACH_PX) {
          this.loseBalanceAndFall({ reason: 'resized', vx: (Math.random() - 0.5) * 90, vy: -95 });
          return;
        }

        const moveDx = win.x - prev.x;
        const moveDy = win.y - prev.y;
        const dist = Math.hypot(moveDx, moveDy);
        const rawDt = (now - prev.t) / 1000;
        const dt = Math.max(0.05, rawDt);
        const speed = dist / dt;
        const isFastDrag = dist > FAST_DRAG_DIST_PX || (dist > 60 && rawDt >= 0.035 && speed > FAST_DRAG_SPEED_PX_S);

        if (isFastDrag) {
          const inertiaVx = clamp(-(moveDx / dt) * 0.22, -320, 320);
          this.loseBalanceAndFall({ reason: 'fast_drag', vx: inertiaVx, vy: -115 });
          return;
        }

        // Smoothly follow gentle window movement
        if (moveDx !== 0 || moveDy !== 0) {
          this.perch.dx = dx;
          if (this.stance === 'walk' && this.walkState?.win?.id === win.id) {
            this.walkState.win = win;
            this.walkState.targetX = clamp(this.walkState.targetX + moveDx, win.x + 35, win.x + win.w - 35);
            this.pos.x += moveDx;
            this.pos.y = this.ledgeStand(win, dx).y;
            this.place();
          } else {
            const to = this.seat(win, dx);
            if (reducedMotion.matches) {
              this.pos = to;
              this.perchFollowTarget = null;
              this.place();
            } else {
              this.perchFollowTarget = to;
              this.lastPerchFollowAt = now;
            }
          }
        }
      }

      this._trackedWinSnap = { id: win.id, x: win.x, y: win.y, w: win.w, h: win.h, t: now };
    } else if (!onWindowPerch) {
      this._trackedWinSnap = null;
      this.perchFollowTarget = null;
    }

    // 3. Local active-window follow (zero LLM calls): if autoFollowActiveWindow is active and foreground changed
    if (this.autoFollowActiveWindow && this.windows.fg && this.windows.fg !== prevFg && !this.busy && !this.dragging && !this.pointing) {
      if (this.attachedWindowId !== this.windows.fg) {
        clearTimeout(this._activeFollowTimer);
        this._activeFollowTimer = setTimeout(() => {
          if (!this.autoFollowActiveWindow || this.busy || this.dragging || this.fullscreenPassive) return;
          if (performance.now() - this._lastActiveFollowAt < 1200) return;
          const nextFg = this.windows.wins.find((w) => w.id === this.windows.fg);
          if (nextFg && this.canSit(nextFg) && this.attachedWindowId !== nextFg.id) {
            this._lastActiveFollowAt = performance.now();
            this.perchOnWindow(nextFg).catch(() => {});
          }
        }, 260);
      }
    }

    this.onDebugState?.();
  }

  enterFullscreenPassive() {
    this.fullscreenPassive = true;
    clearTimeout(this._activeFollowTimer);
    this.stopPointing();
    this.stopWalking();
    this.stopClimbing();
    this.perch = null;
    this.perchFollowTarget = null;
    this._trackedWinSnap = null;
    if (!this.stowed && !this.dormant) {
      const { maxX } = this.screenLimits();
      this.endAct(false);
      this.vx = 0;
      this.vy = 0;
      this.tilt = 0;
      this.pos = { x: maxX, y: this.floor };
      this.facing = 1;
      this.setStance('stand');
      this.place();
      tween(this.p, { alpha: 0.32, sparkle: 0.25, boil: 0.3 }, 280, ease.out);
    }
    this.onDebugState?.();
  }

  exitFullscreenPassive() {
    if (!this.fullscreenPassive) return;
    this.fullscreenPassive = false;
    if (!this.stowed && !this.dormant) {
      const targetAlpha = this.mode === 'sleep' ? 0.55 : 1;
      tween(this.p, { alpha: targetAlpha, sparkle: this.mode === 'sleep' ? 0.35 : 1, boil: this.mode === 'sleep' ? 0.4 : 0.9 }, 260, ease.out);
      this.place();
    }
    this.onDebugState?.();
  }

  loseBalanceAndFall({ vx = 0, vy = -95, reason = 'window_lost' } = {}) {
    const detachedId = this.attachedWindowId;
    this._ignoreLedgeId = detachedId;
    this._ignoreLedgeUntil = performance.now() + 450;
    this.stopPointing();
    this.walkState = null;
    this.perch = null;
    this.perchFollowTarget = null;
    this._trackedWinSnap = null;
    this.fall({ vx, vy, flung: false });
    this.lastDetachReason = reason;
    if (!reducedMotion.matches && !this.stowed && !this.dormant) {
      const dir = vx < 0 ? -1 : 1;
      this.perform('lose_balance', dir);
    }
    this.onDebugState?.();
  }

  fallToSafeGround() {
    try {
      clearTimeout(this._activeFollowTimer);
      this.busy = false;
      this.stopPointing();
      this.walkState = null;
      this.climbState = null;
      this.slideState = null;
      this.perch = null;
      this.perchFollowTarget = null;
      this._trackedWinSnap = null;
      this.vx = 0;
      this.vy = 0;
      this.tilt = 0;
      this.pos.y = this.floor;
      this.clampToScreen(this.pos);
      this.setStance('stand');
      this.place();
    } catch {
      // Never allow fallback recovery to throw
    }
  }

  // Where her feet go so that her hips rest on the window's top edge.
  seat(win, dx) {
    return { x: win.x + dx, y: win.y + 3 + (SPRITE.feet.y - SPRITE.hip) * this.scale };
  }

  // Where her feet go when standing/walking upright along the window's top edge (`window.y - petHeight` box).
  ledgeStand(win, dx) {
    return { x: win.x + dx, y: win.y + 2 };
  }

  canSit(win) {
    if (!win) return false;
    if (win.id === 'taskbar') return true;
    if (win.isMinimized || win.isFullscreen || win.fullscreen) return false;
    const roomAbove = Math.round((SPRITE.hip - 75) * this.scale);
    return !win.max && !win.isMaximized && win.w > 240 && win.y > roomAbove && win.y < this.view.floor - 70;
  }

  // Is her spot on that ledge hidden under a window that's above it?
  covered(win, x) {
    if (win.id === 'taskbar') return false; // nothing goes over the taskbar
    const half = 34 * this.scale;
    const { wins } = this.windows;
    for (const o of wins) {
      if (o === win || o.id === win.id) return false; // reached it: everything after is below
      if (o.x < x + half && o.x + o.w > x - half && o.y <= win.y && o.y + o.h >= win.y) return true;
    }
    return false; // window not in the list any more
  }

  // A window she could sit on, the one in front first. Returns { win, dx } or null.
  // The top of the taskbar (the bottom of her screen), as a ledge to sit on like a window's: her
  // legs hang down behind it.
  ledge() {
    return { id: 'taskbar', x: 0, y: this.view.floor, w: this.view.w, h: this.view.h - this.view.floor, max: false };
  }

  // What she's perched on, from its id: a window, or the taskbar.
  perchWin(id) {
    return id === 'taskbar' ? this.ledge() : this.windows.wins.find((w) => w.id === id);
  }

  // Back to where she rests: her corner, or sitting on the taskbar below it.
  goHome() {
    const post = this.spot('post');
    if (this.restOn !== 'taskbar') return this.teleport(post);
    if (this.stance === 'sit' && this.perch?.id === 'taskbar') return Promise.resolve();
    // left of the clock and the tray icons, right of the middle (the app icons, on Windows 11)
    return this.sitOn({ win: this.ledge(), dx: clamp(this.view.w - 440, this.view.w * 0.6, post.x) });
  }

  pickSeat({ frontOnly = false, except = null } = {}) {
    const options = [];
    for (const win of this.windows.wins) {
      if (win.id === except || !this.canSit(win)) continue;
      const dx = clamp(rand(win.w * 0.18, win.w * 0.6), 60, Math.max(60, win.w - 190));
      if (this.covered(win, win.x + dx)) continue;
      options.push({ win, dx });
    }
    const front = options.find((o) => o.win.id === this.windows.fg);
    if (frontOnly) return front || null;
    return front || options[0] || null;
  }

  // ---------- frame loop ----------

  interval() {
    if (this.stance === 'fall' || this.stance === 'walk' || this.stance === 'climb' || this.stance === 'wall_slide' || this.perchFollowTarget) return 0;
    const now = performance.now();
    const eyesOn = Boolean(this.sprite?.activeAngleRig?.()?.eyesEnabled);
    const blinking = eyesOn && (
      (now >= this.blinkStart && now <= this.blinkStart + this.blinkDur + 40)
      || (this.blinkLevel > 0.01 && this.blinkLevel < 0.99)
    );
    if (this.busy || this.act?.player.act.fps === 24 || this.talking || this.mouthLevel > 0.01 || blinking) return ON_ONES;
    if (this.musicPlaying && (this.musicBeat || this.musicSpin || this.musicEnergy > 0.25) && this.canReactToMusic()) return ON_ONES;
    return this.mode === 'sleep' ? ASLEEP : ON_TWOS;
  }

  setTalking(on) {
    this.talking = Boolean(on);
    if (!this.talking) this.mouthPulse = 0;
  }

  pulseMouth(strength = 0.85) {
    this.mouthPulse = clamp(Number(strength) || 0, 0, 1);
    this.mouthPulseAt = performance.now();
  }

  loop(now) {
    requestAnimationFrame(this.loop);
    if (this.hidden) return;
    if (now - this.lastDraw < this.interval() - 1) {
      if (this.musicBeat || this.musicSpin || ((this.musicEnergy > 0.01 || Math.abs(this.musicSway) > 0.01) && this.canReactToMusic())) {
        this.place(now);
      }
      return;
    }
    this.drawFrame(now);
    this.behave(now);
  }

  musicBlockReason() {
    if (reducedMotion.matches) return 'reducedMotion';
    if (this.mode !== 'idle') return `mode:${this.mode}`;
    if (this.busy) return 'busy';
    if (this.dragging) return 'dragging';
    if (this.hidden) return 'hidden';
    if (this.stowed) return 'stowed';
    if (this.dormant) return 'dormant';
    if (this.fullscreenPassive) return 'fullscreenPassive';
    if (this.act) return `act:${this.act.player?.name || 'active'}`;
    if (this.pointing) return 'pointing';
    if (this.sky) return 'sky';
    if (this.stance !== 'stand' && this.stance !== 'sit') return `stance:${this.stance}`;
    if (this.canMusicReact) {
      const ext = this.canMusicReact();
      if (ext === false) return 'external';
      if (typeof ext === 'string') return ext;
    }
    return null;
  }

  canReactToMusic() {
    return this.musicPlaying && this.musicBlockReason() === null;
  }

  setMusicPlaying(playing) {
    const next = Boolean(playing);
    if (this.musicPlaying === next) return;
    this.musicPlaying = next;
    if (!next) {
      this.musicEnergy = 0;
      this.musicBands = { bass: 0, mid: 0, high: 0, vocal: 0 };
      this.musicSway = 0;
      this.musicTargetSway = 0;
      this.musicStyle = 'chill';
      this.musicSpin = null;
      this._musicPhraseBeats = 0;
      this._lastGrooveAt = 0;
      this._lastBeatAt = 0;
      if (this.musicBeat) this.musicBeat = null;
      this.place();
    }
  }

  setMusicLevel({ energy = 0, bassNorm = 0, midNorm = 0, highNorm = 0, vocalPulse = 0, beatIntervalMs = null } = {}) {
    const follow = (cur, next, attack, release) => {
      const clamped = clamp(Number(next) || 0, 0, 1);
      const rate = clamped > cur ? attack : release;
      const v = lerp(cur, clamped, rate);
      return v < 0.008 ? 0 : v;
    };
    this.musicEnergy = follow(this.musicEnergy, energy, 0.25, 0.12);
    this.musicBands.bass = follow(this.musicBands.bass, bassNorm, 0.32, 0.15);
    this.musicBands.mid = follow(this.musicBands.mid, midNorm, 0.25, 0.14);
    this.musicBands.high = follow(this.musicBands.high, highNorm, 0.25, 0.15);
    this.musicBands.vocal = follow(this.musicBands.vocal, vocalPulse, 0.28, 0.16);
    if (Number.isFinite(beatIntervalMs) && beatIntervalMs > 0) {
      this.musicBeatInterval = clamp(beatIntervalMs, 320, 1100);
    }
  }

  pickMusicStyle(meta = null) {
    const bpm = this.musicBeatInterval > 0 ? 60000 / this.musicBeatInterval : 120;
    const energy = Math.max(this.musicEnergy, Number(meta?.energy) || 0);
    const vocal = Math.max(this.musicBands.vocal, Number(meta?.vocalPulse) || 0);
    const fast = bpm >= 130 || vocal > 0.35;

    if (!fast && energy < 0.38) {
      return 'chill';
    }
    const hypeStyles = this.stance === 'sit'
      ? ['rap_flow', 'pump_hop', 'cyber_groove']
      : ['rap_flow', 'pump_hop', 'side_shuffle', 'cyber_groove'];
    // Fast/vocal-heavy tracks (like rapid rap) favor rap_flow immediately when entering hype
    if (this.musicStyle === 'chill' && (vocal > 0.32 || bpm >= 138)) {
      this._musicStyleIdx = 0;
      return 'rap_flow';
    }
    this._musicStyleIdx = (this._musicStyleIdx + 1) % hypeStyles.length;
    return hypeStyles[this._musicStyleIdx];
  }

  pulseMusicBeat(intensity = 0.5, meta = null) {
    if (!this.canReactToMusic()) return false;
    const now = performance.now();
    const clamped = clamp(Number(intensity) || 0, 0.2, 1);
    if (Number.isFinite(meta?.beatIntervalMs) && meta.beatIntervalMs > 0) {
      this.musicBeatInterval = clamp(meta.beatIntervalMs, 320, 1100);
    }
    const kind = meta?.kind || (clamped >= 0.78 ? 'drop' : 'kick');
    this._musicBeatCount = (this._musicBeatCount + 1) % 2;
    this._musicPhraseBeats += 1;
    const dir = this._musicBeatCount === 0 ? 1 : -1;

    // Hold each dance style for a full musical phrase (~16 beats) so transitions feel smooth, not chaotic
    const bpm = this.musicBeatInterval > 0 ? 60000 / this.musicBeatInterval : 120;
    if (
      (this.musicStyle === 'chill' && (bpm >= 130 || this.musicEnergy >= 0.42 || clamped >= 0.65))
      || this._musicPhraseBeats >= 16
      || (kind === 'drop' && this._musicPhraseBeats >= 10)
    ) {
      this._musicPhraseBeats = 0;
      this.musicStyle = this.pickMusicStyle(meta);
    }

    // Flip sway target on real beats (on very fast tracks, alternate every 2 beats = half-time groove!)
    const halfTime = this.musicBeatInterval < 390;
    if (!halfTime || this._musicBeatCount === 0 || this.musicTargetSway === 0) {
      const swaySign = this.musicTargetSway > 0 ? -1 : (this.musicTargetSway < 0 ? 1 : dir);
      this.musicTargetSway = swaySign * clamp(0.45 + clamped * 0.45, 0.45, 0.9);
    }
    this._lastBeatAt = now;
    const duration = clamp(Math.round(this.musicBeatInterval * 0.62), 230, 380);
    this.musicBeat = {
      start: now,
      duration,
      intensity: clamped,
      dir,
      kind,
    };

    // Big drops on hype tracks: smooth dance spin + subtle cyberpunk pulse (well-spaced, never spammed)
    if (kind === 'drop' && (bpm >= 122 || this.musicEnergy >= 0.55)) {
      if (this.stance === 'stand' && !this.musicSpin && now - this._lastSpinAt >= 9000) {
        this._lastSpinAt = now;
        this.musicSpin = { start: now, duration: clamp(Math.round(this.musicBeatInterval * 1.15), 440, 620), dir };
      }
      if (now - this._lastDropFxAt >= 3200) {
        this._lastDropFxAt = now;
        const h = this.head();
        this.fx?.musicPulse?.(h.x, h.y, clamped);
      }
    }

    const noteCooldown = clamp(Math.round(this.musicBeatInterval * 3), 1200, 2200);
    if (clamped > 0.45 && now - this._lastMusicNoteAt >= noteCooldown) {
      this._lastMusicNoteAt = now;
      const h = this.head();
      this.fx?.musicNote?.(h.x, h.top + 8 * this.scale);
    }
    this.place(now);
    return true;
  }

  musicBeatOffset(now = performance.now()) {
    const zero = {
      dx: 0, bob: 0, sx: 1, sy: 1, tilt: 0, head: 0, mane: 0, hair: 0,
      armL: 0, armR: 0, longL: 0, longR: 0, sit: 0, kickL: 0, kickR: 0, echo: [0, 0],
    };
    if (!this.canReactToMusic()) {
      this.musicBeat = null;
      this.musicSpin = null;
      this.musicSway = 0;
      this.musicTargetSway = 0;
      this._lastGrooveAt = 0;
      return zero;
    }

    let dx = 0;
    let bob = 0;
    let sx = 1;
    let sy = 1;
    let tilt = 0;
    let head = 0;
    let mane = 0;
    let hair = 0;
    let armL = 0;
    let armR = 0;
    let longL = 0;
    let longR = 0;
    let sit = 0;
    let kickL = 0;
    let kickR = 0;
    let echoX = 0;
    let echoY = 0;

    // 1. Tempo-matched sway driven by REAL beat alternations + live frequency bands
    if (this._lastGrooveAt > 0) {
      const dt = clamp((now - this._lastGrooveAt) / 1000, 0, 0.08);
      const quietBreakMs = Math.max(1100, this.musicBeatInterval * 2.2);
      if (this._lastBeatAt > 0 && now - this._lastBeatAt > quietBreakMs) {
        this.musicTargetSway *= Math.exp(-3.5 * dt);
        if (Math.abs(this.musicTargetSway) < 0.02) this.musicTargetSway = 0;
      }
      const swaySpeed = clamp(1900 / this.musicBeatInterval, 2.8, 6.0);
      this.musicSway += (this.musicTargetSway - this.musicSway) * (1 - Math.exp(-swaySpeed * dt));
      if (Math.abs(this.musicSway) < 0.005 && this.musicTargetSway === 0) this.musicSway = 0;
    }
    this._lastGrooveAt = now;

    const { bass, mid, high, vocal } = this.musicBands;
    const sway = this.musicSway;
    const style = this.musicStyle;
    const sitting = this.stance === 'sit';

    // Base pattern motion driven by live bands & beat sway
    if (sway !== 0 || bass > 0 || mid > 0 || high > 0 || vocal > 0) {
      if (style === 'chill') {
        bob += (sitting ? -3.5 : -6) * bass;
        tilt += sway * 4.5;
        head += sway * 0.14;
        hair += -sway * 4.2 + high * 2.5 * (sway >= 0 ? 1 : -1);
        mane += bass * 0.10 + high * 0.06;
        if (sitting) {
          kickL += Math.max(0, sway) * 0.22;
          kickR += Math.max(0, -sway) * 0.22;
        } else {
          armL += Math.max(0, sway) * 0.24;
          armR += Math.max(0, -sway) * 0.24;
        }
      } else if (style === 'rap_flow') {
        // Smooth vocal-driven rap nods + groovy alternating hand throws (no twitchy shaking)
        const rapNod = vocal * 0.10 * (sway >= 0 ? 1 : -1);
        bob += (sitting ? -4 : -7) * Math.max(bass, vocal * 0.6);
        tilt += sway * 5.2;
        head += sway * 0.14 + rapNod;
        hair += -sway * 5.0 - vocal * 2.5 * (sway >= 0 ? 1 : -1);
        mane += bass * 0.14 + vocal * 0.12;
        if (sitting) {
          kickL += Math.max(0, sway) * 0.30 + vocal * 0.08;
          kickR += Math.max(0, -sway) * 0.30 + vocal * 0.08;
          armL += (0.20 + Math.max(0, sway) * 0.38 + vocal * 0.14);
          armR += (0.20 + Math.max(0, -sway) * 0.38 + vocal * 0.14);
        } else {
          sit += 0.08 * bass;
          armL += Math.max(0, sway) * 0.56 + vocal * 0.18;
          armR += Math.max(0, -sway) * 0.56 + vocal * 0.18;
          longL += Math.max(0, sway) * 0.08 * vocal;
          longR += Math.max(0, -sway) * 0.08 * vocal;
          kickL += Math.max(0, sway) * 0.14;
          kickR += Math.max(0, -sway) * 0.14;
        }
      } else if (style === 'pump_hop') {
        // Double-arm hype pump + bouncy knees
        bob += (sitting ? -5 : -11) * bass;
        tilt += sway * 5.5;
        head += sway * 0.16;
        hair += -sway * 5.5;
        mane += bass * 0.24 + high * 0.12;
        if (sitting) {
          kickL += Math.max(0, sway) * 0.42;
          kickR += Math.max(0, -sway) * 0.42;
          armL += 0.45 + bass * 0.45;
          armR += 0.45 + bass * 0.45;
        } else {
          sit += 0.13 * (1 - Math.abs(sway)) * bass;
          armL += 0.36 + bass * 0.56 + Math.max(0, sway) * 0.22;
          armR += 0.36 + bass * 0.56 + Math.max(0, -sway) * 0.22;
          longL += bass * 0.10;
          longR += bass * 0.10;
        }
      } else if (style === 'side_shuffle') {
        // Horizontal rhythmic side-step shuffle + alternating leg kicks + swinging arms!
        if (!sitting) dx += sway * 16 * Math.max(0.45, this.musicEnergy);
        bob += (sitting ? -4 : -9) * Math.max(bass, Math.abs(sway) * 0.65);
        tilt += -sway * 6.5; // counter-lean for funky shuffle look!
        head += sway * 0.20;
        hair += -sway * 7.5;
        mane += bass * 0.18 + high * 0.10;
        kickL += Math.max(0, sway) * 0.34;
        kickR += Math.max(0, -sway) * 0.34;
        armL += Math.max(0, -sway) * 0.64 + mid * 0.20;
        armR += Math.max(0, sway) * 0.64 + mid * 0.20;
      } else {
        // cyber_groove: sharp shoulder pops + neon afterimages
        bob += (sitting ? -5 : -10) * bass;
        tilt += sway * 7.0;
        head += sway * 0.20;
        hair += -sway * 6.0 + high * 4.5 * (sway >= 0 ? 1 : -1);
        mane += bass * 0.24 + high * 0.16;
        if (sitting) {
          kickL += Math.max(0, sway) * 0.36;
          kickR += Math.max(0, -sway) * 0.36;
        } else {
          armL += Math.max(0, sway) * 0.78 + mid * 0.22;
          armR += Math.max(0, -sway) * 0.78 + mid * 0.22;
          kickL += Math.max(0, sway) * 0.20;
          kickR += Math.max(0, -sway) * 0.20;
        }
        echoX += sway * 9 * Math.max(bass, vocal);
        echoY += -2 * bass;
      }
    }

    // 2. Crisp beat impact bounce (adapts to kick vs snare vs drop & scales with song tempo)
    const b = this.musicBeat;
    if (b) {
      // Clamp negative elapsed time: rAF timestamps can precede performance.now() by a few ms.
      const u = Math.max(0, (now - b.start) / b.duration);
      if (u >= 1) {
        this.musicBeat = null;
      } else {
        const attack = 0.18;
        const env = u < attack ? ease.out(u / attack) : Math.pow(1 - (u - attack) / (1 - attack), 2);
        const k = b.intensity * env;
        if (k) {
          const isDrop = b.kind === 'drop';
          const isSnare = b.kind === 'snare';
          const jumpAmp = sitting
            ? (isDrop ? -9 : -6)
            : (isDrop ? -20 : style === 'pump_hop' ? -17 : -13);
          bob += jumpAmp * k;
          // Crouch anticipation right at onset, stretch at apex on big hops!
          if (!sitting && u < 0.28) {
            sx *= 1 + (isDrop ? 0.10 : 0.065) * k;
            sy *= 1 - (isDrop ? 0.11 : 0.075) * k;
            sit += (isDrop ? 0.14 : 0.08) * k;
          } else if (!sitting && (isDrop || style === 'pump_hop')) {
            sx *= 1 - 0.045 * k;
            sy *= 1 + 0.06 * k;
          } else {
            sx *= 1 + 0.055 * k;
            sy *= 1 - 0.065 * k;
          }
          tilt += b.dir * (isSnare ? 4.2 : 3.2) * k;
          head += b.dir * (isSnare ? 0.12 : 0.08) * k;
          mane += (isDrop ? 0.28 : 0.18) * k;
          if (!sitting) {
            if (isDrop) {
              armL += 0.72 * k;
              armR += 0.72 * k;
              longL += 0.12 * k;
              longR += 0.12 * k;
            } else {
              armL += (b.dir > 0 ? 0.48 : 0.12) * k;
              armR += (b.dir < 0 ? 0.48 : 0.12) * k;
            }
          } else if (isDrop) {
            armL += 0.52 * k;
            armR += 0.52 * k;
          }
          if (isDrop || style === 'cyber_groove' || (isSnare && b.intensity > 0.6)) {
            echoX += b.dir * (isDrop ? 16 : 10) * k;
            echoY += (isDrop ? -5 : -2) * k;
          }
        }
      }
    }

    // 3. Flashy procedural dance spin on massive drops (purely visual, instant yield if interrupted)
    const sp = this.musicSpin;
    if (sp && !sitting) {
      const su = Math.max(0, (now - sp.start) / sp.duration);
      if (su >= 1) {
        this.musicSpin = null;
      } else {
        const spinWave = Math.cos(su * Math.PI * 2); // 1 -> -1 -> 1 full 360° visual spin!
        const lift = Math.sin(su * Math.PI);
        sx *= Math.abs(spinWave) < 0.18 ? (spinWave >= 0 ? 0.18 : -0.18) : spinWave;
        bob += -20 * lift;
        mane += 0.30 * lift;
        armL += 0.55 * lift;
        armR += 0.55 * lift;
        echoX += sp.dir * 16 * lift;
      }
    }

    return {
      dx: dx || 0,
      bob: bob || 0,
      sx,
      sy,
      tilt,
      head,
      mane,
      hair,
      armL,
      armR,
      longL,
      longR,
      sit,
      kickL,
      kickR,
      echo: [echoX, echoY],
    };
  }

  drawFrame(now = performance.now()) {
    this.lastDraw = now;
    this.syncAnglePose();
    this.animate(now);
    this.sprite.draw(this.p);
    this.place(now);
  }

  // Pick the drawing: the stance's cycle underneath, the current act on top.
  animate(now) {
    const p = this.p;
    p.seed = Math.random() * 100; // a fresh drawing, so the line boils
    const spriteFacing = this.flipX ?? this.facing;

    const syncedClimb = this.stance === 'climb' && Boolean(this.climbState);
    const under = syncedClimb ? null : this.base.sample(now);
    const base = syncedClimb
      ? sampleClimbPose(this.climbState.phase, this.wallSide === 'left' ? -1 : 1)
      : (under ? this.base.resolve(under.pose, spriteFacing) : {});
    let act = null;
    let cue = null;
    if (under && under.index !== this.baseIndex) {
      this.baseIndex = under.index;
      if (!this.act) cue = under.cue; // the stance's own cues, when no act is on top
    }
    if (this.act) {
      const drawing = this.act.player.sample(now);
      if (drawing) {
        act = this.act.player.resolve(drawing.pose, spriteFacing);
        if (drawing.index !== this.act.index) {
          this.act.index = drawing.index;
          cue = drawing.cue;
        }
      } else {
        this.endAct(true);
      }
    }
    const pose = { ...NEUTRAL, ...base, ...act };
    if (this.mode === 'sleep' && this.stance === 'sit' && !act) {
      Object.assign(pose, { head: 0.12, mane: -0.1, kickL: 0.03, kickR: 0.03, armL: -0.45, armR: -0.45 }); // dozing on the ledge
    }

    const beat = (this.musicBeat || this.musicSpin || this.musicEnergy > 0 || Math.abs(this.musicSway) > 0.01)
      ? this.musicBeatOffset(now)
      : null;
    p.head = pose.head + (beat?.head || 0);
    p.mane = pose.mane + (beat?.mane || 0);
    p.hair = pose.hair + (beat?.hair || 0);
    p.armL = pose.armL + (beat?.armL || 0);
    p.armR = pose.armR + (beat?.armR || 0);
    p.longL = pose.longL + (beat?.longL || 0);
    p.longR = pose.longR + (beat?.longR || 0);
    p.kickL = pose.kickL + (beat?.kickL || 0);
    p.kickR = pose.kickR + (beat?.kickR || 0);
    const pulseAge = now - this.mouthPulseAt;
    let speechMouth = 0;
    if (pulseAge >= 0 && pulseAge < 190) {
      speechMouth = this.mouthPulse * (1 - pulseAge / 190);
    } else if (this.talking) {
      speechMouth = 0.16 + 0.56 * Math.abs(Math.sin(now * 0.017)) * (0.55 + 0.45 * Math.sin(now * 0.0073));
    }
    const musicMouth = (beat && this.musicBands?.vocal > 0.34)
      ? clamp((this.musicBands.vocal - 0.34) * 1.35, 0, 0.72)
      : 0;
    const mouthTarget = clamp(Math.max(pose.mouth || 0, speechMouth, musicMouth), 0, 1);
    const mouthRate = mouthTarget > this.mouthLevel ? 0.68 : 0.42;
    this.mouthLevel += (mouthTarget - this.mouthLevel) * mouthRate;
    if (this.mouthLevel < 0.008 && mouthTarget === 0) this.mouthLevel = 0;
    p.mouth = this.mouthLevel;

    // Natural autonomous blinking + pose-driven eyelids & gaze tracking
    const isSleep = this.mode === 'sleep' || this.stance === 'sleep';
    if (!isSleep && now >= this.nextBlink) {
      this.blinkStart = now;
      this.blinkDur = rand(140, 175);
      const doDouble = Math.random() < 0.2;
      this.nextBlink = doDouble ? now + this.blinkDur + rand(90, 150) : now + rand(2400, 6200);
    }
    let autoBlink = 0;
    const blinkAge = now - this.blinkStart;
    if (!isSleep && blinkAge >= 0 && blinkAge < this.blinkDur) {
      const t = blinkAge / this.blinkDur;
      if (t < 0.42) autoBlink = t / 0.42;
      else if (t < 0.58) autoBlink = 1;
      else autoBlink = Math.max(0, 1 - (t - 0.58) / 0.42);
    }
    const blinkTarget = clamp(Math.max(pose.blink || 0, isSleep ? 1 : autoBlink), 0, 1);
    const blinkRate = blinkTarget > this.blinkLevel ? 0.82 : 0.65;
    this.blinkLevel += (blinkTarget - this.blinkLevel) * blinkRate;
    if (this.blinkLevel < 0.008 && blinkTarget === 0) this.blinkLevel = 0;
    if (this.blinkLevel > 0.992 && blinkTarget === 1) this.blinkLevel = 1;
    p.blink = this.blinkLevel;
    p.eyeSmile = clamp(pose.eyeSmile || 0, 0, 1);

    let lookX = 0;
    let lookY = 0;
    const poseLook = Array.isArray(pose.eyeLook) ? pose.eyeLook : null;
    if (poseLook && (Math.abs(poseLook[0]) > 0.01 || Math.abs(poseLook[1]) > 0.01)) {
      lookX = clamp(poseLook[0], -1, 1);
      lookY = clamp(poseLook[1], -1, 1);
    } else if (!isSleep && this.blinkLevel < 0.85) {
      const target = this.pointing?.aim || this.mouse;
      if (target && Number.isFinite(target.x) && Number.isFinite(target.y)) {
        const h = this.head();
        let dx = clamp((target.x - h.x) / 240, -1, 1);
        let dy = clamp((target.y - h.y) / 220, -1, 1);
        dx *= spriteFacing;
        if (this.upside) {
          dx = -dx;
          dy = -dy;
        }
        if (this.activeAngle === 'left' || this.activeAngle === 'right') {
          dx *= 0.55;
        }
        lookX = dx;
        lookY = dy;
      }
    }
    this.eyeLook[0] += (lookX - this.eyeLook[0]) * 0.28;
    this.eyeLook[1] += (lookY - this.eyeLook[1]) * 0.28;
    if (Math.abs(this.eyeLook[0]) < 0.004 && lookX === 0) this.eyeLook[0] = 0;
    if (Math.abs(this.eyeLook[1]) < 0.004 && lookY === 0) this.eyeLook[1] = 0;
    p.eyeLook = [this.eyeLook[0], this.eyeLook[1]];

    p.smear = pose.smear;
    p.echo = (beat && (beat.echo[0] || beat.echo[1]))
      ? [pose.echo[0] + beat.echo[0], pose.echo[1] + beat.echo[1]]
      : pose.echo;
    if (pose.sit !== undefined) {
      p.sit = pose.sit;
    } else if (this.stance !== 'sit') {
      p.sit = beat?.sit || 0;
    }
    if (!this.act && this.stance === 'fall' && (Math.abs(this.vx) > 50 || Math.abs(this.vy) > 100)) {
      p.smear = [-clamp(this.vx * 0.015, -18, 18), -clamp(this.vy * 0.015, -24, 24)];
      p.echo = [-clamp(this.vx * 0.008, -12, 12), -clamp(this.vy * 0.008, -14, 14)];
    }
    // on a ledge she stays seated: no lifting off it, no sinking through it;
    // custom characters stand grounded on the taskbar instead of hovering above it.
    const groundedCustom = this.isCustomSkin() && this.stance === 'stand' && !this.act && Math.abs(this.pos.y - this.floor) < 8;
    const bob = this.stance === 'sit' ? clamp(pose.bob, -3, 2) : (groundedCustom ? 0 : pose.bob);
    this.bob = this.dragging ? 0 : bob;
    if ((this.act || this.stance !== 'fall') && !this.dragging) {
      this.tilt = pose.tilt;
    }
    if (!this.act && this.stance === 'fall') {
      const speedStretch = clamp(Math.abs(this.vy) / 2800, 0, 0.16);
      this.sy = pose.sy + speedStretch;
      this.sx = pose.sx - speedStretch * 0.55;
    } else {
      this.sx = pose.sx;
      this.sy = pose.sy;
    }
    if (this.debug) Object.assign(p, this.debug); // --dev pose overrides
    if (cue) this.onCue(cue);
  }

  updatePerchFollow(now) {
    if (!this.perchFollowTarget) return;
    if (this.stance !== 'sit' || !this.attachedWindowId || this.busy || this.dragging) {
      this.perchFollowTarget = null;
      return;
    }
    const dt = Math.min(0.05, Math.max(0.004, (now - (this.lastPerchFollowAt || now)) / 1000));
    this.lastPerchFollowAt = now;
    const k = 1 - Math.exp(-22 * dt);
    const dx = this.perchFollowTarget.x - this.pos.x;
    const dy = this.perchFollowTarget.y - this.pos.y;
    if (Math.hypot(dx, dy) < 0.6) {
      this.pos = { ...this.perchFollowTarget };
      this.perchFollowTarget = null;
    } else {
      this.pos.x += dx * k;
      this.pos.y += dy * k;
    }
    this.place();
  }

  behave(now) {
    if (this.perchFollowTarget) {
      this.updatePerchFollow(now);
    }
    if (this.stance === 'fall') {
      this.updateFall(now);
      return;
    }
    if (this.stance === 'walk') {
      this.updateWalk(now);
      return;
    }
    if (this.stance === 'climb') {
      this.updateClimb(now);
      return;
    }
    if (this.stance === 'wall_slide') {
      this.updateWallSlide(now);
      return;
    }
    if (this.stance === 'wall_hang') {
      this.updateWallHang(now);
      return;
    }
    if (this.busy || this.dragging || this.fullscreenPassive) return;

    if (now > this.nextTwitch) {
      this.nextTwitch = now + rand(5000, 13000);
      if (!reducedMotion.matches && this.mode !== 'sleep') this.twitch();
    }

    // a shard of her mane breaks off now and then and drifts away
    if (now > this.nextShed) {
      this.nextShed = now + rand(4000, 11000) * (this.mode === 'sleep' ? 2.5 : 1);
      if (!reducedMotion.matches && this.stance !== 'peek') this.shed();
    }

    if (this.mode === 'idle' && this.stance !== 'peek' && now > this.nextGaze) {
      this.nextGaze = now + rand(90000, 180000);
      this.gaze();
    }

    if (this.mode === 'idle' && now - this.lastActivity > SLEEP_AFTER) this.setMode('sleep');
    if (this.mode === 'sleep' && now - this.sleptAt > DOZE_AFTER) {
      this.doze();
      return;
    }

    if (this.stance === 'peek' && now > this.peekUntil) {
      this.unpeek();
      return;
    }

    // resting on the taskbar: a little while after anything happens, she goes back to sit on it
    if (this.restOn === 'taskbar' && this.mode === 'idle' && this.stance === 'stand'
      && now - this.lastActivity > 6000 && now > this.nextHome) {
      this.nextHome = now + 8000;
      this.goHome();
      return;
    }

    if (this.mode === 'idle' && now > this.nextMove) {
      this.nextMove = now + rand(25000, 70000);
      this.wanderStep();
    }

    if (this.mode === 'work' && now - this.lastGlyph > 420) {
      this.lastGlyph = now;
      const h = this.head();
      this.fx.glyph(h.x, h.y - 30);
    }
  }

  // What she does with herself when nobody needs her: walking, climbing walls, perching, flourishing.
  wanderStep() {
    if (!this.wander || this.stance === 'peek' || this.stance === 'walk' || this.stance === 'climb' || this.stance === 'wall_hang' || this.stance === 'wall_slide') {
      if (this.stance !== 'peek' && this.stance !== 'walk' && this.stance !== 'climb' && this.stance !== 'wall_hang' && this.stance !== 'wall_slide') {
        this.flourish();
      }
      return;
    }

    const s = this.scale;
    const minX = 40 * s + 15;
    const maxX = this.view.w - (40 * s + 15);

    // 1. If currently on a window ledge
    if (this.stance === 'sit' && this.perch?.id !== 'taskbar') {
      const win = this.perchWin(this.perch.id);
      const r = Math.random();
      if (win && r < 0.40) {
        // Walk along the window ledge!
        this.walkLedge(win);
        return;
      } else if (r < 0.60 && this.canPossess()) {
        this.possess();
        return;
      } else if (r < 0.80) {
        this.fall(); // hops off ledge with gravity
        return;
      } else if (r < 0.90) {
        this.flourish();
        return;
      } else {
        this.teleport(this.spot('random'));
        return;
      }
    }

    // 2. If sitting on taskbar ledge
    if (this.stance === 'sit' && this.perch?.id === 'taskbar') {
      const r = Math.random();
      if (r < 0.45) {
        // Stand up and walk across desktop
        const targetX = rand(minX, maxX);
        this.walkTo(targetX);
        return;
      } else if (r < 0.70) {
        // Walk directly to a wall and climb!
        const wallSide = Math.random() < 0.5 ? 'left' : 'right';
        this.walkTo(wallSide === 'left' ? minX : maxX, { climbOnWall: true });
        return;
      } else if (r < 0.85) {
        this.flourish();
        return;
      } else {
        this.teleport(this.spot('random'));
        return;
      }
    }

    // 3. If standing on the floor or floating
    const onGround = Math.abs(this.pos.y - this.floor) < 30;
    const seat = this.pickSeat();
    const r = Math.random();

    if (onGround) {
      if (r < 0.42) {
        // Roam/walk across desktop floor
        const targetX = rand(minX, maxX);
        const willClimb = Math.random() < 0.40;
        this.walkTo(willClimb ? (Math.random() < 0.5 ? minX : maxX) : targetX, { climbOnWall: willClimb });
        return;
      } else if (r < 0.68) {
        // Walk directly to closest wall and climb up!
        const wallSide = this.pos.x < this.view.w / 2 ? 'left' : 'right';
        this.walkTo(wallSide === 'left' ? minX : maxX, { climbOnWall: true });
        return;
      } else if (seat && r < 0.84) {
        this.sitOn(seat);
        return;
      } else if (r < 0.92) {
        this.peek();
        return;
      } else {
        this.flourish();
        return;
      }
    } else {
      // Floating higher up
      if (seat && r < 0.35) {
        this.sitOn(seat);
        return;
      } else if (r < 0.60) {
        // Climb nearby wall
        const wallSide = this.pos.x < this.view.w / 2 ? 'left' : 'right';
        this.startClimb(wallSide);
        return;
      } else if (r < 0.80) {
        this.fall();
        return;
      } else {
        this.flourish();
        return;
      }
    }
  }

  flourish() {
    if (this.stance === 'sit') this.perform(pick(['look', 'look', 'split']));
    else this.perform(pick(['spin', 'look', 'hop', 'curious', 'split', 'wave']), this.towardCenter());
  }

  // ---------- acting ----------

  // Play an act from acting.js. Resolves when it's over (or cut off by a stronger one).
  perform(name, dir = 0, { reach = 1, force = false } = {}) {
    if (this.stowed || this.dormant) return Promise.resolve(); // nobody to act: she's in her biochip, or just her mask
    const act = ACTS[name];
    if (reducedMotion.matches && act.fps === 24) {
      if (act.flip) this.facing *= -1;
      return Promise.resolve();
    }
    const next = new Player(name, { dir, reach });
    if (!force && this.act && this.act.player.priority > next.priority) return Promise.resolve();
    this.musicBeat = null;
    this.endAct(false);
    return new Promise((done) => {
      this.act = { player: next, done };
    });
  }

  endAct(completed) {
    const current = this.act;
    if (!current) return;
    this.act = null;
    if (completed && current.player.act.flip) this.facing *= -1;
    current.done();
  }

  // A warm wave to say hi: turns toward you, twitches and waves her claw hand
  wave() {
    if (this.stowed) this.unstow();
    if (this.dormant) this.rouse();
    this.wake();
    if (this.stance === 'peek') this.unpeek();
    this.endAct(false);
    this.facing = this.towardCenter();
    this.twitch();
    this.voice.play('hello');
    return this.perform('wave', this.towardCenter());
  }

  handshake() {
    return this.wave();
  }

  setStance(stance, { perch = null, peekSide = null, wallSide = null, dir = 0 } = {}) {
    this.stance = stance;
    this.perch = perch;
    this.peekSide = peekSide;
    this.wallSide = wallSide;
    this.p.sit = stance === 'sit' ? 1 : 0;
    this.base = this.restBase(dir);
    if (perch && perch.id !== 'taskbar') {
      const win = this.perchWin(perch.id);
      if (win) {
        this._trackedWinSnap = { id: win.id, x: win.x, y: win.y, w: win.w, h: win.h, t: performance.now() };
      }
    } else if (!perch) {
      this._trackedWinSnap = null;
      this.perchFollowTarget = null;
    }
    this.pivot();
  }

  // The cycle under her acts: her stance's, or holding her arm out at what she's showing you.
  restBase(dir = 0) {
    const pt = this.pointing;
    if (pt && (this.stance === 'stand' || this.stance === 'sit')) return new Player('pointing', { dir: pt.dir, reach: pt.reach });
    return new Player(this.baseAct(), { dir });
  }

  baseAct() {
    if (this.stance === 'sit') return 'sit';
    if (this.stance === 'peek') return 'peek';
    if (this.stance === 'fall') return 'fall';
    if (this.stance === 'walk') return 'walk';
    if (this.stance === 'climb') return 'climb';
    if (this.stance === 'wall_hang') return 'wall_hang';
    if (this.stance === 'wall_slide') return 'wall_slide';
    return this.mode === 'sleep' ? 'sleep' : 'stand';
  }

  setMode(mode) {
    const now = performance.now();
    if (mode !== 'sleep') this.lastActivity = now;
    // after anything happens, stay put a while (so she doesn't wander off right after "done")
    this.nextMove = Math.max(this.nextMove, now + rand(55000, 120000));
    this.nextGaze = Math.max(this.nextGaze, now + rand(30000, 70000));
    if (this.mode === mode) return;
    const prev = this.mode;
    this.mode = mode;
    if (mode !== 'idle' && this.musicBeat) {
      this.musicBeat = null;
      this.place();
    }
    if (mode === 'sleep') this.sleptAt = now;
    this.onMode?.(mode, prev);
    if (this.stance === 'stand') this.base = this.restBase();
    const p = this.p;
    if (mode === 'sleep') tween(p, { alpha: 0.55, sparkle: 0.35, boil: 0.4 }, 900, ease.inOut);
    else tween(p, { alpha: 1, sparkle: 1, boil: 0.9 }, 250, ease.out);
  }

  wake() {
    if (this.mode === 'sleep') this.setMode('idle');
    this.lastActivity = performance.now();
    if (this.dormant) this.rouse(); // down to her mask: she comes back
  }

  // Somewhere to be while Claude works: on the window in front if she can sit on it, else her corner.
  goToWork() {
    this.stopWalking();
    this.stopClimbing();
    this.setMode('work');
    const seat = this.pickSeat({ frontOnly: true });
    if (seat) {
      if (this.stance === 'sit' && this.perch?.id === seat.win.id) return;
      this.sitOn(seat);
      return;
    }
    if (this.restOn === 'taskbar') {
      this.goHome();
      return;
    }
    const post = this.spot('post');
    if (this.stance !== 'stand' || Math.hypot(post.x - this.pos.x, post.y - this.pos.y) > 320) this.teleport(post);
  }

  // Claude did something: come out of hiding.
  attend() {
    this.wake();
    this.stopWalking();
    this.stopClimbing();
    if (this.stance === 'peek' && !this.busy) this.teleport(this.spot('post'));
  }

  twitch() {
    const p = this.p;
    p.glitchSeed = Math.random() * 100;
    p.glitch = rand(0.15, 0.3);
    p.split = 2;
    setTimeout(() => {
      p.glitch = 0;
      p.split = 0;
    }, ON_TWOS * 2);
  }

  // a small jolt each time Claude touches something
  pulse() {
    if (this.busy || reducedMotion.matches) return;
    const p = this.p;
    p.glitchSeed = Math.random() * 100;
    p.glitch = 0.12;
    setTimeout(() => { p.glitch = 0; }, ON_TWOS);
  }

  shed() {
    const s = this.scale;
    const h = this.head();
    const a = rand(-Math.PI * 0.95, -Math.PI * 0.05); // somewhere on the upper rim of the mane
    const r = rand(70, 100) * s;
    this.fx.drift(h.x + Math.cos(a) * r, h.y - 40 * s + Math.sin(a) * r * 0.85, a);
  }

  // A point of the sprite (sprite px) on screen, where she stands, the way she faces.
  toScreen(sx, sy) {
    const s = this.scale;
    return {
      x: this.pos.x + (sx - SPRITE.feet.x) * s * this.facing,
      y: this.pos.y - (SPRITE.feet.y - sy) * s + this.bob,
    };
  }

  // Which arm points to screen side `dir`: 'L' or 'R' (the sprite may be mirrored).
  armToward(dir) {
    return dir * this.facing < 0 ? 'L' : 'R';
  }

  // Shoulder and hand of one arm on screen, at the arm's current angle (same turn as the shader).
  limb(side) {
    const { shoulder, hand, mirror } = SPRITE;
    const a = side === 'L' ? this.p.armL : this.p.armR;
    const k = side === 'L' ? this.p.longL : this.p.longR;
    const vx = (hand.x - shoulder.x) * k, vy = (hand.y - shoulder.y) * k;
    let hx = shoulder.x + Math.cos(a) * vx - Math.sin(a) * vy;
    const hy = shoulder.y + Math.sin(a) * vx + Math.cos(a) * vy;
    let sx = shoulder.x;
    if (side === 'R') {
      hx = mirror - hx;
      sx = mirror - sx;
    }
    return { shoulder: this.toScreen(sx, shoulder.y), hand: this.toScreen(hx, hy) };
  }

  // The satellite. It crosses high over the open side of the screen, slowly, and her hand
  // follows it. Mostly she just looks at it ("gaze"). She sends the red light up to it
  // ("uplink") only when it means something: the first time of the day, and a little while
  // after Claude finishes a long job (earnUplink). The cues in onCue do the sky.
  gaze({ big } = {}) {
    if (this.busy || this.hidden || this.act || this.stance === 'peek' || this.stance === 'fall') return false;
    big ??= this.uplinkDue || this.lastUplinkDay() !== today();
    if (reducedMotion.matches) big = false; // no strobing bolt
    if (big) {
      this.uplinkDue = false;
      try {
        localStorage.setItem(UPLINK_DAY, today());
      } catch {
        // no storage: she'll just do it again next launch
      }
    }
    const dir = this.towardCenter();
    const { w } = this.view;
    const side = this.armToward(dir);
    const { shoulder } = this.limb(side);
    // up and well off to the side, so her arm points at it clear of her mane
    const y = clamp(shoulder.y - rand(280, 400), 50, shoulder.y - 180);
    const x = clamp(shoulder.x + dir * rand(380, 520), 40, w - 40);
    const to = { x: clamp(x + dir * rand(170, 260), 30, w - 30), y: y - rand(10, 40) };
    const sat = this.fx.satellite({ x, y }, to, { duration: 9500 });
    // how far up the arm must come to point at it right now (it hangs ~30 degrees low at rest)
    const reach = () => {
      const at = sat.pos();
      const sh = this.limb(side).shoulder;
      return clamp(Math.atan2(sh.y - at.y, Math.abs(at.x - sh.x)) + 0.52, 0.5, 1.6);
    };
    // from her fingertips to it
    const road = () => [this.limb(side).hand, sat.pos()];
    this.sky = { sat, road, dir, side, motes: null, surge: null, head: null };
    if (!big) this.onGaze?.('start');
    this.perform(big ? 'uplink' : 'gaze', dir, { reach }).then(() => {
      this.clearSky();
      if (big) this.onGaze?.('end');
    });
    return true;
  }

  lastUplinkDay() {
    try {
      return localStorage.getItem(UPLINK_DAY);
    } catch {
      return null;
    }
  }

  // Claude just finished a long job: the next time she looks up, once things have settled, it's the whole thing.
  earnUplink() {
    this.uplinkDue = true;
    this.nextGaze = performance.now() + rand(25000, 40000);
  }

  clearSky() {
    if (!this.sky) return;
    const { sat, motes, surge } = this.sky;
    surge?.break();
    motes?.home(...this.moved());
    sat.fade();
    this.sky = null;
    tween(this.p, { sparkle: this.mode === 'sleep' ? 0.35 : 1 }, 400, ease.out);
  }

  // How far her head has moved since her stars lifted off it.
  moved() {
    const was = this.sky?.head;
    if (!was) return [0, 0];
    const h = this.head();
    return [h.x - was.x, h.y - was.y];
  }

  // Points on her mane, where her white specks are (for the stars that lift off it).
  manePoints(n) {
    const s = this.scale;
    const h = this.head();
    return Array.from({ length: n }, () => {
      const a = rand(0, Math.PI * 2), r = Math.sqrt(Math.random());
      return { x: h.x + Math.cos(a) * r * 92 * s, y: h.y - 44 * s + Math.sin(a) * r * 66 * s };
    });
  }

  // Red sparks off her fingers: she's hacking something. On a window, she jacks into it:
  // the sparks go down into the ledge and run along it.
  spark() {
    if (this.busy || this.hidden || reducedMotion.matches || this.stance === 'peek' || this.stance === 'fall') return;
    const s = this.scale;
    const side = Math.random() < 0.5 ? 'L' : 'R';
    const { hand } = this.limb(side);
    const out = (side === 'L' ? -1 : 1) * this.facing;
    if (this.stance === 'sit') {
      const ledge = this.pos.y - (SPRITE.feet.y - SPRITE.hip) * s - 3;
      const at = { x: hand.x + out * rand(10, 40) * s, y: ledge };
      const run = { x: at.x + out * rand(90, 200), y: ledge + rand(-2, 2) };
      this.fx.bolt(hand, at, { life: 200, forks: 1, width: 2 });
      this.fx.bolt(at, run, { life: 260, forks: 2, width: 2 });
    } else {
      for (let i = 0; i < 2; i++) {
        const to = { x: hand.x + out * rand(30, 80) * s, y: hand.y + rand(-50, 30) * s };
        this.fx.bolt(hand, to, { life: rand(140, 220), forks: 1, width: 2 });
      }
    }
    this.voice.play('bolt', { soft: true });
  }

  // The menace: a jolt of red lightning at your pointer, and a grin.
  zap(x, y) {
    if (this.busy || this.hidden || this.act || reducedMotion.matches || this.stance !== 'stand') return false;
    const dir = x < this.pos.x ? -1 : 1;
    const side = this.armToward(dir);
    const reach = () => {
      const sh = this.limb(side).shoulder;
      return clamp(Math.atan2(sh.y - y, Math.abs(x - sh.x)) + 0.52, -0.3, 1.6);
    };
    this.zapAt = { x, y, side, dir };
    this.perform('zap', dir, { reach });
    return true;
  }

  // Where a cut-in goes, as fx.cutin's (x, y, dir): next to her head on the `dir` side, else on
  // the other side (unless `flip` is off because something is going on there), else over her mane.
  cutinAt(dir, { flip = true } = {}) {
    const s = this.scale;
    const h = this.head();
    const gap = 85 * s + 24, width = 274; // the band plus its slant, see fx.js
    const fits = (d) => (d > 0 ? h.x + gap + width < this.view.w - 8 : h.x - gap - width > 8);
    if (fits(dir)) return [h.x + dir * gap, h.y - 18, dir];
    if (flip && fits(-dir)) return [h.x - dir * gap, h.y - 18, -dir];
    return [clamp(h.x - width / 2, 8, this.view.w - width - 8), Math.max(56, h.top - 58), 1];
  }

  // Flat-colour impact frames, one drawing each.
  async flash(colors) {
    const p = this.p;
    for (const color of colors) {
      p.sil = color;
      p.silAmount = 1;
      this.drawFrame();
      await sleep(ON_ONES);
    }
    p.silAmount = 0;
  }

  // Effects and sounds pinned to drawings of an act (the third item of a key in acting.js).
  onCue(cue) {
    const s = this.scale;
    const h = this.head();
    const mane = { x: h.x, y: h.y - 40 * s };
    switch (cue) {
      case 'gather': // shards sucked into the mane before it blows
        this.fx.burst(mane.x, mane.y, { count: 18, inward: true, power: 0.7, spread: 170 * s });
        break;
      case 'launch':
        this.voice.play('rise');
        this.fx.slices(h.x - 70 * s, h.y - 40 * s, 170 * s, 300 * s, { count: 5 });
        break;
      case 'peak':
        this.voice.play('done');
        this.fx.lines(mane.x, mane.y, { inner: 150 * s + 30 });
        this.fx.ring(mane.x, mane.y);
        this.fx.burst(mane.x, mane.y, { count: 34, power: 1.2, spread: 140 * s });
        setTimeout(() => this.flash([GREEN, INK, GREEN]), 0);
        break;
      case 'speak':
        this.fireSpeak();
        break;
      case 'laugh':
        this.fx.cutin(...this.cutinAt(this.act?.player.dir || this.towardCenter()), { kind: pick(['laugh', 'grin']) });
        break;
      case 'stare': // every eye she has, on you
        this.fx.cutin(...this.cutinAt(this.act?.player.dir || this.towardCenter()), { kind: 'many', life: 640 });
        break;
      case 'notice':
        this.twitch();
        break;
      case 'zap':
        if (this.zapAt) {
          this.fireActionLightning(this.zapAt);
        }
        break;
      case 'grin':
        if (this.zapAt && !this.zapAt.noCutin && Math.random() < 0.6) {
          this.fx.cutin(...this.cutinAt(-this.zapAt.dir), { kind: 'look', life: 560 });
        }
        this.zapAt = null;
        break;
      // pointing at something (pointAt)
      case 'spot': // her head snaps to it: a glint where she's looking
        if (this.pointing) {
          const { aim } = this.pointing;
          this.fx.ring(aim.x, aim.y, { size: 0.18 });
          this.voice.play('tick');
        }
        break;
      case 'coil': // winding up: shards pulled into her, a crackle
        this.fx.burst(h.x, h.y + 40 * s, { count: 10, inward: true, power: 0.45, spread: 90 * s });
        this.voice.play('bolt', { soft: true });
        break;
      case 'lock': { // the strike: lightning off her fingertip, the reticle slams onto it
        const pt = this.pointing;
        if (pt && !pt.pointer) {
          const hand = this.limb(pt.side).hand;
          pt.pointer = this.fx.pointer(() => this.limb(pt.side).hand, pt.rect, pt.aim, { label: pt.label });
          if (!reducedMotion.matches) {
            this.fx.bolt(hand, pt.aim, { life: 260, forks: 3, width: 3 });
            this.fx.ring(pt.aim.x, pt.aim.y, { size: 0.55 });
            this.fx.burst(pt.aim.x, pt.aim.y, { count: 12, power: 0.5, spread: 20 });
            // her eyes lock on, on the side away from it
            this.fx.cutin(...this.cutinAt(-pt.dir, { flip: false }), { kind: 'eyes', life: 480 });
          }
          this.voice.play('bolt');
        }
        break;
      }
      case 'tap':
        this.pointing?.pointer?.tap();
        break;
      case 'minds':
        this.twitch();
        break;
      case 'snap':
        this.twitch();
        this.voice.play('tick');
        break;
      case 'step':
        this.voice.play('tick', { soft: true });
        this.fx.burst(this.pos.x, this.pos.y - 2, { count: 3, power: 0.18, spread: 8 * s });
        break;
      case 'grip': {
        this.voice.play('tick', { soft: true });
        const wallX = this.wallSide === 'left' ? this.pos.x - 52 * s : this.pos.x + 52 * s;
        this.fx.burst(wallX, this.pos.y - 178 * s, { count: 3, power: 0.22, spread: 10 * s });
        this.fx.burst(wallX, this.pos.y - 24 * s, { count: 2, power: 0.16, spread: 8 * s });
        break;
      }
      case 'slide_spark': {
        this.voice.play('tick', { soft: true });
        const sparkX = this.wallSide === 'left' ? this.pos.x - 8 * s : this.pos.x + 8 * s;
        this.fx.burst(sparkX, this.pos.y - 80 * s, { count: 4, power: 0.35, spread: 16 * s });
        break;
      }
      case 'trip_slip':
        this.voice.play('blip', { mood: 'alert' });
        this.fx.burst(this.pos.x, this.pos.y - 4, { count: 6, power: 0.35, spread: 22 * s });
        break;
      case 'land_impact':
        this.voice.play('tick', { soft: true });
        break;
      case 'trip_impact':
        this.voice.play('tick');
        this.fx.burst(this.pos.x, this.pos.y - 4, { count: 12, power: 0.55, spread: 35 * s });
        this.p.glitch = 0.22;
        setTimeout(() => { this.p.glitch = 0; }, 90);
        this.onTripFall?.();
        break;
      case 'action_tap':
        this.voice.play('tick');
        break;
      case 'type_tick':
        this.voice.play('blip', { mood: 'work' });
        this.fx.glyph(h.x + (this.facing > 0 ? -36 : 36) * s, h.y - 12 * s);
        break;
      case 'action_confused':
        this.voice.play('blip', { mood: 'alert' });
        this.twitch();
        break;
      default:
        if (this.sky) this.skyCue(cue);
        break;
    }
  }

  // The satellite's cues (acting.js "gaze" and "uplink").
  skyCue(cue) {
    const s = this.scale;
    const sky = this.sky;
    const hand = () => this.limb(sky.side).hand;
    switch (cue) {
      case 'glint':
        this.voice.play('star');
        break;
      case 'starlight': // her specks catch its light
        tween(this.p, { sparkle: 1.8 }, 500, ease.out);
        break;
      case 'stars': // they lift off and become a sky; her mane goes dark without them
        sky.head = this.head();
        sky.motes = this.fx.motes(this.manePoints(30), { lift: 230 * s + 60, spread: 320 * s + 80 });
        tween(this.p, { sparkle: 0.15 }, 500, ease.out);
        break;
      case 'align': // into a road, from her fingers to it
        sky.motes?.align(sky.road);
        this.voice.play('tick');
        break;
      case 'charge': {
        this.fx.crackle(hand, { life: 640, radius: 70 * s + 14, count: 3 });
        const at = hand();
        this.fx.burst(at.x, at.y, { count: 14, inward: true, power: 0.5, spread: 90 * s });
        this.fx.cutin(...this.cutinAt(-sky.dir, { flip: false }), { kind: 'eyes', life: 600 }); // never over the road
        this.voice.play('charge');
        break;
      }
      case 'surge': { // the red light goes up
        const at = hand();
        sky.surge = this.fx.surge(sky.road, {
          onHit: () => {
            const top = sky.sat.pos();
            sky.sat.twinkle(1.25);
            this.fx.ring(top.x, top.y, { size: 0.55 });
            this.fx.lines(top.x, top.y, { inner: 60, life: 460 });
            this.voice.play('star');
          },
        });
        sky.motes?.light(125);
        this.fx.ring(at.x, at.y, { size: 0.6 });
        this.flash([INK, RED]);
        this.voice.play('bolt');
        this.voice.play('rise');
        break;
      }
      case 'break':
        sky.surge?.break();
        sky.surge = null;
        sky.motes?.dim();
        this.voice.play('tick');
        break;
      case 'twinkle': { // and it answers
        const at = sky.sat.pos();
        sky.sat.twinkle(1);
        this.fx.ring(at.x, at.y, { size: 0.4 });
        this.voice.play('star');
        break;
      }
      case 'glimmer':
        sky.sat.twinkle(0.55);
        if (!sky.motes) this.voice.play('star');
        break;
      case 'home': // her stars come back to her, and her mane lights up with them
        sky.motes?.home(...this.moved());
        sky.motes = null;
        tween(this.p, { sparkle: 1.7 }, 400, ease.out).then(() => tween(this.p, { sparkle: 1 }, 700, ease.inOut));
        break;
    }
  }

  fireSpeak() {
    const fn = this.onSpeak;
    this.onSpeak = null;
    fn?.();
  }

  async hurt() {
    this.perform('flinch');
    if (reducedMotion.matches) return;
    const p = this.p;
    p.sil = RED;
    p.silAmount = 1;
    this.drawFrame();
    await sleep(ON_TWOS);
    p.silAmount = 0;
    p.glitchSeed = Math.random() * 100;
    p.glitch = 0.7;
    p.split = 7;
    await tween(p, { glitch: 0, split: 0 }, 450, ease.out);
  }

  // Job done: the victory sequence (acting.js), its effects on cue. onSpeak runs when she
  // comes back down (that's when the "done" panel comes in), or at the end if anything cut it short.
  async celebrate({ onSpeak } = {}) {
    this.onSpeak = onSpeak;
    if (reducedMotion.matches || this.stowed || this.dormant) {
      this.voice.play('done');
      this.fireSpeak();
      return;
    }
    await this.perform('victory', this.towardCenter());
    this.fireSpeak();
  }

  // ---------- moving around ----------

  // Collapse into a line of light and go. Leaves her invisible; the caller puts her somewhere.
  async vanish({ beam = true } = {}) {
    const p = this.p;
    const s = this.scale;
    const from = { ...this.pos };
    const head = this.head();
    if (this.sky) this.endAct(false); // the satellite stays here, she doesn't
    this.stopPointing(); // nor does what she was showing you
    if (reducedMotion.matches) {
      await tween(p, { alpha: 0 }, 160, ease.linear);
      return head;
    }
    this.voice.play('teleport-out');
    p.glitchSeed = Math.random() * 100;
    await tween(p, { glitch: 0.35, split: 3 }, 90, ease.linear);
    this.fx.burst(head.x, head.y + 70 * s, { count: 22, spread: 150 * s });
    this.fx.slices(head.x - 70 * s, head.y - 40 * s, 170 * s, 320 * s);
    await tween(p, { collapse: 1, glitch: 1, dissolve: 0.5, split: 9 }, 170, ease.in);
    p.alpha = 0;
    const ground = from.y - (this.p.sit ? (SPRITE.feet.y - SPRITE.hip) * s : 0);
    if (!this.upside) {
      // the void she leaves behind, like in the show: a black slit with a red line in it
      this.fx.slit(from.x - 10 * s * this.facing, head.top, ground, { width: 56 * s + 10 });
      if (beam) this.fx.beam(from.x, ground, { width: 40 * s + 8 });
    }
    return head;
  }

  // Come back at `to`: a column of light down to her, the body unfolding, two impact frames.
  async arrive(to, { face = null, stance = 'stand', perch = null, peekSide = null, wallSide = null, dir = 0, fromHead = null, beam = true } = {}) {
    const p = this.p;
    const s = this.scale;
    const minX = 40 * s + 15;
    const maxX = this.view.w - (40 * s + 15);
    const inferredWall = wallSide
      || (to.y < this.floor - 40 && to.x <= minX + 18 ? 'left' : (to.y < this.floor - 40 && to.x >= maxX - 18 ? 'right' : null));
    const shouldWallHang = stance === 'wall_hang' || (stance === 'stand' && !perch && Boolean(inferredWall));
    const targetStance = shouldWallHang ? 'wall_hang' : stance;
    const resolvedWall = shouldWallHang ? (inferredWall || (to.x < this.view.w / 2 ? 'left' : 'right')) : wallSide;
    const facing = shouldWallHang
      ? (resolvedWall === 'left' ? 1 : -1)
      : (face ?? (to.x > this.view.w / 2 ? 1 : -1));
    const resolvedDir = shouldWallHang ? (resolvedWall === 'left' ? -1 : 1) : dir;
    const arrivePos = shouldWallHang ? { x: resolvedWall === 'left' ? minX : maxX, y: to.y } : { ...to };
    const toHead = this.head(arrivePos, facing);
    if (fromHead && !reducedMotion.matches) {
      this.fx.streak(fromHead.x, fromHead.y, toHead.x, toHead.y);
      await sleep(60);
    }
    this.pos = arrivePos;
    this.facing = facing;
    this.setStance(targetStance, { perch, peekSide, wallSide: resolvedWall, dir: resolvedDir });
    if (targetStance === 'wall_hang') {
      this.wallHangUntil = performance.now() + rand(3500, 7500);
    }
    this.place();

    if (reducedMotion.matches) {
      p.collapse = 0;
      p.dissolve = 0;
      await tween(p, { alpha: this.mode === 'sleep' ? 0.55 : 1 }, 160, ease.linear);
      return;
    }
    const ground = stance === 'sit' ? to.y - (SPRITE.feet.y - SPRITE.hip) * s : to.y;
    if (beam) this.fx.beam(to.x, ground, { down: true, width: 40 * s + 8 });
    // her pieces spiral back in, mane shards and green eye-stars
    this.fx.vortex(toHead.x, toHead.y + 30 * s, { radius: 170 * s + 40 });
    this.voice.play('teleport-in');
    await sleep(50);

    p.alpha = this.mode === 'sleep' ? 0.55 : 1;
    p.glitchSeed = Math.random() * 100;
    await tween(p, { collapse: 0, dissolve: 0, glitch: 0.6, split: 6 }, 200, ease.out);

    // two impact frames, the anime way
    p.sil = GREEN;
    p.silAmount = 1;
    this.drawFrame();
    await sleep(ON_ONES);
    p.sil = INK;
    this.drawFrame();
    await sleep(ON_ONES);
    p.silAmount = 0;
    this.fx.burst(toHead.x, toHead.y + 60 * s, { count: 10, power: 0.55, spread: 110 * s });
    if (stance === 'sit') this.perform('plop');
    await tween(p, { glitch: 0, split: 0 }, 220, ease.out);
  }

  // Leave in a column of light, reappear somewhere else.
  async teleport(to, opts = {}) {
    if (this.stowed) return; // put away: she stays in her biochip
    if (this.busy || this.dormant) {
      this.pending = { to, opts };
      if (this.dormant) this.rouse(); // asleep, down to her mask: she comes back first, then goes
      return;
    }
    this.busy = true;
    this.wake();
    this.onTeleport?.('start');
    const fromHead = await this.vanish();
    await sleep(70);
    await this.arrive(to, { ...opts, fromHead });
    await this.settle();
  }

  // After a move: free again, stay put a while, the panel back, and the move that was waiting, if any.
  async settle() {
    this.busy = false;
    this.nextMove = Math.max(this.nextMove, performance.now() + rand(25000, 60000));
    this.onTeleport?.('end');
    if (this.pending) {
      const next = this.pending;
      this.pending = null;
      await this.teleport(next.to, next.opts);
    }
  }

  // Ctrl+Alt+C: she folds herself into her biochip in the corner (she pulls in, collapses, and
  // a streak runs from her to the chip). Asleep down to her mask, it's the mask that goes.
  async stow() {
    if (this.stowed || this.stowing) return;
    this.stowing = true;
    for (let i = 0; this.busy && i < 30; i++) await sleep(100); // let a move finish
    this.busy = true;
    this.endAct(false);
    this.onTeleport?.('start');
    let from = null;
    if (this.dormant) {
      from = this.head();
      this.dormant = false;
      this.onDoze?.('end');
    }
    if (reducedMotion.matches) {
      await tween(this.p, { alpha: 0 }, 160, ease.linear);
    } else {
      if (!from) {
        await this.perform('fold');
        from = await this.vanish({ beam: false });
      }
      const chip = this.chipAt();
      this.fx.streak(from.x, from.y, chip.x, chip.y);
      await sleep(60);
      this.fx.burst(chip.x, chip.y, { count: 12, inward: true, power: 0.45, spread: 40 });
      this.fx.ring(chip.x, chip.y, { size: 0.3 });
      this.voice.play('land');
    }
    this.setStance('stand');
    this.stowed = true;
    this.stowing = false;
    this.hidden = true;
    this.root.hidden = true;
    this.onStow?.();
    this.busy = false;
    if (this.unstowAfter) this.unstow(); // called back out while she was folding herself away
  }

  // Already in it, no show (put away last time, she starts in it).
  stowNow() {
    this.stowed = true;
    this.hidden = true;
    this.root.hidden = true;
    this.p.alpha = 0;
    this.onTeleport?.('start');
    this.onStow?.();
  }

  // Asleep a while: her mane and her body come apart (shards drifting down, the drawing
  // dissolving) and all that's left is her mask, floating there, eyes shut (chip.js Mask).
  async doze() {
    if (this.busy || this.dormant || this.stowed || this.hidden) return;
    this.busy = true;
    this.endAct(false);
    this.onTeleport?.('start');
    this.dozedOn = this.stance === 'sit' ? { ...this.perch } : null;
    const s = this.scale;
    const h = this.head();
    if (!reducedMotion.matches) {
      for (let i = 0; i < 10; i++) this.shed();
      this.fx.burst(h.x, h.y + 60 * s, { count: 10, power: 0.3, spread: 120 * s });
      this.p.glitchSeed = Math.random() * 100;
      await tween(this.p, { dissolve: 0.9, glitch: 0.25, sparkle: 0 }, 700, ease.in);
    }
    this.setStance('stand'); // no ledge to fall off while she's away
    Object.assign(this.p, { alpha: 0, dissolve: 0, glitch: 0 });
    this.hidden = true;
    this.root.hidden = true;
    this.dormant = true;
    this.onDoze?.('start', h);
    this.busy = false;
  }

  // Back from her mask: her eyes snap open, then she comes back together around it,
  // on her ledge again if it's still there.
  async rouse() {
    if (!this.dormant) return;
    this.dormant = false;
    this.busy = true;
    this.onDoze?.('waking');
    if (this.mode === 'sleep') this.setMode('idle');
    this.lastActivity = performance.now();
    await sleep(reducedMotion.matches ? 0 : 280);
    this.onDoze?.('end');
    this.hidden = false;
    this.root.hidden = false;
    Object.assign(this.p, { alpha: 0, collapse: 0.6, dissolve: 0.5, glitch: 0, split: 0, sparkle: 1 });
    const win = this.dozedOn && this.perchWin(this.dozedOn.id);
    if (win && this.canSit(win) && !this.covered(win, win.x + this.dozedOn.dx)) {
      await this.arrive(this.seat(win, this.dozedOn.dx), { face: this.facing, stance: 'sit', perch: this.dozedOn, beam: false });
    } else {
      await this.arrive({ x: this.pos.x, y: this.dozedOn ? this.floor : this.pos.y }, { face: this.facing, beam: false });
    }
    this.dozedOn = null;
    await this.settle();
  }

  // Out of her biochip: a streak from the chip, and she arrives next to it.
  async unstow() {
    this.unstowAfter = this.stowing;
    if (!this.stowed) return;
    this.stowed = false;
    this.busy = true;
    this.onUnstow?.();
    this.hidden = false;
    this.root.hidden = false;
    if (this.mode === 'sleep') this.setMode('idle');
    this.lastActivity = performance.now();
    Object.assign(this.p, { alpha: 0, collapse: 1, dissolve: 0.5, glitch: 0, split: 0 });
    const chip = this.chipAt();
    const to = this.spot('chip');
    const face = to.x > this.view.w / 2 ? 1 : -1;
    if (!reducedMotion.matches) {
      const toHead = this.head(to, face);
      this.fx.burst(chip.x, chip.y, { count: 10, power: 0.5, spread: 30 });
      this.fx.streak(chip.x, chip.y, toHead.x, toHead.y);
      await sleep(60);
    }
    await this.arrive(to, { face, beam: false });
    await this.settle();
  }

  sitOn({ win, dx }) {
    return this.teleport(this.seat(win, dx), { stance: 'sit', perch: { id: win.id, dx }, face: this.facing });
  }

  canPossess() {
    return this.possessWindows && !this.busy && !this.hidden && this.stance === 'sit' && !reducedMotion.matches
      && this.windows.wins.some((w) => w.id === this.perch?.id);
  }

  // Like in the show, she gets into things: she dives into the window she sits on and takes it
  // over (fx.possess: its frame crackles, it glitches, it looks at you with her eyes), then comes
  // out of another window, or further along this one if there's no other.
  async possess() {
    if (!this.canPossess()) return false;
    const s = this.scale;
    const id = this.perch.id;
    const win = this.windows.wins.find((w) => w.id === id);
    const entry = this.pos.x - win.x;
    this.busy = true;
    this.wake();
    this.onTeleport?.('start');
    await this.perform('dive');
    const head = await this.vanish({ beam: false });
    this.fx.streak(head.x, head.y, this.pos.x, win.y + 40 * s);

    const rect = () => this.windows.wins.find((w) => w.id === id) || null;
    const covers = () => {
      const front = [];
      for (const o of this.windows.wins) {
        if (o.id === id) break;
        front.push(o);
      }
      return front;
    };
    const taken = this.fx.possess(rect, { covers, entry, look: () => this.mouse });
    this.voice.play('bolt');
    await sleep(300);
    this.voice.play('possess');
    await sleep(1600);
    taken.leave();
    await sleep(260);

    const here = rect();
    let seat = this.pickSeat({ except: id });
    if (!seat && here && this.canSit(here)) {
      const dx = clamp(here.w - entry + rand(-60, 60), 60, Math.max(60, here.w - 190)); // the other end of it
      if (!this.covered(here, here.x + dx)) seat = { win: here, dx };
    }
    const to = seat ? this.seat(seat.win, seat.dx) : this.spot('random');
    const toHead = this.head(to);
    if (here) {
      // out through the system, from the middle of the window to where she comes out
      this.fx.streak(here.x + here.w / 2, here.y + here.h * 0.46, toHead.x, toHead.y);
      await sleep(60);
    }
    if (seat) this.fx.slit(to.x, toHead.top, seat.win.y, { width: 56 * s + 10 }); // the void she climbs out of
    await this.arrive(to, seat ? { stance: 'sit', perch: { id: seat.win.id, dx: seat.dx }, beam: false } : {});
    await this.settle();
    return true;
  }

  // Lean in from an edge of the screen: for left/right walls, teleport in front-facing and grab the wall (wall_hang).
  async peek(side = pick(['left', 'right', 'top'])) {
    if (this.busy) return;
    const s = this.scale;
    const { w, h } = this.view;
    const minX = 40 * s + 15;
    const maxX = w - (40 * s + 15);
    let at, from, facing, dir;
    if (side === 'left') {
      const y = rand(h * 0.32, Math.max(h * 0.42, this.floor - 90));
      facing = 1;
      dir = -1;
      at = { x: minX, y };
      from = { x: -120 * s, y };
    } else if (side === 'right') {
      const y = rand(h * 0.32, Math.max(h * 0.42, this.floor - 90));
      facing = -1;
      dir = 1;
      at = { x: maxX, y };
      from = { x: w + 120 * s, y };
    } else {
      // hanging upside down from the top edge, only the head and the mane showing
      const x = rand(w * 0.2, w * 0.8);
      facing = pick([1, -1]);
      dir = x > w / 2 ? -1 : 1;
      at = { x, y: -226 * s };
      from = { x, y: -470 * s };
    }

    this.busy = true;
    this.wake();
    this.onTeleport?.('start');
    if (this.p.alpha > 0) await this.vanish();
    this.pos = { ...from };
    this.facing = facing;
    if (side === 'left' || side === 'right') {
      this.setStance('wall_hang', { wallSide: side, dir });
    } else {
      this.setStance('peek', { peekSide: side, dir });
    }
    this.p.collapse = 0;
    this.p.dissolve = 0;
    this.p.glitch = 0;
    this.p.split = 0;
    this.p.alpha = this.mode === 'sleep' ? 0.55 : 1;
    if (reducedMotion.matches) {
      this.pos = { ...at };
      this.place();
    } else {
      for (const k of [0.45, 0.8, 1]) {
        this.pos = { x: lerp(from.x, at.x, k), y: lerp(from.y, at.y, k) };
        this.syncAnglePose();
        this.drawFrame();
        await sleep(ON_TWOS);
      }
    }
    if (side === 'left' || side === 'right') {
      this.hangOnWall(side);
      this.busy = false;
      this.onTeleport?.('end');
      return;
    }
    this.peekFrom = from;
    this.peekUntil = performance.now() + rand(15000, 40000);
    this.busy = false;
    this.onTeleport?.('end');
  }

  // Duck back out of view, then show up somewhere else (or peek from another edge, if shy).
  async unpeek({ shy = false } = {}) {
    if (this.busy || this.stance !== 'peek') return;
    this.busy = true;
    const at = { ...this.pos };
    const from = this.peekFrom || at;
    if (!reducedMotion.matches) {
      for (const k of [0.4, 0.8, 1]) {
        this.pos = { x: lerp(at.x, from.x, k), y: lerp(at.y, from.y, k) };
        this.drawFrame();
        await sleep(ON_TWOS);
      }
    }
    this.p.alpha = 0;
    this.p.collapse = 1;
    this.p.dissolve = 0.5;
    this.busy = false;
    const side = this.peekSide;
    this.setStance('stand');
    if (shy && Math.random() < 0.6) {
      this.peek(pick(['left', 'right', 'top'].filter((x) => x !== side)));
      return;
    }
    this.busy = true;
    this.onTeleport?.('start');
    const seat = this.wander ? this.pickSeat() : null;
    if (seat && Math.random() < 0.4) {
      await this.arrive(this.seat(seat.win, seat.dx), { stance: 'sit', perch: { id: seat.win.id, dx: seat.dx } });
    } else {
      await this.arrive(this.spot('random'));
    }
    this.busy = false;
    this.onTeleport?.('end');
  }

  // Where she'd end up falling straight down from here: a free ledge under her, or the floor.
  landing() {
    const hip = this.pos.y - (SPRITE.feet.y - SPRITE.hip) * this.scale;
    let best = null;
    for (const win of this.windows.wins) {
      if (!this.canSit(win) || win.y < hip - 4) continue;
      if (this.pos.x < win.x + 40 || this.pos.x > win.x + win.w - 40) continue;
      if (this.covered(win, this.pos.x)) continue;
      if (!best || win.y < best.y) best = win;
    }
    if (best) {
      const dx = this.pos.x - best.x;
      return { y: this.seat(best, dx).y, stance: 'sit', perch: { id: best.id, dx } };
    }
    return { y: this.floor, stance: 'stand', perch: null };
  }

  fall({ vx = 0, vy = 0, flung = false } = {}) {
    if (this.stance === 'fall') {
      this.vx = vx;
      this.vy = vy;
      this.flung = flung;
      this.bounces = 0;
      return;
    }
    if (this.sky) this.endAct(false);
    this.landingSpot = this.landing();
    this.setStance('fall');
    this.vx = vx;
    this.vy = vy;
    this.flung = flung;
    this.bounces = 0;
    this.edgeHits = 0;
    this.vRot = flung ? clamp(vx * 0.15, -420, 420) : 0;
    this.lastFall = performance.now();
    if (flung) {
      this.voice.play('rise');
      if (Math.hypot(vx, vy) > 650) {
        this.voice.play('blip', { mood: 'alert' });
      }
      this.p.glitch = 0.22;
      setTimeout(() => { this.p.glitch = 0; }, 120);
      this.fx.burst(this.pos.x, this.pos.y - 40 * this.scale, { count: 8, power: 0.5, spread: 30 * this.scale });
    }
    if (reducedMotion.matches) this.updateFall(this.lastFall + 10000);
  }

  fling(vx, vy) {
    this.fall({ vx, vy, flung: true });
  }

  updateFall(now) {
    const dt = Math.min(0.04, (now - this.lastFall) / 1000);
    this.lastFall = now;
    if (dt <= 0) return;

    const s = this.scale;
    if (reducedMotion.matches) {
      const spot = this.landingSpot || this.landing();
      this.pos = { x: clamp(this.pos.x, 60, this.view.w - 60), y: spot.y };
      this.settleLanded(spot.stance, spot.perch);
      return;
    }

    // 1. Gravity
    this.vy = Math.min(this.vy + GRAVITY * dt, 2600);

    // 2. Air resistance / damping
    this.vx *= Math.pow(0.985, dt * 60);

    // 3. Rotation & tilt dynamics
    if (!this.act) {
      if (Math.abs(this.vRot) > 5) {
        this.tilt += this.vRot * dt;
        this.vRot *= Math.pow(0.90, dt * 60);
      } else {
        const targetTilt = clamp(this.vx * 0.04, -30, 30);
        // Dynamic air turbulence wobble: rushing air buffeting her body
        const windWobble = Math.abs(this.vy) > 250
          ? Math.sin(now * 0.015) * clamp(Math.abs(this.vy) / 1600, 0, 1) * 4.5
          : 0;
        this.tilt = lerp(this.tilt, targetTilt + windWobble, 0.18);
      }
    }

    // Facing direction matches travel if moving horizontally
    if (Math.abs(this.vx) > 30) {
      this.faceToward(this.pos.x + this.vx);
    }

    // Speed trails & air streaks during high-speed free fall
    if (this.vy > 850 && !reducedMotion.matches) {
      this.lastWindTrail = this.lastWindTrail || 0;
      if (now - this.lastWindTrail > 80) {
        this.lastWindTrail = now;
        const streakX = this.pos.x + (Math.random() - 0.5) * 36 * s;
        const streakY = this.pos.y - rand(40, 90) * s;
        this.fx.streak(streakX, streakY, streakX, streakY - rand(35, 70) * s, { life: 85 });
      }
    }

    const prevX = this.pos.x;
    const prevY = this.pos.y;
    let nextX = prevX + this.vx * dt;
    let nextY = prevY + this.vy * dt;

    const minX = 40 * s + 15;
    const maxX = this.view.w - (40 * s + 15);
    const minY = SPRITE.feet.y * s + 10;
    const maxY = this.floor;

    // 4. Side walls collision & bounce (or grab wall with claws!)
    if (nextX <= minX && this.vx < 0) {
      nextX = minX;
      if (Math.abs(this.vx) < 650 && this.vy > -120 && Math.random() < 0.35) {
        this.vx = 0;
        this.vy = 0;
        this.vRot = 0;
        this.tilt = 0;
        this.flung = false;
        this.bounces = 0;
        this.pos = { x: minX, y: nextY };
        this.hangOnWall('left');
        return;
      }
      this.vx = -this.vx * 0.58;
      if (this.flung) {
        this.edgeHits = (this.edgeHits || 0) + 1;
        this.onFlingHit?.(this.edgeHits);
      }
      this.voice.play('tick');
      this.voice.play('blip', { mood: 'alert' });
      if (Math.abs(this.vx) > 120) {
        this.fx.burst(minX, nextY - 120 * s, { count: 8, power: 0.5, spread: 30 * s });
        this.p.glitch = 0.22;
        setTimeout(() => { this.p.glitch = 0; }, 70);
        this.vRot = (this.vy > 0 ? 1 : -1) * clamp(Math.abs(this.vx) * 0.8, 150, 400);
      }
    } else if (nextX >= maxX && this.vx > 0) {
      nextX = maxX;
      if (Math.abs(this.vx) < 650 && this.vy > -120 && Math.random() < 0.35) {
        this.vx = 0;
        this.vy = 0;
        this.vRot = 0;
        this.tilt = 0;
        this.flung = false;
        this.bounces = 0;
        this.pos = { x: maxX, y: nextY };
        this.hangOnWall('right');
        return;
      }
      this.vx = -this.vx * 0.58;
      if (this.flung) {
        this.edgeHits = (this.edgeHits || 0) + 1;
        this.onFlingHit?.(this.edgeHits);
      }
      this.voice.play('tick');
      this.voice.play('blip', { mood: 'alert' });
      if (Math.abs(this.vx) > 120) {
        this.fx.burst(maxX, nextY - 120 * s, { count: 8, power: 0.5, spread: 30 * s });
        this.p.glitch = 0.22;
        setTimeout(() => { this.p.glitch = 0; }, 70);
        this.vRot = (this.vy > 0 ? -1 : 1) * clamp(Math.abs(this.vx) * 0.8, 150, 400);
      }
    }

    // 5. Ceiling collision & bounce
    if (nextY <= minY && this.vy < 0) {
      nextY = minY;
      this.vy = Math.abs(this.vy) * 0.45;
      if (this.flung) {
        this.edgeHits = (this.edgeHits || 0) + 1;
        this.onFlingHit?.(this.edgeHits);
      }
      this.voice.play('tick');
      this.voice.play('blip', { mood: 'alert' });
      if (Math.abs(this.vy) > 150) {
        this.fx.burst(nextX, 20, { count: 8, power: 0.5, spread: 40 * s });
        this.p.glitch = 0.2;
        setTimeout(() => { this.p.glitch = 0; }, 70);
        this.vRot = (Math.random() - 0.5) * 260;
      }
    }

    // 6. Window ledges (perch or skim while descending)
    if (this.vy > 0) {
      const hipOffset = (SPRITE.feet.y - SPRITE.hip) * s;
      const prevHip = prevY - hipOffset;
      const nextHip = nextY - hipOffset;

      for (const win of this.windows.wins) {
        if (this._ignoreLedgeId === win.id && now < (this._ignoreLedgeUntil || 0)) continue;
        if (!this.canSit(win)) continue;
        if (prevHip <= win.y + 6 && nextHip >= win.y - 6) {
          if (nextX >= win.x + 40 && nextX <= win.x + win.w - 40 && !this.covered(win, nextX)) {
            if (Math.abs(this.vx) < 550) {
              const dx = clamp(nextX - win.x, 40, win.w - 40);
              const impactVy = Math.abs(this.vy);
              this.pos = this.seat(win, dx);
              this.settleLanded('sit', { id: win.id, dx }, { impactVy });
              return;
            } else {
              nextY = this.seat(win, nextX - win.x).y - 2;
              this.vy = -Math.abs(this.vy) * 0.38;
              this.vx *= 0.68;
              this.voice.play('tick');
              this.fx.burst(nextX, win.y, { count: 6, power: 0.4, spread: 25 });
              break;
            }
          }
        }
      }
    }

    // 7. Floor collision & landing
    if (nextY >= maxY) {
      nextY = maxY;
      const impactVy = this.lastImpactVy || Math.abs(this.vy);
      if (this.vy > 320 && (this.bounces || 0) < 3) {
        this.lastImpactVy = Math.abs(this.vy);
        this.bounces = (this.bounces || 0) + 1;
        if (this.flung) {
          this.edgeHits = (this.edgeHits || 0) + 1;
          this.onFlingHit?.(this.edgeHits);
        }
        this.vy = -this.vy * 0.36;
        this.vx *= 0.65;
        this.vRot *= 0.4;
        this.fx.burst(nextX, maxY - 15 * s, { count: 8, power: 0.4, spread: 40 * s });
        this.voice.play('tick');
        this.voice.play('blip', { mood: 'alert' });
        this.p.glitch = 0.18;
        setTimeout(() => { this.p.glitch = 0; }, 60);
      } else {
        if (Math.abs(this.vx) > 160) {
          this.vx *= Math.pow(0.85, dt * 60);
          this.vy = 0;
          this.tilt = clamp(this.vx * 0.03, -20, 20);
        } else {
          this.pos = { x: nextX, y: maxY };
          this.settleLanded('stand', null, { impactVy });
          return;
        }
      }
    }

    this.pos = { x: nextX, y: nextY };
    this.place();
  }

  settleLanded(stance, perch, { impactVy = 0 } = {}) {
    const hardImpact = impactVy > 550 || this.flung;
    this.lastImpactVy = 0;
    this.vx = 0;
    this.vy = 0;
    this.vRot = 0;
    this.tilt = 0;
    this.bounces = 0;
    this.flung = false;
    this.edgeHits = 0;
    this.p.smear = [0, 0];
    this.p.echo = [0, 0];
    if (stance === 'sit' && perch) {
      const win = this.perchWin(perch.id);
      if (win) {
        const dx = clamp(perch.dx, 35, Math.max(35, win.w - 35));
        perch = { ...perch, dx };
        this.pos = this.seat(win, dx);
      }
    }
    this.setStance(stance, { perch });
    const s = this.scale;
    if (stance === 'sit') {
      this.perform('plop');
      if (hardImpact) {
        this.fx.burst(this.pos.x, this.pos.y - 10 * s, { count: 8, power: 0.4, spread: 30 * s });
      }
    } else {
      this.perform('land');
      const burstCount = hardImpact ? 20 : 12;
      const burstPower = hardImpact ? 0.8 : 0.55;
      const burstSpread = hardImpact ? 80 * s : 50 * s;
      this.fx.burst(this.pos.x, this.pos.y - 20 * s, { count: burstCount, power: burstPower, spread: burstSpread });
      if (hardImpact) {
        this.fx.ring(this.pos.x, this.pos.y - 6, { size: 0.5 });
      }
    }
    this.voice.play('land');
    const p = this.p;
    p.glitchSeed = Math.random() * 100;
    p.glitch = hardImpact ? 0.32 : 0.22;
    setTimeout(() => { p.glitch = 0; }, ON_ONES * 3);
    this.onTeleport?.('end');
    this.place();
  }

  // First appearance: drop in from the top of the screen.
  async materialize(at) {
    const p = this.p;
    this.pos = { ...at };
    this.faceCenter();
    this.setStance('stand');
    if (reducedMotion.matches) {
      p.alpha = 0;
      this.place();
      await tween(p, { alpha: 1 }, 300, ease.linear);
      return;
    }
    this.busy = true;
    p.alpha = 0;
    p.collapse = 1;
    p.dissolve = 0.5;
    this.place();
    await sleep(250);
    this.fx.beam(at.x, at.y, { down: true, width: 40 * this.scale + 8, life: 260 });
    this.voice.play('teleport-in');
    await sleep(80);
    p.alpha = 1;
    await tween(p, { collapse: 0, dissolve: 0, glitch: 0.5, split: 5 }, 240, ease.out);
    await tween(p, { glitch: 0, split: 0 }, 260, ease.out);
    this.busy = false;
  }

  // Her intro, when she starts: she grabs your screen by its edges, huge, says hi, then her hands
  // slip and she dives down to where she stands, and her body unfolds from her face (fx.intro).
  // `still`: no motion, it comes and goes where it is (Windows' animations off).
  async intro(at, { label = 'hi', caption = 'MIYORI DESKTOP', still = reducedMotion.matches } = {}) {
    const p = this.p;
    this.pos = { ...at };
    this.faceCenter();
    this.setStance('stand');
    this.busy = true;
    this.onTeleport?.('start'); // the panel waits for her
    p.alpha = 0;
    p.collapse = 1;
    p.dissolve = 0.5;
    this.place();
    const head = this.head(at, this.facing);
    await this.fx.intro({
      to: { x: head.x, y: head.y, size: 100 * this.scale },
      label,
      caption,
      still,
      onCue: (cue) => {
        if (cue === 'open') this.voice.play('charge'); // the edges of the screen crackling
        else if (cue === 'hand') this.voice.play('land'); // a hand on the edge
        else if (cue === 'wave') this.voice.play('rise'); // a hand off it, to wave
        else if (cue === 'grab') {
          this.voice.play('land'); // she slams into it
          this.voice.play('bolt');
        } else if (cue === 'hi') this.voice.play('hello');
        else if (cue === 'slip') this.voice.play('teleport-out');
      },
    });
    await this.arrive(at, { face: this.facing, beam: false });
    this.busy = false;
    this.onTeleport?.('end');
  }

  // ---------- showing you things ----------

  // The point of `rect` (overlay coordinates) she aims at from where she is: its closest point,
  // a little inside. Off her screen (the tray, down in the taskbar), the edge of her screen.
  aimPoint(rect) {
    const { w, h } = this.view;
    const sh = this.limb(this.armToward(rect.x + rect.w / 2 < this.pos.x ? -1 : 1)).shoulder;
    const inset = Math.min(24, rect.w / 3, rect.h / 3);
    return {
      x: clamp(clamp(sh.x, rect.x + inset, rect.x + rect.w - inset), 6, w - 6),
      y: clamp(clamp(sh.y, rect.y + inset, rect.y + rect.h - inset), 6, h - 4),
    };
  }

  // Where to stand to point at `rect`: beside it, on the side with more room, her shoulder a bit
  // below its middle (on the floor for things low on the screen).
  spotNear(rect) {
    const s = this.scale;
    const { w, h } = this.view;
    const side = 150 * s + 30;
    const reach = 230 * s + 90; // from her feet to what she points at: room for the arm to shoot out
    const roomLeft = rect.x, roomRight = w - (rect.x + rect.w);
    let x;
    if (Math.max(roomLeft, roomRight) >= side + 40) {
      x = roomRight >= roomLeft ? rect.x + rect.w + reach : rect.x - reach;
    } else {
      x = rect.x + rect.w / 2 < w / 2 ? w - side : side; // nowhere beside it: the far side of the screen
    }
    x = clamp(x, side, w - side);
    const cy = clamp(rect.y + rect.h / 2, 0, h);
    const shoulderToFeet = (SPRITE.feet.y - SPRITE.shoulder.y) * s;
    const y = cy > h * 0.6 ? this.floor : clamp(cy + shoulderToFeet + 50, SPRITE.height * s + 40, this.floor);
    return { x, y, face: rect.x + rect.w / 2 < x ? 1 : -1 };
  }

  // Go and point at `rect`, and keep pointing (a dashed line from her finger, brackets, `label`)
  // until stopPointing(). Resolves once she's there with her arm out.
  async pointAt(rect, { label = '' } = {}) {
    if (this.stowed) return false;
    this.stopPointing();
    const spot = this.spotNear(rect);
    if (this.stance !== 'stand' || Math.hypot(spot.x - this.pos.x, spot.y - this.pos.y) > 140) {
      await this.teleport({ x: spot.x, y: spot.y }, { face: spot.face });
    }
    if (this.stowed || this.hidden) return false;
    const aim = this.aimPoint(rect);
    const dir = aim.x < this.pos.x ? -1 : 1;
    const side = this.armToward(dir);
    // how far up the arm comes to point at it (it hangs ~30 degrees low at rest)
    const reach = () => {
      const sh = this.limb(side).shoulder;
      return clamp(Math.atan2(sh.y - aim.y, Math.abs(aim.x - sh.x)) + 0.52, -0.6, 1.7);
    };
    this.pointing = { rect, aim, dir, side, reach, label, pointer: null };
    this.base = this.restBase();
    await this.perform('point', dir, { reach });
    if (this.pointing && !this.pointing.pointer) this.onCue('lock'); // the act was cut short
    return true;
  }

  // Done showing: the line reels back into her finger, the reticle lets go, the arm snaps back.
  stopPointing({ clearTarget = false } = {}) {
    const pt = this.pointing;
    if (clearTarget && this.targetElement) {
      this.targetElement = null;
      this.onTargetChange?.(null);
    }
    if (!pt) return;
    this.pointing = null;
    pt.pointer?.retract();
    this.base = this.restBase();
    if (!this.busy && !this.hidden && this.stance === 'stand') this.perform('unpoint', pt.dir);
  }

  // Smooth parabolic jump arc to `to` (stays strictly inside screen bounds).
  async jumpTo(to, { face = null, stance = 'stand', perch = null, durationMs = null } = {}) {
    if (this.stowed) return false;
    if (this.dormant) await this.rouse();
    if (this.stance === 'peek') await this.unpeek();
    this.stopWalking();
    this.stopClimbing();
    this.stopPointing();

    const dest = this.clampToScreen({ x: to.x, y: to.y });
    const facing = face ?? (dest.x < this.pos.x ? 1 : -1);

    if (reducedMotion.matches) {
      this.pos = { ...dest };
      this.facing = facing;
      this.setStance(stance, { perch });
      this.place();
      return true;
    }

    const from = { ...this.pos };
    const dist = Math.hypot(dest.x - from.x, dest.y - from.y);
    if (dist < 14 && this.stance === stance && this.perch?.id === perch?.id) {
      this.facing = facing;
      this.place();
      return true;
    }

    this.busy = true;
    this.wake();
    this.endAct(false);
    this.facing = dest.x < from.x ? 1 : -1;
    this.setStance('stand');

    const dur = durationMs ?? Math.round(clamp(280 + dist * 0.34, 280, 560));
    const arcHeight = clamp(65 + Math.abs(dest.x - from.x) * 0.18 + Math.max(0, from.y - dest.y) * 0.32, 65, 220);
    const s = this.scale;
    this.voice.play('rise');
    this.fx.burst(from.x, from.y - 6, { count: 8, power: 0.4, spread: 24 * s });

    const t0 = performance.now();
    await new Promise((done) => {
      const step = () => {
        const u = clamp((performance.now() - t0) / dur, 0, 1);
        const eu = ease.inOut(u);
        const arc = 4 * u * (1 - u) * arcHeight;
        this.pos = this.clampToScreen({
          x: lerp(from.x, dest.x, eu),
          y: lerp(from.y, dest.y, u) - arc,
        });
        this.sy = u < 0.15 ? 1.12 : u > 0.88 ? 0.92 : 1.04;
        this.sx = u < 0.15 ? 0.91 : u > 0.88 ? 1.06 : 0.97;
        this.place();
        if (u < 1) requestAnimationFrame(step);
        else done();
      };
      requestAnimationFrame(step);
    });

    this.sx = 1;
    this.sy = 1;
    this.pos = { ...dest };
    this.facing = facing;
    this.busy = false;
    this.settleLanded(stance, perch);
    return true;
  }

  walkToAsync(targetX, opts = {}) {
    return new Promise((resolve) => {
      const ok = this.walkTo(targetX, {
        ...opts,
        allowTrip: false,
        onDone: () => resolve(true),
      });
      if (!ok) resolve(false);
    });
  }

  // Perch onto a specific window's top edge (can sit or walk along it).
  async perchOnWindow(win, { dx = null, walk = false } = {}) {
    try {
      if (!win || !this.canSit(win) || this.fullscreenPassive) return false;
      if (this.stowed) await this.unstow();
      if (this.dormant) await this.rouse();
      this.wake();
      this.stopPointing({ clearTarget: true });

      const minDx = 50;
      const maxDx = Math.max(minDx, win.w - 60);
      const chosenDx = clamp(
        dx ?? clamp(win.w * 0.62, minDx, maxDx),
        minDx,
        maxDx,
      );
      if (this.covered(win, win.x + chosenDx)) return false;

      if (this.attachedWindowId === win.id && this.stance === 'sit') {
        if (walk) this.walkLedge(win, { dx: chosenDx });
        return true;
      }

      const targetSeat = this.seat(win, chosenDx);
      await this.jumpTo(targetSeat, {
        stance: 'sit',
        perch: { id: win.id, dx: chosenDx },
        face: this.towardCenter(),
      });

      if (walk && this.attachedWindowId === win.id) {
        this.walkLedge(win);
      }
      return true;
    } catch {
      this.fallToSafeGround();
      return false;
    }
  }

  // Perch onto the currently focused (foreground) window's top edge, or topmost sit-able window.
  async perchOnActiveWindow({ walk = false } = {}) {
    try {
      if (this.fullscreenPassive) return { ok: false, reason: 'fullscreen' };
      const wins = this.windows?.wins || [];
      const fgWin = wins.find((w) => w.id === this.windows.fg && this.canSit(w))
        || wins.find((w) => this.canSit(w));
      if (!fgWin) return { ok: false, reason: 'no_sitable_window' };

      this.autoFollowActiveWindow = true;
      this._lastActiveFollowAt = performance.now();
      const ok = await this.perchOnWindow(fgWin, { walk });
      return { ok, windowId: fgWin.id, title: fgWin.title || '' };
    } catch {
      this.fallToSafeGround();
      return { ok: false, reason: 'error' };
    }
  }

  // Leave any window perch / element target and return safely to the screen floor.
  async returnToGround() {
    try {
      this.autoFollowActiveWindow = false;
      clearTimeout(this._activeFollowTimer);
      this.stopPointing({ clearTarget: true });
      this.stopWalking();
      this.stopClimbing();

      if (this.stowed) await this.unstow();
      if (this.dormant) await this.rouse();
      this.wake();

      if (this.stance === 'peek') {
        await this.unpeek();
      }

      if (this.perch || this.pos.y < this.floor - 10) {
        this.perch = null;
        this.perchFollowTarget = null;
        this._trackedWinSnap = null;
        if (reducedMotion.matches) {
          this.pos.y = this.floor;
          this.clampToScreen(this.pos);
          this.setStance('stand');
          this.place();
        } else {
          const hopVx = this.towardCenter() * 75;
          this.fall({ vx: hopVx, vy: -85, flung: false });
          // Wait until gravity brings her down (or cap wait at 1.4s)
          for (let i = 0; i < 30 && this.stance === 'fall'; i++) {
            await sleep(50);
          }
          if (this.perch && this.perch.id !== 'taskbar') {
            // Landed on an intermediate window: finish descending to actual floor
            const dest = this.clampToScreen({ x: this.pos.x, y: this.floor });
            await this.jumpTo(dest, { stance: 'stand', perch: null });
          }
        }
      } else {
        this.setStance('stand');
        this.place();
      }
      return { ok: true };
    } catch {
      this.fallToSafeGround();
      return { ok: true, recovered: true };
    }
  }

  // Walk or jump to a non-overlapping spot next to / above `rawBounds`, turn toward it,
  // and perform `reaction` ('point' | 'curious' | 'alert').
  async moveToElement(rawBounds, { reaction = 'point', label = '', elementId = null } = {}) {
    try {
      const rect = normalizeRect(rawBounds);
      if (!rect || this.fullscreenPassive) return { ok: false, reason: !rect ? 'invalid_bounds' : 'fullscreen' };

      if (this.stowed) await this.unstow();
      if (this.dormant) await this.rouse();
      this.wake();
      this.autoFollowActiveWindow = false;
      this.stopPointing({ clearTarget: false });
      this.stopWalking();
      this.stopClimbing();

      const validReaction = ['point', 'curious', 'alert'].includes(String(reaction).toLowerCase())
        ? String(reaction).toLowerCase()
        : 'point';

      const spot = computeElementStandSpot(rect, {
        view: this.view,
        scale: this.scale,
        floor: this.floor,
        currentX: this.pos.x,
      });

      this.targetElement = {
        id: elementId,
        bounds: rect,
        reaction: validReaction,
        label: String(label || '').slice(0, 42),
        spot,
        updatedAt: Date.now(),
      };
      this.onTargetChange?.(this.targetElement);

      const onGroundNow = !this.perch && Math.abs(this.pos.y - this.floor) < 22;
      const targetOnGround = Math.abs(spot.y - this.floor) < 22;
      const horizDist = Math.abs(spot.x - this.pos.x);

      if (onGroundNow && targetOnGround && horizDist <= 560) {
        if (horizDist >= 10) {
          await this.walkToAsync(spot.x, { speed: 255 });
        }
        this.facing = spot.face;
        this.place();
      } else {
        await this.jumpTo({ x: spot.x, y: spot.y }, { face: spot.face, stance: 'stand', perch: null });
      }

      if (this.stowed || this.hidden) return { ok: false, reason: 'hidden' };

      this.facing = spot.face;
      this.place();

      const aim = this.aimPoint(rect);
      const dir = aim.x < this.pos.x ? -1 : 1;
      const side = this.armToward(dir);
      const reach = () => {
        const sh = this.limb(side).shoulder;
        return clamp(Math.atan2(sh.y - aim.y, Math.abs(aim.x - sh.x)) + 0.52, -0.6, 1.7);
      };

      const shortTag = label ? String(label).slice(0, 26) : (elementId || '');

      if (validReaction === 'alert') {
        this.setMode('alert');
        this.voice.play('alert');
        this.pointing = { rect, aim, dir, side, reach, label: shortTag, pointer: null };
        this.onCue('lock');
        this.base = this.restBase();
        await this.perform('alarm', dir);
      } else if (validReaction === 'curious') {
        this.voice.play('tick');
        this.pointing = { rect, aim, dir, side, reach, label: shortTag, pointer: null };
        this.onCue('lock');
        this.base = this.restBase();
        await this.perform('curious', dir);
      } else {
        this.pointing = { rect, aim, dir, side, reach, label: shortTag, pointer: null };
        this.base = this.restBase();
        await this.perform('point', dir, { reach });
        if (this.pointing && !this.pointing.pointer) this.onCue('lock');
      }

      return { ok: true, spot, reaction: validReaction };
    } catch {
      this.fallToSafeGround();
      return { ok: false, reason: 'recovered_error' };
    }
  }

  // ---------- OS Action Choreography (Move first, then animate tap / typing / scroll / confused) ----------

  // Walks or jumps cleanly beside/above `rawBounds` without covering the clickable area.
  async prepareForAction(rawBounds, { elementId = null, label = '' } = {}) {
    try {
      const rect = normalizeRect(rawBounds);
      if (!rect || this.fullscreenPassive) return { ok: false };
      if (this.dragging) return { ok: true, skippedMove: true };
      if (this.stowed) await this.unstow();
      if (this.dormant) await this.rouse();
      this.wake();
      this.autoFollowActiveWindow = false;
      this.stopPointing({ clearTarget: false });
      this.stopWalking();
      this.stopClimbing();

      const spot = computeElementStandSpot(rect, {
        view: this.view,
        scale: this.scale,
        floor: this.floor,
        currentX: this.pos.x,
      });

      this.targetElement = {
        id: elementId,
        bounds: rect,
        reaction: 'action',
        label: String(label || '').slice(0, 42),
        spot,
        updatedAt: Date.now(),
      };
      this.onTargetChange?.(this.targetElement);

      const onGroundNow = !this.perch && Math.abs(this.pos.y - this.floor) < 22;
      const targetOnGround = Math.abs(spot.y - this.floor) < 22;
      const horizDist = Math.abs(spot.x - this.pos.x);

      if (onGroundNow && targetOnGround && horizDist <= 560) {
        if (horizDist >= 10) await this.walkToAsync(spot.x, { speed: 270 });
      } else if (Math.hypot(spot.x - this.pos.x, spot.y - this.pos.y) >= 18) {
        await this.jumpTo({ x: spot.x, y: spot.y }, { face: spot.face, stance: 'stand', perch: null });
      }

      this.facing = spot.face;
      this.place();
      return { ok: true, spot };
    } catch {
      this.fallToSafeGround();
      return { ok: false };
    }
  }

  fireActionLightning(info) {
    if (!info || info.fired) return;
    info.fired = true;
    const { x, y, side, heavy } = info;
    const handFn = () => this.limb(side).hand;
    if (heavy) {
      const at = handFn();
      const surge = this.fx.surge?.(() => [handFn(), { x, y }], {
        onHit: () => {
          this.fx.ring?.(x, y, { size: 0.5 });
          this.fx.lines?.(x, y, { inner: 36, life: 380 });
          this.fx.burst?.(x, y, { count: 16, power: 0.55, spread: 28 });
          this.fx.ripple?.(x, y, { color: '#ff1f4a', radius: 44, life: 420 });
          this.voice?.play?.('star');
        },
      });
      setTimeout(() => surge?.break(), 340);
      this.fx.bolt?.(handFn, { x, y }, { life: 360, forks: 3, width: 3.8 });
      this.fx.ring?.(at.x, at.y, { size: 0.36 });
      this.flash?.([INK, RED]);
      this.voice?.play?.('bolt');
    } else {
      this.fx.bolt?.(handFn, { x, y }, { life: 240, forks: 2, width: 3 });
      this.fx.burst?.(x, y, { count: 8, power: 0.35, spread: 16 });
      this.fx.ring?.(x, y, { size: 0.22 });
      this.voice?.play?.('bolt');
    }
  }

  async playActionTap(clickPoint = null) {
    const pt = clickPoint || (this.targetElement?.bounds && {
      x: this.targetElement.bounds.x + this.targetElement.bounds.w * 0.5,
      y: this.targetElement.bounds.y + this.targetElement.bounds.h * 0.5,
    });
    const dir = pt ? (pt.x < this.pos.x ? -1 : 1) : this.towardCenter();
    if (!pt || reducedMotion.matches) {
      if (pt) {
        this.faceToward(pt.x);
        this.place();
        this.fx.ripple?.(pt.x, pt.y, { color: '#ff1f4a', radius: 34 });
      }
      await this.perform('tap', dir, { force: true });
      return;
    }

    this.faceToward(pt.x);
    this.place();
    const side = this.armToward(dir);
    const handFn = () => this.limb(side).hand;
    const reach = () => {
      const sh = this.limb(side).shoulder;
      return clamp(Math.atan2(sh.y - pt.y, Math.abs(pt.x - sh.x)) + 0.52, -0.35, 1.65);
    };

    // Charge red electricity in her hand, then force-override landing act so arm jabs out & unleashes star-style surge
    this.fx.crackle?.(handFn, { life: 220, radius: 52 * this.scale + 12, count: 3 });
    this.voice?.play?.('charge');
    const info = { x: pt.x, y: pt.y, side, dir, heavy: true, noCutin: true, fired: false };
    this.zapAt = info;
    const fallbackTimer = setTimeout(() => this.fireActionLightning(info), 150);
    await this.perform('zap', dir, { reach, force: true });
    clearTimeout(fallbackTimer);
    if (!info.fired) this.fireActionLightning(info);
  }

  async playActionTyping(targetPoint = null) {
    const dir = targetPoint ? (targetPoint.x < this.pos.x ? -1 : 1) : this.towardCenter();
    if (targetPoint) {
      this.faceToward(targetPoint.x);
      this.place();
      if (!reducedMotion.matches) {
        const side = this.armToward(dir);
        const handFn = () => this.limb(side).hand;
        this.fx.crackle?.(handFn, { life: 200, radius: 36 * this.scale + 8, count: 2 });
        this.fx.bolt?.(handFn, { x: targetPoint.x, y: targetPoint.y }, { life: 260, forks: 2, width: 2.6 });
        this.fx.ring?.(targetPoint.x, targetPoint.y, { size: 0.26 });
        this.voice?.play?.('bolt', { soft: true });
      } else {
        this.fx.ripple?.(targetPoint.x, targetPoint.y, { color: '#3d6bff', radius: 24, life: 320 });
      }
    }
    await this.perform('typing', dir, { force: true });
  }

  async playActionScroll(targetPoint = null) {
    const dir = targetPoint ? (targetPoint.x < this.pos.x ? -1 : 1) : this.towardCenter();
    if (targetPoint) {
      this.faceToward(targetPoint.x);
      this.place();
      if (!reducedMotion.matches) {
        const side = this.armToward(dir);
        this.fx.bolt?.(() => this.limb(side).hand, { x: targetPoint.x, y: targetPoint.y }, { life: 220, forks: 2, width: 2.4 });
        this.fx.burst?.(targetPoint.x, targetPoint.y, { count: 8, power: 0.35, spread: 16 });
        this.voice?.play?.('bolt', { soft: true });
      } else {
        this.fx.ripple?.(targetPoint.x, targetPoint.y, { color: '#7b3dff', radius: 28, life: 300 });
      }
    }
    await this.perform('tap', dir, { force: true });
  }

  async playActionFailed(reason = 'failed') {
    const dir = this.towardCenter();
    if (reason === 'blocked' || reason === 'killswitch') {
      this.setMode('alert');
      this.voice.play('alert');
      await this.perform('alarm', dir);
      this.setMode('idle');
    } else {
      await this.perform('confused', dir);
    }
  }

  onKillSwitch() {
    clearTimeout(this._activeFollowTimer);
    this.autoFollowActiveWindow = false;
    this.stopWalking();
    this.stopClimbing();
    this.stopPointing({ clearTarget: true });
    this.endAct(false);
    if (this.stance !== 'sit' && this.stance !== 'stand') {
      this.fallToSafeGround();
    }
    this.setMode('idle');
    this.voice.play('blip', { mood: 'alert' });
    this.twitch();
  }

  // Can she point at this window so you'd see it: not maximized, its top not under other windows.
  canPoint(win) {
    return Boolean(win && !win.max && win.w > 120 && win.y > -10 && !this.covered(win, win.x + win.w / 2));
  }

  // Show up next to the mouse pointer (used when Claude needs you).
  async summon(cursor) {
    const { w } = this.view;
    const s = this.scale;
    const side = 150 * s + 30;
    const dx = cursor.x > w / 2 ? -260 : 260;
    const to = {
      x: clamp(cursor.x + dx, side, w - side),
      y: clamp(cursor.y + SPRITE.height * s * 0.45, SPRITE.height * s + 120, this.floor),
    };
    if (this.stance === 'stand' && Math.hypot(to.x - this.pos.x, to.y - this.pos.y) < 160) {
      this.facing = cursor.x < this.pos.x ? 1 : -1;
      return;
    }
    await this.teleport(to, { face: cursor.x < to.x ? 1 : -1 });
  }

  setHidden(hidden) {
    this.hidden = hidden;
    this.root.hidden = hidden;
  }

  // ---------- walking & climbing ----------

  stopWalking() {
    if (this.walkState) {
      const cb = this.walkState.onDone;
      this.walkState = null;
      cb?.();
    }
  }

  stopClimbing() {
    if (this.climbState) {
      const cb = this.climbState.onDone;
      this.climbState = null;
      cb?.();
    }
    this.slideState = null;
    this.wallHangUntil = 0;
  }

  walk(targetX, opts) {
    return this.walkTo(targetX, opts);
  }

  climb(wallSide, opts) {
    return this.startClimb(wallSide, opts);
  }

  walkTo(targetX, { win = null, speed = 125, climbOnWall = false, onDone = null, forceTrip = false, allowTrip = true } = {}) {
    if (this.busy || this.hidden || this.dormant || this.stowed) return false;
    if (this.stance === 'fall' || this.stance === 'peek') return false;

    this.stopClimbing();
    const s = this.scale;
    const minX = 40 * s + 15;
    const maxX = this.view.w - (40 * s + 15);
    const clampedTargetX = clamp(Number(targetX) || this.pos.x, minX, maxX);

    if (Math.abs(clampedTargetX - this.pos.x) < 8) {
      if (climbOnWall && (this.pos.x <= minX + 15 || this.pos.x >= maxX - 15)) {
        this.startClimb(this.pos.x <= minX + 15 ? 'left' : 'right', { onDone });
        return true;
      }
      onDone?.();
      return true;
    }

    if (reducedMotion.matches) {
      this.pos.x = clampedTargetX;
      if (win) {
        const dx = clamp(clampedTargetX - win.x, 40, Math.max(40, win.w - 40));
        this.pos = this.seat(win, dx);
        this.settleLanded('sit', { id: win.id, dx });
      } else {
        this.settleLanded('stand', null);
      }
      onDone?.();
      return true;
    }

    const dir = clampedTargetX < this.pos.x ? -1 : 1;
    this.faceToward(clampedTargetX);
    this.setStance('walk', { perch: win ? { id: win.id, dx: this.pos.x - win.x } : null, dir });

    const totalDist = Math.abs(clampedTargetX - this.pos.x);
    let tripDist = null;
    if (forceTrip) {
      tripDist = Math.max(25, Math.min(100, totalDist * 0.45));
    } else if (allowTrip && !win && totalDist > 160 && Math.random() < 0.08) {
      // Rare slip & fall during longer walks on the floor (~8% chance)
      tripDist = totalDist * rand(0.35, 0.65);
    }

    this.walkState = {
      targetX: clampedTargetX,
      speed,
      win,
      climbOnWall,
      onDone,
      dir,
      tripDist,
      traveledDist: 0,
      lastTime: performance.now(),
    };
    return true;
  }

  async trip({ dir = null } = {}) {
    if (this.busy) return;
    this.stopClimbing();
    this.stopWalking();
    this.busy = true;

    const tripDir = dir ?? (this.facing < 0 ? 1 : -1);
    await this.perform('trip', tripDir);
    this.busy = false;
    this.settleLanded('stand', null);
  }

  walkLedge(win, { dx = null, onDone = null } = {}) {
    if (!win || !this.canSit(win)) return false;
    const minDx = 45;
    const maxDx = Math.max(minDx, win.w - 45);
    const curDx = this.perch?.id === win.id ? this.perch.dx : (this.pos.x - win.x);
    const targetDx = dx ?? (curDx > win.w * 0.5 ? rand(minDx, win.w * 0.35) : rand(win.w * 0.65, maxDx));
    const targetX = win.x + clamp(targetDx, minDx, maxDx);
    return this.walkTo(targetX, { win, onDone });
  }

  updateWalk(now) {
    if (!this.walkState) {
      this.setStance('stand');
      return;
    }
    const dt = Math.min(0.04, (now - this.walkState.lastTime) / 1000);
    this.walkState.lastTime = now;
    if (dt <= 0) return;

    const s = this.scale;
    const minX = 40 * s + 15;
    const maxX = this.view.w - (40 * s + 15);
    const { targetX, speed, win, climbOnWall, onDone } = this.walkState;

    let liveWin = null;
    if (win) {
      liveWin = this.perchWin(win.id);
      if (!liveWin || !this.canSit(liveWin) || this.covered(liveWin, this.pos.x)) {
        this.loseBalanceAndFall({ reason: 'ledge_lost_during_walk' });
        return;
      }
      this.walkState.win = liveWin;
      this.pos.y = this.ledgeStand(liveWin, this.pos.x - liveWin.x).y;
    } else {
      this.pos.y = this.floor;
    }

    const stepDist = speed * dt;
    const dist = targetX - this.pos.x;

    this.walkState.traveledDist = (this.walkState.traveledDist || 0) + stepDist;
    if (this.walkState.tripDist && this.walkState.traveledDist >= this.walkState.tripDist) {
      const walkDir = this.walkState.dir;
      this.walkState = null;
      this.trip({ dir: walkDir });
      return;
    }

    if (Math.abs(dist) <= stepDist) {
      this.pos.x = targetX;
      const doneCb = onDone;
      const shouldClimb = climbOnWall && (targetX <= minX + 15 || targetX >= maxX - 15);
      this.walkState = null;

      if (shouldClimb) {
        this.startClimb(targetX <= minX + 15 ? 'left' : 'right', { onDone: doneCb });
        return;
      }

      if (liveWin) {
        const dx = clamp(this.pos.x - liveWin.x, 40, Math.max(40, liveWin.w - 40));
        this.pos = this.seat(liveWin, dx);
        this.settleLanded('sit', { id: liveWin.id, dx });
      } else {
        this.settleLanded('stand', null);
      }
      doneCb?.();
      return;
    }

    this.pos.x += Math.sign(dist) * stepDist;

    if (!liveWin) {
      if (this.pos.x <= minX && dist < 0) {
        this.pos.x = minX;
        const doneCb = onDone;
        this.walkState = null;
        if (climbOnWall) {
          this.startClimb('left', { onDone: doneCb });
        } else {
          this.settleLanded('stand', null);
          doneCb?.();
        }
        return;
      } else if (this.pos.x >= maxX && dist > 0) {
        this.pos.x = maxX;
        const doneCb = onDone;
        this.walkState = null;
        if (climbOnWall) {
          this.startClimb('right', { onDone: doneCb });
        } else {
          this.settleLanded('stand', null);
          doneCb?.();
        }
        return;
      }
    } else {
      const minWinX = liveWin.x + 35;
      const maxWinX = liveWin.x + liveWin.w - 35;
      if (this.pos.x <= minWinX && dist < 0) {
        const dx = 35;
        this.walkState = null;
        this.pos = this.seat(liveWin, dx);
        this.settleLanded('sit', { id: liveWin.id, dx });
        onDone?.();
        return;
      } else if (this.pos.x >= maxWinX && dist > 0) {
        const dx = Math.max(35, liveWin.w - 35);
        this.walkState = null;
        this.pos = this.seat(liveWin, dx);
        this.settleLanded('sit', { id: liveWin.id, dx });
        onDone?.();
        return;
      }
    }

    this.place();
  }

  startClimb(wallSide = 'left', { targetY = null, speed = null, onDone = null } = {}) {
    if (this.busy || this.hidden || this.dormant || this.stowed) return false;
    this.stopWalking();
    const s = this.scale;
    const minX = 40 * s + 15;
    const maxX = this.view.w - (40 * s + 15);
    const side = (wallSide === 'right' || wallSide === 1) ? 'right' : 'left';
    const wallX = side === 'left' ? minX : maxX;

    this.pos.x = wallX;
    this.facing = side === 'left' ? 1 : -1;

    const destY = targetY ?? rand(this.view.h * 0.22, this.view.h * 0.55);

    if (reducedMotion.matches) {
      this.pos.y = destY;
      this.hangOnWall(side);
      onDone?.();
      return true;
    }

    const climbSpeed = speed ?? Math.round(96 * clamp(s, 0.55, 1.25));
    const stepPx = Math.max(8, CLIMB_STEP_SPRITE_PX * s);

    this.setStance('climb', { wallSide: side, dir: side === 'left' ? -1 : 1 });
    this.climbState = {
      wallSide: side,
      targetY: destY,
      speed: climbSpeed,
      onDone,
      lastTime: performance.now(),
      startY: this.pos.y,
      climbedPx: 0,
      stepPx,
      phase: 0,
      lastGripHalf: 0,
    };
    this.voice.play('tick');
    this.fx.burst(wallX, this.pos.y - 60 * s, { count: 5, power: 0.3, spread: 20 * s });
    return true;
  }

  updateClimb(now) {
    if (!this.climbState) {
      this.setStance('stand');
      return;
    }
    const dt = Math.min(0.04, (now - this.climbState.lastTime) / 1000);
    this.climbState.lastTime = now;
    if (dt <= 0) return;

    const s = this.scale;
    const { wallSide, targetY, speed, onDone } = this.climbState;
    const minX = 40 * s + 15;
    const maxX = this.view.w - (40 * s + 15);
    this.pos.x = wallSide === 'left' ? minX : maxX;

    // Keep stride height synced if user resizes scale mid-climb
    this.climbState.stepPx = Math.max(8, CLIMB_STEP_SPRITE_PX * s);

    const minY = SPRITE.feet.y * s + 30;
    const effectiveTargetY = Math.max(targetY, minY);
    // Modulate climb velocity with step phase: brief anchor catch on grip (0.62x), strong pull-up haul mid-step (1.38x)
    const halfU = ((this.climbState.phase * 2) % 1 + 1) % 1;
    const effort = 1 - 0.38 * Math.cos(halfU * Math.PI * 2);
    const stepDist = speed * effort * dt;

    if (this.pos.y - stepDist <= effectiveTargetY) {
      this.pos.y = effectiveTargetY;
      const doneCb = onDone;
      this.climbState = null;
      this.hangOnWall(wallSide);
      doneCb?.();
      return;
    }

    this.pos.y -= stepDist;
    this.climbState.climbedPx += stepDist;
    this.climbState.phase = this.climbState.climbedPx / (this.climbState.stepPx * 2);

    const gripHalf = Math.floor(this.climbState.phase * 2);
    if (gripHalf > this.climbState.lastGripHalf) {
      this.climbState.lastGripHalf = gripHalf;
      if (!this.act) this.onCue('grip');
    }

    this.place();
  }

  hangOnWall(wallSide, durationMs = rand(3500, 7500)) {
    this.stopWalking();
    this.stopClimbing();
    this.stopPointing({ clearTarget: false });
    this.slideState = null;
    this.endAct(false);
    const s = this.scale;
    const minX = 40 * s + 15;
    const maxX = this.view.w - (40 * s + 15);
    const minY = SPRITE.feet.y * s + 10;
    const side = (wallSide === 'right' || wallSide === 1) ? 'right' : 'left';
    this.pos = {
      x: side === 'left' ? minX : maxX,
      y: clamp(this.pos.y, minY, this.floor),
    };
    this.vx = 0;
    this.vy = 0;
    this.tilt = 0;
    this.facing = side === 'left' ? 1 : -1;
    this.setStance('wall_hang', { wallSide: side, dir: side === 'left' ? -1 : 1 });
    this.wallHangUntil = performance.now() + durationMs;
    this.place();
    this.voice.play('tick');
    this.fx.burst(this.pos.x, this.pos.y - 80 * s, { count: 4, power: 0.25, spread: 15 * s });
  }

  updateWallHang(now) {
    if (now > this.wallHangUntil) {
      this.wallHangUntil = Infinity;
      this.wallHangAction();
    }
  }

  wallHangAction() {
    if (this.busy || this.stance !== 'wall_hang') return;
    const r = Math.random();

    if (r < 0.55) {
      // Wall leap into desktop!
      this.wallLeap();
    } else if (r < 0.72 && this.pos.y < this.view.h * 0.35) {
      // Near top of screen: peek upside-down from the top edge!
      this.peek('top');
    } else {
      // Slide down wall with sparks!
      this.wallSlide();
    }
  }

  async wallLeap(style = null) {
    if (this.busy) return;
    const side = this.wallSide || (this.pos.x < this.view.w / 2 ? 'left' : 'right');
    const outDir = side === 'left' ? 1 : -1;
    this.stopClimbing();
    this.stopWalking();
    this.wallHangUntil = Infinity;
    this.busy = true;

    const styles = ['standard', 'flip', 'spin', 'dive'];
    const selectedStyle = style && styles.includes(style) ? style : (style === 'random' || !style ? pick(styles) : 'standard');

    let actName = 'wall_leap';
    let vx = outDir * rand(340, 520);
    let vy = rand(-380, -220);

    if (selectedStyle === 'flip') {
      actName = 'wall_leap_flip';
      vx = outDir * rand(380, 560);
      vy = rand(-460, -320);
    } else if (selectedStyle === 'spin') {
      actName = 'wall_leap_spin';
      vx = outDir * rand(440, 620);
      vy = rand(-360, -220);
    } else if (selectedStyle === 'dive') {
      actName = 'wall_leap_dive';
      vx = outDir * rand(520, 750);
      vy = rand(-260, -150);
    }

    // 1. Play the leap act (starts with anticipation coil against the wall)
    this.facing = side === 'left' ? 1 : -1;
    const actPromise = this.perform(actName, outDir);

    // 2. Wait for coil anticipation before launching (3 frames @ 24fps = 125ms)
    const coilMs = reducedMotion.matches ? 0 : (1000 / 24) * 3;
    if (coilMs > 0) {
      await sleep(coilMs);
    }

    this.busy = false;

    // 3. Explode off the wall into physics flight while animation continues playing
    this.fling(vx, vy);
    this.vRot = 0; // rotation is handled cleanly by the act's frames
    this.facing = outDir === 1 ? -1 : 1;

    return actPromise;
  }

  wallSlide() {
    if (this.busy) return;
    const side = this.wallSide || (this.pos.x < this.view.w / 2 ? 'left' : 'right');
    this.stopClimbing();
    this.setStance('wall_slide', { wallSide: side, dir: side === 'left' ? -1 : 1 });
    this.slideState = {
      wallSide: side,
      speed: 280,
      lastTime: performance.now(),
    };
  }

  updateWallSlide(now) {
    if (!this.slideState) {
      this.setStance('stand');
      return;
    }
    const dt = Math.min(0.04, (now - this.slideState.lastTime) / 1000);
    this.slideState.lastTime = now;
    if (dt <= 0) return;

    const s = this.scale;
    const { wallSide, speed } = this.slideState;
    const minX = 40 * s + 15;
    const maxX = this.view.w - (40 * s + 15);
    this.pos.x = wallSide === 'left' ? minX : maxX;

    this.pos.y += speed * dt;

    const landing = this.landing();
    if (this.pos.y >= landing.y) {
      this.pos.y = landing.y;
      this.slideState = null;
      this.settleLanded(landing.stance, landing.perch);
      return;
    }

    this.place();
  }

  // ---------- pointer ----------

  bindPointer() {
    let down = null;
    let pointerHistory = [];
    const onContextMenu = (e) => {
      e.preventDefault();
      if (this.hit(e.clientX, e.clientY)) this.onMenu?.(); // right-click: her menu
    };
    const onMouseDown = (e) => {
      if (e.button !== 0 || this.busy || !this.hit(e.clientX, e.clientY)) return;
      if (this.mode === 'sleep') this.wake();
      if (this.stance === 'fall' || this.stance === 'walk' || this.stance === 'climb' || this.stance === 'wall_hang' || this.stance === 'wall_slide') {
        this.vx = 0;
        this.vy = 0;
        this.vRot = 0;
        this.tilt = 0;
        this.flung = false;
        this.bounces = 0;
        this.edgeHits = 0;
        this.p.smear = [0, 0];
        this.p.echo = [0, 0];
        this.stopWalking();
        this.stopClimbing();
        this.endAct(false);
        this.setStance('stand');
      }
      down = { x: e.clientX, y: e.clientY, pos: { ...this.pos } };
      pointerHistory = [{ x: e.clientX, y: e.clientY, t: performance.now() }];
    };
    this.canvas.addEventListener('contextmenu', onContextMenu);
    this.canvas.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', (e) => {
      this.mouse = { x: e.clientX, y: e.clientY }; // a window she's in watches it
      if (down) {
        const now = performance.now();
        pointerHistory.push({ x: e.clientX, y: e.clientY, t: now });
        while (pointerHistory.length > 0 && now - pointerHistory[0].t > 120) {
          pointerHistory.shift();
        }

        const dx = e.clientX - down.x, dy = e.clientY - down.y;
        if (!this.dragging && Math.hypot(dx, dy) > 5 && !this.busy) {
          this.dragging = true;
          this.musicBeat = null;
          if (this.upside) {
            // flip back upright under the pointer
            down.pos = { x: down.pos.x, y: down.y + (SPRITE.feet.y - SPRITE.head.y) * this.scale };
          }
          this.endAct(false);
          this.setStance('stand');
          this.p.glitch = 0.18;
          this.p.split = 2;
          this.onDragState?.(true);
          this.onTeleport?.('start');
        }
        if (this.dragging) {
          this.pos = {
            x: clamp(down.pos.x + dx, 40, this.view.w - 40),
            y: clamp(down.pos.y + dy, SPRITE.height * this.scale * 0.5, this.floor),
          };
          this.p.glitchSeed = Math.random() * 100;

          // Drag dynamics: tilt opposite to drag movement (lagging momentum)
          if (pointerHistory.length >= 2) {
            const p0 = pointerHistory[0];
            const p1 = pointerHistory[pointerHistory.length - 1];
            const dt = (p1.t - p0.t) / 1000;
            if (dt > 0.01) {
              const dragVx = (p1.x - p0.x) / dt;
              this.tilt = clamp(-dragVx * 0.02, -22, 22);
              if (Math.abs(dragVx) > 100) {
                this.faceToward(this.pos.x + dragVx);
              }
            }
          }

          this.place();
        }
        return;
      }
      this.notice(e.clientX, e.clientY);
    });
    window.addEventListener('mouseup', () => {
      if (!down) return;
      const wasDragging = this.dragging;
      down = null;
      this.dragging = false;
      if (wasDragging) {
        tween(this.p, { glitch: 0, split: 0 }, 200, ease.out);
        this.onDragState?.(false);
        this.onTeleport?.('end');

        // Compute throw velocity from recent pointer history
        let vx = 0;
        let vy = 0;
        const now = performance.now();
        const recent = pointerHistory.filter((p) => now - p.t <= 100);
        if (recent.length >= 2 && now - recent[recent.length - 1].t < 70) {
          const p0 = recent[0];
          const p1 = recent[recent.length - 1];
          const dt = (p1.t - p0.t) / 1000;
          if (dt > 0.012) {
            vx = (p1.x - p0.x) / dt;
            vy = (p1.y - p0.y) / dt;
          }
        }
        pointerHistory = [];

        // Apply throw physics
        const rawSpeed = Math.hypot(vx, vy);
        const maxSpeed = 3200;
        if (rawSpeed > maxSpeed) {
          vx = (vx / rawSpeed) * maxSpeed;
          vy = (vy / rawSpeed) * maxSpeed;
        } else {
          vx *= 1.15;
          vy *= 1.15;
        }

        this.drop(vx, vy);
      } else {
        pointerHistory = [];
        this.onClick?.();
      }
    });

    window.addEventListener('blur', () => {
      if (down) {
        const wasDragging = this.dragging;
        down = null;
        this.dragging = false;
        pointerHistory = [];
        if (wasDragging) {
          tween(this.p, { glitch: 0, split: 0 }, 200, ease.out);
          this.onDragState?.(false);
          this.onTeleport?.('end');
          this.drop(0, 0);
        }
      }
    });
  }

  // Let go of her: onto a ledge if her hips are right at one, or flung with physics, or falls.
  drop(vx = 0, vy = 0) {
    const speed = Math.hypot(vx, vy);
    const THROW_THRESHOLD = 180;

    if (speed >= THROW_THRESHOLD) {
      this.fling(vx, vy);
      return;
    }

    const s = this.scale;
    const minX = 40 * s + 15;
    const maxX = this.view.w - (40 * s + 15);
    if (this.pos.y < this.floor - 40) {
      if (this.pos.x <= minX + 26) {
        this.hangOnWall('left');
        return;
      }
      if (this.pos.x >= maxX - 26) {
        this.hangOnWall('right');
        return;
      }
    }
    const hip = this.pos.y - (SPRITE.feet.y - SPRITE.hip) * s;
    for (const win of this.windows.wins) {
      if (!this.canSit(win) || Math.abs(hip - win.y) > 26) continue;
      if (this.pos.x < win.x + 40 || this.pos.x > win.x + win.w - 40 || this.covered(win, this.pos.x)) continue;
      const dx = this.pos.x - win.x;
      this.pos = this.seat(win, dx);
      this.settleLanded('sit', { id: win.id, dx });
      return;
    }
    if (this.pos.y < this.floor - 4) {
      this.fall({ vx: vx * 0.4, vy: vy * 0.4, flung: false });
    } else {
      this.settleLanded('stand', null);
    }
  }

  // When the pointer comes close she turns around to face it and cocks her head;
  // if she's peeking, she's shy and ducks away.
  notice(x, y) {
    if (this.busy || this.hidden || this.stance === 'fall' || this.sky) return; // the satellite has all her attention
    const h = this.head();
    if (Math.hypot(x - h.x, y - h.y) > 230) return;
    const now = performance.now();
    if (this.mode === 'sleep') this.wake();
    if (now < this.nextNotice) return;
    this.nextNotice = now + 15000;
    if (this.stance === 'peek') {
      this.unpeek({ shy: true });
      return;
    }
    const wanted = x < this.pos.x ? 1 : -1;
    if (wanted !== this.facing && this.stance === 'stand') {
      this.perform('turn');
      return;
    }
    if (this.mode !== 'idle') return;
    // now and then she's a little menace about it
    if (Math.random() < 0.3 && this.zap(x, y)) return;
    this.perform('curious', x < h.x ? -1 : 1);
  }
}

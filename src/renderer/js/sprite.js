import { defaultAngleRig, mirrorAngleRig, normalizeAngleRig, normalizeRig } from './rig.js';

// WebGL renderer for Capri & custom character skins.
// Uses lightweight shader programs (Capri/Classic rig, Universal Custom rig, and Parametric Auto/Manual rig)
// so ANGLE/D3D11 compiles instantly without inlining explosion, and supports instant hot-swapping of skins.

const VERT = `
attribute vec2 aPos;
uniform vec2 uView;
uniform float uPad;
varying vec2 vPx;
void main() {
  vec2 uv = aPos * 0.5 + 0.5;
  vPx = vec2(uv.x, 1.0 - uv.y) * uView - uPad;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const SHARED_HELPERS = `
precision highp float;
varying vec2 vPx;

uniform sampler2D uTex;
uniform vec2 uSize;
uniform vec4 uFit;       // (ox, oy, sw, sh) mapping sprite-space px -> texture UV
uniform float uHasArms;  // 1.0 = capri mirrored arm rig, 0.0 = classic original arms
uniform float uHueShift; // -1..1 HSV hue rotation (applied once in main)
uniform float uSeed;
uniform float uBoil;
uniform float uHair;
uniform float uHead;
uniform float uMane;
uniform float uArmL;
uniform float uArmR;
uniform float uLongL;
uniform float uLongR;
uniform float uSit;
uniform float uKickL;
uniform float uKickR;
uniform vec2 uSmear;
uniform vec2 uEcho;
uniform float uGlitch;
uniform float uGlitchSeed;
uniform float uSplit;
uniform float uCollapse;
uniform float uDissolve;
uniform float uSparkle;
uniform float uGrade;
uniform vec4 uSil;
uniform vec2 uMisreg;
uniform vec3 uRim;
uniform float uAlpha;
uniform float uPx;
uniform float uMouth;
uniform float uMouthEnabled;
uniform vec2 uRigMouth;
uniform vec2 uRigMouthSize;
uniform vec3 uMouthColor;
uniform float uEyesEnabled;
uniform float uEyesCount;
uniform vec2 uRigEyeL;
uniform vec2 uRigEyeR;
uniform vec2 uRigEyeSize;
uniform vec3 uEyelidColor;
uniform float uBlink;
uniform vec2 uEyeLook;
uniform float uEyeSmile;

const float AXIS = 118.0;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}

vec2 rot(vec2 p, vec2 c, float a) {
  float s = sin(a), k = cos(a);
  p -= c;
  return c + vec2(k * p.x - s * p.y, s * p.x + k * p.y);
}

vec4 tex(vec2 p) {
  vec2 uv = (p - uFit.xy) / uFit.zw;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec4(0.0);
  return texture2D(uTex, uv);
}

vec3 rgb2hsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + 1e-10)), d / (q.x + 1e-10), q.x);
}

vec3 hsv2rgb(vec3 c) {
  vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
  vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
  return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}

vec3 applyHue(vec3 premul, float a) {
  if (abs(uHueShift) <= 0.001 || a <= 0.001) return premul;
  vec3 rgb = premul / a;
  vec3 h = rgb2hsv(rgb);
  h.x = fract(h.x + uHueShift);
  return hsv2rgb(h) * a;
}

vec2 settle(vec2 p) {
  vec2 q = p;
  q.x = AXIS + (q.x - AXIS) / max(1.0 - uCollapse, 0.025);
  q.y = 240.0 + (q.y - 240.0) / (1.0 + uCollapse * 0.4);
  if (uGlitch > 0.0) {
    float bh = mix(5.0, 26.0, hash(vec2(uGlitchSeed, 7.0)));
    float band = floor(q.y / bh);
    float on = step(1.0 - uGlitch * 0.6, hash(vec2(band, uGlitchSeed)));
    q.x += on * (hash(vec2(band + 3.0, uGlitchSeed)) - 0.5) * 72.0 * uGlitch;
  }
  q += (vec2(vnoise(q * 0.075 + uSeed * 13.7), vnoise(q * 0.075 + uSeed * 7.3 + 31.0)) - 0.5) * 2.0 * uBoil;
  return q;
}

vec2 warpMouth(vec2 s) {
  if (uMouthEnabled < 0.5 || uMouth <= 0.005) return s;
  float open = clamp(uMouth, 0.0, 1.0);
  float rx = max(1.5, uRigMouthSize.x);
  float ryMax = max(1.2, uRigMouthSize.y);
  vec2 d = s - uRigMouth;
  if (abs(d.x) > rx * 2.5 || d.y < -ryMax || d.y > ryMax * 4.2 + 12.0) return s;
  float ry = ryMax * open;
  float wx = exp(-(d.x * d.x) / max(6.0, rx * rx * 2.0));
  float wy = smoothstep(-1.0, max(1.0, ry * 0.60), d.y) * (1.0 - smoothstep(ry * 1.10, ryMax * 3.0 + 8.0, d.y));
  return vec2(s.x, s.y - ry * 0.42 * wx * wy);
}

vec4 applyMouthStraight(vec4 c, vec2 s) {
  if (uMouthEnabled < 0.5 || uMouth <= 0.005 || c.a <= 0.08) return c;
  float open = clamp(uMouth, 0.0, 1.0);
  float rx = max(1.5, uRigMouthSize.x);
  float ryMax = max(1.2, uRigMouthSize.y);
  vec2 d = s - uRigMouth;
  if (abs(d.x) > rx * 1.5 || abs(d.y) > ryMax * 2.0 + 4.0) return c;
  float ry = max(0.65, ryMax * open);
  float rxNow = rx * mix(0.84, 1.02, sin(open * 2.15));
  float topEdge = -ry * 0.22;
  float botEdge = ry * 1.10;
  float cy = (topEdge + botEdge) * 0.5;
  float hy = max(0.65, (botEdge - topEdge) * 0.5);
  float nx = d.x / max(1.2, rxNow);
  float cornerCurve = 0.14 * nx * nx;
  float ny = (d.y - cy - cornerCurve * hy) / hy;
  ny *= ny < 0.0 ? 1.14 : 0.96;
  float dist = sqrt(nx * nx + ny * ny);
  float aa = clamp(0.42 / max(1.2, min(rxNow, hy)), 0.05, 0.20);
  float inside = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, dist);
  if (inside <= 0.001) return c;
  vec3 cavity = mix(uMouthColor * 0.62, uMouthColor * 1.08, smoothstep(-0.70, 0.60, ny));
  float tongueD = length(vec2(nx * 1.10, (ny - 0.55) * 1.45));
  float tongueW = (1.0 - smoothstep(0.45, 0.78, tongueD)) * smoothstep(0.20, 0.55, open);
  vec3 tongueCol = clamp(uMouthColor * 1.72 + vec3(0.26, 0.12, 0.14), 0.0, 1.0);
  cavity = mix(cavity, tongueCol, tongueW * 0.75);
  float teethW = smoothstep(-0.38, -0.78, ny) * (1.0 - smoothstep(0.62, 0.90, abs(nx))) * smoothstep(0.42, 0.76, open);
  cavity = mix(cavity, vec3(0.97, 0.94, 0.92), teethW * 0.65);
  float rimW = smoothstep(0.76, 0.96, dist);
  cavity = mix(cavity, uMouthColor * vec3(0.48, 0.42, 0.45), rimW * 0.72);
  float alphaGate = smoothstep(0.15, 0.55, c.a);
  c.rgb = mix(c.rgb, cavity, inside * alphaGate);
  return c;
}

vec2 nearestEye(vec2 s) {
  float pickR = step(1.5, uEyesCount) * step(abs(s.x - uRigEyeR.x), abs(s.x - uRigEyeL.x));
  return mix(uRigEyeL, uRigEyeR, pickR);
}

vec2 warpEye(vec2 s, vec2 center) {
  vec2 rad = max(vec2(1.8, 1.2), uRigEyeSize);
  vec2 d = s - center;
  vec2 n = d / rad;
  float r = length(n);
  float blink = clamp(uBlink, 0.0, 1.0);
  float gazeMask = (1.0 - smoothstep(0.24, 0.94, r)) * (1.0 - smoothstep(0.55, 0.95, blink));
  vec2 look = clamp(uEyeLook, vec2(-1.0), vec2(1.0));
  vec2 shift = look * rad * vec2(0.25, 0.22) * gazeMask;
  float mid = mix(0.0, 0.50, blink);
  float pullY = (n.y - mid) * min(0.40, blink * 0.52) * rad.y * (1.0 - smoothstep(0.45, 1.05, r));
  return vec2(s.x - shift.x, s.y - shift.y + pullY);
}

vec2 warpFace(vec2 s) {
  vec2 p = warpMouth(s);
  if (uEyesEnabled < 0.5) return p;
  return warpEye(p, nearestEye(p));
}

vec4 applyEye(vec4 c, vec2 s, vec2 center) {
  vec2 rad = max(vec2(1.8, 1.2), uRigEyeSize);
  vec2 d = s - center;
  vec2 n = d / rad;
  float blink = clamp(uBlink, 0.0, 1.0);
  float archBase = max(0.0, 1.0 - n.x * n.x);
  float restCurve = 0.34 + 0.16 * archBase;
  float smileCurve = 0.28 - 0.52 * archBase;
  float meetY = mix(restCurve, smileCurve, clamp(uEyeSmile, 0.0, 1.0));
  float topEdge = mix(-0.92 - 0.18 * archBase, meetY, blink);
  float botEdge = mix(0.88 + 0.14 * archBase, meetY, blink);
  float xMask = 1.0 - smoothstep(0.76, 1.12, abs(n.x));
  float yMask = 1.0 - smoothstep(0.84, 1.24, abs(n.y));
  float socketMask = (1.0 - smoothstep(0.78, 1.14, length(n * vec2(0.94, 0.92)))) * xMask * yMask;
  float pxY = max(0.08, 0.85 / rad.y);
  float upperCov = 1.0 - smoothstep(topEdge - pxY, topEdge + pxY * 0.4, n.y);
  float lowerCov = smoothstep(botEdge - pxY * 0.4, botEdge + pxY, n.y);
  float lidCov = clamp(max(upperCov, lowerCov), 0.0, 1.0) * socketMask * smoothstep(0.02, 0.16, blink);
  vec3 lidCol = mix(uEyelidColor * vec3(0.96, 0.93, 0.92), min(vec3(1.0), uEyelidColor * vec3(1.02, 1.01, 1.0)), smoothstep(-0.85, 0.35, n.y));
  float creaseW = (1.0 - smoothstep(0.04, 0.15, abs(n.y - (topEdge - 0.44)))) * (1.0 - smoothstep(0.40, 0.82, abs(n.x))) * smoothstep(0.50, 0.94, blink) * socketMask;
  lidCol = mix(lidCol, uEyelidColor * vec3(0.80, 0.72, 0.70), creaseW * 0.32);
  float lashHalf = mix(0.10, 0.16, 1.0 - n.x * n.x * 0.65) + pxY * 0.28;
  float lashLine = (1.0 - smoothstep(lashHalf * 0.45, lashHalf + pxY * 0.5, abs(n.y - topEdge))) * (1.0 - smoothstep(0.78, 1.06, abs(n.x))) * smoothstep(0.08, 0.28, blink);
  vec3 lashCol = min(uEyelidColor * vec3(0.28, 0.21, 0.19), vec3(0.26, 0.18, 0.16));
  float alphaGate = smoothstep(0.15, 0.55, c.a);
  c.rgb = mix(c.rgb, lidCol, lidCov * alphaGate);
  c.rgb = mix(c.rgb, lashCol, lashLine * alphaGate);
  return c;
}

vec4 applyFaceStraight(vec4 c, vec2 s) {
  c = applyMouthStraight(c, s);
  if (uEyesEnabled < 0.5 || uBlink <= 0.005 || c.a <= 0.08) return c;
  return applyEye(c, s, nearestEye(s));
}
`;

// Capri & Classic rig fragment shader (fast: alpha-only rigAlpha, single hue pass in main)
const FRAG_CAPRI = SHARED_HELPERS + `
const vec2 NECK = vec2(118.0, 152.0);
const vec2 SHOULDER_L = vec2(98.0, 168.0);
const float MIRROR = 234.0;
const vec2 SHOULDER_R = vec2(136.0, 168.0);
const vec2 MANE = vec2(116.0, 92.0);
const vec2 FACE = vec2(124.0, 132.0);
const float HIP = 232.0;
const float KNEE = 305.0;
const float KNEE_LX = 106.0;
const float KNEE_RX = 142.0;

vec3 grade(vec3 c, out float red) {
  vec3 h = rgb2hsv(c);
  float hx = h.x < 0.5 ? h.x + 1.0 : h.x;
  float lit = smoothstep(0.1, 0.3, h.z);
  red = smoothstep(0.78, 0.85, hx) * (1.0 - smoothstep(1.06, 1.1, hx)) * lit * smoothstep(0.06, 0.2, h.y);
  float green = smoothstep(0.22, 0.27, h.x) * (1.0 - smoothstep(0.47, 0.52, h.x)) * lit * smoothstep(0.15, 0.3, h.y);
  hx = mix(hx, 0.968, red * 0.6 * uGrade);
  h.x = fract(hx);
  h.y = mix(h.y, max(h.y, 0.86), red * uGrade);
  h.y = mix(h.y, min(1.0, h.y * 1.1 + 0.06), green * uGrade);
  h.z = mix(h.z, min(1.0, h.z * 1.5 + 0.1), (red + green) * uGrade);
  return hsv2rgb(h);
}

vec4 cel(vec2 s) {
  vec4 c = tex(s);
  if (c.a <= 0.0) return vec4(0.0);
  float red = 0.0;
  c.rgb = grade(c.rgb, red);
  if (red > 0.0 && uSparkle > 0.0) {
    vec2 cell = floor(s / max(0.8, uPx * 1.2));
    float star = step(0.976, hash(cell + 3.1)) * 0.85;
    float tw = step(0.993, hash(cell + uSeed * 1.37));
    c.rgb = mix(c.rgb, vec3(1.0, 0.95, 0.97), clamp((star + tw) * red * uSparkle, 0.0, 1.0));
  }
  return vec4(c.rgb * c.a, c.a);
}

float legSep(float y) { return 117.0 + max(0.0, y - 300.0) * 0.15; }
float legL(vec2 s) { return step(KNEE - 6.0, s.y) * (1.0 - step(legSep(s.y), s.x)); }
float legR(vec2 s) { return step(KNEE - 6.0, s.y) * step(legSep(s.y), s.x); }

float thighScale() { return mix(1.0, 0.3, uSit); }

vec2 unsit(vec2 q) {
  if (uSit <= 0.0 || q.y <= HIP) return q;
  float c = thighScale();
  if (q.y <= HIP + (KNEE - HIP) * c) q.y = HIP + (q.y - HIP) / c;
  else q.y += (KNEE - HIP) * (1.0 - c);
  return q;
}

float armL(vec2 s) {
  if (s.x > 101.0 || s.y > 234.0) return 0.0;
  float top = 159.0 + (98.0 - s.x) * 0.5;
  float bot = s.x < 50.0 ? 234.0 : 178.0 + (98.0 - s.x) * 0.62;
  return step(top, s.y) * step(s.y, bot);
}

vec2 mirrorArm(vec2 s) { return vec2(MIRROR - s.x, s.y); }

const vec2 ARM_DIR = vec2(-0.85954, 0.51108);
vec2 stretchArm(vec2 s, float k) {
  if (k == 1.0) return s;
  vec2 v = s - SHOULDER_L;
  float along = dot(v, ARM_DIR);
  return SHOULDER_L + ARM_DIR * (along / k) + (v - ARM_DIR * along);
}
vec2 armLeft(vec2 q) { return stretchArm(rot(q, SHOULDER_L, -uArmL), uLongL); }
vec2 armRight(vec2 q) { return stretchArm(mirrorArm(rot(q, SHOULDER_R, uArmR)), uLongR); }

bool legsRigged() { return uSit > 0.0 || uKickL != 0.0 || uKickR != 0.0; }

vec2 capriLegCoords(vec2 q, float kneeX, float kneeY, float kick, float sideSign) {
  float climbW = (uSit > 0.02 && uSit < 0.35) ? smoothstep(0.16, 0.21, uSit) : 0.0;
  float ang = kick * mix(1.0, 0.24, climbW);
  float lift = max(0.0, kick) * climbW * (KNEE - HIP) * 0.44;
  return unsit(rot(q + vec2(0.0, lift), vec2(kneeX, kneeY), sideSign * ang));
}

vec4 torso(vec2 q) {
  if (!legsRigged()) return (uHasArms > 0.5 && armL(q) > 0.0) ? vec4(0.0) : cel(q);
  float kneeY = HIP + (KNEE - HIP) * thighScale();
  vec2 qB = unsit(q);
  vec2 qL = capriLegCoords(q, KNEE_LX, kneeY, uKickL, -1.0);
  vec2 qR = capriLegCoords(q, KNEE_RX, kneeY, uKickR, 1.0);
  float maskA = uHasArms > 0.5 ? armL(qB) : 0.0;
  vec4 b = legL(qB) + legR(qB) + maskA > 0.0 ? vec4(0.0) : cel(qB);
  vec4 l = legL(qL) > 0.0 ? cel(qL) : vec4(0.0);
  vec4 r = legR(qR) > 0.0 ? cel(qR) : vec4(0.0);
  vec4 c = l + b * (1.0 - l.a);
  return r + c * (1.0 - r.a);
}

float armAlpha(vec2 q) {
  vec2 qL = armLeft(q);
  vec2 qR = armRight(q);
  return max(armL(qL) * tex(qL).a, armL(qR) * tex(qR).a);
}

vec2 bend(vec2 q) {
  q = rot(q, NECK, -uHead * smoothstep(162.0, 138.0, q.y));
  if (uMane != 0.0) {
    vec2 d = q - MANE;
    float spikes = 0.55 + 0.9 * vnoise(vec2(atan(d.y, d.x) * 2.6, 4.0));
    float w = smoothstep(182.0, 60.0, q.y) * smoothstep(16.0, 30.0, distance(q, FACE));
    q = MANE + d / (1.0 + uMane * w * 0.32 * spikes);
  }
  float hw = smoothstep(175.0, 5.0, q.y);
  q.x -= uHair * hw * (0.65 + 0.35 * sin(q.y * 0.055));
  q.y -= uHair * 0.22 * hw * sin(q.x * 0.045);
  return q;
}

vec4 rig(vec2 q) {
  vec4 b = torso(bend(q));
  if (uHasArms < 0.5) return b;
  vec2 qL = armLeft(q);
  vec2 qR = armRight(q);
  vec4 l = armL(qL) > 0.0 ? cel(qL) : vec4(0.0);
  vec4 r = armL(qR) > 0.0 ? cel(qR) : vec4(0.0);
  vec4 arms = l + r * (1.0 - l.a);
  bool joint = distance(q, SHOULDER_L) < 18.0 || distance(q, SHOULDER_R) < 18.0;
  if (joint) return b + arms * (1.0 - b.a);
  if (arms.a < 0.5 && b.a > 0.5 && (uArmL != 0.0 || uArmR != 0.0)) {
    float edge = max(max(armAlpha(q + vec2(1.8, 0.0)), armAlpha(q - vec2(1.8, 0.0))),
                     max(armAlpha(q + vec2(0.0, 1.8)), armAlpha(q - vec2(0.0, 1.8))));
    if (edge > 0.5) return vec4(uRim, 1.0);
  }
  return arms + b * (1.0 - arms.a);
}

// Lightweight alpha-only silhouette lookup for rim & afterimages (avoids full cel/grade inlining)
float rigAlpha(vec2 q) {
  vec2 bq = bend(q);
  float ba = 0.0;
  if (!legsRigged()) {
    ba = (uHasArms > 0.5 && armL(bq) > 0.0) ? 0.0 : tex(bq).a;
  } else {
    float kneeY = HIP + (KNEE - HIP) * thighScale();
    vec2 qB = unsit(bq);
    vec2 qL = capriLegCoords(bq, KNEE_LX, kneeY, uKickL, -1.0);
    vec2 qR = capriLegCoords(bq, KNEE_RX, kneeY, uKickR, 1.0);
    float maskA = uHasArms > 0.5 ? armL(qB) : 0.0;
    float aB = legL(qB) + legR(qB) + maskA > 0.0 ? 0.0 : tex(qB).a;
    float aL = legL(qL) > 0.0 ? tex(qL).a : 0.0;
    float aR = legR(qR) > 0.0 ? tex(qR).a : 0.0;
    ba = max(aB, max(aL, aR));
  }
  if (uHasArms < 0.5) return ba;
  return max(ba, armAlpha(q));
}

void main() {
  vec2 p = vPx;

  if (uDissolve > 0.0) {
    vec2 g = rot(p, vec2(110.0, 210.0), 0.55);
    vec2 cell = floor(g / vec2(16.0, 9.0));
    if (hash(cell + floor(uGlitchSeed)) < uDissolve) discard;
  }

  vec2 q = settle(p);
  vec4 c = rig(q);
  vec3 col = c.rgb;
  float a = c.a;

  if (uSplit > 0.0) {
    vec4 cr = rig(q + vec2(uSplit, 0.0));
    vec4 cb = rig(q - vec2(uSplit, uSplit * 0.3));
    col = vec3(cr.r, col.g, cb.b);
    a = max(a, max(cr.a, cb.a));
  }

  if (uSmear != vec2(0.0)) {
    float hw = smoothstep(178.0, 140.0, q.y);
    for (int i = 1; i <= 2; i++) {
      vec4 m = rig(q - uSmear * hw * float(i) * 0.5);
      col += m.rgb * (1.0 - a);
      a += m.a * (1.0 - a);
    }
  }

  col = applyHue(col, a);
  col = mix(col, uSil.rgb * a, uSil.a);

  if (uEcho != vec2(0.0)) {
    float e1 = rigAlpha(q - uEcho) * (1.0 - a);
    col += vec3(0.21, 1.0, 0.48) * e1;
    a += e1;
    float e2 = rigAlpha(q + uEcho) * (1.0 - a);
    col += vec3(1.0, 0.13, 0.32) * e2;
    a += e2;
  }

  float rim = rigAlpha(q - uMisreg) * (1.0 - a);
  col += uRim * rim;
  a += rim;

  gl_FragColor = vec4(col, a) * uAlpha;
}`;

// Lightweight universal shader for arbitrary user characters (compiles in <10ms)
const FRAG_CUSTOM = SHARED_HELPERS + `
vec2 customWarp(vec2 q) {
  vec2 p = q;
  vec2 pivot = vec2(uFit.x + uFit.z * 0.5, uFit.y + uFit.w * 0.52);
  float topW = smoothstep(uFit.y + uFit.w * 0.65, uFit.y + uFit.w * 0.12, p.y);
  p = rot(p, pivot, -uHead * 0.45 * topW);
  p.x -= uHair * 0.35 * topW;
  if (uSit > 0.0) {
    float sitY = uFit.y + uFit.w * 0.62;
    if (p.y > sitY) {
      float k = mix(1.0, 0.72, uSit);
      p.y = sitY + (p.y - sitY) / k;
    }
  }
  return p;
}

vec4 sampleChar(vec2 q) {
  vec2 s = customWarp(q);
  vec4 c = applyFaceStraight(tex(warpFace(s)), s);
  if (c.a <= 0.0) return vec4(0.0);
  if (uGrade > 0.001) {
    vec3 h = rgb2hsv(c.rgb);
    h.y = min(1.0, h.y * (1.0 + 0.25 * uGrade));
    h.z = min(1.0, h.z * (1.0 + 0.12 * uGrade));
    c.rgb = hsv2rgb(h);
  }
  if (uSparkle > 0.001) {
    float lit = smoothstep(0.2, 0.6, max(c.r, max(c.g, c.b))) * 0.55;
    vec2 cell = floor(s / max(0.8, uPx * 1.2));
    float star = step(0.978, hash(cell + 3.1)) * 0.85;
    float tw = step(0.993, hash(cell + uSeed * 1.37));
    c.rgb = mix(c.rgb, vec3(1.0, 0.95, 0.97), clamp((star + tw) * lit * uSparkle, 0.0, 1.0));
  }
  return vec4(c.rgb * c.a, c.a);
}

float charAlpha(vec2 q) {
  return tex(customWarp(q)).a;
}

void main() {
  vec2 p = vPx;

  if (uDissolve > 0.0) {
    vec2 g = rot(p, vec2(110.0, 210.0), 0.55);
    vec2 cell = floor(g / vec2(16.0, 9.0));
    if (hash(cell + floor(uGlitchSeed)) < uDissolve) discard;
  }

  vec2 q = settle(p);
  vec4 c = sampleChar(q);
  vec3 col = c.rgb;
  float a = c.a;

  if (uSplit > 0.0) {
    vec4 cr = sampleChar(q + vec2(uSplit, 0.0));
    vec4 cb = sampleChar(q - vec2(uSplit, uSplit * 0.3));
    col = vec3(cr.r, col.g, cb.b);
    a = max(a, max(cr.a, cb.a));
  }

  if (uSmear != vec2(0.0)) {
    float hw = smoothstep(178.0, 140.0, q.y);
    if (hw > 0.001) {
      for (int i = 1; i <= 2; i++) {
        vec4 m = sampleChar(q - uSmear * hw * float(i) * 0.5) * hw;
        col += m.rgb * (1.0 - a);
        a += m.a * (1.0 - a);
      }
    }
  }

  col = applyHue(col, a);
  col = mix(col, uSil.rgb * a, uSil.a);

  if (uEcho != vec2(0.0)) {
    float e1 = charAlpha(q - uEcho) * (1.0 - a);
    col += vec3(0.21, 1.0, 0.48) * e1;
    a += e1;
    float e2 = charAlpha(q + uEcho) * (1.0 - a);
    col += vec3(1.0, 0.13, 0.32) * e2;
    a += e2;
  }

  float rim = charAlpha(q - uMisreg) * (1.0 - a);
  col += uRim * rim;
  a += rim;

  gl_FragColor = vec4(col, a) * uAlpha;
}`;

// Shared GLSL helpers for Parametric 2D Skeleton shaders (front & side kept separate so ANGLE/D3D11 compiles in <30ms)
const RIGGED_COMMON = SHARED_HELPERS + `
uniform sampler2D uBodyTex;
uniform vec4 uBodyFit;
uniform float uHasBodyTex;
uniform sampler2D uArmTex;
uniform float uHasArmTex;
uniform vec2 uRigFace;
uniform vec2 uRigNeck;
uniform vec2 uRigShoulderL;
uniform vec2 uRigElbowL;
uniform vec2 uRigHandL;
uniform vec2 uRigShoulderR;
uniform vec2 uRigElbowR;
uniform vec2 uRigHandR;
uniform vec3 uRigArmRadii; // (shoulderRadius, elbowRadius, handRadius) in sprite px
uniform vec2 uRigArmRest;  // (leftDropRad, rightDropRad) when character is drawn in T-Pose
uniform float uRigHipY;
uniform float uRigLegSplitX;
uniform vec2 uRigKneeL;
uniform vec2 uRigAnkleL;
uniform vec2 uRigKneeR;
uniform vec2 uRigAnkleR;
uniform float uRigProfile; // front: 0.0; side: +1.0 = left, -1.0 = right

vec4 sampleRigged(vec2 s) {
  vec4 c = tex(s);
  return vec4(c.rgb * c.a, c.a);
}

vec4 sampleRiggedTorso(vec2 s) {
  vec4 c = applyFaceStraight(tex(warpFace(s)), s);
  return vec4(c.rgb * c.a, c.a);
}

vec3 applyGradeSparkle(vec3 premul, float a, vec2 s) {
  if (a <= 0.001) return premul;
  vec3 rgb = premul / a;
  if (uGrade > 0.001) {
    vec3 h = rgb2hsv(rgb);
    h.y = min(1.0, h.y * (1.0 + 0.25 * uGrade));
    h.z = min(1.0, h.z * (1.0 + 0.12 * uGrade));
    rgb = hsv2rgb(h);
  }
  if (uSparkle > 0.001) {
    float lit = smoothstep(0.2, 0.6, max(rgb.r, max(rgb.g, rgb.b))) * 0.55;
    vec2 cell = floor(s / max(0.8, uPx * 1.2));
    float star = step(0.978, hash(cell + 3.1)) * 0.85;
    float tw = step(0.993, hash(cell + uSeed * 1.37));
    rgb = mix(rgb, vec3(1.0, 0.95, 0.97), clamp((star + tw) * lit * uSparkle, 0.0, 1.0));
  }
  return rgb * a;
}

float armMaskSeg(vec2 s, vec2 a, vec2 b, float rA, float rB, float startOff, float extEnd, float padR) {
  vec2 ab = b - a;
  float len = length(ab);
  if (len < 4.0) return 0.0;
  vec2 dir = ab / len;
  vec2 v = s - a;
  float along = dot(v, dir);
  float t = clamp(along / len, 0.0, 1.0);
  float startFade = startOff >= 0.0
    ? smoothstep(startOff, startOff + max(4.0, rA * 0.55), along)
    : smoothstep(startOff, 0.08 * len, along);
  float endFade = 1.0 - smoothstep(extEnd * len, (extEnd + 0.18) * len, along);
  if (startFade <= 0.0 || endFade <= 0.0) return 0.0;
  float perp = length(v - dir * clamp(along, 0.0, len * extEnd));
  float rad = mix(rA, rB, t) + padR * smoothstep(0.0, max(4.0, rA * 0.5), along);
  return (1.0 - smoothstep(max(0.8, rad - 1.4), rad + 1.4, perp)) * startFade * endFade;
}

float armMaskDraw(vec2 s, vec2 sh, vec2 el, vec2 ha, float sideSign) {
  float rS = uRigArmRadii.x;
  float shCap = 1.0 - smoothstep(max(0.8, rS - 2.6), rS + 2.6, length(s - sh));
  float cap = max(
    shCap,
    max(
      armMaskSeg(s, sh, el, rS, uRigArmRadii.y, -rS * 0.5, 1.04, 0.0),
      armMaskSeg(s, el, ha, uRigArmRadii.y, uRigArmRadii.z, -uRigArmRadii.y * 0.45, 1.16, 0.0)
    )
  );
  if (cap <= 0.0) return 0.0;
  if (sideSign != 0.0) {
    float innerLimit = sh.x - sideSign * (rS * 0.40);
    float sideFade = sideSign < 0.0
      ? 1.0 - smoothstep(innerLimit - 4.0, innerLimit + 4.0, s.x)
      : smoothstep(innerLimit - 4.0, innerLimit + 4.0, s.x);
    cap *= sideFade;
  }
  return cap;
}

float armMaskErase(vec2 s, vec2 sh, vec2 el, vec2 ha, float sideSign) {
  float rS = uRigArmRadii.x;
  float isSide = sideSign == 0.0 ? 1.0 : 0.0;
  float padR = isSide * 5.0;
  float startOff = isSide > 0.5 ? rS * 0.22 : rS * 0.28;
  float cap = max(
    armMaskSeg(s, sh, el, rS, uRigArmRadii.y, startOff, 1.04, padR),
    armMaskSeg(s, el, ha, uRigArmRadii.y, uRigArmRadii.z, -uRigArmRadii.y * 0.45, 1.22, padR)
  );
  if (cap <= 0.0) return 0.0;
  float alongUpper = dot(s - sh, normalize(el - sh + vec2(1e-4, 0.0)));
  float topProtEdge0 = isSide > 0.5 ? sh.y - rS * 0.65 : sh.y - rS * 0.45;
  float topProtEdge1 = isSide > 0.5 ? sh.y - rS * 0.05 : sh.y + rS * 0.15;
  float topStart = isSide > 0.5 ? 0.0 : rS * 0.5;
  float topEnd = isSide > 0.5 ? rS * 0.35 : rS * 1.6;
  float topProtect = mix(
    smoothstep(topProtEdge0, topProtEdge1, s.y),
    1.0,
    smoothstep(topStart, topEnd, alongUpper)
  );
  cap *= topProtect;
  if (sideSign != 0.0) {
    float innerLimit = sh.x + sideSign * (rS * 0.02);
    float sideFade = sideSign < 0.0
      ? 1.0 - smoothstep(innerLimit - 3.0, innerLimit + 3.0, s.x)
      : smoothstep(innerLimit - 3.0, innerLimit + 3.0, s.x);
    cap *= sideFade;
  }
  return cap;
}

vec2 stretchSeg(vec2 s, vec2 sh, vec2 ha, float k) {
  if (abs(k - 1.0) < 0.001) return s;
  vec2 dir = normalize(ha - sh + vec2(1e-4, 0.0));
  vec2 v = s - sh;
  float along = dot(v, dir);
  return sh + dir * (along / k) + (v - dir * along);
}

vec2 bendForearm(vec2 q, vec2 el, vec2 ha, float bendAng) {
  if (abs(bendAng) < 0.001) return q;
  vec2 dirFore = normalize(ha - el + vec2(1e-4, 0.0));
  float blendR = max(2.0, uRigArmRadii.y * 0.45);
  float foreW = smoothstep(-blendR, blendR, dot(q - el, dirFore));
  return rot(q, el, bendAng * foreW);
}

float climbFactor() {
  return (uSit > 0.02 && uSit < 0.35) ? smoothstep(0.16, 0.21, uSit) : 0.0;
}

float liftArm(float uArmAng, float restAng) {
  float k = max(0.92, -restAng * 0.80);
  float lift = (restAng < -0.5 && uArmAng > 0.35) ? (uArmAng - 0.35) * k : 0.0;
  float base = uArmAng + lift + restAng;
  if (abs(uRigProfile) > 0.5 && restAng >= -0.5) {
    float climbW = climbFactor();
    if (climbW > 0.001) {
      return mix(base, 0.22 + uArmAng * 1.42 + restAng, climbW);
    }
  }
  return base;
}

float armBendFor(float uArmAng, float restAng) {
  float restBend = restAng < -0.1 ? 0.16 : 0.0;
  float walkBend = clamp(uArmAng * 0.42 + restBend, -0.14, 0.55);
  float climbW = climbFactor();
  if (climbW <= 0.001) return walkBend;
  if (abs(uRigProfile) > 0.5) {
    float pullFlex = smoothstep(-0.05, 0.30, uArmAng) * (1.0 - smoothstep(0.68, 1.32, uArmAng) * 0.84);
    float climbBend = mix(0.18, 1.22, pullFlex);
    return mix(walkBend, climbBend, climbW);
  }
  float frontPull = smoothstep(0.0, 0.55, uArmAng) * (1.0 - smoothstep(0.95, 1.45, uArmAng) * 0.55);
  return mix(walkBend, mix(0.18, 0.52, frontPull), climbW);
}

vec2 armSidePos(vec2 q, vec2 sh, vec2 el, vec2 ha, float uArmAng, float restAng, float longK, float dirSign) {
  float a = liftArm(uArmAng, restAng);
  vec2 q1 = stretchSeg(rot(q, sh, -dirSign * a), sh, ha, longK);
  return bendForearm(q1, el, ha, -dirSign * armBendFor(uArmAng, restAng));
}

vec2 armSideSkin(vec2 q, vec2 sh, vec2 el, vec2 ha, float uArmAng, float restAng, float longK, float dirSign) {
  float a = liftArm(uArmAng, restAng);
  vec2 restDir = normalize(ha - sh + vec2(1e-4, 0.0));
  vec2 armDirNow = rot(restDir, vec2(0.0), dirSign * a);
  float rS = uRigArmRadii.x;
  float alongNow = dot(q - sh, armDirNow);
  float shW = smoothstep(-rS * 0.70, rS * 1.45, alongNow);
  vec2 q1 = stretchSeg(rot(q, sh, -dirSign * a * shW), sh, ha, longK);
  return bendForearm(q1, el, ha, -dirSign * armBendFor(uArmAng, restAng));
}

float thighScale() { return mix(1.0, 0.36, uSit); }
bool legsActive() { return uSit > 0.0 || uKickL != 0.0 || uKickR != 0.0; }
bool armsActive() {
  return abs(uArmL + uRigArmRest.x) > 0.001
      || abs(uArmR + uRigArmRest.y) > 0.001
      || abs(uLongL - 1.0) > 0.001
      || abs(uLongR - 1.0) > 0.001;
}

vec2 bendRig(vec2 q) {
  q = rot(q, uRigNeck, -uHead * smoothstep(uRigNeck.y + 14.0, uRigNeck.y - 16.0, q.y));
  if (uMane != 0.0) {
    vec2 d = q - uRigFace;
    float w = smoothstep(uRigNeck.y + 12.0, uFit.y + 8.0, q.y) * smoothstep(12.0, 26.0, length(d));
    q = uRigFace + d / (1.0 + uMane * w * 0.22);
  }
  float hw = smoothstep(uRigNeck.y + 18.0, uFit.y + 4.0, q.y);
  q.x -= uHair * hw * (0.5 + 0.25 * sin(q.y * 0.05));
  return q;
}
`;

const RIGGED_MAIN = `
void main() {
  vec2 p = vPx;

  if (uDissolve > 0.0) {
    vec2 g = rot(p, vec2(110.0, 210.0), 0.55);
    vec2 cell = floor(g / vec2(16.0, 9.0));
    if (hash(cell + floor(uGlitchSeed)) < uDissolve) discard;
  }

  vec2 q = settle(p);
  vec4 c = rigChar(q);
  vec3 col = c.rgb;
  float a = c.a;

  if (uSplit > 0.0) {
    float ar = rigCharAlpha(q + vec2(uSplit, 0.0));
    float ab = rigCharAlpha(q - vec2(uSplit, uSplit * 0.3));
    vec4 cr = rigSplitSample(q + vec2(uSplit, 0.0));
    vec4 cb = rigSplitSample(q - vec2(uSplit, uSplit * 0.3));
    float rVal = mix(ar * max(col.r, 0.72), cr.r, step(0.05, cr.a) * ar);
    float bVal = mix(ab * max(col.b, 0.72), cb.b, step(0.05, cb.a) * ab);
    col = vec3(rVal, col.g, bVal);
    a = max(a, max(ar, ab));
  }

  if (uSmear != vec2(0.0)) {
    float hw = smoothstep(uRigNeck.y + 18.0, uRigNeck.y - 16.0, q.y);
    if (hw > 0.001) {
      for (int i = 1; i <= 2; i++) {
        vec4 m = rigSplitSample(q - uSmear * hw * float(i) * 0.5) * hw;
        col += m.rgb * (1.0 - a);
        a += m.a * (1.0 - a);
      }
    }
  }

  col = applyGradeSparkle(col, a, q);
  col = applyHue(col, a);
  col = mix(col, uSil.rgb * a, uSil.a);

  if (uEcho != vec2(0.0)) {
    float e1 = rigCharAlpha(q - uEcho) * (1.0 - a);
    col += vec3(0.21, 1.0, 0.48) * e1;
    a += e1;
    float e2 = rigCharAlpha(q + uEcho) * (1.0 - a);
    col += vec3(1.0, 0.13, 0.32) * e2;
    a += e2;
  }

  float rim = rigCharAlpha(q - uMisreg) * (1.0 - a);
  col += uRim * rim;
  a += rim;

  gl_FragColor = vec4(col, a) * uAlpha;
}`;

const FRAG_RIGGED = RIGGED_COMMON + `
float armMaskAll(vec2 s) {
  return max(armMaskErase(s, uRigShoulderL, uRigElbowL, uRigHandL, -1.0),
             armMaskErase(s, uRigShoulderR, uRigElbowR, uRigHandR, 1.0));
}

float kneeLY() { return max(uRigHipY + 14.0, uRigKneeL.y); }
float kneeRY() { return max(uRigHipY + 14.0, uRigKneeR.y); }
float kneeBaseY() { return (kneeLY() + kneeRY()) * 0.5; }

vec2 unsitRig(vec2 q) {
  if (uSit <= 0.0 || q.y <= uRigHipY) return q;
  float ky = kneeBaseY();
  float thigh = ky - uRigHipY;
  float c = thighScale();
  if (q.y <= uRigHipY + thigh * c) q.y = uRigHipY + (q.y - uRigHipY) / c;
  else q.y += thigh * (1.0 - c);
  return q;
}

float legSplitAt(float y) {
  float kBase = kneeBaseY();
  float aBase = max(kBase + 10.0, (uRigAnkleL.y + uRigAnkleR.y) * 0.5);
  float t = smoothstep(kBase, aBase, y);
  return mix(uRigLegSplitX, (uRigAnkleL.x + uRigAnkleR.x) * 0.5, t * 0.65);
}

vec2 bendFoot(vec2 q, vec2 ankle, float ang) {
  if (abs(ang) < 0.001) return q;
  float ay = max(kneeBaseY() + 8.0, ankle.y);
  float w = smoothstep(ay - 4.0, ay + 4.0, q.y);
  return rot(q, vec2(ankle.x, ay), ang * w);
}

float legLMask(vec2 s) { return step(kneeLY() - 6.0, s.y) * (1.0 - step(legSplitAt(s.y), s.x)); }
float legRMask(vec2 s) { return step(kneeRY() - 6.0, s.y) * step(legSplitAt(s.y), s.x); }

vec2 frontLegCoords(vec2 q, vec2 knee, vec2 ankle, float kneeY, float kick, float sideSign, float climbW) {
  float ang = kick * mix(1.0, 0.24, climbW);
  float lift = max(0.0, kick) * climbW * max(12.0, kneeY - uRigHipY) * 0.44;
  return unsitRig(bendFoot(rot(q + vec2(0.0, lift), vec2(knee.x, kneeY), sideSign * ang), ankle, -sideSign * ang * 0.35));
}

vec4 torsoRig(vec2 q, bool hideArms) {
  vec2 qB = unsitRig(q);
  float maskA = hideArms ? armMaskAll(qB) : 0.0;
  float erase = smoothstep(0.04, 0.45, maskA);
  if (!legsActive()) {
    return erase >= 0.999 ? vec4(0.0) : sampleRiggedTorso(qB) * (1.0 - erase);
  }
  float climbW = climbFactor();
  float kLY = uRigHipY + (kneeLY() - uRigHipY) * thighScale();
  float kRY = uRigHipY + (kneeRY() - uRigHipY) * thighScale();
  vec2 qL = frontLegCoords(q, uRigKneeL, uRigAnkleL, kLY, uKickL, -1.0, climbW);
  vec2 qR = frontLegCoords(q, uRigKneeR, uRigAnkleR, kRY, uKickR, 1.0, climbW);
  vec4 b = (legLMask(qB) + legRMask(qB) > 0.0 || erase >= 0.999) ? vec4(0.0) : sampleRiggedTorso(qB) * (1.0 - erase);
  vec4 l = legLMask(qL) > 0.0 ? sampleRigged(qL) : vec4(0.0);
  vec4 r = legRMask(qR) > 0.0 ? sampleRigged(qR) : vec4(0.0);
  vec4 c = l + b * (1.0 - l.a);
  return r + c * (1.0 - r.a);
}

vec4 rigChar(vec2 q) {
  bool moveArms = armsActive();
  vec4 b = torsoRig(bendRig(q), moveArms);
  if (!moveArms) return b;
  vec2 qL = armSidePos(q, uRigShoulderL, uRigElbowL, uRigHandL, uArmL, uRigArmRest.x, uLongL, 1.0);
  vec2 qR = armSidePos(q, uRigShoulderR, uRigElbowR, uRigHandR, uArmR, uRigArmRest.y, uLongR, -1.0);
  vec2 sL = armSideSkin(q, uRigShoulderL, uRigElbowL, uRigHandL, uArmL, uRigArmRest.x, uLongL, 1.0);
  vec2 sR = armSideSkin(q, uRigShoulderR, uRigElbowR, uRigHandR, uArmR, uRigArmRest.y, uLongR, -1.0);
  float mL = armMaskDraw(qL, uRigShoulderL, uRigElbowL, uRigHandL, -1.0);
  float mR = armMaskDraw(qR, uRigShoulderR, uRigElbowR, uRigHandR, 1.0);
  vec4 l = mL > 0.05 ? sampleRigged(sL) * mL : vec4(0.0);
  vec4 r = mR > 0.05 ? sampleRigged(sR) * mR : vec4(0.0);
  vec4 arms = l + r * (1.0 - l.a);
  float jD = min(distance(q, uRigShoulderL), distance(q, uRigShoulderR));
  float jointW = 1.0 - smoothstep(max(4.0, uRigArmRadii.x * 0.42), max(10.0, uRigArmRadii.x * 1.02), jD);
  vec4 armsOver = arms + b * (1.0 - arms.a);
  vec4 bodyOver = b + arms * (1.0 - b.a);
  return mix(armsOver, bodyOver, jointW);
}

float rigCharAlpha(vec2 q) {
  vec2 bq = bendRig(q);
  bool moveArms = armsActive();
  vec2 qB = unsitRig(bq);
  float erase = moveArms ? smoothstep(0.04, 0.45, armMaskAll(qB)) : 0.0;
  float ba = 0.0;
  if (!legsActive()) {
    ba = erase >= 0.999 ? 0.0 : tex(qB).a * (1.0 - erase);
  } else {
    float climbW = climbFactor();
    float kLY = uRigHipY + (kneeLY() - uRigHipY) * thighScale();
    float kRY = uRigHipY + (kneeRY() - uRigHipY) * thighScale();
    vec2 qL = frontLegCoords(bq, uRigKneeL, uRigAnkleL, kLY, uKickL, -1.0, climbW);
    vec2 qR = frontLegCoords(bq, uRigKneeR, uRigAnkleR, kRY, uKickR, 1.0, climbW);
    float aB = (legLMask(qB) + legRMask(qB) > 0.0 || erase >= 0.999) ? 0.0 : tex(qB).a * (1.0 - erase);
    ba = max(aB, max(legLMask(qL) * tex(qL).a, legRMask(qR) * tex(qR).a));
  }
  if (!moveArms) return ba;
  vec2 qL = armSidePos(q, uRigShoulderL, uRigElbowL, uRigHandL, uArmL, uRigArmRest.x, uLongL, 1.0);
  vec2 qR = armSidePos(q, uRigShoulderR, uRigElbowR, uRigHandR, uArmR, uRigArmRest.y, uLongR, -1.0);
  return max(ba, max(armMaskDraw(qL, uRigShoulderL, uRigElbowL, uRigHandL, -1.0) * tex(qL).a,
                     armMaskDraw(qR, uRigShoulderR, uRigElbowR, uRigHandR, 1.0) * tex(qR).a));
}

vec4 rigSplitSample(vec2 q) {
  vec2 bq = bendRig(q);
  float e = armsActive() ? smoothstep(0.04, 0.45, armMaskAll(bq)) : 0.0;
  return e >= 0.999 ? vec4(0.0) : sampleRigged(bq) * (1.0 - e);
}` + RIGGED_MAIN;

// Lean side-profile shader: expects active side joints in *L uniforms and uRigProfile = +1 (left) or -1 (right)
const FRAG_RIGGED_SIDE = RIGGED_COMMON + `
vec4 texBody(vec2 p) {
  if (uHasBodyTex < 0.5) return tex(p);
  vec2 uv = (p - uBodyFit.xy) / uBodyFit.zw;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec4(0.0);
  return texture2D(uBodyTex, uv);
}

vec4 sampleBodyRaw(vec2 s) {
  vec4 c = texBody(s);
  return vec4(c.rgb * c.a, c.a);
}

vec4 sampleBodyFace(vec2 s) {
  vec4 c = applyFaceStraight(texBody(warpFace(s)), s);
  return vec4(c.rgb * c.a, c.a);
}

vec4 texArm(vec2 p) {
  if (uHasArmTex < 0.5) return tex(p);
  vec2 uv = (p - uFit.xy) / uFit.zw;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec4(0.0);
  return texture2D(uArmTex, uv);
}

vec4 sampleArm(vec2 s) {
  vec4 c = texArm(s);
  return vec4(c.rgb * c.a, c.a);
}

float sideArmMask(vec2 qPos) {
  if (uHasArmTex < 0.5) {
    return armMaskDraw(qPos, uRigShoulderL, uRigElbowL, uRigHandL, 0.0);
  }
  // When a dedicated isolated arm texture is bound, its alpha channel defines the exact sleeve & hand silhouette.
  // Keep a generous spatial gate around the rotated arm so smooth shoulder skinning never ghosts at the rest pose.
  float rS = uRigArmRadii.x * 1.32;
  float rE = uRigArmRadii.y * 1.32;
  float rH = uRigArmRadii.z * 1.42;
  float shCap = 1.0 - smoothstep(max(0.8, rS - 2.6), rS + 2.6, length(qPos - uRigShoulderL));
  float s1 = armMaskSeg(qPos, uRigShoulderL, uRigElbowL, rS, rE, -rS * 0.75, 1.06, 0.0);
  float s2 = armMaskSeg(qPos, uRigElbowL, uRigHandL, rE, rH, -rE * 0.45, 1.24, 0.0);
  return max(shCap, max(s1, s2));
}

float kneeSY() { return max(uRigHipY + 14.0, uRigKneeL.y); }
bool sideWalk() { return uSit < 0.35 && (uKickL != 0.0 || uKickR != 0.0); }
bool sideMoveArms() { return armsActive() || uHasBodyTex > 0.5; }

vec2 unsitSide(vec2 q) {
  if (uSit <= 0.0 || q.y <= uRigHipY) return q;
  float ky = kneeSY();
  float thigh = ky - uRigHipY;
  float c = thighScale();
  if (q.y <= uRigHipY + thigh * c) q.y = uRigHipY + (q.y - uRigHipY) / c;
  else q.y += thigh * (1.0 - c);
  return q;
}

vec2 sideLegCoords(vec2 q, float ky, float thighAng, float kneeAng, float climbW) {
  vec2 hipPivot = vec2(uRigKneeL.x, uRigHipY);
  vec2 q1 = rot(q, hipPivot, -uRigProfile * thighAng);
  float kb0 = mix(5.0, 7.0, climbW);
  float kb1 = mix(4.0, 6.0, climbW);
  float kW = smoothstep(ky - kb0, ky + kb1, q1.y);
  vec2 q2 = rot(q1, vec2(uRigKneeL.x, ky), -uRigProfile * kneeAng * kW);
  float ay = max(ky + 8.0, uRigAnkleL.y);
  float fW = smoothstep(ay - 4.0, ay + 4.0, q2.y);
  float footCorr = mix((thighAng + kneeAng * 0.5) * 0.35, (thighAng + kneeAng * 0.82) * 0.62, climbW);
  return rot(q2, vec2(uRigAnkleL.x, ay), uRigProfile * footCorr * fW);
}

vec2 sideLegCoordsFor(vec2 bq, float ky, float k, float climbW) {
  float walkThigh = k * 1.15;
  float walkKnee = -max(0.0, -k * 0.8 + 0.14);
  float climbT = smoothstep(-0.02, 0.68, k);
  float climbThigh = mix(0.28, 1.36, climbT);
  float climbKnee = -mix(0.06, 1.38, climbT);
  return sideLegCoords(bq, ky, mix(walkThigh, climbThigh, climbW), mix(walkKnee, climbKnee, climbW), climbW);
}

vec4 torsoSide(vec2 bq, bool moveArms) {
  vec2 qB = unsitSide(bq);
  float maskA = (moveArms && uHasBodyTex < 0.5) ? armMaskErase(qB, uRigShoulderL, uRigElbowL, uRigHandL, 0.0) : 0.0;
  float armErase = smoothstep(0.04, 0.45, maskA);
  bool legs = legsActive();
  bool walk = legs && sideWalk();
  float ky = kneeSY();
  vec2 bodyCoord = walk ? bq : qB;
  float bodyErase = walk ? max(armErase, smoothstep(uRigHipY - 1.0, uRigHipY + 7.0, bq.y)) : armErase;
  bool hideBody = bodyErase >= 0.999 || (legs && !walk && step(ky - 6.0, qB.y) > 0.0);
  vec4 b = hideBody ? vec4(0.0) : sampleBodyFace(bodyCoord) * (1.0 - bodyErase);
  if (!legs) return b;
  if (walk) {
    float climbW = climbFactor();
    float kNear = uRigProfile > 0.0 ? uKickL : uKickR;
    float kFar = uRigProfile > 0.0 ? uKickR : uKickL;
    vec2 qNear = sideLegCoordsFor(bq, ky, kNear, climbW);
    vec2 qFar = sideLegCoordsFor(bq, ky, kFar, climbW);
    float mNear = smoothstep(uRigHipY - 3.0, uRigHipY + 4.0, qNear.y);
    float mFar = smoothstep(uRigHipY - 3.0, uRigHipY + 4.0, qFar.y);
    vec4 lNear = mNear > 0.02 ? sampleBodyRaw(qNear) * mNear : vec4(0.0);
    vec4 lFar = mFar > 0.02 ? sampleBodyRaw(qFar) * mFar : vec4(0.0);
    lFar.rgb *= 0.76;
    vec4 bodyAndFar = b + lFar * (1.0 - b.a);
    return bq.y < uRigHipY + 4.0
      ? bodyAndFar + lNear * (1.0 - bodyAndFar.a)
      : lNear + bodyAndFar * (1.0 - lNear.a);
  }
  float kY = uRigHipY + (ky - uRigHipY) * thighScale();
  float kSit = uRigProfile > 0.0 ? (uKickL - uKickR) * 0.65 : (uKickR - uKickL) * 0.65;
  vec2 qL = unsitSide(rot(bq, vec2(uRigKneeL.x, kY), kSit));
  vec4 l = step(ky - 6.0, qL.y) > 0.0 ? sampleBodyRaw(qL) : vec4(0.0);
  return l + b * (1.0 - l.a);
}

vec4 rigChar(vec2 q) {
  bool moveArms = sideMoveArms();
  vec4 res = torsoSide(bendRig(q), moveArms);
  if (!moveArms) return res;
  float nearAng = uRigProfile > 0.0 ? uArmL : uArmR;
  float farAng = uRigProfile > 0.0 ? uArmR : uArmL;
  float nearLong = uRigProfile > 0.0 ? uLongL : uLongR;
  float farLong = uRigProfile > 0.0 ? uLongR : uLongL;
  if (abs(uArmL - uArmR) > 0.02) {
    vec2 qFar = armSidePos(q, uRigShoulderL, uRigElbowL, uRigHandL, farAng, uRigArmRest.x, farLong, uRigProfile);
    vec2 sFar = armSideSkin(q, uRigShoulderL, uRigElbowL, uRigHandL, farAng, uRigArmRest.x, farLong, uRigProfile);
    float mFar = sideArmMask(qFar);
    vec4 armFar = mFar > 0.05 ? sampleArm(sFar) * mFar : vec4(0.0);
    armFar.rgb *= 0.76;
    res = res + armFar * (1.0 - res.a);
  }
  vec2 qNear = armSidePos(q, uRigShoulderL, uRigElbowL, uRigHandL, nearAng, uRigArmRest.x, nearLong, uRigProfile);
  vec2 sNear = armSideSkin(q, uRigShoulderL, uRigElbowL, uRigHandL, nearAng, uRigArmRest.x, nearLong, uRigProfile);
  float mNear = sideArmMask(qNear);
  vec4 armNear = mNear > 0.05 ? sampleArm(sNear) * mNear : vec4(0.0);
  return armNear + res * (1.0 - armNear.a);
}

float rigCharAlpha(vec2 q) {
  vec2 bq = bendRig(q);
  bool moveArms = sideMoveArms();
  vec2 qB = unsitSide(bq);
  float erase = (moveArms && uHasBodyTex < 0.5) ? smoothstep(0.04, 0.45, armMaskErase(qB, uRigShoulderL, uRigElbowL, uRigHandL, 0.0)) : 0.0;
  float ba = 0.0;
  if (!legsActive()) {
    ba = erase >= 0.999 ? 0.0 : texBody(qB).a * (1.0 - erase);
  } else if (sideWalk()) {
    float climbW = climbFactor();
    float ky = kneeSY();
    float kNear = uRigProfile > 0.0 ? uKickL : uKickR;
    float kFar = uRigProfile > 0.0 ? uKickR : uKickL;
    vec2 qNear = sideLegCoordsFor(bq, ky, kNear, climbW);
    vec2 qFar = sideLegCoordsFor(bq, ky, kFar, climbW);
    float legE = max(erase, smoothstep(uRigHipY - 1.0, uRigHipY + 7.0, bq.y));
    float aB = legE >= 0.999 ? 0.0 : texBody(bq).a * (1.0 - legE);
    ba = max(aB, max(smoothstep(uRigHipY - 3.0, uRigHipY + 4.0, qNear.y) * texBody(qNear).a,
                     smoothstep(uRigHipY - 3.0, uRigHipY + 4.0, qFar.y) * texBody(qFar).a));
  } else {
    float ky = kneeSY();
    float kY = uRigHipY + (ky - uRigHipY) * thighScale();
    float kSit = uRigProfile > 0.0 ? (uKickL - uKickR) * 0.65 : (uKickR - uKickL) * 0.65;
    vec2 qL = unsitSide(rot(bq, vec2(uRigKneeL.x, kY), kSit));
    float aB = (step(ky - 6.0, qB.y) > 0.0 || erase >= 0.999) ? 0.0 : texBody(qB).a * (1.0 - erase);
    ba = max(aB, step(ky - 6.0, qL.y) * texBody(qL).a);
  }
  if (!moveArms) return ba;
  float nearAng = uRigProfile > 0.0 ? uArmL : uArmR;
  float nearLong = uRigProfile > 0.0 ? uLongL : uLongR;
  vec2 qNear = armSidePos(q, uRigShoulderL, uRigElbowL, uRigHandL, nearAng, uRigArmRest.x, nearLong, uRigProfile);
  float aa = sideArmMask(qNear) * texArm(qNear).a;
  if (abs(uArmL - uArmR) > 0.02) {
    float farAng = uRigProfile > 0.0 ? uArmR : uArmL;
    float farLong = uRigProfile > 0.0 ? uLongR : uLongL;
    vec2 qFar = armSidePos(q, uRigShoulderL, uRigElbowL, uRigHandL, farAng, uRigArmRest.x, farLong, uRigProfile);
    aa = max(aa, sideArmMask(qFar) * texArm(qFar).a);
  }
  return max(ba, aa);
}

vec4 rigSplitSample(vec2 q) {
  vec2 bq = bendRig(q);
  float e = (sideMoveArms() && uHasBodyTex < 0.5) ? smoothstep(0.04, 0.45, armMaskErase(bq, uRigShoulderL, uRigElbowL, uRigHandL, 0.0)) : 0.0;
  return e >= 0.999 ? vec4(0.0) : sampleBodyRaw(bq) * (1.0 - e);
}` + RIGGED_MAIN;

const UNIFORMS = [
  'uView', 'uPad', 'uTex', 'uSize', 'uFit', 'uHasArms', 'uHueShift',
  'uSeed', 'uBoil', 'uHair', 'uHead', 'uMane', 'uArmL', 'uArmR', 'uLongL', 'uLongR',
  'uSit', 'uKickL', 'uKickR',
  'uSmear', 'uEcho', 'uGlitch', 'uGlitchSeed',
  'uSplit', 'uCollapse', 'uDissolve', 'uSparkle', 'uGrade', 'uSil', 'uMisreg', 'uRim', 'uAlpha', 'uPx',
  'uMouth', 'uMouthEnabled', 'uRigMouth', 'uRigMouthSize', 'uMouthColor',
  'uEyesEnabled', 'uEyesCount', 'uRigEyeL', 'uRigEyeR', 'uRigEyeSize', 'uEyelidColor', 'uBlink', 'uEyeLook', 'uEyeSmile',
  'uRigFace', 'uRigNeck', 'uRigShoulderL', 'uRigElbowL', 'uRigHandL', 'uRigShoulderR', 'uRigElbowR', 'uRigHandR',
  'uRigArmRadii', 'uRigArmRest', 'uRigHipY', 'uRigLegSplitX', 'uRigKneeL', 'uRigAnkleL', 'uRigKneeR', 'uRigAnkleR', 'uRigProfile',
  'uBodyTex', 'uBodyFit', 'uHasBodyTex', 'uArmTex', 'uHasArmTex',
];

export const SPRITE = {
  width: 240, height: 420, pad: 84,
  head: { x: 116, y: 132 },
  feet: { x: 128, y: 418 },
  hip: 232,
  shoulder: { x: 98, y: 168 },
  hand: { x: 24, y: 212 },
  mirror: 234,
  armL(x, y) {
    if (x > 101 || y > 234) return false;
    const top = 159 + (98 - x) * 0.5;
    const bot = x < 50 ? 234 : 178 + (98 - x) * 0.62;
    return y >= top && y <= bot;
  },
};

const TARGET_CHAR_HEIGHT = 396;
const opaqueBoundsCache = new WeakMap();

export function computeBoundsFromRgba(data, width, height) {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  let solidMaxY = -1;
  const mids = [];
  for (let y = 0; y < height; y++) {
    let rMin = width;
    let rMax = -1;
    let rowSolid = false;
    for (let x = 0; x < width; x++) {
      const a = data[(y * width + x) * 4 + 3];
      if (a > 20) {
        if (x < rMin) rMin = x;
        if (x > rMax) rMax = x;
        if (a > 80) rowSolid = true;
      }
    }
    if (rMax >= rMin) {
      if (rMin < minX) minX = rMin;
      if (rMax > maxX) maxX = rMax;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (rowSolid && y > solidMaxY) solidMaxY = y;
      mids.push((rMin + rMax + 1) * 0.5 / width);
    }
  }
  if (maxX < minX || maxY < minY) return null;
  const bottomY = solidMaxY >= 0 ? solidMaxY : maxY;
  mids.sort((a, b) => a - b);
  const spineX = mids.length ? mids[Math.floor(mids.length * 0.5)] : (minX + maxX + 1) * 0.5 / width;
  return {
    minX: minX / width,
    maxX: (maxX + 1) / width,
    minY: minY / height,
    maxY: (bottomY + 1) / height,
    spineX,
  };
}

function getOpaqueBounds(image) {
  if (!image || typeof document === 'undefined') return null;
  const isImgEl = typeof HTMLImageElement !== 'undefined' && image instanceof HTMLImageElement;
  if (isImgEl) {
    if (!image.complete || !image.naturalWidth) return null;
    if (opaqueBoundsCache.has(image)) return opaqueBoundsCache.get(image);
  }
  const iw = image.naturalWidth || image.width || 0;
  const ih = image.naturalHeight || image.height || 0;
  if (iw < 4 || ih < 4) return null;
  try {
    const scale = Math.min(1, 384 / Math.max(iw, ih));
    const w = Math.max(8, Math.round(iw * scale));
    const h = Math.max(8, Math.round(ih * scale));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(image, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);
    const bounds = computeBoundsFromRgba(data, w, h);
    if (isImgEl && bounds) opaqueBoundsCache.set(image, bounds);
    return bounds;
  } catch {
    return null;
  }
}

export function computeSpriteFit(image, rigMode = 'capri') {
  const iw = image?.naturalWidth || image?.width || SPRITE.width;
  const ih = image?.naturalHeight || image?.height || SPRITE.height;
  if (rigMode !== 'custom' && rigMode !== 'rigged' && iw <= SPRITE.width && ih === SPRITE.height) {
    return { ox: 0, oy: 0, sw: iw, sh: ih };
  }
  if (rigMode === 'custom' || rigMode === 'rigged') {
    const b = getOpaqueBounds(image);
    if (b) {
      const charW = Math.max(8, iw * (b.maxX - b.minX));
      const charH = Math.max(8, ih * (b.maxY - b.minY));
      const maxOpaqueW = SPRITE.width + SPRITE.pad * 3.5; // keep humanoid height uniform even for wide outstretched T-Pose arms
      const scale = Math.min(TARGET_CHAR_HEIGHT / charH, maxOpaqueW / charW);
      const sw = iw * scale;
      const sh = ih * scale;
      const ox = SPRITE.width * 0.5 - b.spineX * sw;
      const oy = SPRITE.feet.y - b.maxY * sh;
      return { ox, oy, sw, sh };
    }
  }
  const scale = Math.min(SPRITE.width / iw, (SPRITE.height - 6) / ih);
  const sw = iw * scale;
  const sh = ih * scale;
  const ox = (SPRITE.width - sw) * 0.5;
  const oy = SPRITE.feet.y - sh;
  return { ox, oy, sw, sh };
}

export function normalizeSpritesInput(imageOrSprites) {
  if (imageOrSprites && typeof imageOrSprites === 'object' && 'front' in imageOrSprites) {
    return {
      front: imageOrSprites.front,
      left: imageOrSprites.left || null,
      right: imageOrSprites.right || null,
      leftBody: imageOrSprites.leftBody || null,
      rightBody: imageOrSprites.rightBody || null,
      leftArm: imageOrSprites.leftArm || null,
      rightArm: imageOrSprites.rightArm || null,
    };
  }
  return { front: imageOrSprites, left: null, right: null, leftBody: null, rightBody: null, leftArm: null, rightArm: null };
}

export class SpriteRenderer {
  constructor(canvas, imageOrSprites, skin = null) {
    this.canvas = canvas;
    this.sprites = normalizeSpritesInput(imageOrSprites);
    this.image = this.sprites.front;
    this.angle = 'front';
    this.scale = null;
    this.tex = null;
    this.textures = {};
    this.fits = {};
    this.programs = {};
    this.activeKey = null;
    this.skinConfig = this.normalizeSkin(skin);
    this.refreshFits();
    this.fit = this.fits.front;
    this.setup();
    canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
    canvas.addEventListener('webglcontextrestored', () => {
      this.setup();
      if (this.scale) this.resize(this.scale);
    });
  }

  refreshFits() {
    const mode = this.skinConfig.rigMode;
    this.fits = {
      front: computeSpriteFit(this.sprites.front, mode),
      left: this.sprites.left ? computeSpriteFit(this.sprites.left, mode) : null,
      right: this.sprites.right ? computeSpriteFit(this.sprites.right, mode) : null,
      leftBody: this.sprites.leftBody ? computeSpriteFit(this.sprites.leftBody, mode) : null,
      rightBody: this.sprites.rightBody ? computeSpriteFit(this.sprites.rightBody, mode) : null,
    };
    this.fit = this.fits[this.angle] || this.fits.front;
  }

  normalizeSkin(skin) {
    const rigMode = skin?.rigMode || 'rigged';
    const sh = skin?.shader || {};
    const rim = Array.isArray(sh.rim) && sh.rim.length === 3 ? sh.rim : [0.94, 0.73, 0.29];
    const programKey = rigMode === 'rigged' ? 'rigged' : (rigMode === 'custom' ? 'custom' : 'capri');
    return {
      rigMode,
      programKey,
      hasArms: rigMode === 'capri' ? 1 : 0,
      gradeScale: typeof sh.grade === 'number' ? sh.grade : 0,
      sparkleScale: typeof sh.sparkle === 'number' ? sh.sparkle : 0.18,
      hueShift: typeof sh.hueShift === 'number' ? sh.hueShift : 0,
      rim,
      rig: normalizeRig(skin?.rig),
    };
  }

  compileProgram(fragSrc) {
    const { gl } = this;
    const prog = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, fragSrc]]) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      gl.attachShader(prog, sh);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    const u = {};
    for (const name of UNIFORMS) u[name] = gl.getUniformLocation(prog, name);
    const aPos = gl.getAttribLocation(prog, 'aPos');
    return { prog, u, aPos };
  }

  targetProgramKey() {
    if (this.skinConfig.rigMode !== 'rigged') return this.skinConfig.programKey;
    return this.angle === 'front' ? 'rigged' : 'rigged-side';
  }

  useProgram(key) {
    const { gl } = this;
    if (!this.programs[key]) {
      const frag = key === 'rigged' ? FRAG_RIGGED
        : key === 'rigged-side' ? FRAG_RIGGED_SIDE
          : (key === 'custom' ? FRAG_CUSTOM : FRAG_CAPRI);
      this.programs[key] = this.compileProgram(frag);
    }
    const entry = this.programs[key];
    this.activeKey = key;
    this.u = entry.u;
    gl.useProgram(entry.prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.enableVertexAttribArray(entry.aPos);
    gl.vertexAttribPointer(entry.aPos, 2, gl.FLOAT, false, 0, 0);

    gl.uniform1i(this.u.uTex, 0);
    if (this.u.uBodyTex) gl.uniform1i(this.u.uBodyTex, 1);
    if (this.u.uArmTex) gl.uniform1i(this.u.uArmTex, 2);
    gl.uniform2f(this.u.uSize, SPRITE.width, SPRITE.height);
    gl.uniform1f(this.u.uPad, SPRITE.pad);
    gl.uniform2f(this.u.uView, SPRITE.width + SPRITE.pad * 2, SPRITE.height + SPRITE.pad * 2);
    if (this.scale) {
      const dpr = window.devicePixelRatio || 1;
      gl.uniform1f(this.u.uPx, 1 / (this.scale * dpr));
    }
    this.applySkinUniforms();
  }

  setup() {
    const gl = this.canvas.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false });
    if (!gl) throw new Error('WebGL unavailable');
    this.gl = gl;
    this.programs = {};
    this.activeKey = null;

    this.buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    this.textures = {};
    this.uploadAllTextures();
    this.useProgram(this.targetProgramKey());
    gl.clearColor(0, 0, 0, 0);
  }

  uploadTextureTo(tex, image) {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  uploadAllTextures() {
    const { gl } = this;
    for (const key of ['front', 'left', 'right', 'leftBody', 'rightBody', 'leftArm', 'rightArm']) {
      const img = this.sprites[key];
      if (!img) {
        if (this.textures[key]) {
          gl.deleteTexture(this.textures[key]);
          delete this.textures[key];
        }
        continue;
      }
      if (!this.textures[key]) this.textures[key] = gl.createTexture();
      this.uploadTextureTo(this.textures[key], img);
    }
    const active = this.textures[this.angle] ? this.angle : 'front';
    this.angle = active;
    this.tex = this.textures[active];
    this.fit = this.fits[active] || this.fits.front;
    if (this.tex) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
    }
    this.syncBodyTexture();
  }

  syncBodyTexture() {
    const { gl, u } = this;
    if (!gl) return;
    const bodyKey = (this.angle === 'left' || this.angle === 'right') ? `${this.angle}Body` : '';
    const bodyTex = bodyKey && this.textures[bodyKey] ? this.textures[bodyKey] : null;
    const bodyFit = bodyKey && this.fits[bodyKey] ? this.fits[bodyKey] : this.fit;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, bodyTex || this.tex || null);
    const armKey = (this.angle === 'left' || this.angle === 'right') ? `${this.angle}Arm` : '';
    const armTex = armKey && this.textures[armKey] ? this.textures[armKey] : null;
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, armTex || this.tex || null);
    gl.activeTexture(gl.TEXTURE0);
    if (u?.uHasBodyTex) gl.uniform1f(u.uHasBodyTex, bodyTex ? 1 : 0);
    if (u?.uBodyFit && bodyFit) gl.uniform4f(u.uBodyFit, bodyFit.ox, bodyFit.oy, bodyFit.sw, bodyFit.sh);
    if (u?.uHasArmTex) gl.uniform1f(u.uHasArmTex, armTex ? 1 : 0);
  }

  setAngle(angle) {
    const target = this.textures[angle] ? angle : 'front';
    if (target === this.angle && this.tex === this.textures[target]) {
      this.syncBodyTexture();
      return;
    }
    this.angle = target;
    this.tex = this.textures[target];
    this.fit = this.fits[target] || this.fits.front;
    if (this.gl && this.tex) {
      this.gl.activeTexture(this.gl.TEXTURE0);
      this.gl.bindTexture(this.gl.TEXTURE_2D, this.tex);
      const prog = this.targetProgramKey();
      if (this.activeKey !== prog) {
        this.useProgram(prog);
      } else {
        if (this.u?.uFit) this.gl.uniform4f(this.u.uFit, this.fit.ox, this.fit.oy, this.fit.sw, this.fit.sh);
        this.applyMouthUniforms();
        this.applyEyeUniforms();
        this.applyRigUniforms();
      }
      this.syncBodyTexture();
    }
  }

  activeAngleRig() {
    const r = this.skinConfig?.rig || {};
    if (this.angle === 'left') {
      if (r.left) return r.left;
      if (r.right) return mirrorAngleRig(r.right, 'left');
    } else if (this.angle === 'right') {
      if (r.right) return r.right;
      if (r.left) return mirrorAngleRig(r.left, 'right');
    }
    if (r.front) {
      if (this.angle === 'front') return r.front;
      const sideFb = defaultAngleRig(this.angle);
      return normalizeAngleRig({
        ...sideFb,
        face: { x: sideFb.face.x, y: r.front.face.y },
        neck: { x: sideFb.neck.x, y: r.front.neck.y },
        armRadius: r.front.armRadius,
        hipY: r.front.hipY,
      }, this.angle);
    }
    return defaultAngleRig(this.angle);
  }

  applyRigUniforms() {
    const { gl, u, fit } = this;
    if (!gl || !u || !u.uRigNeck || !fit) return;
    const ar = this.activeAngleRig();
    const px = (nx) => fit.ox + nx * fit.sw;
    const py = (ny) => fit.oy + ny * fit.sh;
    const isSide = this.angle === 'left' || this.angle === 'right';
    const isRight = this.angle === 'right';
    const sh = isRight ? ar.shoulderR : ar.shoulderL;
    const el = isRight ? ar.elbowR : ar.elbowL;
    const ha = isRight ? ar.handR : ar.handL;
    const kn = isRight ? ar.kneeR : ar.kneeL;
    const an = isRight ? ar.ankleR : ar.ankleL;

    gl.uniform2f(u.uRigFace, px(ar.face.x), py(ar.face.y));
    gl.uniform2f(u.uRigNeck, px(ar.neck.x), py(ar.neck.y));
    gl.uniform2f(u.uRigShoulderL, px(sh.x), py(sh.y));
    gl.uniform2f(u.uRigElbowL, px(el.x), py(el.y));
    gl.uniform2f(u.uRigHandL, px(ha.x), py(ha.y));
    gl.uniform2f(u.uRigShoulderR, px(ar.shoulderR.x), py(ar.shoulderR.y));
    gl.uniform2f(u.uRigElbowR, px(ar.elbowR.x), py(ar.elbowR.y));
    gl.uniform2f(u.uRigHandR, px(ar.handR.x), py(ar.handR.y));
    gl.uniform3f(
      u.uRigArmRadii,
      (ar.shoulderRadius ?? ar.armRadius) * fit.sw,
      (ar.elbowRadius ?? ar.armRadius) * fit.sw,
      (ar.handRadius ?? ar.armRadius) * fit.sw,
    );
    const armDropFor = (shPt, haPt, dirX, sideMode) => {
      const dx = (haPt.x - shPt.x) * dirX;
      const dy = haPt.y - shPt.y;
      const span = Math.hypot(dx, dy);
      const drawnDown = Math.atan2(dy, dx);
      if (!ar.tPose && !(sideMode && span > 0.12 && drawnDown < 0.48)) return 0;
      const target = sideMode ? 1.42 : 1.08;
      return -Math.max(0.2, Math.min(1.50, target - drawnDown));
    };
    const restL = (this.angle === 'front' || this.angle === 'left')
      ? armDropFor(ar.shoulderL, ar.handL, -1, isSide)
      : 0;
    const restR = (this.angle === 'front' || this.angle === 'right')
      ? armDropFor(ar.shoulderR, ar.handR, 1, isSide)
      : 0;
    gl.uniform2f(u.uRigArmRest, isRight ? restR : restL, restR);
    gl.uniform1f(u.uRigHipY, py(ar.hipY));
    gl.uniform1f(u.uRigLegSplitX, px(ar.legSplitX));
    gl.uniform2f(u.uRigKneeL, px(kn.x), py(kn.y));
    gl.uniform2f(u.uRigAnkleL, px(an.x), py(an.y));
    gl.uniform2f(u.uRigKneeR, px(ar.kneeR.x), py(ar.kneeR.y));
    gl.uniform2f(u.uRigAnkleR, px(ar.ankleR.x), py(ar.ankleR.y));
    gl.uniform1f(u.uRigProfile, isSide ? (this.angle === 'left' ? 1 : -1) : 0);
  }

  applyMouthUniforms() {
    const { gl, u, fit } = this;
    if (!gl || !u || !u.uMouthEnabled || !fit) return;
    const ar = this.activeAngleRig();
    const enabled = Boolean(ar?.mouthEnabled && ar?.mouth);
    gl.uniform1f(u.uMouthEnabled, enabled ? 1 : 0);
    if (!enabled) return;
    const px = (nx) => fit.ox + nx * fit.sw;
    const py = (ny) => fit.oy + ny * fit.sh;
    if (u.uRigMouth) gl.uniform2f(u.uRigMouth, px(ar.mouth.x), py(ar.mouth.y));
    if (u.uRigMouthSize) gl.uniform2f(u.uRigMouthSize, ar.mouthWidth * fit.sw * 0.5, ar.mouthHeight * fit.sh * 0.5);
    if (u.uMouthColor) {
      const clean = String(ar.mouthColor || '#521826').replace('#', '');
      const r = clean.length === 6 ? parseInt(clean.slice(0, 2), 16) / 255 : 0.32;
      const g = clean.length === 6 ? parseInt(clean.slice(2, 4), 16) / 255 : 0.094;
      const b = clean.length === 6 ? parseInt(clean.slice(4, 6), 16) / 255 : 0.149;
      gl.uniform3f(u.uMouthColor, r, g, b);
    }
  }

  applyEyeUniforms() {
    const { gl, u, fit } = this;
    if (!gl || !u || !u.uEyesEnabled || !fit) return;
    const ar = this.activeAngleRig();
    const isSide = this.angle === 'left' || this.angle === 'right';
    const isRight = this.angle === 'right';
    const primaryEye = isRight ? (ar?.eyeR || ar?.eyeL) : (ar?.eyeL || ar?.eyeR);
    const secondaryEye = ar?.eyeR || ar?.eyeL;
    const enabled = Boolean(ar?.eyesEnabled && primaryEye);
    gl.uniform1f(u.uEyesEnabled, enabled ? 1 : 0);
    if (!enabled) return;
    const px = (nx) => fit.ox + nx * fit.sw;
    const py = (ny) => fit.oy + ny * fit.sh;
    if (u.uEyesCount) gl.uniform1f(u.uEyesCount, isSide ? 1 : 2);
    if (u.uRigEyeL) gl.uniform2f(u.uRigEyeL, px(primaryEye.x), py(primaryEye.y));
    if (u.uRigEyeR && secondaryEye) gl.uniform2f(u.uRigEyeR, px(secondaryEye.x), py(secondaryEye.y));
    if (u.uRigEyeSize) gl.uniform2f(u.uRigEyeSize, ar.eyeWidth * fit.sw * 0.5, ar.eyeHeight * fit.sh * 0.5);
    if (u.uEyelidColor) {
      const clean = String(ar.eyelidColor || '#f6d7c3').replace('#', '');
      const r = clean.length === 6 ? parseInt(clean.slice(0, 2), 16) / 255 : 0.965;
      const g = clean.length === 6 ? parseInt(clean.slice(2, 4), 16) / 255 : 0.843;
      const b = clean.length === 6 ? parseInt(clean.slice(4, 6), 16) / 255 : 0.765;
      gl.uniform3f(u.uEyelidColor, r, g, b);
    }
  }

  applySkinUniforms() {
    const { gl, u, fit, skinConfig } = this;
    if (!gl || !u) return;
    gl.uniform4f(u.uFit, fit.ox, fit.oy, fit.sw, fit.sh);
    if (u.uHasArms) gl.uniform1f(u.uHasArms, skinConfig.hasArms);
    if (u.uHueShift) gl.uniform1f(u.uHueShift, skinConfig.hueShift);
    this.syncBodyTexture();
    this.applyMouthUniforms();
    this.applyEyeUniforms();
    this.applyRigUniforms();
  }

  setImage(imageOrSprites, skin = null) {
    this.sprites = normalizeSpritesInput(imageOrSprites);
    this.image = this.sprites.front;
    this.skinConfig = this.normalizeSkin(skin);
    this.refreshFits();
    if (this.gl) {
      this.uploadAllTextures();
      const prog = this.targetProgramKey();
      if (this.activeKey !== prog) {
        this.useProgram(prog);
      } else {
        this.applySkinUniforms();
      }
    }
  }

  static cssSize(scale) {
    return {
      width: Math.round((SPRITE.width + SPRITE.pad * 2) * scale),
      height: Math.round((SPRITE.height + SPRITE.pad * 2) * scale),
    };
  }

  resize(scale) {
    this.scale = scale;
    const dpr = window.devicePixelRatio || 1;
    const { width, height } = SpriteRenderer.cssSize(scale);
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    this.gl.uniform1f(this.u.uPx, 1 / (scale * dpr));
  }

  draw(s) {
    const { gl, u, skinConfig } = this;
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform1f(u.uSeed, s.seed);
    gl.uniform1f(u.uBoil, s.boil);
    gl.uniform1f(u.uHair, s.hair);
    gl.uniform1f(u.uHead, s.head);
    if (u.uMane) gl.uniform1f(u.uMane, s.mane);
    if (u.uArmL) gl.uniform1f(u.uArmL, s.armL);
    if (u.uArmR) gl.uniform1f(u.uArmR, s.armR);
    if (u.uLongL) gl.uniform1f(u.uLongL, s.longL);
    if (u.uLongR) gl.uniform1f(u.uLongR, s.longR);
    gl.uniform1f(u.uSit, s.sit);
    if (u.uKickL) gl.uniform1f(u.uKickL, s.kickL);
    if (u.uKickR) gl.uniform1f(u.uKickR, s.kickR);
    gl.uniform2f(u.uSmear, s.smear[0], s.smear[1]);
    gl.uniform2f(u.uEcho, s.echo[0], s.echo[1]);
    gl.uniform1f(u.uGlitch, s.glitch);
    gl.uniform1f(u.uGlitchSeed, s.glitchSeed);
    gl.uniform1f(u.uSplit, s.split);
    gl.uniform1f(u.uCollapse, s.collapse);
    gl.uniform1f(u.uDissolve, s.dissolve);
    gl.uniform1f(u.uSparkle, s.sparkle * skinConfig.sparkleScale);
    gl.uniform1f(u.uGrade, s.grade * skinConfig.gradeScale);
    gl.uniform4f(u.uSil, s.sil[0], s.sil[1], s.sil[2], s.silAmount);
    gl.uniform2f(u.uMisreg, s.misreg[0], s.misreg[1]);
    gl.uniform3f(u.uRim, skinConfig.rim[0], skinConfig.rim[1], skinConfig.rim[2]);
    gl.uniform1f(u.uAlpha, s.alpha);
    if (u.uMouth) gl.uniform1f(u.uMouth, s.mouth || 0);
    if (u.uBlink) gl.uniform1f(u.uBlink, s.blink || 0);
    if (u.uEyeLook) {
      const look = Array.isArray(s.eyeLook) ? s.eyeLook : [0, 0];
      gl.uniform2f(u.uEyeLook, look[0] || 0, look[1] || 0);
    }
    if (u.uEyeSmile) gl.uniform1f(u.uEyeSmile, s.eyeSmile || 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}

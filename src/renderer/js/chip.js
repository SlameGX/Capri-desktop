// Miyora's two small forms, each on its own little canvas, drawn smoothly while on screen.
//
// Mask (Sleep Mode): when Miyora falls asleep, she condenses into a small glowing celestial star
// in her warm honey-amber gold & ivory palette, softly breathing and twinkling where she rested.
// Moving the pointer over the star stirs and brightens it (app.js wakes her).
//
// Chip (Put Away / Ctrl+Alt+C): stowed neatly into the bottom-left corner as a compact glowing star.
// Pulses brightly with golden rays when waiting on you. Click it and Miyora returns (app.js).

import { COLORS, drawStar } from './fx.js';
import { rand, reducedMotion } from './util.js';

const STEP = 1000 / 24;

// A small canvas of its own, w x h css px, placed by its top-left corner.
class Small {
  constructor(canvas, w, h) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = w;
    this.h = h;
    this.visible = false;
    this.pointer = null; // set while the pointer is over it
    this.shownAt = 0;
    this.last = 0;
    this.x = 0;
    this.y = 0;
    this.loop = this.loop.bind(this);
  }

  moveTo(x, y) {
    const dpr = window.devicePixelRatio || 1;
    if (this.canvas.width !== Math.round(this.w * dpr)) {
      this.canvas.width = Math.round(this.w * dpr);
      this.canvas.height = Math.round(this.h * dpr);
      this.canvas.style.width = `${this.w}px`;
      this.canvas.style.height = `${this.h}px`;
    }
    this.x = x;
    this.y = y;
    this.canvas.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  contains(x, y, pad = 8) {
    return x >= this.x - pad && x <= this.x + this.w + pad && y >= this.y - pad && y <= this.y + this.h + pad;
  }

  show() {
    if (this.visible) return;
    this.visible = true;
    this.canvas.hidden = false;
    this.shownAt = performance.now();
    requestAnimationFrame(this.loop);
  }

  hide() {
    this.visible = false;
    this.canvas.hidden = true;
    this.pointer = null;
  }

  loop(now) {
    if (!this.visible) return;
    requestAnimationFrame(this.loop);
    if (now - this.last < STEP - 1) return;
    this.last = now;
    const dpr = window.devicePixelRatio || 1;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctx.clearRect(0, 0, this.w, this.h);
    this.draw(now, Math.floor(now / STEP));
  }

  // it lands as a white silhouette, one drawing, like her impact frames
  get landing() {
    return performance.now() - this.shownAt < STEP * 1.5 && !reducedMotion.matches;
  }
}

// ---------- glowing star, asleep ----------

export class Mask extends Small {
  constructor(canvas) {
    super(canvas, 140, 140);
    this.k = 0.72;
    this.wokeAt = 0;
    this.nextPeek = 0;
    this.peek = null; // { until } — occasional warm twinkle burst while sleeping
  }

  // Floating centered at (x, y), k = scale.
  place(x, y, k) {
    this.k = k;
    this.cx = 70;
    this.cy = 70;
    this.moveTo(x - this.cx, y - this.cy);
  }

  show() {
    this.wokeAt = 0;
    this.nextPeek = performance.now() + rand(4500, 8500);
    super.show();
  }

  // star flares brightly: she's waking up
  wake() {
    this.wokeAt = performance.now();
  }

  draw(now, _frame) {
    const { ctx } = this;
    const calm = reducedMotion.matches;
    const phase = calm ? 0 : now * 0.0022;
    const bob = calm ? 0 : Math.sin(phase * 1.1) * 3.5;
    if (this.landing) {
      drawStar(ctx, this.cx, this.cy, this.k, { flat: COLORS.paper });
      return;
    }
    let glow = 0.72 + (calm ? 0 : 0.18 * Math.sin(phase * 1.4));
    if (now > this.nextPeek && !this.peek) {
      this.peek = { until: now + rand(700, 1100) };
      this.nextPeek = now + rand(6500, 13000);
    }
    if (this.peek) {
      if (now > this.peek.until) this.peek = null;
      else glow += 0.28; // gentle twinkle while sleeping
    }
    if (this.pointer) {
      glow = 1.08; // stirring when hovered
    }
    if (this.wokeAt) {
      glow = 1.35;
    }
    const shake = this.wokeAt && !calm ? rand(-1.5, 1.5) : 0;
    drawStar(ctx, this.cx + shake, this.cy + bob, this.k, {
      glow,
      phase,
      alert: Boolean(this.wokeAt || this.pointer),
    });
  }
}

// ---------- put away (stowed corner star) ----------

// bottom-left: the bottom-right corner is where the clock and the tray are, the pointer goes there all the time
const MARGIN = { left: 26, bottom: 26 };
const K = 0.62;

export class Chip extends Mask {
  constructor(canvas) {
    super(canvas);
    this.mode = 'idle'; // hers: idle | work | alert | sleep
  }

  // Bottom-left corner of a w x h screen.
  place(w, h) {
    const fx = MARGIN.left + 44 * K;
    const fy = h - MARGIN.bottom - 44 * K;
    super.place(fx, fy, K);
    this.face = { x: fx, y: fy };
  }

  center() {
    return { ...this.face };
  }

  // hit box around the glowing star
  contains(x, y, pad = 10) {
    const { x: fx, y: fy } = this.face;
    const r = 44 * K + pad;
    return x >= fx - r && x <= fx + r && y >= fy - r && y <= fy + r;
  }

  setMode(mode) {
    this.mode = mode;
  }

  draw(now, _frame) {
    const { ctx } = this;
    const calm = reducedMotion.matches;
    if (this.landing) {
      drawStar(ctx, this.cx, this.cy, this.k, { flat: COLORS.paper });
      return;
    }
    const phase = calm ? 0 : now * 0.0026;
    const bob = calm ? 0 : Math.sin(phase * 1.1) * 2.8;
    const isAlert = this.mode === 'alert';
    const glow = isAlert
      ? 1.05 + (calm ? 0.15 : 0.25 * Math.sin(phase * 3.5))
      : 0.78 + (calm ? 0 : 0.14 * Math.sin(phase * 1.3)) + (this.pointer ? 0.22 : 0);
    const shake = this.pointer && !calm ? rand(-0.8, 0.8) : 0;
    drawStar(ctx, this.cx + shake, this.cy + bob, this.k, { glow, phase, alert: isAlert });
  }
}

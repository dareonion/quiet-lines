// Trace surface: canvas rendering + pointer input, feeding the pure engine.
// Calm rules: ink always appears and fades; nothing moves unless he touches; the finished glyph
// fills in softly (<= 300 ms) and then everything waits.

import { createTracer } from './engine.js';
import { layoutGlyph } from '../glyph.js';
import { palm } from '../pen.js';
import { whenResized } from '../resized.js';
import { counts, gateWidth, inkWidth, lineMode, notePencilTrace } from './ink.js';

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const INK_FADE_MS = 300;   // calm rule 2: motion <= 300 ms
const FILL_MS = 300;

// Safari frees a canvas's memory late: shrink a faded line's layer at once. False, for filter().
function freeLayer(trail) {
  if (trail.layer) { trail.layer.width = 0; trail.layer.height = 0; trail.layer = null; }
  return false;
}

export class TraceSurface {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {object} glyph  from resolveGlyph() (latin strokes or hanzi outlines + medians)
   * @param {{mode?: 'easy'|'normal', free?: boolean, press?: 'even'|'gentle'|'firm', gate?: 'any'|'bold',
   *   onComplete?: () => void}} opts  free: a shape (any stroke first, either way, a closed one from
   *   anywhere: engine.js); press: how the Pencil's pressure shapes his ink; gate 'bold': a Pencil sample
   *   counts toward the trace only at the bold line's pressure (ink.js)
   */
  constructor(canvas, glyph, opts = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.glyph = glyph;
    this.mode = opts.mode ?? 'easy';
    this.free = !!opts.free;
    this.gate = opts.gate ?? 'any';
    this.press = lineMode(opts.press ?? 'even', this.gate);
    this.onComplete = opts.onComplete ?? (() => {});
    this.ink = new Map();          // pointerId -> {pts: [[x,y,t,width]], varies, gated, counting, engaged, press?, layer?, drawn?}
    this.fading = [];              // finished ink trails, fading out
    this.pressHistory = new Map(); // Pencil pointerId -> {pressures, width, counting}, kept across a rebuild
    this.fillStart = null;         // when the finished glyph started filling
    this.raf = null;
    this.colors = {
      guide: css('--guide'), dot: css('--dot'), trace: css('--trace'), done: css('--done'), ink: css('--ink-soft'),
    };
    this._bind();
    this.resize();
  }

  _bind() {
    const c = this.canvas;
    const pos = (e) => {
      const r = c.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    this._down = (e) => {
      e.preventDefault();
      if (palm.isPalm(e.pointerId)) return;      // a resting hand, while the Pencil is in use (pen.js)
      c.setPointerCapture?.(e.pointerId);
      const [x, y] = pos(e);
      const pen = e.pointerType === 'pen';
      // A Pencil's readings and line width, kept across a rotation's rebuild: a Pencil still down then is
      // picked up again by its next move (below), whose own readings the move adds, once.
      let press = null;
      if (pen) {
        if (e.type === 'pointerdown' || !this.pressHistory.has(e.pointerId)) {
          this.pressHistory.set(e.pointerId, { pressures: [], width: undefined, pressed: false });
        }
        press = this.pressHistory.get(e.pointerId);
        if (e.type === 'pointerdown') press.pressures.push(e.pressure);
      }
      // Bold line only: the trace counts this Pencil only while it presses hard enough, and its line is
      // bold exactly then. The ink always appears. A touch that lands light reaches the trace as a touch
      // when it first presses hard enough (a press builds over its first readings); after that, a light
      // stretch is a skip within the same touch, never a lift and a new touch.
      const gated = pen && this.gate === 'bold';
      const counting = counts(e.pointerType, e.pressure, this.press, this.gate, press?.counting);
      const width = gated ? gateWidth(e.pointerType, e.pressure, this.press, counting, press?.width)
        : inkWidth(e.pointerType, e.pressure, this.press, press?.width);
      if (press) { press.width = width; press.counting = counting; }
      // A touch still down across a rebuild has already been a touch (a Pencil, if it has counted since it
      // landed): picked up again, it isn't a fresh dab.
      const resumed = e.type !== 'pointerdown' && (press ? press.pressed : true);
      const trail = { pts: [[x, y, performance.now(), width]], varies: false, gated, counting, engaged: false,
        resumed, press };
      this.ink.set(e.pointerId, trail);
      if (counting) this._engage(trail, e.pointerId, x, y);
      this._kick();
    };
    this._engage = (trail, id, x, y) => {
      this._handle(trail.resumed ? this.tracer.pointerResume(id, x, y) : this.tracer.pointerDown(id, x, y));
      trail.engaged = trail.resumed = true;
      if (trail.press) trail.press.pressed = true;
    };
    this._move = (e) => {
      if (palm.isPalm(e.pointerId)) return;
      let trail = this.ink.get(e.pointerId);
      const list = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
      const samples = list.length ? list : [e];
      if (!trail) {
        // A finger still down across a rotation/resize: pick it up again as a new touch, at its first
        // sample, so a Pencil sample with no reading keeps the width the line had before the turn.
        if (!e.buttons && !(e.pointerType === 'touch' && e.pressure > 0)) return;
        this._down(samples[0]);
        trail = this.ink.get(e.pointerId);
      }
      e.preventDefault();
      for (const ev of samples) {
        const [x, y] = pos(ev);
        const type = ev.pointerType ?? e.pointerType, prev = trail.pts.at(-1)[3];
        const counting = counts(type, ev.pressure, this.press, this.gate, trail.counting);
        const w = trail.gated ? gateWidth(type, ev.pressure, this.press, counting, prev)
          : inkWidth(type, ev.pressure, this.press, prev);
        if (w !== trail.pts[0][3]) trail.varies = true;
        if (!trail.engaged && counting) {
          // The way here earned nothing, so it stays thin; the bold line starts with a dab where it counts.
          trail.pts.push([x, y, performance.now(), prev]);
          trail.varies = true;
        }
        trail.pts.push([x, y, performance.now(), w]);
        if (!trail.engaged) {
          if (counting) this._engage(trail, e.pointerId, x, y);
        } else if (counting) this._handle(this.tracer.pointerMove(e.pointerId, x, y));
        else this.tracer.pointerSkip(e.pointerId, x, y);
        trail.counting = counting;
        if (trail.press) {
          trail.press.pressures.push(ev.pressure);
          trail.press.width = w;
          trail.press.counting = counting;
        }
      }
      this._kick();
    };
    this._end = (e, lifted) => {
      const trail = this.ink.get(e.pointerId);
      if (trail) {
        trail.ended = performance.now();
        this.fading.push(trail);
        this.ink.delete(e.pointerId);
      }
      const press = this.pressHistory.get(e.pointerId);   // the parent area's readout
      if (press) { notePencilTrace(press.pressures); this.pressHistory.delete(e.pointerId); }
      if (lifted && trail?.engaged && trail.gated) {
        // A lift has no pressure reading: the trace ends at the last sample that counted.
        this._handle(this.tracer.pointerUp(e.pointerId));
      } else if (lifted && trail?.engaged && !palm.isPalm(e.pointerId)) {
        const [x, y] = pos(e);   // the lift position counts: it can be past the last move
        this._handle(this.tracer.pointerUp(e.pointerId, x, y));
      } else {
        this.tracer.pointerCancel(e.pointerId);
      }
      this._kick();
    };
    this._drop = (id) => {
      const trail = this.ink.get(id);
      trail.ended = performance.now();
      this.fading.push(trail);
      this.ink.delete(id);
      this.tracer.pointerCancel(id);
    };
    this._up = (e) => this._end(e, true);
    this._cancel = (e) => this._end(e, false);
    c.addEventListener('pointerdown', this._down);
    c.addEventListener('pointermove', this._move);
    c.addEventListener('pointerup', this._up);
    c.addEventListener('pointercancel', this._cancel);
    c.addEventListener('lostpointercapture', this._cancel);
    // The Pencil landed (anywhere): touches still down are a resting hand. Their ink fades; they stop counting.
    this._unPalm = palm.onPalms((ids) => {
      for (const id of ids) if (this.ink.has(id)) this._drop(id);
      this._kick();
    });
    this._unWatch = whenResized(c, () => this.resize());   // the canvas itself: see resized.js
  }

  destroy() {
    const c = this.canvas;
    c.removeEventListener('pointerdown', this._down);
    c.removeEventListener('pointermove', this._move);
    c.removeEventListener('pointerup', this._up);
    c.removeEventListener('pointercancel', this._cancel);
    c.removeEventListener('lostpointercapture', this._cancel);
    this._unWatch();
    this._unPalm();
    if (this.raf) cancelAnimationFrame(this.raf);
    for (const trail of [...this.ink.values(), ...this.fading]) freeLayer(trail);
  }

  resize() {
    const c = this.canvas;
    const r = c.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(r.width * dpr);
    c.height = Math.round(r.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.dpr = dpr;
    this.w = r.width; this.h = r.height;
    const side = Math.min(r.width, r.height) * 0.78;
    this.side = side;
    this.ox = (r.width - side) / 2;
    this.oy = (r.height - side) / 2;
    // Rotation or resize: rebuild the geometry but keep his progress (and a finished glyph
    // stays finished). Fingers on the glass are ended; a finger still down picks up again.
    this._build(this.tracer ? this.tracer.snapshot() : null);
    if (this.fillStart !== null) this.fillStart = -Infinity;
  }

  _build(snap) {
    const step = 4; // screen px between samples
    this.layout = layoutGlyph(this.glyph, { ox: this.ox, oy: this.oy, side: this.side, step });
    this.strokePts = this.layout.strokePts;
    this.lineWidth = this.layout.lineWidth;
    const tolerance = this.mode === 'easy' ? 40 : 26;
    this.tracer = createTracer(this.strokePts, { tolerance, mode: this.mode, free: this.free, step }, snap);
    for (const trail of [...this.ink.values(), ...this.fading]) freeLayer(trail);
    this.ink.clear();
    this.fading = [];
    this._kick();
  }

  /** Start over: same glyph, progress cleared. */
  restart() {
    this.fillStart = null;
    this._build(null);
  }

  _handle(events) {
    for (const ev of events) {
      if (ev.type === 'complete') {
        this.fillStart = performance.now();
        this.onComplete();
      }
    }
  }

  // A Pencil line whose width varies gets its own layer. Each new segment is drawn on it once, opaque, at
  // its later point's width, and the layer is laid on the page at the ink's alpha: no darker beads where
  // segments overlap, and a long scribble costs only its new segments each frame. Freed once it has faded.
  _paintLayer(trail) {
    if (!trail.layer) {
      trail.layer = document.createElement('canvas');
      trail.layer.width = this.canvas.width;
      trail.layer.height = this.canvas.height;
      const lc = trail.layer.getContext('2d');
      lc.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      lc.strokeStyle = lc.fillStyle = this.colors.ink;
      lc.lineCap = 'round';
      trail.drawn = 0;
    }
    const lc = trail.layer.getContext('2d');
    const pts = trail.pts;
    for (let i = trail.drawn; i < pts.length; i++) {
      const [x, y, , w] = pts[i];
      const prev = pts[i - 1];
      lc.beginPath();
      if (!prev || (prev[0] === x && prev[1] === y)) {
        lc.arc(x, y, w / 2, 0, Math.PI * 2);       // a dot: the start, or a press deepening in place
        lc.fill();
      } else {
        lc.lineWidth = w;
        lc.moveTo(prev[0], prev[1]);
        lc.lineTo(x, y);
        lc.stroke();
      }
    }
    trail.drawn = pts.length;
    return trail.layer;
  }

  _kick() {
    if (!this.raf) this.raf = requestAnimationFrame(() => this._frame());
  }

  _frame() {
    this.raf = null;
    const now = performance.now();
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.w, this.h);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const polyline = (pts, lo = 0, hi = pts.length - 1) => {
      ctx.beginPath();
      ctx.moveTo(pts[lo][0], pts[lo][1]);
      for (let i = lo + 1; i <= hi; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      if (lo === hi) ctx.lineTo(pts[lo][0] + 0.01, pts[lo][1]);
      ctx.stroke();
    };

    const L = this.layout;
    const hanzi = L.kind === 'hanzi';
    // Paint a whole glyph in one colour (the finished state, and its cross-fade).
    const paintAll = (color) => {
      if (hanzi) L.fillOutlines(ctx, color);
      else {
        ctx.strokeStyle = color;
        ctx.lineWidth = this.lineWidth * 0.62;
        for (const pts of this.strokePts) polyline(pts);
      }
    };

    // 1. faint guide
    if (hanzi) L.fillOutlines(ctx, this.colors.guide);
    else {
      ctx.strokeStyle = this.colors.guide;
      ctx.lineWidth = this.lineWidth;
      for (const pts of this.strokePts) polyline(pts);
    }

    // 2. progress (blue), or the finished glyph filling in (sage)
    let animating = false;
    if (this.fillStart !== null) {
      const t = Math.min(1, (now - this.fillStart) / FILL_MS);
      paintAll(this.colors.trace);
      ctx.globalAlpha = t;
      paintAll(this.colors.done);
      ctx.globalAlpha = 1;
      animating = t < 1;
    } else {
      ctx.strokeStyle = this.colors.trace;
      this.tracer.coverage().forEach((cov, i) => {
        if (hanzi && cov.done) { L.fillOutlines(ctx, this.colors.trace, [i]); return; }
        if (!cov.ranges.length) return;
        if (hanzi) {
          // Inside the brush shape of this stroke, so it reads as the stroke filling in.
          L.clipTo(ctx, i);
          ctx.lineWidth = this.lineWidth * 2.2;
          for (const [lo, hi] of cov.ranges) polyline(this.strokePts[i], lo, hi);
          ctx.restore();
        } else {
          ctx.lineWidth = this.lineWidth * 0.62;
          for (const [lo, hi] of cov.ranges) polyline(this.strokePts[i], lo, hi);
        }
      });
      // 3. where to start / continue
      ctx.fillStyle = this.colors.dot;
      for (const [x, y] of this.tracer.startPoints()) {
        ctx.beginPath();
        ctx.arc(x, y, this.lineWidth * 0.42, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 4. his ink: always appears, then fades. Its width can follow the Pencil's pressure (ink.js).
    ctx.strokeStyle = this.colors.ink;
    const drawTrail = (trail, alpha) => {
      if (trail.pts.length === 0 || alpha <= 0) return;
      if (!trail.varies) {
        ctx.lineWidth = trail.pts[0][3];
        ctx.globalAlpha = alpha * 0.55;
        polyline(trail.pts);
        return;
      }
      const layer = this._paintLayer(trail);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = alpha * 0.55;
      ctx.drawImage(layer, 0, 0);
      ctx.restore();
    };
    for (const trail of this.ink.values()) drawTrail(trail, 1);
    this.fading = this.fading.filter((trail) => now - trail.ended < INK_FADE_MS || freeLayer(trail));
    for (const trail of this.fading) drawTrail(trail, 1 - (now - trail.ended) / INK_FADE_MS);
    ctx.globalAlpha = 1;

    if (animating || this.fading.length) this._kick();
  }
}

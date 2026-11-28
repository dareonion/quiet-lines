import { seeded } from '../random.js';
import { inside, distance } from './cut.js';

export const MIN_BODY = 88;
export const GAP = 16;
export const MARGIN = 16;

export function snapDistance(piece, scale) {
  return Math.max(56, Math.min(piece.home.w, piece.home.h) * scale / 2);
}

const fit = (span, size) => Math.floor((span + GAP) / (size + GAP));

/** Try opposing trays along one axis. An odd extra column can go on one side of the board. */
function trays(w, h, bw, bh, sw, sh, count) {
  const rows = Math.min(count, fit(h, sh));
  const available = Math.floor((w - bw) / (sw + GAP));
  if (bh > h || rows < 1 || available < 2 || available * rows < count) return null;
  const cols = Math.max(2, Math.ceil(count / rows));
  const left = Math.floor(cols / 2), right = cols - left;
  const x = (w - bw + (left - right) * (sw + GAP)) / 2;
  const slots = [];
  const usedRows = Math.ceil(count / cols);
  const top = (h - usedRows * (sh + GAP) + GAP) / 2;
  for (let col = 0; col < cols; col++) {
    const sx = col < left ? col * (sw + GAP) : w - (cols - col) * (sw + GAP) + GAP;
    for (let row = 0; row < usedRows; row++) slots.push({ x: sx, y: top + row * (sh + GAP) });
  }
  return { x, y: (h - bh) / 2, slots };
}

/** Each corner of a ring can belong to its row or its column. Try both uses of all four. */
function ring(w, h, bw, bh, sw, sh, count) {
  const dx = sw + GAP, dy = sh + GAP;
  if (w < bw + 2 * dx || h < bh + 2 * dy) return null;
  for (let mask = 0; mask < 16; mask++) {
    const [tl, tr, br, bl] = [1, 2, 4, 8].map((bit) => Number(!!(mask & bit)));
    const strips = [
      { x: tl * dx, y: 0, span: w - (tl + tr) * dx, horizontal: true },
      { x: bl * dx, y: h - sh, span: w - (bl + br) * dx, horizontal: true },
      { x: 0, y: (1 - tl) * dy, span: h - (2 - tl - bl) * dy, horizontal: false },
      { x: w - sw, y: (1 - tr) * dy, span: h - (2 - tr - br) * dy, horizontal: false },
    ];
    if (strips.some((s) => s.span < (s.horizontal ? sw : sh))) continue;
    const slots = [];
    for (const { x, y, span, horizontal } of strips) {
      const pitch = horizontal ? dx : dy;
      const n = Math.min(count, fit(span, horizontal ? sw : sh));
      const start = (span - n * pitch + GAP) / 2;
      for (let i = 0; i < n; i++) {
        const pos = start + i * pitch;
        slots.push({ x: horizontal ? x + pos : x, y: horizontal ? y : y + pos });
      }
    }
    if (slots.length >= count) {
      return { x: (w - bw) / 2, y: (h - bh) / 2, slots };
    }
  }
  return null;
}

export function layout(stage, puzzle) {
  const w = stage.w - 2 * MARGIN, h = stage.h - 2 * MARGIN;
  const { cols, rows, aspect } = puzzle, count = cols * rows;
  const pad = 0.22 * Math.min(aspect / cols, 1 / rows);
  function at(scale) {
    const bw = aspect * scale, bh = scale;
    const sw = (aspect / cols + 2 * pad) * scale, sh = (1 / rows + 2 * pad) * scale;
    let result = trays(w, h, bw, bh, sw, sh, count);
    if (!result) {
      const across = trays(h, w, bh, bw, sh, sw, count);
      if (across) result = { x: across.y, y: across.x, slots: across.slots.map(({ x, y }) => ({ x: y, y: x })) };
    }
    result ??= ring(w, h, bw, bh, sw, sh, count);
    if (!result) return null;
    return {
      stage: { w: stage.w, h: stage.h },
      scale, board: { x: MARGIN + result.x, y: MARGIN + result.y, w: bw, h: bh },
      slot: { w: sw, h: sh }, slots: result.slots.map(({ x, y }) => ({ x: MARGIN + x, y: MARGIN + y })),
    };
  }

  // Shrinking preserves a fit. Search below the touch target too, for small windows.
  let low = 0, high = Math.min(w / aspect, h);
  for (let i = 0; i < 48; i++) {
    const mid = (low + high) / 2;
    if (at(mid)) low = mid;
    else high = mid;
  }
  return at(low);
}

export function homeOf({ puzzle, lay }, index) {
  const { x, y, w, h } = puzzle.pieces[index].home;
  return { x: lay.board.x + x * lay.scale, y: lay.board.y + y * lay.scale,
    w: w * lay.scale, h: h * lay.scale };
}

function inSlot(state, index, slot) {
  const { w, h } = homeOf(state, index);
  return { x: slot.x + (state.lay.slot.w - w) / 2, y: slot.y + (state.lay.slot.h - h) / 2 };
}

/** `avoid`: the previous visit's starting arrangement (`state.start`), so a new visit looks new. */
export function createPuzzle(puzzle, lay, seed, avoid = null) {
  const state = { puzzle, lay, pieces: puzzle.pieces.map(({ id }) => ({ id })), held: new Map(), start: avoid };
  restart(state, seed);
  return state;
}

/**
 * Everything back in the slots. A seed that happens to give the starting arrangement just used (which
 * piece is in which slot, so a rotation in between doesn't hide a repeat) tries again.
 */
export function restart(state, seed) {
  const before = state.start;
  for (let attempt = 0; attempt < 20; attempt++) {
    const now = arrange(state, attempt ? `${seed}#${attempt}` : seed);
    if (now !== before) { state.start = now; return; }
  }
}

function arrange(state, seed) {
  state.held.clear();
  const rand = seeded(seed), slots = state.lay.slots.slice();
  for (let i = slots.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [slots[i], slots[j]] = [slots[j], slots[i]];
  }
  // Only a small window can put a slot within snapping distance. If a piece has
  // no safe free slot, try moving an earlier piece to make room for it.
  const safe = state.pieces.map((_, i) => {
    const home = homeOf(state, i), snap = snapDistance(state.puzzle.pieces[i], state.lay.scale);
    return slots.filter((slot) => {
      const dx = slot.x + state.lay.slot.w / 2 - (home.x + home.w / 2);
      const dy = slot.y + state.lay.slot.h / 2 - (home.y + home.h / 2);
      return Math.hypot(dx, dy) > snap;
    });
  });
  const owner = new Map(), sparePieces = [];
  function assign(i, tried) {
    const free = safe[i].find((s) => !owner.has(s));
    if (free) {
      owner.set(free, i);
      return true;
    }
    for (const slot of safe[i]) {
      if (tried.has(slot)) continue;
      tried.add(slot);
      if (assign(owner.get(slot), tried)) {
        owner.set(slot, i);
        return true;
      }
    }
    return false;
  }
  for (const i of state.pieces.keys()) {
    if (!assign(i, new Set())) sparePieces.push(i);
  }
  // Below the minimum target size even the best assignment may have unavoidable near homes.
  const spareSlots = slots.filter((s) => !owner.has(s));
  sparePieces.forEach((i, j) => owner.set(spareSlots[j], i));
  const where = [];
  for (const [slot, i] of owner) {
    Object.assign(state.pieces[i], inSlot(state, i, slot), { placed: false, z: i });
    where[i] = state.lay.slots.indexOf(slot);
  }
  return where.join(' ');
}

export function pickAt(state, x, y, pointerId) {
  if (state.held.has(pointerId)) return -1;
  const busy = new Set(Array.from(state.held.values(), (hold) => hold.index));
  const scale = state.lay.scale;
  let index = -1;
  for (const [i, p] of state.pieces.entries()) {
    if (p.placed || busy.has(i) || (index >= 0 && p.z <= state.pieces[index].z)) continue;
    const { home, poly } = state.puzzle.pieces[i];
    const px = home.x + (x - p.x) / scale, py = home.y + (y - p.y) / scale;
    if (inside(poly, px, py) || distance(poly, px, py) <= 16 / scale) index = i;
  }
  if (index >= 0) {
    const p = state.pieces[index];
    state.held.set(pointerId, { index, x: p.x, y: p.y, dx: x - p.x, dy: y - p.y });
    p.z = Math.max(...state.pieces.map((piece) => piece.z)) + 1;
  }
  return index;
}

export function moveTo(state, pointerId, x, y) {
  const hold = state.held.get(pointerId);
  if (hold) Object.assign(state.pieces[hold.index], { x: x - hold.dx, y: y - hold.dy });
}

/** Keep the whole piece, knobs included, inside the stage: a piece is never lost off the play area. */
function clamp(state, index) {
  const p = state.pieces[index], { home, bbox } = state.puzzle.pieces[index], { stage, scale } = state.lay;
  const left = (bbox.x - home.x) * scale, top = (bbox.y - home.y) * scale;
  p.x = Math.max(-left, Math.min(p.x, stage.w - left - bbox.w * scale));
  p.y = Math.max(-top, Math.min(p.y, stage.h - top - bbox.h * scale));
}

export function drop(state, pointerId) {
  const hold = state.held.get(pointerId);
  if (!hold) return null;
  const { index } = hold, p = state.pieces[index], home = homeOf(state, index);
  clamp(state, index);
  // Body and home have equal dimensions, so their centres differ by this same offset.
  p.placed = Math.hypot(p.x - home.x, p.y - home.y) <= snapDistance(state.puzzle.pieces[index], state.lay.scale);
  if (p.placed) Object.assign(p, { x: home.x, y: home.y });
  state.held.delete(pointerId);
  return { index, placed: p.placed };
}

/** A cancelled touch: the piece stays where it is (kept on the stage), without snapping. */
export function cancel(state, pointerId) {
  const hold = state.held.get(pointerId);
  if (hold) clamp(state, hold.index);
  state.held.delete(pointerId);
}

export function putBack(state, pointerId) {
  const hold = state.held.get(pointerId);
  if (hold) Object.assign(state.pieces[hold.index], { x: hold.x, y: hold.y });
  state.held.delete(pointerId);
}

/** Preserve relative positions on rotation. Each loose piece takes the nearest remaining slot. */
export function relayout(state, lay) {
  const old = state.lay, before = old.stage, after = lay.stage;
  const slots = lay.slots.slice();
  state.held.clear();
  state.lay = lay;
  for (const [i, p] of state.pieces.entries()) {
    if (p.placed) {
      const { x, y } = homeOf(state, i);
      Object.assign(p, { x, y });
      continue;
    }
    const body = state.puzzle.pieces[i].home;
    const targetX = (p.x + body.w * old.scale / 2) / before.w * after.w;
    const targetY = (p.y + body.h * old.scale / 2) / before.h * after.h;
    const dist = (s) => Math.hypot(s.x + lay.slot.w / 2 - targetX, s.y + lay.slot.h / 2 - targetY);
    const best = slots.reduce((a, b) => dist(a) <= dist(b) ? a : b);
    Object.assign(p, inSlot(state, i, best));
    slots.splice(slots.indexOf(best), 1);
  }
}

export function isDone(state) {
  return state.pieces.every((piece) => piece.placed);
}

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
export function createPuzzle(puzzle, lay, seed, avoid = null, { free = false } = {}) {
  const state = { puzzle, lay, free, pieces: puzzle.pieces.map(({ id }) => ({ id })), held: new Map(), start: avoid };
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
    Object.assign(state.pieces[i], inSlot(state, i, slot), { placed: false, z: i, group: i });
    where[i] = state.lay.slots.indexOf(slot);
  }
  return where.join(' ');
}

/** Member indices in piece order. Each group is named by the index of one of its members. */
export function groupOf(state, index) {
  const group = state.pieces[index].group;
  return state.pieces.flatMap((p, i) => p.group === group ? [i] : []);
}

function heldGroups(state) {
  return new Set(Array.from(state.held.values(), ({ index }) => state.pieces[index].group));
}

export function pickAt(state, x, y, pointerId) {
  if (state.held.has(pointerId)) return -1;
  const busy = heldGroups(state);
  const scale = state.lay.scale;
  let index = -1;
  for (const [i, p] of state.pieces.entries()) {
    if (p.placed || busy.has(p.group) || (index >= 0 && p.z <= state.pieces[index].z)) continue;
    const { home, poly } = state.puzzle.pieces[i];
    const px = home.x + (x - p.x) / scale, py = home.y + (y - p.y) / scale;
    if (inside(poly, px, py) || distance(poly, px, py) <= 16 / scale) index = i;
  }
  if (index >= 0) {
    const p = state.pieces[index];
    const members = groupOf(state, index).sort((a, b) => state.pieces[a].z - state.pieces[b].z);
    const origins = members.map((i) => ({ i, x: state.pieces[i].x, y: state.pieces[i].y, z: state.pieces[i].z }));
    state.held.set(pointerId, { index, origins, dx: x - p.x, dy: y - p.y });
    let z = Math.max(...state.pieces.map((piece) => piece.z));
    for (const i of members) state.pieces[i].z = ++z;
  }
  return index;
}

// The group's outline in board units, including knobs. Joined pieces keep their home offsets.
function bounds(state, members) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const i of members) {
    const { x, y, w, h } = state.puzzle.pieces[i].bbox;
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + w);
    bottom = Math.max(bottom, y + h);
  }
  return { left, top, right, bottom };
}

// Place members relative to the top-left of a reference piece's body at (x, y).
function positionGroup(state, members, reference, x, y) {
  const base = state.puzzle.pieces[reference].home;
  for (const i of members) {
    const home = state.puzzle.pieces[i].home;
    state.pieces[i].x = x + (home.x - base.x) * state.lay.scale;
    state.pieces[i].y = y + (home.y - base.y) * state.lay.scale;
  }
}

function clamp(state, index, { x, y } = state.pieces[index]) {
  const members = groupOf(state, index), { scale, stage } = state.lay;
  const { left, top, right, bottom } = bounds(state, members), home = state.puzzle.pieces[index].home;
  x = Math.max((home.x - left) * scale, Math.min(x, stage.w - (right - home.x) * scale));
  y = Math.max((home.y - top) * scale, Math.min(y, stage.h - (bottom - home.y) * scale));
  if (x !== state.pieces[index].x || y !== state.pieces[index].y) positionGroup(state, members, index, x, y);
}

/** Stop the whole group at the edge and follow again when the finger comes back. */
export function moveTo(state, pointerId, x, y) {
  const hold = state.held.get(pointerId);
  if (!hold) return;
  clamp(state, hold.index, { x: x - hold.dx, y: y - hold.dy });
}

function closestNeighbour(state, index, busy) {
  const { scale } = state.lay;
  let best = null;
  for (const i of groupOf(state, index)) {
    const p = state.pieces[i], a = state.puzzle.pieces[i];
    const reach = snapDistance(a, scale);
    for (const [j, q] of state.pieces.entries()) {
      if (p.group === q.group || busy.has(q.group)) continue;
      const b = state.puzzle.pieces[j];
      if (Math.abs(a.row - b.row) + Math.abs(a.col - b.col) !== 1) continue;
      const dx = q.x - (p.x + (b.home.x - a.home.x) * scale);
      const dy = q.y - (p.y + (b.home.y - a.home.y) * scale);
      const gap = Math.hypot(dx, dy);
      if (gap <= reach && (!best || gap < best.gap)) best = { member: i, neighbour: j, gap };
    }
  }
  return best;
}

function joinTo(state, index, anchor) {
  const moving = groupOf(state, index), { x, y, group } = state.pieces[anchor];
  positionGroup(state, moving, anchor, x, y);
  for (const i of moving) state.pieces[i].group = group;
}

function dropFree(state, index) {
  const before = state.pieces.map(({ x, y }) => ({ x, y }));
  clamp(state, index);
  const busy = heldGroups(state);
  const first = closestNeighbour(state, index, busy);
  if (first) {
    // The dropped group goes to its first neighbour. From then on it stays still and others join it.
    joinTo(state, first.member, first.neighbour);
    let next;
    while ((next = closestNeighbour(state, index, busy))) joinTo(state, next.neighbour, next.member);
    clamp(state, index);
    // One layer for the whole joined group, on top (in its old order), so nothing sits between members.
    const members = groupOf(state, index).sort((a, b) => state.pieces[a].z - state.pieces[b].z);
    let z = Math.max(...state.pieces.map((piece) => piece.z));
    for (const i of members) state.pieces[i].z = ++z;
  }
  const moved = state.pieces.flatMap(({ x, y }, i) => x !== before[i].x || y !== before[i].y ? [i] : []);
  return { index, placed: false, joined: !!first, moved };
}

export function drop(state, pointerId) {
  const hold = state.held.get(pointerId);
  if (!hold) return null;
  state.held.delete(pointerId);
  const { index } = hold;
  if (state.free) return dropFree(state, index);
  const p = state.pieces[index], home = homeOf(state, index);
  clamp(state, index);
  // Body and home have equal dimensions, so their centres differ by this same offset.
  p.placed = Math.hypot(p.x - home.x, p.y - home.y) <= snapDistance(state.puzzle.pieces[index], state.lay.scale);
  if (p.placed) Object.assign(p, { x: home.x, y: home.y });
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
  if (hold) {
    for (const { i, x, y, z } of hold.origins) Object.assign(state.pieces[i], { x, y, z });   // and its old layer
  }
  state.held.delete(pointerId);
}

/** Preserve group centres proportionally on rotation. Frame mode uses the nearest remaining slots. */
export function relayout(state, lay) {
  const old = state.lay, before = old.stage, after = lay.stage;
  state.held.clear();
  state.lay = lay;
  if (state.free) {
    for (const [i, p] of state.pieces.entries()) {
      if (p.group !== i) continue;
      const members = groupOf(state, i), { left, top, right, bottom } = bounds(state, members);
      const home = state.puzzle.pieces[i].home;
      const cx = (left + right) / 2 - home.x, cy = (top + bottom) / 2 - home.y;
      const x = (p.x + cx * old.scale) / before.w * after.w - cx * lay.scale;
      const y = (p.y + cy * old.scale) / before.h * after.h - cy * lay.scale;
      positionGroup(state, members, i, x, y);
      clamp(state, i);
    }
    return;
  }
  const slots = lay.slots.slice();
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
  if (state.free) return state.pieces.every((p) => p.group === state.pieces[0].group);
  return state.pieces.every((piece) => piece.placed);
}

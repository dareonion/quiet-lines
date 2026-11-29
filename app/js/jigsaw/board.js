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
  let slotCount = Math.min(count, 12);
  function at(scale) {
    const bw = aspect * scale, bh = scale;
    const sw = (aspect / cols + 2 * pad) * scale, sh = (1 / rows + 2 * pad) * scale;
    let result = trays(w, h, bw, bh, sw, sh, slotCount);
    if (!result) {
      const across = trays(h, w, bh, bw, sh, sw, slotCount);
      if (across) result = { x: across.y, y: across.x, slots: across.slots.map(({ x, y }) => ({ x: y, y: x })) };
    }
    result ??= ring(w, h, bw, bh, sw, sh, slotCount);
    if (!result) return null;
    const slots = count > 12 ? result.slots.slice(0, slotCount) : result.slots;
    return {
      stage: { w: stage.w, h: stage.h },
      scale, board: { x: MARGIN + result.x, y: MARGIN + result.y, w: bw, h: bh },
      slot: { w: sw, h: sh }, slots: slots.map(({ x, y }) => ({ x: MARGIN + x, y: MARGIN + y })),
    };
  }

  // Shrinking preserves a fit. Search below the touch target too, for small windows.
  let low = 0, high = Math.min(w / aspect, h);
  if (count > 12) {
    const minimum = MIN_BODY / Math.min(aspect / cols, 1 / rows);
    while (slotCount > 6 && !at(minimum)) slotCount--;
    if (at(minimum)) low = minimum;
  }
  for (let i = 0; i < 48; i++) {
    const mid = (low + high) / 2;
    if (at(mid)) low = mid;
    else high = mid;
  }
  return at(low);
}

/**
 * The grid for a puzzle of about n pieces on this iPad, held both ways up (`stages`: the play area now
 * and after a rotation). Above 12 pieces a fixed rule can't promise both the count and 88-pt pieces,
 * so this measures: the exact count's grids first, squarest pieces first, then counts one and two
 * away, taking the first whose pieces reach MIN_BODY on every stage. If none does (a small window),
 * the squarest exact grid.
 */
export function chooseGrid(n, aspect, stages) {
  const grids = [];
  for (let cols = 2; cols <= 6; cols++) {
    for (let rows = 2; rows <= 6; rows++) {
      const off = Math.abs(cols * rows - n);
      if (off <= 2) grids.push({ cols, rows, off, skew: Math.abs(Math.log(aspect * rows / cols)) });
    }
  }
  // Ties (a square photo's 4×6 and 6×4): landscape grids for a landscape or square photo.
  const skew = (a, b) => (Math.abs(a.skew - b.skew) > 1e-9 ? a.skew - b.skew : 0);
  grids.sort((a, b) => a.off - b.off || skew(a, b) || (aspect >= 1 ? b.cols - a.cols : a.cols - b.cols));
  const fits = ({ cols, rows }) => stages.every((stage) => {
    const lay = layout(stage, { cols, rows, aspect });
    return lay && Math.min(aspect / cols, 1 / rows) * lay.scale >= MIN_BODY - 1e-9;
  });
  const { cols, rows } = grids.find(fits) ?? grids[0];
  return { cols, rows };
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
  const state = { puzzle, lay, free, pieces: puzzle.pieces.map(({ id }) => ({ id, waiting: false })), held: new Map(), start: avoid };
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
  if (state.pieces.length > 12) {
    for (const [i, p] of state.pieces.entries()) {
      Object.assign(p, { x: 0, y: 0, z: -1, placed: false, waiting: true, group: i });
    }
    state.dealOrder = connectedOrder(state.puzzle, rand);
    const slotOf = new Map();
    while (slots.length) {
      const i = state.dealOrder.shift();
      const slot = dealOne(state, i, slots);
      slotOf.set(i, slot);
      slots.splice(slots.indexOf(slot), 1);
    }
    clearReach(state, slotOf);
    const where = Array(state.pieces.length).fill('-');
    for (const [i, slot] of slotOf) where[i] = state.lay.slots.indexOf(slot);
    return where.join(' ');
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

function neighbours(a, b) {
  return Math.abs(a.row - b.row) + Math.abs(a.col - b.col) === 1;
}

// Every prefix of this order is connected, regardless of how play groups or places its members.
function connectedOrder({ pieces }, rand) {
  const remaining = new Set(pieces.keys());
  const frontier = new Set([Math.floor(rand() * pieces.length)]);
  const order = [];
  while (frontier.size) {
    const i = [...frontier][Math.floor(rand() * frontier.size)];
    order.push(i);
    frontier.delete(i);
    remaining.delete(i);
    for (const j of remaining) {
      if (neighbours(pieces[i], pieces[j])) frontier.add(j);
    }
  }
  return order;
}

// Exact covered area: overlapping pieces can cover the same part of a slot.
function coveredArea(rects) {
  if (!rects.length) return 0;
  const xs = [...new Set(rects.flatMap((r) => [r.left, r.right]))].sort((a, b) => a - b);
  rects.sort((a, b) => a.top - b.top);
  let area = 0;
  for (let k = 1; k < xs.length; k++) {
    let bottom = -Infinity;
    for (const r of rects) {
      if (r.left >= xs[k] || r.right <= xs[k - 1]) continue;
      area += (xs[k] - xs[k - 1]) * Math.max(0, r.bottom - Math.max(bottom, r.top));
      bottom = Math.max(bottom, r.bottom);
    }
  }
  return area;
}

function dealOne(state, index, slots) {
  const { scale, slot: size } = state.lay, piece = state.puzzle.pieces[index];
  const reach = snapDistance(piece, scale);
  const targets = state.free ? [] : [homeOf(state, index)];
  const boxes = [];
  for (const [j, p] of state.pieces.entries()) {
    if (p.waiting) continue;
    const other = state.puzzle.pieces[j], { home, bbox } = other;
    const left = p.x + (bbox.x - home.x) * scale, top = p.y + (bbox.y - home.y) * scale;
    boxes.push({ left, top, right: left + bbox.w * scale, bottom: top + bbox.h * scale });
    if (state.free && neighbours(piece, other)) {
      targets.push({ x: p.x + (piece.home.x - home.x) * scale, y: p.y + (piece.home.y - home.y) * scale });
    }
  }
  let best;
  for (const slot of slots) {
    const position = inSlot(state, index, slot);
    const room = Math.min(...targets.map((t) => Math.hypot(position.x - t.x, position.y - t.y)));
    const safe = room > reach;
    const overlaps = boxes.map((b) => ({
      left: Math.max(slot.x, b.left), right: Math.min(slot.x + size.w, b.right),
      top: Math.max(slot.y, b.top), bottom: Math.min(slot.y + size.h, b.bottom),
    })).filter((r) => r.left < r.right && r.top < r.bottom);
    if (safe && !overlaps.length) {
      best = { slot, position };
      break;
    }
    // Keep snapping clearance when possible. Among equally safe slots, take the least
    // covered, breaking ties by distance from the nearest snap or join.
    const area = coveredArea(overlaps);
    if (!best || safe > best.safe || (safe === best.safe &&
        (area < best.area || (area === best.area && room > best.room)))) {
      best = { slot, position, safe, area, room };
    }
  }
  const z = Math.max(...state.pieces.map((p) => p.z)) + 1;
  Object.assign(state.pieces[index], best.position, { waiting: false, z });
  return best.slot;
}

// Separate things out and loose: frame mode, unplaced pieces; free mode, groups (a lone piece is one).
function looseCount(state) {
  return new Set(state.pieces.filter((p) => !p.waiting && !p.placed).map((p) => p.group)).size;
}

// Whether piece i, where it is, starts out of reach: of its home (frame mode), or of where it would sit
// beside each neighbour that is out (free mode). A pick-up and release then never snaps or joins.
function clear(state, i) {
  const { scale } = state.lay, piece = state.puzzle.pieces[i], p = state.pieces[i];
  const reach = snapDistance(piece, scale);
  if (!state.free) {
    const home = homeOf(state, i);
    return Math.hypot(p.x - home.x, p.y - home.y) > reach;
  }
  for (const [j, q] of state.pieces.entries()) {
    if (q.waiting || j === i || !neighbours(piece, state.puzzle.pieces[j])) continue;
    const other = state.puzzle.pieces[j];
    const x = q.x + (piece.home.x - other.home.x) * scale, y = q.y + (piece.home.y - other.home.y) * scale;
    if (Math.hypot(p.x - x, p.y - y) <= reach) return false;
  }
  return true;
}

// The opening deal places pieces one at a time, so an early choice can leave a later piece in reach
// with no safe slot left. Swap slots between two dealt pieces where that clears both.
function clearReach(state, slotOf) {
  const dealt = [...slotOf.keys()];
  const stuck = () => dealt.filter((k) => !clear(state, k)).length;
  const put = (i, slot) => Object.assign(state.pieces[i], inSlot(state, i, slot));
  for (const i of dealt) {
    if (clear(state, i)) continue;
    const before = stuck();
    for (const j of dealt) {
      if (j === i) continue;
      const a = slotOf.get(i), b = slotOf.get(j);
      put(i, b);
      put(j, a);
      if (clear(state, i) && stuck() < before) {
        slotOf.set(i, b);
        slotOf.set(j, a);
        break;
      }
      put(i, a);
      put(j, b);
    }
  }
}

// After a drop that placed a piece or joined groups: deal one piece for each thing the drop took out
// of play, never more (a rotation that made room doesn't bring several at once), and keep the loose
// things to at most 11, since Start over is showing by then (12 choices in all, calm rule 5).
function refill(state, freed) {
  const cap = Math.min(state.lay.slots.length, 11);
  let loose = looseCount(state);
  const dealt = [];
  while (state.dealOrder.length && dealt.length < freed && loose < cap) {
    const i = state.dealOrder.shift();
    dealOne(state, i, state.lay.slots);
    dealt.push(i);
    loose++;
  }
  return dealt;
}

/** Member indices in piece order. Each group is named by the index of one of its members. */
export function groupOf(state, index) {
  if (state.pieces[index].waiting) return [];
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
    if (p.waiting || p.placed || busy.has(p.group) || (index >= 0 && p.z <= state.pieces[index].z)) continue;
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
      if (q.waiting || p.group === q.group || busy.has(q.group)) continue;
      const b = state.puzzle.pieces[j];
      if (!neighbours(a, b)) continue;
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

function dropFrame(state, index) {
  const p = state.pieces[index], home = homeOf(state, index);
  clamp(state, index);
  // Body and home have equal dimensions, so their centres differ by this same offset.
  p.placed = Math.hypot(p.x - home.x, p.y - home.y) <= snapDistance(state.puzzle.pieces[index], state.lay.scale);
  if (p.placed) Object.assign(p, { x: home.x, y: home.y });
  return { index, placed: p.placed };
}

export function drop(state, pointerId) {
  const hold = state.held.get(pointerId);
  if (!hold) return null;
  state.held.delete(pointerId);
  const before = state.dealOrder ? looseCount(state) : 0;
  const result = state.free ? dropFree(state, hold.index) : dropFrame(state, hold.index);
  if (state.dealOrder) {
    result.dealt = result.placed || result.joined ? refill(state, before - looseCount(state)) : [];
  }
  else {
    // Small puzzles have callers that compare the complete, enumerable result.
    Object.defineProperty(result, 'dealt', { value: [] });
  }
  return result;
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

/** Preserve group centres proportionally on rotation. Small frame puzzles use the nearest remaining slots. */
export function relayout(state, lay) {
  const old = state.lay, before = old.stage, after = lay.stage;
  state.held.clear();
  state.lay = lay;
  if (state.free) {
    for (const [i, p] of state.pieces.entries()) {
      if (p.waiting || p.group !== i) continue;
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
    if (p.waiting) continue;
    if (p.placed) {
      const { x, y } = homeOf(state, i);
      Object.assign(p, { x, y });
      continue;
    }
    const body = state.puzzle.pieces[i].home;
    const targetX = (p.x + body.w * old.scale / 2) / before.w * after.w;
    const targetY = (p.y + body.h * old.scale / 2) / before.h * after.h;
    if (state.dealOrder) {
      clamp(state, i, { x: targetX - body.w * lay.scale / 2, y: targetY - body.h * lay.scale / 2 });
      continue;
    }
    const dist = (s) => Math.hypot(s.x + lay.slot.w / 2 - targetX, s.y + lay.slot.h / 2 - targetY);
    const best = slots.reduce((a, b) => dist(a) <= dist(b) ? a : b);
    Object.assign(p, inSlot(state, i, best));
    slots.splice(slots.indexOf(best), 1);
  }
}

export function isDone(state) {
  if (state.pieces.some((p) => p.waiting)) return false;
  if (state.free) return state.pieces.every((p) => p.group === state.pieces[0].group);
  return state.pieces.every((piece) => piece.placed);
}

import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grid, cut, inside } from './cut.js';
import { MIN_BODY, GAP, MARGIN, snapDistance, layout, chooseGrid, createPuzzle, pickAt, moveTo,
  drop, cancel, putBack, relayout, restart, isDone, homeOf, groupOf, turnPiece, outlineBox } from './board.js';

const eps = 1e-8;
const near = (a, b) => assert.ok(Math.abs(a - b) < eps, `${a} should equal ${b}`);
const separated = (a, b, gap) => a.x + a.w + gap <= b.x + eps || b.x + b.w + gap <= a.x + eps
  || a.y + a.h + gap <= b.y + eps || b.y + b.h + gap <= a.y + eps;

function puzzleOf(n, aspect) {
  return cut({ ...grid(n, aspect), aspect, seed: 'garden' });
}

function example() {
  const puzzle = puzzleOf(9, 1);
  return createPuzzle(puzzle, layout({ w: 820, h: 1072 }, puzzle), 'first visit');
}

function checkLayout(lay, stage, puzzle, minSize, minSlots = puzzle.pieces.length) {
  const { board, slot, slots, scale } = lay;
  near(board.w, puzzle.aspect * scale);
  near(board.h, scale);
  const w = board.w / puzzle.cols, h = board.h / puzzle.rows;
  const side = Math.min(w, h);
  assert.ok(side >= minSize - eps);
  near(slot.w, (lay.turn ? Math.max(w, h) : w) + 2 * 0.22 * side);
  near(slot.h, (lay.turn ? Math.max(w, h) : h) + 2 * 0.22 * side);
  assert.ok(slots.length >= minSlots);

  const rects = [board, ...slots.map((p) => ({ ...p, ...slot }))];
  for (const [i, a] of rects.entries()) {
    assert.ok(a.x >= MARGIN - eps && a.y >= MARGIN - eps);
    assert.ok(a.x + a.w <= stage.w - MARGIN + eps && a.y + a.h <= stage.h - MARGIN + eps);
    for (const b of rects.slice(i + 1)) assert.ok(separated(a, b, GAP), 'room between targets');
  }
}

function checkLooseSlots(state) {
  const { lay } = state, used = new Set();
  for (const [i, p] of state.pieces.entries()) {
    if (p.placed) continue;
    const { w, h } = homeOf(state, i);
    const slot = lay.slots.find((s) => Math.abs(p.x + w / 2 - (s.x + lay.slot.w / 2)) < eps
      && Math.abs(p.y + h / 2 - (s.y + lay.slot.h / 2)) < eps);
    assert.ok(slot && !used.has(slot), 'each loose body centred in its own slot');
    used.add(slot);
    assert.ok(separated({ x: p.x, y: p.y, w, h }, lay.board, GAP));
    const { home, bbox } = state.puzzle.pieces[i];
    const x = p.x + (bbox.x - home.x) * lay.scale, y = p.y + (bbox.y - home.y) * lay.scale;
    assert.ok(x >= slot.x - eps && y >= slot.y - eps);
    assert.ok(x + bbox.w * lay.scale <= slot.x + lay.slot.w + eps);
    assert.ok(y + bbox.h * lay.scale <= slot.y + lay.slot.h + eps);
  }
}

test('the six iPad play areas fit every grid and start every piece away from its home', () => {
  assert.deepEqual([MIN_BODY, GAP, MARGIN], [88, 16, 16]);
  for (const n of [4, 6, 9, 12]) {
    for (const aspect of [3 / 4, 1, 4 / 3]) {
      const puzzle = puzzleOf(n, aspect);
      for (const [w, h] of [[820, 1180], [768, 1024], [744, 1133], [1180, 820], [1024, 768], [1133, 744]]) {
        const stage = { w, h: h - 108 }, lay = layout(stage, puzzle);
        checkLayout(lay, stage, puzzle, MIN_BODY);
        assert.ok(lay.slots.length >= n);
        const state = createPuzzle(puzzle, lay, 'first');
        assert.equal(state.pieces.length, puzzle.pieces.length);
        checkLooseSlots(state);
        for (const [i, p] of state.pieces.entries()) {
          assert.equal(p.id, puzzle.pieces[i].id);
          assert.equal(p.placed, false);
          const home = homeOf(state, i);
          near(home.x, lay.board.x + puzzle.pieces[i].col * home.w);
          near(home.y, lay.board.y + puzzle.pieces[i].row * home.h);
          const snap = snapDistance(puzzle.pieces[i], lay.scale);
          near(snap, Math.max(56, Math.min(home.w, home.h) / 2));
          assert.ok(Math.hypot(p.x - home.x, p.y - home.y) > snap);
        }
      }
    }
  }
});

test('largest fits include a ring and trays of unequal depth in either orientation', () => {
  // At 100 px per body side the ring holds 4 + 4 + 2 + 2. Each tray case needs three banks of four.
  for (const [w, h, aspect, scale] of [[752, 656, 4 / 3, 300], [812, 656, 3 / 4, 400], [656, 812, 4 / 3, 300]]) {
    const puzzle = puzzleOf(12, aspect), stage = { w, h };
    const lay = layout(stage, puzzle);
    near(lay.scale, scale);
    checkLayout(lay, stage, puzzle, MIN_BODY);
  }
  const tiny = { w: 310, h: 270 }, puzzle = puzzleOf(12, 1);
  const lay = layout(tiny, puzzle);
  checkLayout(lay, tiny, puzzle, 1);
  assert.ok(lay.board.w / puzzle.cols < MIN_BODY);
});

test('even below the minimum body size the shuffle avoids slots that would snap on pickup', () => {
  const puzzle = puzzleOf(12, 1), lay = layout({ w: 250, h: 210 }, puzzle);
  for (let seed = 0; seed < 20; seed++) {
    const state = createPuzzle(puzzle, lay, String(seed));
    checkLooseSlots(state);
    for (const [i, p] of state.pieces.entries()) {
      const { x, y } = homeOf(state, i);
      assert.ok(Math.hypot(p.x - x, p.y - y) > snapDistance(puzzle.pieces[i], lay.scale));
    }
  }
});

function grab(state, i, id) {
  const { x, y } = state.pieces[i], { w, h } = homeOf(state, i);
  assert.equal(pickAt(state, x + w / 2, y + h / 2, id), i);
}

function moveBody(state, i, id, x, y) {
  const { w, h } = homeOf(state, i);
  moveTo(state, id, x + w / 2, y + h / 2);
  near(state.pieces[i].x, x);
  near(state.pieces[i].y, y);
}

function place(state, i) {
  grab(state, i, 'finger');
  const home = homeOf(state, i);
  moveBody(state, i, 'finger', home.x, home.y);
  assert.deepEqual(drop(state, 'finger'), { index: i, placed: true });
}

test('picking respects z and independent fingers, including when their pieces overlap', () => {
  const state = example();
  const [bottom, top] = state.pieces, { w, h } = homeOf(state, 0);
  Object.assign(top, { x: bottom.x, y: bottom.y, z: 15 });
  const x = top.x + w / 2, y = top.y + h / 2;
  assert.equal(pickAt(state, x, y, 1), 1);
  assert.ok(top.z > 15);
  assert.equal(pickAt(state, x, y, 2), 0);
  assert.ok(bottom.z > top.z);
  assert.equal(pickAt(state, x, y, 3), -1);
  assert.equal(pickAt(state, x, y, 1), -1);
  moveTo(state, 1, x + 13, y + 10);
  near(top.x, bottom.x + 13);
  cancel(state, 2);
  assert.equal(pickAt(state, x, y, 2), 0);
});

test('a finger can grab a knob beyond the body and reaches 16 px outside the outline', () => {
  const puzzle = puzzleOf(4, 1), lay = layout({ w: 1400, h: 1400 }, puzzle);
  const state = createPuzzle(puzzle, lay, 'knobs');
  let found = false;
  for (const [i, { poly, home }] of puzzle.pieces.entries()) {
    const cx = home.x + home.w / 2, cy = home.y + home.h / 2;
    for (const [vx, vy] of poly) {
      const x = vx + (cx - vx) * 0.02, y = vy + (cy - vy) * 0.02;
      const outside = Math.max(home.x - x, x - home.x - home.w, home.y - y, y - home.y - home.h);
      if (outside * lay.scale <= 16 || !inside(poly, x, y)) continue;
      const p = state.pieces[i], px = p.x + (x - home.x) * lay.scale, py = p.y + (y - home.y) * lay.scale;
      assert.equal(pickAt(state, px, py, 1), i);
      moveTo(state, 1, px + 35, py + 25);
      putBack(state, 1);
      // Beyond the extremum of an isolated knob, only the 16-pt allowance reaches.
      const { bbox } = puzzle.pieces[i];
      const edges = [[bbox.x, 0, -1], [bbox.x + bbox.w, 0, 1], [bbox.y, 1, -1], [bbox.y + bbox.h, 1, 1]];
      const edge = edges.find(([v, axis, sign]) =>
        sign * (v - (axis ? home.y : home.x) - (sign > 0 ? (axis ? home.h : home.w) : 0)) * lay.scale > 16);
      const [v, axis, sign] = edge, tip = poly.find(point => Math.abs(point[axis] - v) < eps);
      const tx = p.x + (tip[0] - home.x) * lay.scale, ty = p.y + (tip[1] - home.y) * lay.scale;
      assert.equal(pickAt(state, tx + (axis ? 0 : 12 * sign), ty + (axis ? 12 * sign : 0), 1), i);
      putBack(state, 1);
      found = true;
      break;
    }
    if (found) break;
  }
  assert.ok(found, 'tested a point in the knob outside body hit slop');

  const p = state.pieces[0], x = p.x + homeOf(state, 0).w / 2, y = p.y;
  state.pieces.slice(1).forEach((other) => { other.placed = true; });
  assert.equal(pickAt(state, x, y - 40, 7), -1);
  assert.equal(pickAt(state, x, y - 10, 7), 0);
  moveTo(state, 7, x + 17, y - 13);
  near(p.y, y - 3);
  cancel(state, 7);
});

test('release snaps close to home, leaves a miss alone and keeps the whole piece on the stage', () => {
  const state = example(), p = state.pieces[0], home = homeOf(state, 0);
  const snap = snapDistance(state.puzzle.pieces[0], state.lay.scale);
  grab(state, 0, 1);
  moveBody(state, 0, 1, home.x + 0.8 * (snap + 1), home.y + 0.6 * (snap + 1));
  const miss = { ...p };
  assert.deepEqual(drop(state, 1), { index: 0, placed: false });
  assert.deepEqual(p, miss);
  assert.equal(drop(state, 1), null);
  const { bbox } = state.puzzle.pieces[0], s = state.lay.scale;
  const left = (bbox.x - state.puzzle.pieces[0].home.x) * s, top = (bbox.y - state.puzzle.pieces[0].home.y) * s;
  for (const end of [drop, cancel]) {          // a cancelled touch is kept on the stage too
    for (const [x, y] of [[-800, -900], [2000, 2000]]) {
      grab(state, 0, 1);
      moveTo(state, 1, x, y);
      const r = end(state, 1);
      if (end === drop) assert.deepEqual(r, { index: 0, placed: false });
      near(p.x, x < 0 ? -left : 820 - left - bbox.w * s);
      near(p.y, y < 0 ? -top : 1072 - top - bbox.h * s);
    }
  }
  grab(state, 0, 1);
  moveBody(state, 0, 1, home.x + snap - 1, home.y);
  assert.deepEqual(drop(state, 1), { index: 0, placed: true });
  assert.equal(p.x, home.x);
  assert.equal(p.y, home.y);
  assert.equal(pickAt(state, p.x + home.w / 2, p.y + home.h / 2, 2), -1);
});

test('a dragged piece stops whole at the stage edge and follows the finger back from there', () => {
  const state = example(), p = state.pieces[0], piece = state.puzzle.pieces[0], s = state.lay.scale;
  const left = (piece.bbox.x - piece.home.x) * s, top = (piece.bbox.y - piece.home.y) * s;
  const right = 820 - left - piece.bbox.w * s, bottom = 1072 - top - piece.bbox.h * s;
  grab(state, 0, 1);
  const { dx, dy } = state.held.get(1);
  for (const [x, y, ex, ey] of [[-500, -200, -left, -top], [5000, 400, right, 400 - dy], [300, 9000, 300 - dx, bottom]]) {
    moveTo(state, 1, x, y);                     // past an edge (up into the bar, say): held at the edge
    near(p.x, ex);
    near(p.y, ey);
  }
  moveTo(state, 1, 400, 500);                   // back inside: under the finger as it was picked up
  near(p.x, 400 - dx);
  near(p.y, 500 - dy);
});

test('cancel leaves a piece even at home, while palm rejection restores its pickup position', () => {
  const state = example(), p = state.pieces[0], home = homeOf(state, 0);
  grab(state, 0, 1);
  moveBody(state, 0, 1, home.x, home.y);
  cancel(state, 1);
  assert.equal(p.placed, false);
  assert.equal(drop(state, 1), null);
  near(p.x, home.x);
  near(p.y, home.y);
  const origin = { x: p.x, y: p.y };
  grab(state, 0, 2);
  moveTo(state, 2, -40, 20);
  putBack(state, 2);
  assert.deepEqual({ x: p.x, y: p.y }, origin);
  assert.equal(drop(state, 2), null);
  assert.equal(p.placed, false);
});

test('rotation during a drag keeps placed pieces home and assigns each loose piece a free slot', () => {
  const state = example();
  place(state, 0);
  place(state, 4);
  grab(state, 1, 1);
  grab(state, 2, 2);
  moveTo(state, 1, 200, 350);
  const lay = layout({ w: 1180, h: 712 }, state.puzzle);
  relayout(state, lay);
  assert.equal(state.lay, lay);
  assert.equal(state.held.size, 0);
  for (const [i, p] of state.pieces.entries()) {
    assert.equal(p.placed, i === 0 || i === 4);
    if (p.placed) {
      const { x, y } = homeOf(state, i);
      assert.deepEqual({ x: p.x, y: p.y }, { x, y });
    }
  }
  checkLooseSlots(state);
});

test('the last placement completes the puzzle and restart reproduces a seeded arrangement', () => {
  const state = example(), positions = () => state.pieces.map(({ x, y }) => [x, y]);
  const first = positions();
  for (const [i] of state.pieces.entries()) {
    assert.equal(isDone(state), false);
    place(state, i);
  }
  assert.ok(isDone(state));
  restart(state, 'second visit');
  assert.ok(!isDone(state));
  assert.ok(state.pieces.every((p) => !p.placed));
  checkLooseSlots(state);
  assert.notDeepEqual(positions(), first);
  grab(state, 1, 7);
  restart(state, 'first visit');
  assert.equal(state.held.size, 0);
  assert.deepEqual(positions(), first);
});

test('start over never repeats the arrangement just used', () => {
  // A small puzzle has few slots, so two seeds can shuffle alike (square photo, 4 pieces, 1024 x 660).
  const puzzle = cut({ ...grid(4, 1), aspect: 1, seed: '0000000022:2x2' });
  const lay = layout({ w: 1024, h: 660 }, puzzle);
  const where = (s) => s.pieces.map((p) => `${p.x},${p.y}`).join(' ');
  for (let v = 0; v < 30; v++) {
    const state = createPuzzle(puzzle, lay, `0000000022:2x2:${v}`);
    const first = where(state);
    restart(state, `0000000022:2x2:${v + 1}`);
    assert.notEqual(where(state), first, `visit ${v}`);
    // A rotation in between (a slightly different stage) doesn't hide a repeat either.
    const turned = createPuzzle(puzzle, lay, `0000000022:2x2:${v}`);
    const slotsAtFirst = turned.start;
    relayout(turned, layout({ w: 1024, h: 659 }, puzzle));
    restart(turned, `0000000022:2x2:${v + 1}`);
    assert.notEqual(turned.start, slotsAtFirst, `visit ${v} after a rotation`);
    // Nor does leaving and coming back: a new visit avoids the last one's start.
    const left = createPuzzle(puzzle, lay, `0000000022:2x2:${v}`);
    const back = createPuzzle(puzzle, lay, `0000000022:2x2:${v + 1}`, left.start);
    assert.notEqual(back.start, left.start, `visit ${v + 1} after leaving`);
  }
});

// A 2-by-2 with room between all four pieces. Equal offsets from home fit together anywhere.
function freeExample() {
  const puzzle = puzzleOf(4, 1), lay = layout({ w: 1000, h: 800 }, puzzle);
  const state = createPuzzle(puzzle, lay, 'first', null, { free: true });
  for (const [i, { row, col }] of puzzle.pieces.entries()) {
    setOffset(state, i, col ? 160 : -160, row ? 145 : -145);
  }
  return state;
}

function setOffset(state, i, dx, dy) {
  const home = homeOf(state, i);
  Object.assign(state.pieces[i], { x: home.x + dx, y: home.y + dy });
}

function dragOffset(state, i, dx, dy) {
  grab(state, i, 1);
  const home = homeOf(state, i);
  moveBody(state, i, 1, home.x + dx, home.y + dy);
}

function quarter(x, y, turn) {
  return [[x, y], [-y, x], [-x, -y], [y, -x]][turn];
}

// Top-left model position on a complete photo centred in the stage.
function rotatedHome(state, i, turn) {
  const { board, stage } = state.lay, a = homeOf(state, i);
  const [x, y] = quarter(a.x + a.w / 2 - board.x - board.w / 2, a.y + a.h / 2 - board.y - board.h / 2, turn);
  return { x: stage.w / 2 + x - a.w / 2, y: stage.h / 2 + y - a.h / 2 };
}

function joinGap(state, i, j, pos = state.pieces[i]) {
  const p = state.pieces[i], q = state.pieces[j];
  if (p.turn !== q.turn) return Infinity;
  const a = rotatedHome(state, i, p.turn), b = rotatedHome(state, j, p.turn);
  return Math.hypot(pos.x - a.x - q.x + b.x, pos.y - a.y - q.y + b.y);
}

function aligned(state, i, j) {
  near(joinGap(state, i, j), 0);
}

function outline(state, members) {
  const xs = [], ys = [];
  for (const i of members) {
    const { home, poly } = state.puzzle.pieces[i];
    for (const [x, y] of poly) {
      const [dx, dy] = quarter(x - home.x - home.w / 2, y - home.y - home.h / 2, state.pieces[i].turn);
      xs.push(state.pieces[i].x + (dx + home.w / 2) * state.lay.scale);
      ys.push(state.pieces[i].y + (dy + home.h / 2) * state.lay.scale);
    }
  }
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}

function joinTop(state) {
  setOffset(state, 1, 50, -20);
  dragOffset(state, 0, 18, -7);
  assert.deepEqual(drop(state, 1), { index: 0, placed: false, joined: true, moved: [0] });
  assert.deepEqual(groupOf(state, 1), [0, 1]);
  aligned(state, 0, 1);
}

test('free drops join only grid neighbours within reach, anywhere on the stage', () => {
  const state = freeExample();
  const snap = snapDistance(state.puzzle.pieces[0], state.lay.scale);
  for (const [dx, dy] of [[0, 0], [157, 143], [160 - 0.8 * (snap + 1), -145 + 0.6 * (snap + 1)]]) {
    // At its frame home, beside the diagonal piece, then just beyond the right neighbour's reach.
    dragOffset(state, 0, dx, dy);
    const before = { ...state.pieces[0] };
    assert.deepEqual(drop(state, 1), { index: 0, placed: false, joined: false, moved: [] });
    assert.deepEqual(state.pieces[0], before);
    assert.deepEqual(groupOf(state, 0), [0]);
  }
  joinTop(state);
  assert.ok(state.pieces.every((p) => !p.placed));
});

test('a picked group rises in order, follows either member, and belongs to one pointer', () => {
  const state = freeExample();
  joinTop(state);
  const [a, b, c, d] = state.pieces;
  assert.ok(a.z > b.z);
  const origins = state.pieces.map(({ x, y }) => ({ x, y }));
  grab(state, 1, 2);
  assert.ok(a.z > b.z && b.z > Math.max(c.z, d.z));
  moveBody(state, 1, 2, b.x - 60, b.y + 20);
  aligned(state, 0, 1);
  const { w, h } = homeOf(state, 0);
  assert.equal(pickAt(state, a.x + w / 2, a.y + h / 2, 1), -1);
  dragOffset(state, 2, -10, 0); // under the held group, in exactly the right place to join it
  assert.equal(drop(state, 1).joined, false);
  putBack(state, 2);
  for (const i of [0, 1]) {
    assert.deepEqual({ x: state.pieces[i].x, y: state.pieces[i].y }, origins[i]);
  }
  assert.deepEqual(groupOf(state, 0), [0, 1]);
  assert.equal(drop(state, 2), null);
});

test('the entire group stops at each edge, knobs included, and follows the finger back', () => {
  const state = freeExample(), members = [0, 1];
  joinTop(state);
  const { w, h } = state.lay.stage;
  grab(state, 1, 1);
  for (const [x, y, edge, expected] of [[-900, 400, 'left', 0], [1800, 400, 'right', w],
    [550, -900, 'top', 0], [550, 1800, 'bottom', h]]) {
    moveTo(state, 1, x, y);
    near(outline(state, members)[edge], expected);
    aligned(state, 0, 1);
    moveBody(state, 1, 1, 530, 290);
    aligned(state, 0, 1);
  }
});

test('closing an L joins the closest first and draws the other neighbour to it on the same drop', () => {
  const state = freeExample();
  setOffset(state, 1, 40, 5);
  setOffset(state, 2, 10, 5);
  const anchor = { ...state.pieces[2] };
  dragOffset(state, 0, 24, 5);
  assert.deepEqual(drop(state, 1), { index: 0, placed: false, joined: true, moved: [0, 1] });
  assert.deepEqual(groupOf(state, 0), [0, 1, 2]);
  assert.deepEqual([state.pieces[2].x, state.pieces[2].y], [anchor.x, anchor.y]);   // it stayed; only its layer rose
  aligned(state, 2, 0);
  aligned(state, 2, 1);
  assert.equal(isDone(state), false);
  dragOffset(state, 3, 25, 12);
  assert.deepEqual(drop(state, 1), { index: 3, placed: false, joined: true, moved: [3] });
  assert.ok(isDone(state));
  assert.ok(state.pieces.every((p) => !p.placed));
  grab(state, 3, 1);
  moveBody(state, 3, 1, 500, 430);
  for (const i of [0, 1, 2]) aligned(state, 3, i);
});

test('cancel clamps the group without joining even when a neighbour fits at the edge', () => {
  const state = freeExample();
  joinTop(state);
  grab(state, 1, 1);
  moveTo(state, 1, -900, 400);
  const [a, b] = state.pieces, home = homeOf(state, 0);
  setOffset(state, 2, a.x - home.x, a.y - home.y);
  a.x -= 12;
  b.x -= 12;
  cancel(state, 1);
  near(outline(state, [0, 1]).left, 0);
  aligned(state, 0, 1);
  aligned(state, 0, 2);
  assert.deepEqual(groupOf(state, 0), [0, 1]);
  assert.equal(drop(state, 1), null);
});

test('a newly joined neighbour can bring in an entire group on the same drop', () => {
  const puzzle = cut({ cols: 3, rows: 2, aspect: 4 / 3, seed: 'garden' });
  const state = createPuzzle(puzzle, layout({ w: 1200, h: 850 }, puzzle), 'first', null, { free: true });
  setOffset(state, 0, -130, -120);
  setOffset(state, 1, 40, -120);
  setOffset(state, 2, 200, -120);
  setOffset(state, 3, -200, 100);
  setOffset(state, 4, 0, 100);
  setOffset(state, 5, 30, 50);
  dragOffset(state, 4, 45, 60);
  assert.deepEqual(drop(state, 1), { index: 4, placed: false, joined: true, moved: [4] });
  // Neither 4 nor 5 borders 0. Only after 0 joins 1 can the 1-to-4 edge bring both along.
  setOffset(state, 1, 40, 60);
  dragOffset(state, 0, 45, 70);
  assert.deepEqual(drop(state, 1), { index: 0, placed: false, joined: true, moved: [0, 4, 5] });
  assert.deepEqual(groupOf(state, 5), [0, 1, 4, 5]);
  assert.equal(isDone(state), false);
  for (const i of [0, 4, 5]) aligned(state, i, 1);
});

test('free joins at the edge clamp the merged outline and report every shifted piece', () => {
  const state = freeExample(), [a, b] = state.pieces;
  const { w } = homeOf(state, 0);
  b.x = w - 10;
  b.y = 300;
  grab(state, 0, 1);
  moveBody(state, 0, 1, 5, b.y);
  assert.deepEqual(drop(state, 1), { index: 0, placed: false, joined: true, moved: [0, 1] });
  near(a.x, 0);
  aligned(state, 0, 1);
  near(outline(state, [0, 1]).left, 0);
});

for (const turn of [0, 1]) {
  test(`at turn ${turn}, clamping the joined pair brings a third piece within reach`, () => {
    const puzzle = puzzleOf(4, 1), lay = layout({ w: 1156, h: 800 }, puzzle, { turn: true });
    const state = createPuzzle(puzzle, lay, 'tray edge', null, { free: true });
    const side = homeOf(state, 0).w;
    assert.equal(Math.round(snapDistance(puzzle.pieces[0], lay.scale)), 112);
    state.pieces[2].turn = (turn + 1) % 4;
    // The top-left piece belongs 35 pt outside the tray when aligned to piece 1.
    // Piece 3 is 132 pt from alignment with 1, which becomes 97 pt after clamping.
    for (const [i, along, across] of [[0, 5, 0], [1, side - 35, 0], [3, side + 97, side]]) {
      const [dx, dy] = quarter(along, across, turn);
      Object.assign(state.pieces[i], { x: (turn ? 600 : 0) + dx, y: (turn ? 0 : 250) + dy, turn });
    }
    const axis = turn ? 'y' : 'x', anchor = state.pieces[1][axis];
    near(joinGap(state, 1, 3), 132);
    grab(state, 0, 1);
    assert.deepEqual(drop(state, 1).moved, [0, 1, 3]);
    near(state.pieces[1][axis] - anchor, 35);
    assert.deepEqual(groupOf(state, 0), [0, 1, 3]);
    aligned(state, 0, 1);
    aligned(state, 1, 3);
  });
}

test('free rotation scales group offsets, preserves the relative centre, and clamps at the edges', () => {
  const state = freeExample(), members = [0, 1];
  joinTop(state);
  const box = outline(state, members), old = state.lay;
  const lay = layout({ w: 740, h: 960 }, state.puzzle);
  assert.notEqual(old.scale, lay.scale);
  grab(state, 0, 1);
  relayout(state, lay);
  const turned = outline(state, members);
  near((turned.left + turned.right) / lay.stage.w, (box.left + box.right) / old.stage.w);
  near((turned.top + turned.bottom) / lay.stage.h, (box.top + box.bottom) / old.stage.h);
  assert.deepEqual(groupOf(state, 1), members);
  aligned(state, 0, 1);
  assert.equal(state.held.size, 0);

  grab(state, 1, 1);
  moveTo(state, 1, 2000, 2000);
  relayout(state, old);
  const edge = outline(state, members);
  assert.ok(edge.left >= -eps && edge.right <= old.stage.w + eps);
  near(edge.bottom, old.stage.h);
  aligned(state, 0, 1);
  assert.equal(drop(state, 1), null);
});

test('free restart releases holds, breaks up groups, and uses a fresh seeded slot arrangement', () => {
  const state = freeExample(), first = state.start;
  const frame = createPuzzle(state.puzzle, state.lay, 'first');
  assert.equal(state.free, true);
  assert.equal(frame.free, false);
  assert.equal(first, frame.start);
  joinTop(state);
  grab(state, 1, 8);
  restart(state, 'first');
  assert.equal(state.held.size, 0);
  assert.notEqual(state.start, first);
  assert.equal(isDone(state), false);
  for (const i of state.pieces.keys()) assert.deepEqual(groupOf(state, i), [i]);
  checkLooseSlots(state);
  const next = createPuzzle(state.puzzle, state.lay, 'first', first, { free: true });
  assert.equal(next.start, state.start);
});

test('free mode: a joined group shares one layer, and a palm put-back restores the old layers', () => {
  const puzzle = puzzleOf(9, 1), lay = layout({ w: 820, h: 1072 }, puzzle);
  const state = createPuzzle(puzzle, lay, 'layers', null, { free: true });
  const at = (id) => puzzle.pieces.findIndex((p) => p.id === id);
  const a = at('r0c0'), b = at('r0c1'), c = at('r2c2');
  const before = state.pieces.map((p) => p.z);
  // c is picked up and put back by palm rejection: every layer as it was.
  grab(state, c, 1);
  moveTo(state, 1, 10, 10);
  putBack(state, 1);
  assert.deepEqual(state.pieces.map((p) => p.z), before);
  // b dropped where it belongs next to a: one group, its members on top and adjacent in z.
  const s = lay.scale, ha = puzzle.pieces[a].home, hb = puzzle.pieces[b].home;
  grab(state, b, 2);
  const { dx, dy } = state.held.get(2);
  moveTo(state, 2, state.pieces[a].x + (hb.x - ha.x) * s + dx + 5, state.pieces[a].y + (hb.y - ha.y) * s + dy - 5);
  assert.equal(drop(state, 2).joined, true);
  const zs = [state.pieces[a].z, state.pieces[b].z].sort((m, n) => m - n);
  const others = state.pieces.filter((_, i) => i !== a && i !== b).map((p) => p.z);
  assert.equal(zs[1] - zs[0], 1);
  assert.ok(zs[0] > Math.max(...others));
});

const stages = [[820, 1180], [768, 1024], [744, 1133], [1180, 820], [1024, 768], [1133, 744]]
  .map(([w, h]) => ({ w, h: h - 108 }));
const adjacent = (puzzle, i, j) => Math.abs(puzzle.pieces[i].col - puzzle.pieces[j].col)
  + Math.abs(puzzle.pieces[i].row - puzzle.pieces[j].row) === 1;

function slotOf(state, i) {
  const { slots, slot } = state.lay, body = homeOf(state, i), p = state.pieces[i];
  const found = slots.find((s) => Math.abs(p.x + body.w / 2 - s.x - slot.w / 2) < eps
    && Math.abs(p.y + body.h / 2 - s.y - slot.h / 2) < eps);
  assert.ok(found, 'piece is centred in a slot');
  return found;
}

test('chooseGrid keeps the exact count, squarest first, and steps away only when it must', () => {
  // Plenty of room: the squarest exact grid, landscape on a square photo.
  assert.deepEqual(chooseGrid(24, 1, [{ w: 3000, h: 3000 }]), { cols: 6, rows: 4 });
  assert.deepEqual(chooseGrid(24, 3 / 4, [{ w: 3000, h: 3000 }]), { cols: 4, rows: 6 });
  // Tall pieces that miss 88 pt here give way to the other orientation.
  const tight = [stages[1], stages[4]];
  const g = chooseGrid(24, 1, tight);
  assert.equal(g.cols * g.rows, 24);
  for (const stage of tight) {
    const lay = layout(stage, { ...g, aspect: 1 });
    assert.ok(Math.min(1 / g.cols, 1 / g.rows) * lay.scale >= MIN_BODY);
  }
  // A window too small for any: the squarest exact grid anyway.
  assert.equal(Object.values(chooseGrid(24, 1, [{ w: 300, h: 300 }])).reduce((a, b) => a * b), 24);
});

const viewports = [[820, 1180], [768, 1024], [744, 1133]];
// .bar is 108 pt high, and .puzzle-stage has 12 pt margins at the sides and bottom.
const playArea = ([w, h]) => ({ w: w - 24, h: h - 120 });

// Convert the cut polygon into stage coordinates independently of pickAt.
function stageInk(state, i) {
  const { scale } = state.lay, p = state.pieces[i], { poly, home } = state.puzzle.pieces[i];
  const body = homeOf(state, i);
  const cx = p.x + body.w / 2, cy = p.y + body.h / 2;
  const w = p.turn % 2 ? body.h : body.w, h = p.turn % 2 ? body.w : body.h;
  const points = poly.map(([x, y]) => {
    const [u, v] = quarter((x - home.x - home.w / 2) * scale, (y - home.y - home.h / 2) * scale, p.turn);
    return [cx + u, cy + v];
  });
  // Horizontal scan lines intersect polygons in pairs. This measures even narrow
  // knobs without depending on the model's point-in-polygon or hit tolerance.
  return { i, z: p.z, left: cx - w / 2, top: cy - h / 2, w, h, points };
}

function intervals(points, y) {
  const xs = [];
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = points[j], [bx, by] = points[i];
    if ((ay > y) !== (by > y)) xs.push(ax + (y - ay) * (bx - ax) / (by - ay));
  }
  xs.sort((a, b) => a - b);
  return xs;
}

function checkExposed(state) {
  const ink = state.pieces.map((_, i) => stageInk(state, i));
  let worst = 1;
  for (const body of ink) {
    const slot = state.lay.slots[body.z], { w, h } = state.lay.slot;
    const above = ink.filter(other => {
      if (other.z <= body.z) return false;
      const s = state.lay.slots[other.z];
      return !separated({ ...s, w, h }, { ...slot, w, h }, 0);
    });
    const samples = 32;
    let exposed = 0, picture = 0, coveredBody = 0, grab;
    for (let row = 0; row < samples; row++) {
      const y = body.top + (row + 0.5) * body.h / samples;
      const own = intervals(body.points, y);
      const cover = [];
      for (const other of above) {
        const hits = intervals(other.points, y);
        for (let k = 0; k < hits.length; k += 2) cover.push([hits[k], hits[k + 1]]);
      }
      cover.sort((a, b) => a[0] - b[0]);
      let until = body.left;
      for (const [left, right] of cover) {
        const end = Math.min(body.left + body.w, right);
        coveredBody += Math.max(0, end - Math.max(until, left));
        until = Math.max(until, end);
      }
      for (let k = 0; k < own.length; k += 2) {
        let x = Math.max(body.left, own[k]);
        const end = Math.min(body.left + body.w, own[k + 1]);
        picture += Math.max(0, end - x);
        for (const [left, right] of cover) {
          if (left >= end) break;
          if (left > x) {
            exposed += left - x;
            grab ??= [(left + x) / 2, y];
          }
          x = Math.max(x, right);
        }
        if (end > x) {
          exposed += end - x;
          grab ??= [(end + x) / 2, y];
        }
      }
    }
    assert.ok(coveredBody <= samples * body.w / 2, 'half the full body rectangle is clear of higher outlines');
    const share = exposed / picture;
    assert.ok(share >= 0.5, `piece ${body.i} only ${share} visible`);
    assert.equal(pickAt(state, ...grab, 1), body.i);
    putBack(state, 1);
    worst = Math.min(worst, share);
  }
  return worst;
}

function checkOpening(state) {
  const { puzzle, lay } = state;
  assert.equal(new Set(state.pieces.map(p => p.z)).size, puzzle.pieces.length);
  for (const [i, p] of state.pieces.entries()) {
    assert.equal(p.placed, false);
    assert.equal(p.group, i);
    const slot = slotOf(state, i);
    assert.equal(lay.slots[p.z], slot);
    assert.ok(separated({ ...slot, ...lay.slot }, lay.board, GAP));
    assert.ok(slot.x >= MARGIN - eps && slot.y >= MARGIN - eps);
    assert.ok(slot.x + lay.slot.w <= lay.stage.w - MARGIN + eps && slot.y + lay.slot.h <= lay.stage.h - MARGIN + eps);
    const { home } = puzzle.pieces[i], box = outlineBox(puzzle.pieces[i], p.turn);
    const x = p.x + (box.x - home.x) * lay.scale, y = p.y + (box.y - home.y) * lay.scale;
    assert.ok(x >= slot.x - eps && x + box.w * lay.scale <= slot.x + lay.slot.w + eps);
    assert.ok(y >= slot.y - eps && y + box.h * lay.scale <= slot.y + lay.slot.h + eps);
    const reach = snapDistance(puzzle.pieces[i], lay.scale);
    if (state.free) {
      for (const j of [i + 1, i + puzzle.cols]) {
        if (j < state.pieces.length && adjacent(puzzle, i, j)) assert.ok(joinGap(state, i, j) > reach);
      }
    } else {
      const a = homeOf(state, i);
      assert.ok(Math.hypot(p.x - a.x, p.y - a.y) > reach);
    }
  }
  if (state.turn) {
    const upright = state.pieces.flatMap((p, i) => p.turn ? [] : [i]);
    assert.ok(upright.length && upright.length < state.pieces.length);
    if (state.free) assert.ok(upright.some(i => upright.some(j => adjacent(puzzle, i, j))));
  }
}

// Captured with the original layout and grid selector, before introducing fans.
const baseline = readFileSync(new URL('../../../tests/puzzle-tray-sizes.csv', import.meta.url), 'utf8').trim().split('\n').slice(1);
// These 24-piece configurations currently miss 95%. Keep an absolute regression
// floor in each case and report its shortfall when the matrix runs.
const knownSizeLimits = new Map([
  ['768x1024 1 off', 88.41201], ['768x1024 1.0386 off', 88.41201],
  ['1024x768 0.8884 on', 91.32622], ['1024x768 1.1 on', 90.90909],
  ['744x1133 1.0386 on', 88.30739], ['744x1133 1.0387 on', 88.31480], ['744x1133 1.05 on', 89.15108],
]);
for (const viewport of viewports) {
  test(`all pieces are exposed, selectable and clear on the ${viewport.join(' × ')} iPad both ways up`, t => {
    const sizes = [viewport, viewport.slice().reverse()], stages = sizes.map(playArea);
    for (const [k, stage] of stages.entries()) {
      for (const line of baseline) {
        const [w, h, turning, aspect, ...oldSizes] = line.split(',').map(Number);
        if (w !== sizes[k][0] || h !== sizes[k][1]) continue;
        const turn = Boolean(turning);
        for (const [j, n] of [4, 6, 9, 12, 16, 20, 24].entries()) {
          const g = n <= 12 ? grid(n, aspect) : chooseGrid(n, aspect, stages, { turn });
          const lay = layout(stage, { ...g, aspect }, { turn });
          const body = Math.min(aspect / g.cols, 1 / g.rows) * lay.scale;
          assert.ok(body >= 88 - eps);
          let worst = 1;
          for (const style of ['classic', 'wavy']) {
            const puzzle = cut({ ...g, aspect, style, seed: 'garden' });
            for (const free of [false, true]) {
              const state = createPuzzle(puzzle, lay, 'first', null, { free });
              checkOpening(state);
              worst = Math.min(worst, checkExposed(state));
            }
          }
          const old = oldSizes[j];
          if (process.env.PUZZLE_MEASURE) t.diagnostic(['measure', w, h, n, aspect, turning, old, body, worst, g.cols * g.rows].join(' '));
          if (body < 0.95 * old - 0.00001) {
            const key = `${w}x${h} ${aspect} ${turn ? 'on' : 'off'}`;
            assert.ok(n === 24 && body >= knownSizeLimits.get(key), `${key} ${n} pieces: ${old} -> ${body}`);
            t.diagnostic(`24 pieces, ${key}: ${old.toFixed(2)} -> ${body.toFixed(2)} pt (${(100 * body / old).toFixed(2)}%)`);
          }
        }
      }
    }
  });
}

test('a palm drag the Pencil puts back leaves the deal untouched; a kept drag is play', () => {
  const puzzle = puzzleOf(24, 1.1), opts = { turn: true };
  const wide = layout(playArea([1024, 768]), puzzle, opts), tall = layout(playArea([768, 1024]), puzzle, opts);
  const state = createPuzzle(puzzle, wide, 'first', null, { free: true });
  const i = state.pieces.reduce((top, p, j) => (p.z > state.pieces[top].z ? j : top), 0);
  const { x, y } = state.pieces[i];
  grab(state, i, 1);
  moveBody(state, i, 1, x - 20, y);
  putBack(state, 1);
  relayout(state, tall);                      // still an untouched deal: it re-fans
  checkOpening(state);
  checkExposed(state);
  const j = state.pieces.reduce((top, p, k) => (p.z > state.pieces[top].z ? k : top), 0);
  const moved = { x: state.pieces[j].x - 20, y: state.pieces[j].y };
  grab(state, j, 1);
  moveBody(state, j, 1, moved.x, moved.y);
  drop(state, 1);
  relayout(state, wide);                      // play under way: positions move proportionally
  const body = homeOf(state, j);
  const now = (state.pieces[j].x + body.w / 2) / wide.stage.w;
  const then = (moved.x + body.w / 2 * tall.scale / wide.scale) / tall.stage.w;
  assert.ok(Math.abs(now - then) < 0.02, `${now} vs ${then}`);
});

test('24 pieces become 25 only for near-square photos on the smaller iPads', () => {
  // Measured 2026-11-30 at steps of 0.0025: inside each range 25, just outside it 24.
  const cases = [
    [[768, 1024], false, [1, 1.0375], [0.995, 1.0425]],
    [[768, 1024], true, [0.89, 1.16], [0.885, 1.165]],
    [[744, 1133], true, [0.96, 1.0325], [0.955, 1.0375]],
    [[744, 1133], false, [], [0.96, 1, 1.0325]],
    [[820, 1180], true, [], [0.75, 0.9, 1, 1.1, 4 / 3]],
  ];
  for (const [viewport, turn, inside25, outside] of cases) {
    const stages = [viewport, viewport.slice().reverse()].map(playArea);
    const count = (a) => { const g = chooseGrid(24, a, stages, { turn }); return g.cols * g.rows; };
    for (const a of inside25) assert.equal(count(a), 25, `${viewport} turn ${turn} at ${a}`);
    for (const a of outside) assert.equal(count(a), 24, `${viewport} turn ${turn} at ${a}`);
  }
});

test('an exposed picture edge wins even inside a higher piece’s grab allowance', () => {
  const state = example(), [low, high] = state.pieces;
  for (const p of state.pieces.slice(2)) p.placed = true;
  Object.assign(low, { x: 200, y: 200, z: 1 });
  Object.assign(high, { x: 200, y: 207, z: 2 });
  assert.equal(pickAt(state, 220, 203, 1), 0);
});

test('untouched free puzzles re-fan on rotation, including immediately after restart', () => {
  const puzzle = puzzleOf(24, 1.1), opts = { turn: true };
  const wide = layout(playArea([1024, 768]), puzzle, opts);
  const tall = layout(playArea([768, 1024]), puzzle, opts);
  const state = createPuzzle(puzzle, wide, 'first', null, { free: true });
  function rotate(lay) {
    const turns = state.pieces.map(p => p.turn);
    relayout(state, lay);
    assert.deepEqual(state.pieces.map(p => p.turn), turns);
    checkOpening(state);
    checkExposed(state);
  }
  rotate(tall);
  turnPiece(state, 0);
  const before = outline(state, [0]);
  relayout(state, wide);
  const after = outline(state, [0]);
  // A turn alone counts as progress. Proportional movement can be clamped at the edge.
  const fraction = (a, b, size) => (a + b) / (2 * size);
  if (after.left > eps && after.right < wide.stage.w - eps) {
    near(fraction(after.left, after.right, wide.stage.w), fraction(before.left, before.right, tall.stage.w));
  }
  if (after.top > eps && after.bottom < wide.stage.h - eps) {
    near(fraction(after.top, after.bottom, wide.stage.h), fraction(before.top, before.bottom, tall.stage.h));
  }
  restart(state, 'again');
  rotate(tall);
});

test('a 24-piece fan solves from exposed ink in either mode', () => {
  const aspect = 1.1, pair = [playArea([744, 1133]), playArea([1133, 744])];
  const g = chooseGrid(24, aspect, pair), puzzle = cut({ ...g, aspect, seed: 'garden' });
  for (const free of [false, true]) {
    const state = createPuzzle(puzzle, layout(pair[0], puzzle), 'solve', null, { free });
    for (const i of state.pieces.keys()) {
      const p = state.pieces[i], ink = stageInk(state, i), home = homeOf(state, i);
      const higher = state.pieces.flatMap((q, j) => !q.placed && q.z > p.z ? [stageInk(state, j)] : []);
      let grabbed = false;
      for (let row = 0; row < 12 && !grabbed; row++) for (let col = 0; col < 12 && !grabbed; col++) {
        const x = ink.left + ink.w * (col + 0.5) / 12, y = ink.top + ink.h * (row + 0.5) / 12;
        if (!inside(ink.points, x, y) || higher.some(q => inside(q.points, x, y))) continue;
        assert.equal(pickAt(state, x, y, 1), i);
        moveTo(state, 1, x + home.x - p.x, y + home.y - p.y);
        near(p.x, home.x);
        near(p.y, home.y);
        const result = drop(state, 1);
        assert.equal(result.index, i);
        if (free) assert.equal(p.group, state.pieces[0].group);
        else assert.ok(result.placed);
        grabbed = true;
      }
      assert.ok(grabbed, p.id);
    }
    assert.ok(isDone(state));
  }
});

test('opening join clearance applies to small free puzzles in either setting', () => {
  const puzzle = puzzleOf(12, 1.1);
  for (const turn of [false, true]) {
    const lay = layout({ w: 1000, h: 648 }, puzzle, { turn });
    for (const seed of ['first', ...Array.from({ length: 128 }, (_, i) => String(i))]) {
      const state = createPuzzle(puzzle, lay, seed, null, { free: true });
      for (const i of state.pieces.keys()) for (const j of state.pieces.keys()) {
        if (!adjacent(puzzle, i, j)) continue;
        assert.ok(joinGap(state, i, j) > snapDistance(puzzle.pieces[i], lay.scale));
      }
    }
  }
});

test('the opening deal separates the quarter-turned neighbours on a square 12-piece photo', () => {
  const puzzle = puzzleOf(12, 1), lay = layout(playArea([768, 1024]), puzzle, { turn: true });
  const state = createPuzzle(puzzle, lay, '17', null, { free: true });
  for (const i of [4, 8]) {
    assert.equal(state.pieces[i].turn, 1);
  }
  assert.ok(joinGap(state, 4, 8) > snapDistance(puzzle.pieces[4], lay.scale));
});

test('turns have their own repeatable stream across deals, restarts and relayouts', () => {
  const puzzle = puzzleOf(12, 1), stage = playArea([1024, 768]);
  const lay = layout(stage, puzzle, { turn: true });
  const make = (seed) => createPuzzle(puzzle, lay, seed);
  const a = make('first'), b = make('first');
  const turns = (s) => s.pieces.map((p) => p.turn);
  assert.equal(a.start, createPuzzle(puzzle, lay, 'first', null, { turn: false }).start);
  assert.deepEqual(turns(a), turns(b));
  const first = turns(make('first'));
  restart(a, 'another visit');
  assert.notDeepEqual(turns(a), first);
  const old = turns(a);
  const portrait = layout(playArea([768, 1024]), puzzle, { turn: true });
  relayout(a, portrait);
  assert.deepEqual(turns(a), old);
  // Restart from the larger tray, then rotate before placing anything.
  restart(a, 'portrait');
  const before = turns(a);
  relayout(a, lay);
  assert.deepEqual(turns(a), before);
});

test('only loose unheld pieces turn in frame mode and only upright pieces go in', () => {
  assert.equal(turnPiece(example(), 0), null);
  const puzzle = puzzleOf(12, 1), lay = layout(playArea([1024, 768]), puzzle, { turn: true });
  const state = createPuzzle(puzzle, lay, 'first');
  const i = state.pieces.findIndex((p) => p.turn), p = state.pieces[i], initial = p.turn;
  grab(state, i, 1);
  assert.equal(turnPiece(state, i), null);
  cancel(state, 1);
  for (let step = 1; step <= 4; step++) {
    assert.ok(turnPiece(state, i));
    assert.equal(p.turn, (initial + step) % 4);
  }
  dragOffset(state, i, 0, 0);
  assert.equal(drop(state, 1).placed, false);
  while (p.turn) assert.ok(turnPiece(state, i));
  assert.ok(!p.placed);
  dragOffset(state, i, 4, 5);
  assert.ok(drop(state, 1).placed);
  assert.equal(turnPiece(state, i), null);
});

function turnedFour(turn) {
  const puzzle = puzzleOf(4, 4 / 3), lay = layout({ w: 1156, h: 700 }, puzzle, { turn: true });
  const state = createPuzzle(puzzle, lay, 'rotate neighbours', null, { free: true });
  for (const p of state.pieces) p.turn = turn;
  return state;
}

function moveNearHome(state, i, dx = 0, dy = 0) {
  const target = rotatedHome(state, i, state.pieces[i].turn);
  grab(state, i, 1);
  moveBody(state, i, 1, target.x + dx, target.y + dy);
}

for (const turn of [0, 1, 2, 3]) {
  test(`at turn ${turn}, neighbours join at 0.9 times the reach and stay loose at 1.1`, () => {
    for (const fraction of [0.9, 1.1]) {
      const state = turnedFour(turn);
      for (const i of [2, 3]) state.pieces[i].turn = (turn + 1) % 4;
      const reach = snapDistance(state.puzzle.pieces[0], state.lay.scale);
      moveNearHome(state, 1);
      cancel(state, 1);
      moveNearHome(state, 0, fraction * reach);
      near(joinGap(state, 0, 1), fraction * reach);
      assert.equal(drop(state, 1).joined, fraction < 1);
      assert.deepEqual(groupOf(state, 0), fraction < 1 ? [0, 1] : [0]);
    }
  });

  test(`at turn ${turn}, two pairs join, and the whole photo finishes upright`, () => {
    const state = turnedFour(turn);
    moveNearHome(state, 1);
    cancel(state, 1);
    moveNearHome(state, 0, 10);
    assert.equal(drop(state, 1).joined, true);
    aligned(state, 0, 1);
    // Hold the first pair clear of the second join, then drag it to the other pair.
    grab(state, 1, 2);
    assert.equal(turnPiece(state, 0), null);
    moveNearHome(state, 2);
    cancel(state, 1);
    moveNearHome(state, 3, -10);
    assert.equal(drop(state, 1).joined, true);
    assert.deepEqual(groupOf(state, 3), [2, 3]);
    const target = rotatedHome(state, 1, turn);
    moveBody(state, 1, 2, target.x + 15, target.y);
    const r = drop(state, 2);
    assert.ok(r.joined);
    assert.deepEqual(r.moved, [0, 1]);
    assert.deepEqual(groupOf(state, 0), [0, 1, 2, 3]);
    for (let t = turn; ; t = (t + 1) % 4) {
      for (const [i, p] of state.pieces.entries()) {
        assert.equal(p.turn, t);
        aligned(state, 0, i);
      }
      assert.equal(isDone(state), t === 0);
      if (!t) break;
      assert.deepEqual(turnPiece(state, 3), { animate: false });
    }
    assert.equal(turnPiece(state, 0), null);
  });

  test(`at turn ${turn}, a drop gathers both neighbours and a single joins the group`, () => {
    const state = turnedFour(turn);
    for (const [i, dx] of [[1, 0], [2, 24]]) {
      moveNearHome(state, i, dx);
      cancel(state, 1);
    }
    moveNearHome(state, 0, 5);
    assert.deepEqual(drop(state, 1).moved, [0, 2]);  // land beside 1, then pull 2 into place
    assert.deepEqual(groupOf(state, 0), [0, 1, 2]);
    moveNearHome(state, 3, -12);
    assert.ok(drop(state, 1).joined);
    for (const j of [1, 2, 3]) aligned(state, 0, j);
  });
}

test('a mismatch never joins, even at the exact place for either orientation', () => {
  for (const turn of [0, 1, 2, 3]) for (const other of [0, 1, 2, 3]) {
    if (turn === other) continue;
    for (const alignment of [turn, other]) {
      const state = turnedFour(turn);
      state.pieces[1].turn = other;
      for (const i of [0, 1]) {
        Object.assign(state.pieces[i], rotatedHome(state, i, alignment));
      }
      grab(state, 0, 1);
      assert.equal(drop(state, 1).joined, false);
    }
  }
});

test('a group turns about its outline centre, stays rigid across relayout and centres any oversized axis', () => {
  const state = turnedFour(0), pair = [0, 1];
  moveNearHome(state, 0);
  cancel(state, 1);
  moveNearHome(state, 1, 10);
  assert.ok(drop(state, 1).joined);
  const start = pair.map((i) => ({ ...state.pieces[i] }));
  const original = outline(state, pair);
  for (let step = 1; step <= 4; step++) {
    assert.deepEqual(turnPiece(state, pair[step % 2]), { animate: false });
    const box = outline(state, pair);
    near(box.left + box.right, original.left + original.right);
    near(box.top + box.bottom, original.top + original.bottom);
    assert.equal(state.pieces[0].turn, step % 4);
    aligned(state, 0, 1);
  }
  for (const i of pair) {
    near(state.pieces[i].x, start[i].x);
    near(state.pieces[i].y, start[i].y);
  }
  turnPiece(state, 0);
  const box = outline(state, pair), old = state.lay;
  relayout(state, layout({ w: 796, h: 1060 }, state.puzzle, { turn: true }));
  const portrait = outline(state, pair);
  near((box.left + box.right) / old.stage.w, (portrait.left + portrait.right) / state.lay.stage.w);
  near((box.top + box.bottom) / old.stage.h, (portrait.top + portrait.bottom) / state.lay.stage.h);
  assert.equal(state.pieces[0].turn, 1);
  aligned(state, 0, 1);
  grab(state, 0, 1);
  moveTo(state, 1, -999, 500);
  cancel(state, 1);
  turnPiece(state, 1);
  near(outline(state, pair).left, 0);   // the box grew wider at the edge
  aligned(state, 0, 1);
  // Make a tray that just fits the short side. Turning the long side into it leaves equal overhangs.
  const height = (original.right - original.left + original.bottom - original.top) / 2;
  relayout(state, { ...old, stage: { w: old.stage.w, h: height } });
  turnPiece(state, 1);
  const oversize = outline(state, pair);
  assert.ok(oversize.top < 0);
  near(oversize.top + oversize.bottom, height);
  aligned(state, 0, 1);
});

test('turned outline, 16-pt hit slop, clamped edges and swept-circle clearance', () => {
  const puzzle = puzzleOf(4, 4 / 3), lay = layout({ w: 1400, h: 1100 }, puzzle, { turn: true });
  const state = createPuzzle(puzzle, lay, 'corners'), i = 0, p = state.pieces[i];
  const piece = puzzle.pieces[i], { home, poly } = piece, body = homeOf(state, i);
  const cx = home.x + home.w / 2, cy = home.y + home.h / 2;
  const radius = Math.max(...poly.map(([x, y]) => Math.hypot(x - cx, y - cy))) * lay.scale;
  for (let turn = 0; turn < 4; turn++) {
    const a = turn * Math.PI / 2;
    const pts = poly.map(([x, y]) => [cx + Math.cos(a) * (x - cx) - Math.sin(a) * (y - cy),
      cy + Math.sin(a) * (x - cx) + Math.cos(a) * (y - cy)]);
    const xs = pts.map(([x]) => x), ys = pts.map(([, y]) => y);
    const box = outlineBox(piece, turn);
    near(box.x, Math.min(...xs)); near(box.y, Math.min(...ys));
    near(box.w, Math.max(...xs) - box.x); near(box.h, Math.max(...ys) - box.y);
    p.turn = turn;
    // Probe just outside the furthest outline point, with the other pieces still in their slots.
    setOffset(state, i, 0, 0);
    const tip = pts.find(([x]) => Math.abs(x - box.x - box.w) < eps);
    const px = p.x + (tip[0] - home.x) * lay.scale, py = p.y + (tip[1] - home.y) * lay.scale;
    assert.equal(pickAt(state, px + 17, py, 1), -1);
    assert.equal(pickAt(state, px + 15, py, 1), i);
    moveTo(state, 1, -1000, -1000);
    near(p.x + (box.x - home.x) * lay.scale, 0);
    near(p.y + (box.y - home.y) * lay.scale, 0);
    cancel(state, 1);
    assert.equal(turnPiece(state, i).animate, false);
    const end = outlineBox(piece, p.turn);
    assert.ok(p.x + (end.x - home.x) * lay.scale >= -eps && p.y + (end.y - home.y) * lay.scale >= -eps);
    // Both end boxes fit, but a corner would swing outside the tray in between.
    p.x = radius - body.w / 2 - 1; p.y = 400;
    assert.ok(p.x + (end.x - home.x) * lay.scale > 0);
    assert.equal(turnPiece(state, i).animate, false);
    p.x += 2;
    assert.equal(turnPiece(state, i).animate, true);
  }
});

test('a pickup uses the moving knob and retains that point when its turn finishes', () => {
  const puzzle = puzzleOf(4, 4 / 3), lay = layout({ w: 1800, h: 1300 }, puzzle, { turn: true });
  const state = createPuzzle(puzzle, lay, 'knobs'), s = lay.scale;
  const c = Math.SQRT1_2;
  for (const [i, { home, poly }] of puzzle.pieces.entries()) {
    const p = state.pieces[i], body = homeOf(state, i);
    const cx = 900, cy = 650;
    Object.assign(p, { turn: 1, x: cx - body.w / 2, y: cy - body.h / 2 });
    for (const [x, y] of poly) {
      const u = (x - home.x - home.w / 2) * s, v = (y - home.y - home.h / 2) * s;
      if (Math.max(Math.abs(u) - body.w / 2, Math.abs(v) - body.h / 2) < 16) continue;
      const px = cx + c * (u - v), py = cy + c * (u + v);   // 45° on screen
      if (pickAt(state, px, py, 1) !== -1) { cancel(state, 1); continue; }
      const pose = new Map([[i, { x: p.x, y: p.y, turn: 0.5 }]]);
      assert.equal(pickAt(state, px, py, 1, pose), i);
      moveTo(state, 1, px + 30, py + 20);
      near(p.x + body.w / 2 - v, px + 30);                   // the same knob, at 90°
      near(p.y + body.h / 2 + u, py + 20);
      return;
    }
    p.placed = true;
  }
  assert.fail('expected a knob beyond the final outline and its 16-pt tolerance');
});

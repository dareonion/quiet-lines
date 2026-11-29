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
const visible = (state) => state.pieces.flatMap((p, i) => p.waiting ? [] : [i]);
const adjacent = (puzzle, i, j) => Math.abs(puzzle.pieces[i].col - puzzle.pieces[j].col)
  + Math.abs(puzzle.pieces[i].row - puzzle.pieces[j].row) === 1;

function slotOf(state, i) {
  const { slots, slot } = state.lay, body = homeOf(state, i), p = state.pieces[i];
  const found = slots.find((s) => Math.abs(p.x + body.w / 2 - s.x - slot.w / 2) < eps
    && Math.abs(p.y + body.h / 2 - s.y - slot.h / 2) < eps);
  assert.ok(found, 'piece is centred in a slot');
  return found;
}

function checkPatch(puzzle, members) {
  const connected = new Set([members[0]]);
  for (const i of connected) {
    for (const j of members) if (adjacent(puzzle, i, j)) connected.add(j);
  }
  assert.equal(connected.size, members.length);
}

// Loose things (unplaced groups) among `out` pieces.
const looseOf = (state, out) => new Set(out.filter((i) => !state.pieces[i].placed).map((i) => state.pieces[i].group)).size;

// `prior`: the loose things before the drop. A drop deals one piece for each thing it took out of
// play, and keeps the loose things to at most 11 (Start over is showing: 12 choices in all).
function checkDeal(state, before, dealt, prior) {
  const out = new Set(before);
  const groups = looseOf(state, before);
  const capacity = Math.min(state.lay.slots.length, 11);
  assert.equal(dealt.length, Math.min(state.pieces.length - before.length, prior - groups, Math.max(0, capacity - groups)));
  assert.ok(groups + dealt.length <= 11);
  for (const i of dealt) {
    assert.ok(!out.has(i) && !state.pieces[i].waiting);
    assert.ok([...out].some((j) => adjacent(state.puzzle, i, j)), 'deal comes from frontier');
    assert.ok([...out].every((j) => state.pieces[j].z < state.pieces[i].z));
    const slot = slotOf(state, i);
    if (state.free) {
      const body = homeOf(state, i), { lay, puzzle } = state;
      const safe = (s) => {
        const pos = { x: s.x + (lay.slot.w - body.w) / 2, y: s.y + (lay.slot.h - body.h) / 2 };
        return [...out].every((j) => !adjacent(puzzle, i, j) ||
          joinGap(state, i, j, pos) > snapDistance(puzzle.pieces[i], lay.scale));
      };
      assert.ok(safe(slot) || !lay.slots.some(safe), 'refill keeps rotated join clearance when possible');
    }
    out.add(i);
  }
  assert.deepEqual(new Set(visible(state)), out);
}

function turnUpright(state, i) {
  while (state.pieces[i].turn) assert.ok(turnPiece(state, i));
}

function playFrame(state) {
  let step = 0;
  while (!isDone(state)) {
    const out = visible(state), loose = out.filter((i) => !state.pieces[i].placed);
    assert.ok(loose.length > 0 && loose.length <= state.lay.slots.length);
    const i = loose[step++ % loose.length];
    const prior = looseOf(state, out);
    turnUpright(state, i);
    dragOffset(state, i, 0, 0);
    const result = drop(state, 1);
    assert.ok(result.placed);
    checkDeal(state, out, result.dealt, prior);
    for (const j of result.dealt) {
      const home = homeOf(state, j), p = state.pieces[j];
      assert.ok(Math.hypot(p.x - home.x, p.y - home.y) > snapDistance(state.puzzle.pieces[j], state.lay.scale));
    }
  }
  assert.equal(step, state.pieces.length);
  assert.ok(state.pieces.every((p) => p.placed && !p.waiting));
}

function playFree(state) {
  const anchor = visible(state)[0];
  turnUpright(state, anchor);
  dragOffset(state, anchor, 0, 0);
  cancel(state, 1);
  while (!isDone(state)) {
    const out = visible(state), group = groupOf(state, anchor);
    const groups = new Set(out.map((i) => state.pieces[i].group));
    assert.ok(groups.size >= 2 && groups.size <= state.lay.slots.length);
    const i = out.find((j) => !group.includes(j) && group.some((k) => adjacent(state.puzzle, j, k)));
    assert.ok(i !== undefined, 'another out piece can join the assembled group');
    const prior = looseOf(state, out);
    turnUpright(state, i);
    dragOffset(state, i, 0, 0);
    const result = drop(state, 1);
    assert.ok(result.joined);
    checkDeal(state, out, result.dealt, prior);
  }
  assert.equal(groupOf(state, anchor).length, state.pieces.length);
  assert.equal(visible(state).length, state.pieces.length);
}

test('large puzzles fit the iPad both ways up, deal connected pieces and finish in both play modes', () => {
  const capacities = new Set();
  let inexact = 0;
  for (const n of [16, 20, 24]) {
    for (const aspect of [3 / 4, 0.9, 1, 1.05, 1.1, 4 / 3]) {
      for (let k = 0; k < 3; k++) {
        const pair = [stages[k], stages[k + 3]];             // the same iPad, upright and turned
        const { cols, rows } = chooseGrid(n, aspect, pair);
        if (cols * rows !== n) inexact++;
        assert.ok(Math.abs(cols * rows - n) <= 2);
        const puzzle = cut({ cols, rows, aspect, seed: 'garden' });
        for (const stage of pair) {
          const lay = layout(stage, puzzle);
          checkLayout(lay, stage, puzzle, MIN_BODY, 6);
          assert.ok(lay.slots.length <= 12);
          capacities.add(lay.slots.length);
          for (const free of [false, true]) {
            const state = createPuzzle(puzzle, lay, 'first deal', null, { free });
            const out = visible(state);
            assert.equal(out.length, lay.slots.length);
            assert.equal(new Set(out.map((i) => slotOf(state, i))).size, out.length);
            checkPatch(puzzle, out);
            if (free) playFree(state);
            else playFrame(state);
          }
        }
      }
    }
  }
  assert.ok(capacities.has(12) && Math.min(...capacities) < 12);
  assert.equal(inexact, 0, 'every offered count is exact on every iPad');
});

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

test('many seeds give connected initial deals, and replaying a seed reproduces its deal', () => {
  const puzzle = puzzleOf(24, 1.1), lay = layout(stages[4], puzzle);
  const state = createPuzzle(puzzle, lay, 'first', null, { free: true }), patches = new Set();
  for (let seed = 0; seed < 120; seed++) {
    restart(state, String(seed));
    const out = visible(state);
    patches.add(out.join(' '));
    checkPatch(puzzle, out);
    assert.equal(state.start, createPuzzle(puzzle, lay, String(seed), null, { free: true }).start);
  }
  assert.ok(patches.size > 100);
});

test('a miss straddling two slots: the replacement skips the covered slot and goes on top', () => {
  const puzzle = puzzleOf(16, 1), lay = layout(stages[0], puzzle);
  const state = createPuzzle(puzzle, lay, 'straddle');
  const out = visible(state);
  const a = out.find((i) => out.some((j) => Math.abs(slotOf(state, i).y - slotOf(state, j).y) < eps
    && Math.abs(slotOf(state, j).x - slotOf(state, i).x - lay.slot.w - GAP) < eps));
  assert.ok(a !== undefined);
  const left = slotOf(state, a);
  const b = out.find((i) => Math.abs(slotOf(state, i).x - left.x - lay.slot.w - GAP) < eps
    && Math.abs(slotOf(state, i).y - left.y) < eps);
  const right = slotOf(state, b);
  // Only a slim strip of a's bbox will remain over b's slot after b goes home.
  const { bbox, home } = puzzle.pieces[a];
  const target = right.x + 3 - (bbox.x + bbox.w - home.x) * lay.scale;
  grab(state, a, 1);
  moveBody(state, a, 1, target, state.pieces[a].y);
  assert.deepEqual(drop(state, 1), { index: a, placed: false, dealt: [] });
  // A first placement only makes room for Start over (11 loose); the second brings a piece.
  const first = out.find((i) => i !== a && i !== b);
  const firstSlot = slotOf(state, first);
  dragOffset(state, first, 0, 0);
  assert.deepEqual(drop(state, 1).dealt, []);
  const prior = looseOf(state, out);
  dragOffset(state, b, 0, 0);
  const { placed, dealt } = drop(state, 1);
  assert.ok(placed);
  checkDeal(state, out, dealt, prior);
  assert.equal(dealt.length, 1);
  // Not b's slot, which a's strip still covers: the one the first placement left empty.
  assert.notEqual(slotOf(state, dealt[0]), right);
  assert.equal(slotOf(state, dealt[0]), firstSlot);
  grab(state, dealt[0], 2);
});

test('one free drop absorbs a patch and deals several frontier pieces, each clear of join reach', () => {
  const puzzle = puzzleOf(24, 0.9), lay = layout(stages[4], puzzle);
  const state = createPuzzle(puzzle, lay, 'patch', null, { free: true });
  const out = visible(state);
  for (const i of out) {
    dragOffset(state, i, 0, 0);
    cancel(state, 1);
  }
  const prior = looseOf(state, out);
  grab(state, out[0], 1);
  const result = drop(state, 1);
  assert.ok(result.joined);
  assert.equal(result.dealt.length, Math.min(out.length - 1, 10));   // one group plus at most 10
  checkDeal(state, out, result.dealt, prior);
  assert.deepEqual(groupOf(state, out[0]), out);
});

test('rotation keeps waiting pieces, positions and groups, and dealing waits for the smaller tray', () => {
  const puzzle = puzzleOf(24, 0.9), first = layout(stages[0], puzzle), turned = layout(stages[4], puzzle);
  assert.ok(first.slots.length > turned.slots.length);
  for (const free of [false, true]) {
    const state = createPuzzle(puzzle, first, 'rotate', null, { free });
    const original = visible(state), anchor = original[0];
    // Put a piece centrally, or make a central group, so rotation can preserve its centre unclamped.
    dragOffset(state, anchor, 0, 0);
    if (free) {
      cancel(state, 1);
      const neighbour = original.find((i) => adjacent(puzzle, anchor, i));
      dragOffset(state, neighbour, 0, 0);
      assert.ok(drop(state, 1).joined);
    } else {
      assert.ok(drop(state, 1).placed);
    }
    const out = visible(state), waiting = state.pieces.map((p) => p.waiting ? { ...p } : null);
    const group = groupOf(state, anchor), oldBox = outline(state, group);
    const loose = out.filter((i) => !state.pieces[i].placed && !group.includes(i));
    const tracked = loose[0], p = state.pieces[tracked], home = homeOf(state, tracked);
    grab(state, tracked, 2);
    moveBody(state, tracked, 2, first.stage.w / 2, first.stage.h / 2);
    const cx = (p.x + home.w / 2) / first.stage.w, cy = (p.y + home.h / 2) / first.stage.h;
    relayout(state, turned);
    assert.equal(state.held.size, 0);
    assert.deepEqual(visible(state), out);
    for (const [i, old] of waiting.entries()) if (old) assert.deepEqual(state.pieces[i], old);
    assert.deepEqual(groupOf(state, anchor), group);
    if (free) {
      const box = outline(state, group);
      near((oldBox.left + oldBox.right) / first.stage.w, (box.left + box.right) / turned.stage.w);
      near((oldBox.top + oldBox.bottom) / first.stage.h, (box.top + box.bottom) / turned.stage.h);
    } else {
      near(state.pieces[anchor].x, homeOf(state, anchor).x);
      near(state.pieces[anchor].y, homeOf(state, anchor).y);
      near((p.x + homeOf(state, tracked).w / 2) / turned.stage.w, cx);
      near((p.y + homeOf(state, tracked).h / 2) / turned.stage.h, cy);
      // There are initially more loose pieces than slots. Each landing only refills below capacity.
      let dealt = [];
      while (!dealt.length) {
        const before = visible(state), top = before.filter((i) => !state.pieces[i].placed)
          .sort((a, b) => state.pieces[b].z - state.pieces[a].z)[0];
        const prior = looseOf(state, before);
        dragOffset(state, top, 0, 0);
        ({ dealt } = drop(state, 1));
        checkDeal(state, before, dealt, prior);
      }
    }
    const beforeRestart = state.start;
    restart(state, 'rotate');
    assert.notEqual(state.start, beforeRestart);
    const fresh = visible(state);
    assert.equal(fresh.length, turned.slots.length);
    assert.equal(new Set(fresh.map((i) => slotOf(state, i))).size, fresh.length);
    checkPatch(puzzle, fresh);
    assert.ok(state.pieces.every((piece, i) => !piece.placed && piece.group === i));
    assert.ok(!isDone(state));
    const previous = state.start;
    restart(state, 'rotate');
    assert.notEqual(state.start, previous, 'same seed on the same layout avoids repeating the start');
  }
});

test('waiting pieces cannot be picked or joined, even with a perfect fit', () => {
  const puzzle = puzzleOf(24, 1), state = createPuzzle(puzzle, layout(stages[0], puzzle), 'hidden', null, { free: true });
  const out = visible(state);
  const i = state.pieces.findIndex((p, k) => p.waiting && out.some((j) => adjacent(puzzle, k, j)));
  const j = out.find((k) => adjacent(puzzle, i, k));
  setOffset(state, i, 0, 0);
  const old = { ...state.pieces[i] }, home = homeOf(state, i);
  assert.deepEqual(groupOf(state, i), []);
  assert.equal(pickAt(state, old.x + home.w / 2, old.y + home.h / 2, 1), -1);
  dragOffset(state, j, 0, 0);
  assert.deepEqual(drop(state, 1), { index: j, placed: false, joined: false, moved: [], dealt: [] });
  assert.deepEqual(state.pieces[i], old);
});

test('small-puzzle drops expose an empty deal and retain their original enumerable fields', () => {
  const state = example();
  dragOffset(state, 1, 0, 0);
  const result = drop(state, 1);
  assert.deepEqual(result.dealt, []);
  assert.deepEqual(result, { index: 1, placed: true });
});

test('a big puzzle never starts with a piece in snapping or joining reach, across many seeds', () => {
  let checked = 0;
  for (const n of [16, 20, 24]) {
    for (const aspect of [3 / 4, 1, 1.1, 4 / 3]) {
      const puzzle = puzzleOf(n, aspect);
      for (const stage of [...stages, { w: 1156, h: 700 }]) {
        const lay = layout(stage, puzzle);
        for (const free of [false, true]) {
          for (let seed = 0; seed < 25; seed++) {
            const state = createPuzzle(puzzle, lay, String(seed), null, { free });
            for (const i of visible(state)) {
              const p = state.pieces[i], a = puzzle.pieces[i], reach = snapDistance(a, lay.scale);
              if (!free) {
                const home = homeOf(state, i);
                assert.ok(Math.hypot(p.x - home.x, p.y - home.y) > reach);
                continue;
              }
              for (const j of visible(state)) {
                if (!adjacent(puzzle, i, j)) continue;
                const q = state.pieces[j], b = puzzle.pieces[j];
                const gap = Math.hypot(q.x - (p.x + (b.home.x - a.home.x) * lay.scale),
                  q.y - (p.y + (b.home.y - a.home.y) * lay.scale));
                assert.ok(gap > reach, `${n} ${aspect} ${stage.w}x${stage.h} seed ${seed}: ${a.id}–${b.id} ${gap.toFixed(1)}`);
              }
            }
            checked++;
          }
        }
      }
    }
  }
  assert.ok(checked > 1000);
});

const viewports = [[820, 1180], [768, 1024], [744, 1133]];
// .bar is 108 pt high, and .puzzle-stage has 12 pt margins at the sides and bottom.
const playArea = ([w, h]) => ({ w: w - 24, h: h - 120 });

test('square slots fit 88-pt bodies both ways up; record every count fallback and solve each deal', () => {
  const fallbacks = [];
  for (const viewport of viewports) {
    const pair = [viewport, viewport.slice().reverse()].map(playArea);
    for (const aspect of [3 / 4, 0.8884, 0.8885, 0.9, 1, 1.0386, 1.0387, 1.05, 1.1, 4 / 3]) {
      for (const n of [4, 6, 9, 12, 16, 20, 24]) {
        const opts = { turn: true };
        const g = n <= 12 ? grid(n, aspect) : chooseGrid(n, aspect, pair, opts);
        if (g.cols * g.rows !== n) fallbacks.push([viewport[0], aspect, n, g.cols * g.rows]);
        const puzzle = cut({ ...g, aspect, seed: 'turned' });
        for (const stage of pair) {
          const lay = layout(stage, puzzle, opts);
          checkLayout(lay, stage, puzzle, MIN_BODY, Math.min(6, n));
          assert.ok(lay.board.h <= stage.w && lay.board.w <= stage.h, 'the whole sideways photo fits');
          if (n === 12 && aspect === 1 && stage.w === 1000) assert.ok(lay.slots.length < n);
          for (const free of [true, false]) {
            const state = createPuzzle(puzzle, lay, 'first', null, { free });
            const out = visible(state);
            assert.equal(out.length, Math.min(lay.slots.length, puzzle.pieces.length));
            checkPatch(puzzle, out);
            assert.ok(out.some((i) => state.pieces[i].turn));
            const upright = out.filter((i) => !state.pieces[i].turn);
            assert.ok(upright.length);
            if (free) assert.ok(upright.some((i) => upright.some((j) => adjacent(puzzle, i, j))));
            for (const i of out) {
              const { home } = puzzle.pieces[i], p = state.pieces[i], slot = slotOf(state, i);
              const box = outlineBox(puzzle.pieces[i], p.turn);
              const x = p.x + (box.x - home.x) * lay.scale, y = p.y + (box.y - home.y) * lay.scale;
              assert.ok(x >= slot.x - eps && x + box.w * lay.scale <= slot.x + lay.slot.w + eps);
              assert.ok(y >= slot.y - eps && y + box.h * lay.scale <= slot.y + lay.slot.h + eps);
              const a = homeOf(state, i), reach = snapDistance(puzzle.pieces[i], lay.scale);
              assert.ok(Math.hypot(p.x - a.x, p.y - a.y) > reach);
              if (free) for (const j of out.filter((k) => adjacent(puzzle, i, k))) {
                assert.ok(joinGap(state, i, j) > reach);
              }
            }
            if (free) playFree(state);
            else playFrame(state);
          }
        }
      }
    }
  }
  assert.deepEqual(fallbacks, [0.8885, 0.9, 1, 1.0386].map((a) => [768, a, 24, 25]));
});

test('opening join clearance applies to small free puzzles in either setting', () => {
  const puzzle = puzzleOf(12, 1.1);
  for (const turn of [false, true]) {
    const lay = layout({ w: 1000, h: 648 }, puzzle, { turn });
    for (const seed of ['first', ...Array.from({ length: 128 }, (_, i) => String(i))]) {
      const state = createPuzzle(puzzle, lay, seed, null, { free: true });
      for (const i of visible(state)) for (const j of visible(state)) {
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
    assert.equal(state.pieces[i].waiting, false);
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
  const later = [];
  for (const s of [a, b]) {
    const dealtTurns = [];
    while (!isDone(s)) {
      const i = visible(s).find((i) => !s.pieces[i].placed);
      turnUpright(s, i);
      dragOffset(s, i, 0, 0);
      for (const j of drop(s, 1).dealt) dealtTurns.push(s.pieces[j].turn);
    }
    later.push(dealtTurns);
  }
  assert.ok(later[0].length && later[0].some(Boolean));
  assert.deepEqual(...later);
  const first = turns(make('first'));
  restart(a, 'another visit');
  assert.notDeepEqual(turns(a), first);
  const old = turns(a), out = visible(a);
  const portrait = layout(playArea([768, 1024]), puzzle, { turn: true });
  relayout(a, portrait);
  assert.deepEqual(turns(a), old);
  assert.deepEqual(visible(a), out);
  // Restart from the larger tray, then rotate before placing anything.
  restart(a, 'portrait');
  assert.equal(visible(a).length, 12);
  const before = turns(a);
  relayout(a, lay);
  assert.deepEqual(turns(a), before);
  assert.equal(visible(a).length, 12);
});

test('only loose unheld pieces turn in frame mode and only upright pieces go in', () => {
  assert.equal(turnPiece(example(), 0), null);
  const puzzle = puzzleOf(12, 1), lay = layout(playArea([1024, 768]), puzzle, { turn: true });
  const state = createPuzzle(puzzle, lay, 'first'), out = visible(state);
  assert.equal(turnPiece(state, state.pieces.findIndex((p) => p.waiting)), null);
  const i = out.find((j) => state.pieces[j].turn), p = state.pieces[i], initial = p.turn;
  grab(state, i, 1);
  assert.equal(turnPiece(state, i), null);
  cancel(state, 1);
  for (let step = 1; step <= 4; step++) {
    assert.ok(turnPiece(state, i));
    assert.equal(p.turn, (initial + step) % 4);
  }
  dragOffset(state, i, 0, 0);
  assert.equal(drop(state, 1).placed, false);
  turnUpright(state, i);
  assert.ok(!p.placed);
  assert.deepEqual(visible(state), out);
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

test('a refill sees the sliver of a square slot covered only by a rotated outline', () => {
  const puzzle = puzzleOf(16, 0.8), lay = layout(playArea([820, 1180]), puzzle, { turn: true });
  for (const turn of [0, 1]) {
    const state = createPuzzle(puzzle, lay, 'occupancy'), out = visible(state);
    // All but two visible pieces are in the frame. The dealer considers the first slot first.
    const i = out.find((j) => {
      const piece = puzzle.pieces[j];
      return outlineBox(piece, 1).x < piece.bbox.x - 0.01;
    });
    assert.ok(i !== undefined);
    const land = out.find((j) => i !== j);
    for (const j of out) {
      setOffset(state, j, 0, 0);
      state.pieces[j].placed = j !== i && j !== land;
      state.pieces[j].turn = 0;
    }
    const slot = lay.slots[0], piece = puzzle.pieces[i];
    const mid = (piece.bbox.x + outlineBox(piece, 1).x) / 2;
    Object.assign(state.pieces[i], { x: slot.x + lay.slot.w - (mid - piece.home.x) * lay.scale,
      y: slot.y + (lay.slot.h - piece.home.h * lay.scale) / 2, turn });
    grab(state, land, 1);
    const { dealt } = drop(state, 1);
    assert.equal(dealt.length, 1);
    assert.equal(slotOf(state, dealt[0]) === slot, turn === 0);
  }
});

test('a refill skips an empty slot within rotated joining reach on each iPad', () => {
  const puzzle = puzzleOf(16, 1);
  for (const viewport of viewports) for (const size of [viewport, viewport.slice().reverse()]) {
    const lay = layout(playArea(size), puzzle, { turn: true });
    for (const incomingTurn of [1, 2]) {
      const state = createPuzzle(puzzle, lay, 'refill reach', null, { free: true });
      const incoming = 5, neighbour = 1, first = lay.slots[0];
      // Piece 1 belongs above 5 upright, so it belongs to the right at turn 1. Its outline
      // clears the first slot entirely, but a piece dealt there would already be in reach.
      const body = homeOf(state, neighbour), reach = snapDistance(puzzle.pieces[incoming], lay.scale);
      for (const [i, p] of state.pieces.entries()) {
        p.waiting = ![neighbour, 10, 11].includes(i);
        p.turn = 0;
      }
      Object.assign(state.pieces[neighbour], {
        x: first.x + (lay.slot.w - body.w) / 2 + body.h + reach * 0.95,
        y: first.y + (lay.slot.h - body.h) / 2, turn: 1,
      });
      state.dealOrder = [incoming];
      state.turnRandom = () => incomingTurn / 4;
      setOffset(state, 10, 0, 0);
      setOffset(state, 11, 5, 0);
      grab(state, 11, 1);
      assert.deepEqual(drop(state, 1).dealt, [incoming]);
      assert.equal(slotOf(state, incoming) === first, incomingTurn !== 1);
      assert.ok(joinGap(state, incoming, neighbour) > reach);
    }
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

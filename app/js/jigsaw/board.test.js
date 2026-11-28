import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grid, cut, inside } from './cut.js';
import { MIN_BODY, GAP, MARGIN, snapDistance, layout, createPuzzle, pickAt, moveTo,
  drop, cancel, putBack, relayout, restart, isDone, homeOf } from './board.js';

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

function checkLayout(lay, stage, puzzle, minSize) {
  const { board, slot, slots, scale } = lay;
  near(board.w, puzzle.aspect * scale);
  near(board.h, scale);
  const w = board.w / puzzle.cols, h = board.h / puzzle.rows;
  const side = Math.min(w, h);
  assert.ok(side >= minSize - eps);
  near(slot.w, w + 2 * 0.22 * side);
  near(slot.h, h + 2 * 0.22 * side);
  assert.ok(slots.length >= puzzle.pieces.length);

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

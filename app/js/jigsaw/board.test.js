import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grid, cut, inside } from './cut.js';
import { MIN_BODY, GAP, MARGIN, snapDistance, layout, createPuzzle, pickAt, moveTo,
  drop, cancel, putBack, relayout, restart, isDone, homeOf, groupOf } from './board.js';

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

function aligned(state, i, j) {
  const a = state.puzzle.pieces[i].home, b = state.puzzle.pieces[j].home;
  near(state.pieces[j].x - state.pieces[i].x, (b.x - a.x) * state.lay.scale);
  near(state.pieces[j].y - state.pieces[i].y, (b.y - a.y) * state.lay.scale);
}

function outline(state, members) {
  const xs = [], ys = [];
  for (const i of members) {
    const { home, poly } = state.puzzle.pieces[i];
    for (const [x, y] of poly) {
      xs.push(state.pieces[i].x + (x - home.x) * state.lay.scale);
      ys.push(state.pieces[i].y + (y - home.y) * state.lay.scale);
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

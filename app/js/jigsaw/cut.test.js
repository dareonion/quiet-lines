import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cut, grid, inside, distance } from './cut.js';
import { parsePath, samplePath } from '../trace/path.js';

const eps = 1e-12;
const same = (a, b) => Math.abs(a[0] - b[0]) < eps && Math.abs(a[1] - b[1]) < eps;

test('grid balances piece count and aspect, with the landscape orientation on a square', () => {
  for (const n of [4, 6, 9, 12]) {
    for (const aspect of [3 / 4, 0.85, 1, 1.2, 4 / 3]) {
      const { cols, rows } = grid(n, aspect);
      assert.ok(Math.abs(cols * rows - n) <= n / 4);
      const ratio = aspect * rows / cols;
      assert.ok(ratio >= 2 / 3 && ratio <= 3 / 2);
      const cost = (c, r) => Math.abs(c * r - n) + 4 * Math.abs(Math.log(aspect * r / c));
      for (let c = 2; c <= 6; c++) {
        for (let r = 2; r <= 6; r++) assert.ok(cost(cols, rows) <= cost(c, r) + eps);
      }
      if (aspect === 1) assert.ok(cols >= rows);
    }
  }
});

test('a photo and seed reproduce the cut', () => {
  const args = { cols: 3, rows: 2, aspect: 1.2, seed: 'photo-5' };
  const puzzle = cut(args);
  assert.deepEqual(puzzle, cut(args));
  assert.notDeepEqual(puzzle.pieces[0].poly, cut({ ...args, seed: 'photo-6' }).pieces[0].poly);
});

function sides(points, { x, y, w, h }) {
  const corners = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  const indices = corners.map((p) => points.findIndex((q) => same(p, q)));
  assert.ok(indices.every((i) => i >= 0), 'every corner is present');
  return indices.map((i, k) => {
    const j = indices[(k + 1) % 4];
    return i < j ? points.slice(i, j + 1) : points.slice(i).concat(points.slice(0, j + 1));
  });
}

test('each interior seam has exactly the same vertices in reverse', () => {
  const { cols, pieces } = cut({ cols: 4, rows: 3, aspect: 1.2, seed: 'ocean' });
  const edges = pieces.map((p) => sides(p.poly, p.home));
  for (const [i, p] of pieces.entries()) {
    if (p.col) assert.deepEqual(edges[i][3], edges[i - 1][1].slice().reverse());
    if (p.row) assert.deepEqual(edges[i][0], edges[i - cols][2].slice().reverse());
  }
});

test('even-odd includes a concave arm and distance measures the closing edge and endpoints', () => {
  const poly = [[0, 0], [4, 0], [4, 1], [1, 1], [1, 4], [0, 4]];
  assert.ok(inside(poly, 0.5, 3));
  assert.ok(!inside(poly, 2, 2));
  assert.equal(distance(poly, -1, 2), 1);
  assert.equal(distance(poly, 2, 2), 1);
  assert.equal(distance(poly, -3, -4), 5);
});

test('a fine grid covers the board exactly once away from outlines', () => {
  const { aspect, pieces } = cut({ cols: 4, rows: 3, aspect: 4 / 3, seed: 'garden' });
  let checked = 0;
  for (let j = 0; j < 90; j++) {
    for (let i = 0; i < 120; i++) {
      const x = (i + 0.5) * aspect / 120, y = (j + 0.5) / 90;
      if (pieces.some(({ poly }) => distance(poly, x, y) < 0.0001)) continue;
      assert.equal(pieces.filter(({ poly }) => inside(poly, x, y)).length, 1, `sample ${x}, ${y}`);
      checked++;
    }
  }
  assert.ok(checked > 10500);
});

function crosses(a, b, c, d) {
  // The bounding boxes handle collinear segments and reject most pairs cheaply.
  for (let k = 0; k < 2; k++) {
    if (Math.min(a[k], b[k]) > Math.max(c[k], d[k]) || Math.min(c[k], d[k]) > Math.max(a[k], b[k])) return false;
  }
  const turn = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  return turn(a, b, c) * turn(a, b, d) <= 0 && turn(c, d, a) * turn(c, d, b) <= 0;
}

function checkSimple(poly) {
  let area2 = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    assert.ok(!same(a, b), 'no repeated vertex at a join');
    area2 += a[0] * b[1] - a[1] * b[0];
    for (let j = i + 2; j < poly.length; j++) {
      if (i === 0 && j === poly.length - 1) continue;
      if (crosses(a, b, poly[j], poly[(j + 1) % poly.length])) assert.fail('outline crosses itself');
    }
  }
  assert.ok(area2 > 0, 'clockwise in screen coordinates');
}

function checkEdges(p, puzzle, limit) {
  const { cols, rows } = puzzle;
  const outer = [p.row === 0, p.col === cols - 1, p.row === rows - 1, p.col === 0];
  const controls = parsePath(p.d).flatMap((seg) => seg.pts);
  while (same(controls[0], controls.at(-1))) controls.pop();
  for (const points of [controls, p.poly]) {
    for (const [k, edge] of sides(points, p.home).entries()) {
      const along = k % 2, normal = 1 - along, a = edge[0], b = edge.at(-1);
      const offsets = edge.map((q) => q[normal] - a[normal]);
      if (outer[k]) {
        assert.ok(offsets.every((v) => Math.abs(v) < eps), 'straight perimeter');
        continue;
      }
      const min = Math.min(...offsets), max = Math.max(...offsets);
      assert.ok(Math.max(max, -min) > 0 && Math.max(max, -min) <= limit + eps);
      assert.ok(min >= -eps || max <= eps, 'one side of the seam');
      for (const q of edge.slice(1, -1)) {
        assert.ok(Math.min(Math.abs(q[along] - a[along]), Math.abs(q[along] - b[along])) > limit);
      }
    }
  }
}

test('50 seeded cuts have simple clockwise outlines, bounded knobs and straight outer edges', () => {
  for (let seed = 0; seed < 50; seed++) {
    const aspect = [3 / 4, 1, 4 / 3][seed % 3];
    const cols = 2 + seed % 5, rows = 2 + Math.floor(seed / 5) % 5;
    const puzzle = cut({ cols, rows, aspect, seed: String(seed) });
    const limit = 0.22 * Math.min(aspect / cols, 1 / rows);
    assert.equal(puzzle.pieces.length, cols * rows);
    for (const p of puzzle.pieces) {
      const { x, y, w, h } = p.bbox;
      assert.equal(p.id, `r${p.row}c${p.col}`);
      assert.ok(x >= -limit && x + w <= aspect + limit && y >= -limit && y + h <= 1 + limit);
      for (const [px, py] of p.poly) assert.ok(px >= x - eps && px <= x + w + eps && py >= y - eps && py <= y + h + eps);
      checkSimple(p.poly);
      checkEdges(p, puzzle, limit);
    }
  }
});

test('at a 400 px board height the SVG curve stays within a quarter pixel of the touch outline', () => {
  for (const { d, poly } of cut({ cols: 2, rows: 2, aspect: 4 / 3, seed: 'turtle' }).pieces) {
    assert.match(d, /^M[0-9 .eCL+-]+Z$/);
    for (const [x, y] of samplePath(d, 1 / 800)) assert.ok(distance(poly, x, y) * 400 < 0.25);
  }
});

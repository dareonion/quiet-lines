import { seeded } from '../random.js';

/** A nearly square piece is easier to handle. Prefer the smaller puzzle on a tie. */
export function grid(n, aspect) {
  let best, bestCost = Infinity;
  for (let cols = 2; cols <= 6; cols++) {
    for (let rows = 2; rows <= 6; rows++) {
      const count = cols * rows;
      const cost = Math.abs(count - n) + 4 * Math.abs(Math.log(aspect * rows / cols));
      const oriented = aspect >= 1 ? cols >= rows : rows > cols;
      if (Math.abs(cost - bestCost) < 1e-12) {
        const previous = best.cols * best.rows;
        if (count > previous || (count === previous && !oriented)) continue;
      } else if (cost > bestCost) continue;
      best = { cols, rows };
      bestCost = cost;
    }
  }
  return best;
}

// Lines have two points and cubics four. The reversed cubic uses its controls in reverse too.
function knob(start, end, side, rand) {
  const dx = end[0] - start[0], dy = end[1] - start[1];
  const length = Math.hypot(dx, dy);
  const middle = length / 2 + (rand() - 0.5) * 0.08 * side;
  const width = (0.19 + 0.03 * rand()) * side;
  const depth = (0.17 + 0.05 * rand()) * side * (rand() < 0.5 ? -1 : 1);
  // Even the widest shoulder, including its controls, leaves 0.24 sides at the corner.
  const point = (u, v) => {
    const along = (middle + u * width) / length, across = v * depth / length;
    return [start[0] + along * dx - across * dy, start[1] + along * dy + across * dx];
  };
  const left = point(-1, 0), neck = point(-0.32, 0.2), tip = point(0, 1);
  const otherNeck = point(0.32, 0.2), right = point(1, 0);
  return [
    [start, left],
    [left, point(-0.52, 0), point(-0.24, 0.09), neck],
    [neck, point(-0.56, 0.53), point(-0.78, 1), tip],
    [tip, point(0.78, 1), point(0.56, 0.53), otherNeck],
    [otherNeck, point(0.24, 0.09), point(0.52, 0), right],
    [right, end],
  ];
}

function wave(start, end, side, rand) {
  const dx = end[0] - start[0], dy = end[1] - start[1], length = Math.hypot(dx, dy);
  const depth = (0.08 + 0.04 * rand()) * side * (rand() < 0.5 ? -1 : 1);
  const shift = (rand() - 0.5) * 0.10;
  const peaks = rand() < 0.5 ? [[0.5 + shift, 1]] : [[0.28 + shift, 1], [0.72 + shift, -1]];
  const point = ([along, height]) => [
    start[0] + along * dx - height * depth * dy / length,
    start[1] + along * dy + height * depth * dx / length,
  ];

  // Equal, edge-parallel handles give flat tangents at both corners and each extremum.
  // Each cubic stays inside the rectangle spanned by its two endpoints.
  const handle = peaks.length === 1 ? 0.16 : 0.10;
  const knots = [start, ...peaks.map(point), end];
  const segments = [];
  for (let i = 1; i < knots.length; i++) {
    const a = knots[i - 1], b = knots[i];
    segments.push([a, [a[0] + handle * dx, a[1] + handle * dy],
      [b[0] - handle * dx, b[1] - handle * dy], b]);
  }
  return segments;
}

function edge(start, end, interior, side, rand, seam) {
  const segments = interior ? seam(start, end, side, rand) : [[start, end]];

  const points = [start];
  for (const segment of segments) {
    if (segment.length === 4) {
      const [a, b, c, d] = segment;
      for (let i = 1; i < 10; i++) {
        const t = i / 10, u = 1 - t;
        points.push(a.map((v, k) => u ** 3 * v + 3 * u * u * t * b[k]
          + 3 * u * t * t * c[k] + t ** 3 * d[k]));
      }
    }
    points.push(segment.at(-1));
  }
  return { segments, points };
}

function reverse({ segments, points }) {
  return {
    segments: segments.slice().reverse().map((segment) => segment.slice().reverse()),
    points: points.slice().reverse(),
  };
}

export function cut({ cols, rows, aspect, seed, style = 'classic' }) {
  const rand = seeded(style === 'wavy' ? `${seed}|wavy` : seed);
  const seam = style === 'wavy' ? wave : knob;
  const w = aspect / cols, h = 1 / rows, side = Math.min(w, h);
  const corner = (r, c) => [c / cols * aspect, r / rows];
  const horizontal = [], vertical = [];
  for (let r = 0; r <= rows; r++) {
    horizontal.push(Array.from({ length: cols }, (_, c) =>
      edge(corner(r, c), corner(r, c + 1), r > 0 && r < rows, side, rand, seam)));
  }
  for (let r = 0; r < rows; r++) {
    vertical.push(Array.from({ length: cols + 1 }, (_, c) =>
      edge(corner(r, c), corner(r + 1, c), c > 0 && c < cols, side, rand, seam)));
  }

  const pieces = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const edges = [horizontal[row][col], vertical[row][col + 1],
        reverse(horizontal[row + 1][col]), reverse(vertical[row][col])];
      const poly = edges.flatMap((e) => e.points.slice(0, -1));
      const commands = edges.flatMap((e) => e.segments.map((s) =>
        (s.length === 2 ? 'L' : 'C') + s.slice(1).map((p) => p.join(' ')).join(' ')));
      const d = 'M' + poly[0].join(' ') + commands.join('') + 'Z';
      const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
      const x = Math.min(...xs), y = Math.min(...ys);
      // Each seam extremum is a segment endpoint, so these bounds include the smooth curve too.
      const bbox = { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
      pieces.push({ id: `r${row}c${col}`, row, col, home: { x: poly[0][0], y: poly[0][1], w, h },
        poly, d, bbox });
    }
  }
  return { cols, rows, aspect, pieces };
}

/** Count crossings of a ray to the right, counting a shared endpoint only once. */
export function inside(poly, x, y) {
  let odd = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j], [bx, by] = poly[i];
    if ((ay > y) !== (by > y) && x < ax + (y - ay) * (bx - ax) / (by - ay)) odd = !odd;
  }
  return odd;
}

export function distance(poly, x, y) {
  let nearest = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j], [bx, by] = poly[i];
    const dx = bx - ax, dy = by - ay, length2 = dx * dx + dy * dy;
    const t = length2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length2)) : 0;
    nearest = Math.min(nearest, (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2);
  }
  return Math.sqrt(nearest);
}

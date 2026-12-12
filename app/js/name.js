// The child's name (asked for on 2026-12-09): a parent types it in the parent area, Home shows it as a
// tile, and its screen has a block per letter that says the letter's name. Pure (no DOM), so node:test
// covers it. The name stays on the iPad, in the settings (localStorage); nothing sends it anywhere.

import { samplePath } from './trace/path.js';

/** The longest name kept: 12 blocks still fit two rows on the smallest iPad held upright. */
export const MAX_NAME = 12;

/** Only the letters A–Z and a–z, as typed (case kept), at most 12. Anything else is dropped. */
export function cleanName(s) {
  return String(s ?? '').replace(/[^A-Za-z]/g, '').slice(0, MAX_NAME);
}

/** Each letter of the name with its letter item (for its clip), in order. */
export function nameLetters(name, catalog) {
  const items = new Map(catalog.items.filter((i) => i.kind === 'letter').map((i) => [i.id, i]));
  return [...cleanName(name)].map((ch) => ({ ch, item: items.get(`letter.${ch.toLowerCase()}`) }))
    .filter((l) => l.item);
}

// Glyphs are drawn in a 100-unit box. Lowercase sits on a baseline at y=80 (ascenders from 12); capitals
// span 12–88. In a word, capitals are scaled by 0.9 onto the lowercase baseline, which also makes them
// as tall as an ascender, as in most print.
const STROKE = 8.5;          // glyphSVG's stroke width (box * 0.085)
const CAP_SCALE = 0.9;
const CAP_DY = 80 - 88 * CAP_SCALE;
const GAP = 9;               // between letters in a word, in glyph units
const LINE_GAP = 12;         // between a long name's two lines on the Home tile

const isCap = (ch) => ch >= 'A' && ch <= 'Z';
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** A letter's drawn extent in word units (after a capital's scaling), its stroke included. */
export function letterBox(ch, glyphs) {
  const g = glyphs.latin.glyphs[ch];
  if (!g) return null;
  const s = isCap(ch) ? CAP_SCALE : 1;
  const dy = isCap(ch) ? CAP_DY : 0;
  const pts = g.strokes.flatMap((d) => samplePath(d, 0.5));
  const xs = pts.map((p) => p[0] * s);
  const ys = pts.map((p) => p[1] * s + dy);
  const half = STROKE / 2;
  return {
    ch, s, dy, strokes: g.strokes,
    x0: Math.min(...xs) - half, x1: Math.max(...xs) + half,
    y0: Math.min(...ys) - half, y1: Math.max(...ys) + half,
  };
}

/** The top and bottom shared by every letter of the name, so all sit on one baseline. */
export function wordRange(boxes) {
  return { y0: Math.min(...boxes.map((b) => b.y0)), y1: Math.max(...boxes.map((b) => b.y1)) };
}

function letterPaths(b, dx, color) {
  const w = STROKE / b.s;     // the group's scale would thin a capital's stroke: undo it
  return `<g transform="translate(${dx.toFixed(2)} ${b.dy.toFixed(2)}) scale(${b.s})">` +
    b.strokes.map((d) => `<path d="${esc(d)}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`).join('') +
    '</g>';
}

/** One SVG of the whole name (the Home tile), letters spaced as a word; a name of 8 or more letters
 *  takes two lines (nameRows), so it stays readable on a tile. A copy model uses its places' rows. */
export function wordSVG(name, glyphs, { color = 'currentColor', rows = null } = {}) {
  const boxes = [...cleanName(name)].map((ch) => letterBox(ch, glyphs)).filter(Boolean);
  if (!boxes.length) return '';
  const { y0, y1 } = wordRange(boxes);
  const lineHeight = y1 - y0;
  const lines = (rows || nameRows(boxes.length)).map((row) => {
    let pen = 0;
    const parts = row.map((i) => {
      const dx = pen - boxes[i].x0;
      pen += boxes[i].x1 - boxes[i].x0 + GAP;
      return { b: boxes[i], dx };
    });
    return { parts, width: pen - GAP };
  });
  const width = Math.max(...lines.map((l) => l.width));
  const height = lines.length * lineHeight + (lines.length - 1) * LINE_GAP;
  const paths = lines.flatMap((line, k) => {
    const indent = (width - line.width) / 2;
    const dy = k * (lineHeight + LINE_GAP);
    return [`<g transform="translate(${indent.toFixed(2)} ${dy.toFixed(2)})">`,
      ...line.parts.map(({ b, dx }) => letterPaths(b, dx, color)), '</g>'];
  });
  return `<svg class="glyph-svg name-word" viewBox="0 ${y0.toFixed(2)} ${width.toFixed(2)} ${height.toFixed(2)}" aria-hidden="true">${paths.join('')}</svg>`;
}

/** One letter of the name (a block on its screen), on the word's shared top and bottom. */
export function letterSVG(box, range, { color = 'currentColor' } = {}) {
  const w = box.x1 - box.x0;
  return `<svg class="glyph-svg" viewBox="${box.x0.toFixed(2)} ${range.y0.toFixed(2)} ${w.toFixed(2)} ${(range.y1 - range.y0).toFixed(2)}" aria-hidden="true">${letterPaths(box, 0, color)}</svg>`;
}

/**
 * Lines for the Home tile's word: one for up to 7 letters, else two, the first taking the extra letter.
 * Returns arrays of indexes.
 */
export function nameRows(n) {
  if (n <= 7) return [Array.from({ length: n }, (_, i) => i)];
  const first = Math.ceil(n / 2);
  return [Array.from({ length: first }, (_, i) => i), Array.from({ length: n - first }, (_, i) => first + i)];
}

/**
 * The name screen's blocks: one row, or two for a name that would be small on one, and the letter height
 * `g` (px) that fits `width` × `height`. Each block is its glyph plus padding and border, and at least
 * `min` px wide (calm rule 5), so narrow letters (i, l) count at that width. `widths` are the letters'
 * glyph widths and `H` their shared height, in word units. One row while its letters are at least
 * `comfy` px tall, so a name reads as one word where it can; else two rows; more only where two would
 * leave letters under `floor` px (a narrow window, such as Split View), then whichever is tallest.
 */
export function fitName(widths, H, { width, height, max = 260, min = 88, gap = 12, rowGap = 20,
  padX = 24, padXTwo = 18, padY = 22, border = 2, comfy = 110, floor = 60 }) {
  const n = widths.length;
  const fitRow = (row, px) => {
    const span = (g) => row.reduce((s, i) => s + Math.max(min, g * widths[i] / H + 2 * px + 2 * border), 0)
      + (row.length - 1) * gap;
    if (span(max) <= width) return max;
    let lo = 0, hi = max;
    for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if (span(mid) <= width) lo = mid; else hi = mid; }
    return lo;
  };
  const layout = (rows) => {
    const px = rows.length > 1 ? padXTwo : padX;
    const tall = (height - (rows.length - 1) * rowGap) / rows.length - 2 * padY - 2 * border;
    return { rows, px, g: Math.max(0, Math.min(max, tall, ...rows.map((r) => fitRow(r, px)))) };
  };
  const split = (r) => {
    const rows = [];
    for (let i = 0, k = 0; k < r; k++) {
      const size = Math.ceil((n - i) / (r - k));
      rows.push(Array.from({ length: size }, (_, j) => i + j));
      i += size;
    }
    return rows;
  };
  const one = layout(split(1));
  if (n < 4 || one.g >= comfy) return one.g > 0 || n < 2 ? one : tallest(one);
  const two = layout(split(2));
  let best = two.g > one.g ? two : one;
  if (best.g >= floor) return best;
  return tallest(best);

  function tallest(start) {
    let best = start;
    for (let r = 2; r <= n; r++) {
      const fit = layout(split(r));
      if (fit.g > best.g) best = fit;
    }
    return best;
  }
}

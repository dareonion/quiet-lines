// The child's name (asked for on 2026-12-09): a parent types it in the parent area, and the child makes it
// in Words to make. Here: cleaning it, its letters, and drawing a word in the glyphs' strokes (word tiles,
// the Words tile, a copy model, a made word's blocks). Pure (no DOM), so node:test covers it. The name
// stays on the iPad, in the settings (localStorage); nothing sends it anywhere.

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
const LINE_GAP = 12;         // between a long word's two lines on a tile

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

/** One SVG of a whole word (a word tile, or the Words tile showing the name), letters spaced as a word; a name of 8 or more letters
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

/** One letter of a word (a block on the make screen), on the word's shared top and bottom. */
export function letterSVG(box, range, { color = 'currentColor' } = {}) {
  const w = box.x1 - box.x0;
  return `<svg class="glyph-svg" viewBox="${box.x0.toFixed(2)} ${range.y0.toFixed(2)} ${w.toFixed(2)} ${(range.y1 - range.y0).toFixed(2)}" aria-hidden="true">${letterPaths(box, 0, color)}</svg>`;
}

/**
 * Lines for a tile's word: one for up to 7 letters, else two, the first taking the extra letter.
 * Returns arrays of indexes.
 */
export function nameRows(n) {
  if (n <= 7) return [Array.from({ length: n }, (_, i) => i)];
  const first = Math.ceil(n / 2);
  return [Array.from({ length: first }, (_, i) => i), Array.from({ length: n - first }, (_, i) => first + i)];
}

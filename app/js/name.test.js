// His name (name.js): cleaning what a parent types, and laying the letters out as a word.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { cleanName, fitName, letterBox, MAX_NAME, nameLetters, nameRows, wordRange, wordSVG } from './name.js';

const catalog = JSON.parse(fs.readFileSync(new URL('../content/catalog.json', import.meta.url)));
const latin = JSON.parse(fs.readFileSync(new URL('../content/glyphs/latin.json', import.meta.url)));
const glyphs = { latin, hanzi: {} };
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

test('only A–Z and a–z, case kept, at most 12', () => {
  assert.equal(cleanName('Sam'), 'Sam');
  assert.equal(cleanName('SAM'), 'SAM');
  assert.equal(cleanName(' Mary-Jo 2 '), 'MaryJo');
  assert.equal(cleanName('Zoë'), 'Zo');            // no glyph or clip for ë: dropped, not guessed
  assert.equal(cleanName('小明 Ming'), 'Ming');
  assert.equal(cleanName('Abcdefghijklmnop'), 'Abcdefghijkl');
  assert.equal(cleanName('Abcdefghijklmnop').length, MAX_NAME);
  assert.equal(cleanName(undefined), '');
  assert.equal(cleanName(null), '');
});

test('every letter has a glyph and a letter item with a clip', () => {
  const letters = nameLetters(LETTERS, { items: catalog.items });
  assert.equal(letters.length, MAX_NAME);          // cleaned first: the first 12
  for (const ch of LETTERS) {
    const [l] = nameLetters(ch, catalog);
    assert.equal(l.ch, ch);
    assert.equal(l.item.id, `letter.${ch.toLowerCase()}`);
    assert.ok(l.item.clips.en, ch);
    assert.ok(letterBox(ch, glyphs), ch);
  }
});

test('capitals sit on the lowercase baseline, as tall as an ascender', () => {
  for (const ch of 'BDEFHIKLMNPRTUVWXZ') {            // capitals that end on the baseline
    const b = letterBox(ch, glyphs);
    assert.ok(Math.abs(b.y1 - 4.25 - 80) < 0.6, `${ch} bottom ${b.y1}`);
    assert.ok(Math.abs(b.y0 + 4.25 - 12) < 0.6, `${ch} top ${b.y0}`);
  }
  for (const ch of 'abdhklmnrtuvwxz') {               // lowercase on the baseline
    assert.ok(Math.abs(letterBox(ch, glyphs).y1 - 4.25 - 80) < 0.6, ch);
  }
  assert.ok(letterBox('y', glyphs).y1 > 95);          // a descender still goes below
});

test('the word: letters left to right, no overlap, one shared top and bottom', () => {
  const svg = wordSVG('Sam', glyphs);
  const [, , , w, h] = svg.match(/viewBox="([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+)"/).map(Number);
  const boxes = [...'Sam'].map((ch) => letterBox(ch, glyphs));
  const widths = boxes.reduce((s, b) => s + b.x1 - b.x0, 0);
  assert.ok(Math.abs(w - (widths + 2 * 9)) < 0.05, `width ${w}`);
  const { y0, y1 } = wordRange(boxes);
  assert.ok(Math.abs(h - (y1 - y0)) < 0.05);
  assert.equal((svg.match(/<path /g) || []).length, [...'Sam'].reduce((n, ch) => n + latin.glyphs[ch].strokes.length, 0));
  assert.equal(wordSVG('', glyphs), '');
  // 8 letters or more: two lines, so the tile's viewBox is about twice as tall and half as wide.
  const long = wordSVG('Abcdefghij', glyphs).match(/viewBox="([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+)"/).map(Number);
  assert.ok(long[4] > 2 * h && long[3] < 0.7 * [...'Abcdefghij'].reduce((s, ch) => s + letterBox(ch, glyphs).x1 - letterBox(ch, glyphs).x0 + 9, 0));
  assert.equal(wordSVG('123', glyphs), '');
});

test('rows: one up to 7 letters, then two with the extra letter first', () => {
  assert.deepEqual(nameRows(3), [[0, 1, 2]]);
  assert.equal(nameRows(7).length, 1);
  assert.deepEqual(nameRows(8), [[0, 1, 2, 3], [4, 5, 6, 7]]);
  assert.deepEqual(nameRows(9), [[0, 1, 2, 3, 4], [5, 6, 7, 8]]);
  assert.deepEqual(nameRows(12).map((r) => r.length), [6, 6]);
});

test('the tile word: each letter starts after the last one ends', () => {
  const name = 'Wilma';
  const svg = wordSVG(name, glyphs);
  const dx = [...svg.matchAll(/<g transform="translate\(([-\d.]+) [-\d.]+\) scale\(([\d.]+)\)">/g)].map((m) => Number(m[1]));
  const boxes = [...name].map((ch) => letterBox(ch, glyphs));
  assert.equal(dx.length, name.length);
  for (let i = 1; i < boxes.length; i++) {
    const prevRight = dx[i - 1] + boxes[i - 1].x1;
    const left = dx[i] + boxes[i].x0;
    assert.ok(Math.abs(left - prevRight - 9) < 0.05, `${name[i]} starts ${left - prevRight} after ${name[i - 1]}`);
  }
});

const fitOf = (name, width, height) => {
  const boxes = [...name].map((ch) => letterBox(ch, glyphs));
  const H = wordRange(boxes).y1 - wordRange(boxes).y0;
  const widths = boxes.map((b) => b.x1 - b.x0);
  const fit = fitName(widths, H, { width, height });
  // every row, at that letter height, really fits across (narrow letters at 88)
  for (const row of fit.rows) {
    const span = row.reduce((s, i) => s + Math.max(88, fit.g * widths[i] / H + 2 * fit.px + 4), 0) + (row.length - 1) * 12;
    assert.ok(span <= width + 0.01, `${name}: ${span} > ${width}`);
  }
  return fit;
};

test('a name fits its screen: one row while it reads well, else two', () => {
  // 744 × 1133 held upright, less the screen's padding and bar: about 696 × 930
  assert.equal(fitOf('Sam', 696, 930).rows.length, 1);
  assert.ok(fitOf('Sam', 696, 930).g > 200);
  assert.equal(fitOf('Jonah', 724, 930).rows.length, 1);
  const william = fitOf('William', 696, 930);         // i and l stay 88 wide: one row would be tiny
  assert.equal(william.rows.length, 2);
  assert.ok(william.g >= 110, william.g);
  assert.equal(fitOf('William', 1132, 650).rows.length, 1);    // landscape: one row
  const wide = fitOf('MMMMMMWWWWWW', 672, 800);
  assert.equal(wide.rows.length, 2);
  assert.deepEqual(wide.rows.map((r) => r.length), [6, 6]);
  assert.equal(fitOf('Al', 696, 930).rows.length, 1);  // too short to split
  // Split View, about 459 px wide: more rows rather than letters with no room (6 × 88 is already 528)
  const narrow = fitOf('MaryjaneRose', 459, 620);
  assert.ok(narrow.rows.length >= 3 && narrow.g > 30, JSON.stringify(narrow));
});

test('a copy model uses the supplied rows even for a word over seven letters', () => {
  const text = 'Watermelon';
  const indexes = [...text].map((_, i) => i);
  const single = wordSVG(text, glyphs, { rows: [indexes] });
  const three = wordSVG(text, glyphs, { rows: [indexes.slice(0, 4), indexes.slice(4, 7), indexes.slice(7)] });
  const groups = (svg) => svg.split(/<g transform="translate\([^)]+\)">/).slice(1)
    .map((row) => (row.match(/scale\(/g) || []).length);
  assert.deepEqual(groups(single), [10]);
  assert.deepEqual(groups(three), [4, 3, 3]);
});

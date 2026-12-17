import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { BUS_ICON, EMBLEM, ROWS, ledText, scale2x } from './led.js';
import { routes } from './bus.js';

test('every sign Bus stop draws has its glyphs, digits in 8-dot cells and characters in 16', () => {
  const texts = [...Object.values(routes).map((r) => r.digits ?? r.hanzi), EMBLEM + '忠孝幹線', EMBLEM + '敦化幹線',
    '即將進站', BUS_ICON + '即將進站', '尚未發車', '末班車已過', '今日未營運', ...Array.from({ length: 99 }, (_, m) => `${m + 1}分`)];
  for (const t of texts) {
    const line = ledText(t), big = ledText(t, { big: true });
    const advance = [...t].reduce((n, ch) => n + (/\d/.test(ch) ? 8 : 16), 0);
    assert.equal(line.w, advance - 1, t);
    assert.equal(line.h, ROWS);
    assert.deepEqual([big.w, big.h], [2 * advance - 2, 2 * ROWS], t);
    assert.ok(line.dots.every(([x, y]) => x >= 0 && x < line.w && y >= 0 && y < ROWS), t);
  }
  assert.throws(() => ledText('A'), /no LED glyph/);
});

test('each glyph is lit, inside its cell, and distinct', () => {
  const chars = [...'0123456789忠孝幹線敦化區分即將進站尚未發車末班已過今日營運', EMBLEM, BUS_ICON];
  const seen = new Set();
  for (const ch of chars) {
    const { dots } = ledText(ch);
    assert.ok(dots.length > 10, ch);
    const key = dots.map((d) => d.join()).join(';');
    assert.ok(!seen.has(key), ch);
    seen.add(key);
    // a digit keeps its cell's last column and first and last rows dark, so neighbours never touch
    if (/\d/.test(ch)) assert.ok(dots.every(([x, y]) => x < 7 && y >= 1 && y <= 14), ch);
    else assert.ok(dots.every(([x, y]) => x < 15 && y < 15), ch);
  }
  // the emblem's three colours, the bus icon's two; text is one colour
  assert.deepEqual([...new Set(ledText(EMBLEM).dots.map((d) => d[2]))].sort(), ['b', 'g', 'o']);
  assert.deepEqual([...new Set(ledText(BUS_ICON).dots.map((d) => d[2]))].sort(), ['b', 'w']);
  assert.deepEqual([...new Set(ledText('262').dots.map((d) => d[2]))], ['#']);
});

test('Scale2x doubles a dot into four and smooths a diagonal step', () => {
  assert.deepEqual(scale2x(['#']), ['##', '##']);
  // a one-dot diagonal stays one line of dots at double size, without the square corners a plain doubling has
  assert.deepEqual(scale2x(['#.', '.#']), ['##..', '###.', '.###', '..##']);
  assert.deepEqual(scale2x(['..', '..']), ['....', '....', '....', '....']);
});

// Each glyph as approved from screenshots against photos (2026-12-16). Changing a bitmap on purpose means updating its
// line here, after a look; a swapped or stray edit (6 for 9, a dot lost) fails.
const APPROVED = {
  '0': '9f8392eccfd5',
  '1': '9e70c2f5411c',
  '2': '6a5f25f35c78',
  '3': '16df7fa9767a',
  '4': '9e4cb459a9fc',
  '5': '4187ad70c1f7',
  '6': 'ac2c8e9ae128',
  '7': '79a7f105b541',
  '8': '585e63bad5b3',
  '9': 'e808fb2dce1d',
  '忠': '1a753d71f11d',
  '孝': '8610b3e3d9b4',
  '幹': 'f9a917bc1b60',
  '線': '2d0bcba3cdc0',
  '敦': '690d8a5b9a53',
  '化': 'ac6fefd8a6e9',
  '分': 'b5216937a138',
  '即': '21d72116bbb9',
  '將': '868d363abbd9',
  '進': '0866c76572bd',
  '站': '2c899189c7a2',
  '尚': '620b7f7e1334',
  '未': 'a8ec219397fb',
  '發': '85002fad4d60',
  '車': '68c8a355ff71',
  '末': '41413d7a1926',
  '班': 'b87db772f8f2',
  '已': '91675679d404',
  '過': '80b4e273bf27',
  '今': '34914a3dbe42',
  '日': '1918bdf02e92',
  '營': 'f6c69c9194f5',
  '運': '1522d3bd1b04',
  '區': '3ed9f0b936e0',                   // 262區 (2026-12-17)
  [EMBLEM]: '8dd93f7f313b',
  [BUS_ICON]: '6d6bde7d28a0',
};

test('every glyph is the approved bitmap', () => {
  const pins = Object.fromEntries([...'0123456789忠孝幹線敦化區分即將進站尚未發車末班已過今日營運', EMBLEM, BUS_ICON].map((ch) =>
    [ch, createHash('sha256').update(JSON.stringify(ledText(ch).dots)).digest('hex').slice(0, 12)]));
  assert.deepEqual(pins, APPROVED);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LED, busSVG, routeSign, statusText, stopSVG } from './bus-art.js';
import { routes } from './bus.js';
import { EMBLEM, ledText } from './led.js';

/** Each [data-led] group in an SVG string: its text, and its lit dots as "x,y" → fill. */
function leds(svg) {
  return [...svg.matchAll(/<g data-led="([^"]*)">(.*?)<\/g>/g)].map(([, text, inner]) => {
    const dots = new Map();
    for (const [, d, fill] of inner.matchAll(/<path d="([^"]*)" fill="([^"]*)"\/>/g)) {
      for (const [, x, y] of d.matchAll(/M(\d+)\.08 (\d+)\.5a/g)) dots.set(`${x},${y}`, fill);
    }
    return { text, dots };
  });
}
const want = (text, big) => ledText(text, { big }).dots.map(([x, y, k]) => [`${x},${y}`, k]);

test('the card and every bus show the route as its bus does, dot for dot', () => {
  for (const [id, r] of Object.entries(routes)) {
    const text = r.digits ?? EMBLEM + r.hanzi;
    for (const svg of [routeSign(id), busSVG(id)]) {
      const [sign, ...rest] = leds(svg);
      assert.equal(rest.length, 0, id);
      assert.equal(sign.text, text, id);
      const dots = want(text, true);
      assert.deepEqual([...sign.dots.keys()].sort(), dots.map(([p]) => p).sort(), id);
      const fills = new Set(dots.map(([p]) => sign.dots.get(p)));
      // a number in one lit colour; a trunk line's name in one, its emblem in three (blue shared): never the panel's
      assert.equal(fills.size, r.digits ? 1 : 3, id);
      assert.ok(![...fills].includes(LED), id);
    }
  }
});

test('the board draws each row as LED text, the minutes or status right-aligned', () => {
  const rows = [{ route: '262', minutes: 0, status: null }, { route: 'zhongxiao', minutes: 7, status: null },
    { route: '905', minutes: 42, status: 'notyet' }, { route: '688', minutes: null, status: 'last' },
    { route: '913', minutes: null, status: 'none' }, { route: '204', minutes: 30, status: null }];
  for (const kind of ['curb', 'island']) {
    const signs = leds(stopSVG(kind, rows));
    assert.deepEqual(signs.map((s) => s.text),
      ['262', '即將進站', '忠孝幹線', '7分', '905', '尚未發車', '688', '末班車已過', '913', '今日未營運', '204', '30分']);
    for (const s of signs) assert.deepEqual([...s.dots.keys()].sort(), want(s.text, false).map(([p]) => p).sort(), s.text);
    const shifts = [...stopSVG(kind, rows).matchAll(/<g transform="translate\(([\d.]+) ([\d.]+)\)">/g)].map((m) => [+m[1], +m[2]]);
    assert.deepEqual(shifts.map(([, y]) => y), [0, 0, 20, 20, 40, 40, 60, 60, 80, 80, 100, 100]);
    shifts.filter((_, i) => i % 2).forEach(([x], i) => assert.equal(x + ledText(signs[2 * i + 1].text).w, 152));
    assert.ok(shifts.filter((_, i) => i % 2 === 0).every(([x]) => x === 0));
  }
});

test('a board row says the bus at the stop, its minutes, or its status', () => {
  assert.equal(statusText({ minutes: 0, status: null }), '即將進站');
  assert.equal(statusText({ minutes: 30, status: null }), '30分');
  assert.equal(statusText({ minutes: 31, status: 'notyet' }), '尚未發車');
  assert.equal(statusText({ minutes: null, status: 'last' }), '末班車已過');
  assert.equal(statusText({ minutes: null, status: 'none' }), '今日未營運');
});

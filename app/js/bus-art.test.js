import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BLINK_MS, LED, ROW_COLOURS, arriveSign, busSVG, fareSVG, routeSign, statusText, stopSVG } from './bus-art.js';
import { routes } from './bus.js';
import { BUS_ICON, EMBLEM, ledText } from './led.js';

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

test('the fare reader: lights, a screen and a pad, and a card to move onto it; nothing to read', () => {
  for (const part of ['class="fare-card"', 'class="fare-green"', 'class="fare-lit"']) assert.ok(fareSVG.includes(part), part);
  assert.ok(!/<text|data-led/.test(fareSVG));          // no fare, no balance (calm rule 4): the light says it's done
});

test('liveries: 262 and its short-turn run in the electric 262 green, trunk lines blue, the rest as they were', () => {
  const skirt = (id) => busSVG(id).match(/<path d="M8 120 [^"]*" fill="(#[0-9a-f]{6})"/)[1];
  // Pinned on 2026-12-17 (262區 joined without shifting any other route's colour).
  assert.deepEqual(Object.fromEntries(Object.keys(routes).map((id) => [id, skirt(id)])), {
    204: '#c98b6b', 212: '#6f8fad', 254: '#d4b36a', 262: '#7f9f7b', 279: '#8f9f88', 282: '#c98b6b', 288: '#6f8fad',
    299: '#d4b36a', 306: '#a8705a', 307: '#8f9f88', 605: '#c98b6b', 630: '#6f8fad', 652: '#d4b36a', 668: '#a8705a',
    675: '#8f9f88', 688: '#c98b6b', 707: '#6f8fad', 905: '#d4b36a', 913: '#a8705a', zhongxiao: '#5f82a3',
    '262-shuttle': '#7f9f7b', dunhua: '#5f82a3',
  });
});

test('the board draws each row as LED text, the minutes or status right-aligned', () => {
  const rows = [{ route: '262', minutes: 0, status: null }, { route: 'zhongxiao', minutes: 7, status: null },
    { route: '905', minutes: 42, status: 'notyet' }, { route: '688', minutes: null, status: 'last' },
    { route: '913', minutes: null, status: 'none' }, { route: '204', minutes: 30, status: null }];
  for (const kind of ['curb', 'island']) {
    const all = leds(stopSVG(kind, rows)), signs = all.filter((s) => !s.text.startsWith(BUS_ICON));
    assert.deepEqual(signs.map((s) => s.text),
      ['262', '即將進站', '忠孝幹線', '7分', '905', '尚未發車', '688', '末班車已過', '913', '今日未營運', '204', '30分']);
    for (const s of all) assert.deepEqual([...s.dots.keys()].sort(), want(s.text, false).map(([p]) => p).sort(), s.text);
    const shifts = [...stopSVG(kind, rows).matchAll(/<g transform="translate\(([\d.]+) ([\d.]+)\)"( data-arrive)?>/g)]
      .map((m) => [+m[1], +m[2], !!m[3]]);
    assert.deepEqual(shifts.map(([, y]) => y), [0, 0, 20, 20, 40, 40, 60, 60, 80, 80, 100, 100]);
    assert.deepEqual(shifts.map(([, , a]) => a).flatMap((a, i) => (a ? [i] : [])), [1]);   // only the bus coming now
    // each row in its colour, green, blue, amber in turn, the minutes too; a status red
    const [green, blue, amber, red] = ['#8fbf72', '#7ba5dc', '#e2a54f', '#e2694f'];
    assert.deepEqual(ROW_COLOURS, [green, blue, amber]);
    assert.deepEqual(signs.map((s) => [...new Set(s.dots.values())]), [
      [green], [red], [blue], [blue], [amber], [red], [green], [red], [blue], [red], [amber], [amber]]);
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

test('the bus coming now has a lead-in: the bus icon and 即將進站, clipped to the status column, hidden at first', () => {
  const rows = [{ route: '204', minutes: 5, status: null }, { route: '262', minutes: 0, status: null }];
  const lead = ledText(BUS_ICON + '即將進站');
  for (const kind of ['curb', 'island']) {
    const svg = stopSVG(kind, rows);
    const m = [...svg.matchAll(/<svg class="board-marquee" x="(\d+)" y="(\d+)" width="(\d+)" height="16" overflow="hidden"><g data-w="(\d+)" visibility="hidden">/g)];
    assert.deepEqual(m.map((x) => x.slice(1).map(Number)), [[72, 20, 80, lead.w]]);   // row 2's status column
    const sign = leds(svg).find((s) => s.text === BUS_ICON + '即將進站');
    assert.deepEqual([...sign.dots.keys()].sort(), lead.dots.map(([x, y]) => `${x},${y}`).sort());
    assert.equal(new Set(sign.dots.values()).size, 3);                  // the icon's blue and pale wheels, red text
  }
  assert.ok(!stopSVG('curb', [{ route: '204', minutes: 5, status: null }]).includes('board-marquee'));
});

test('the lead-in scrolls in from the right a dot at a time, then 即將進站 blinks three times and stays', () => {
  const w = 79, scroll = (80 + w) * 1000 / 50;                          // 3.18 s at 50 dots a second
  assert.deepEqual(arriveSign(0, w), { x: 80, lit: false, done: false });          // just outside the column
  assert.equal(arriveSign(1000, w).x, 30);
  assert.equal(arriveSign(1019, w).x, 30);
  assert.equal(arriveSign(1020, w).x, 29);
  assert.equal(arriveSign(scroll - 1, w).x, 80 - Math.floor((scroll - 1) / 20));   // its last column still in
  assert.deepEqual(arriveSign(scroll, w), { x: null, lit: false, done: false });
  const runs = [];
  for (let t = scroll; t < scroll + 3000; t += 10) {
    const s = arriveSign(t, w);
    assert.equal(s.x, null);
    if (runs.at(-1)?.lit !== s.lit) runs.push({ lit: s.lit, from: t, done: s.done });
  }
  assert.deepEqual(runs.map((r) => r.lit), [false, true, false, true, false, true, false, true]);
  assert.ok(runs.slice(2, -1).every((r, i) => Math.abs(r.from - runs[i + 1].from - BLINK_MS) < 11));
  assert.ok(runs.at(-1).done && !runs.at(-2).done);
  assert.deepEqual(arriveSign(Infinity, w), { x: null, lit: true, done: true });
});

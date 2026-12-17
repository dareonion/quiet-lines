import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AT_STOP, NOT_YET, advance, arrivals, boardOrder, busStems, crossing, rotation, routes, startRound, stopAt, stops,
  waitDeck,
} from './bus.js';
import { seeded } from './random.js';

test('the first two stops share 262, the third waits for 668, and every route has a sign and its clips', () => {
  assert.deepEqual(stops, [
    { id: 'a', kind: 'curb', wanted: ['262', '299', '204', 'zhongxiao', '262-shuttle'], passing: ['212', '605'] },
    { id: 'b', kind: 'island', wanted: ['262', '254', '630', '262-shuttle'],
      passing: ['688', '707', '905', '913', 'dunhua'] },
    { id: 'c', kind: 'island', wanted: ['668'], passing: ['279', '282', '288', '306', '307', '652', '675'] },
  ]);
  // A every other round, B and C in turn between: every stop gets its turn.
  assert.deepEqual(rotation, ['a', 'b', 'a', 'c']);
  assert.deepEqual(new Set(rotation), new Set(stops.map((s) => s.id)));
  const digits = ['262', '299', '204', '212', '605', '254', '630', '688', '707', '905', '913',
    '668', '279', '282', '288', '306', '307', '652', '675'];
  assert.deepEqual(routes, {
    ...Object.fromEntries(digits.map((id) => [id, { digits: id }])),
    zhongxiao: { hanzi: '忠孝幹線' }, dunhua: { hanzi: '敦化幹線' },
    '262-shuttle': { digits: '262區' },                            // the 262's short-turn run, 區 after its number
  });
  const wanted = ['262', '299', '204', 'zhongxiao', '254', '630', '262-shuttle', '668'];
  assert.deepEqual(busStems().sort(), [
    ...Object.keys(routes).map((id) => `bus.num.${id}`),
    ...wanted.flatMap((id) => [`bus.ask.${id}`, `bus.here.${id}`]),
  ].sort());
});

// The next n buses (the one coming now first) and their minutes from now, one advance at a time.
function upcoming(state, n = 4) {
  const rows = [];
  let minutes = 0;
  for (let i = 0; i < n; i++) {
    if (i > 0) {
      state = advance(state);
      minutes += state.gap;
    }
    rows.push({ route: state.route, minutes });
  }
  return rows;
}

test('each stop deals every wanted route before refilling, with no repeat at the boundary', () => {
  for (const { id, wanted } of stops) {
    const random = seeded(id);
    let previous;
    const orders = new Set();
    for (let i = 0; i < 100; i++) {
      const deck = waitDeck(id, previous, random);
      assert.deepEqual([...deck].sort(), [...wanted].sort());
      if (wanted.length > 1) assert.notEqual(deck[0], previous);   // a stop with one bus to wait for repeats it
      orders.add(deck.join());
      previous = deck.at(-1);
    }
    if (wanted.length > 2) assert.ok(orders.size > 1);
  }
});

for (const stop of stops) {
  for (const wanted of stop.wanted) {
    test(`waiting for ${wanted} at stop ${stop.id}`, () => {
      const random = seeded(stop.id + wanted);
      for (const soon of [true, false]) {
        const firstIndices = new Set();
        for (let round = 0; round < 80; round++) {
          const state = startRound({ stop: stop.id, wanted, soon, random });
          const rows = upcoming(state);
          const first = rows.findIndex((row) => row.route === wanted);
          firstIndices.add(first);
          assert.equal(new Set(rows.slice(0, first).map((row) => row.route)).size, first);
        }
        assert.deepEqual(firstIndices, new Set(soon ? [0, 1] : [1, 2, 3]));
      }

      // A long round with nothing out, so every route comes.
      let state = startRound({ stop: stop.id, wanted, random });
      while (state.out) state = startRound({ stop: stop.id, wanted, random });
      const seen = new Set(), returns = new Set(), gaps = new Set(), etas = new Set();
      const between = new Set();
      for (let bus = 0; bus < 3000; bus++) {
        const rows = arrivals(state);
        assert.deepEqual(rows.map((r) => r.route), boardOrder(stop.id));
        assert.deepEqual(rows.find((r) => r.route === state.route), { route: state.route, minutes: 0, status: null });
        assert.equal(rows.filter((r) => r.minutes === 0).length, 1);
        for (const r of rows) {
          etas.add(r.minutes);
          assert.equal(r.status, r.minutes > NOT_YET ? 'notyet' : null);   // far off: 尚未發車, still counting down
        }
        assert.equal(state.isWanted, state.route === wanted);
        if (state.isWanted) {
          if (seen.has(wanted)) returns.add(between.size);
          between.clear();
        } else {
          assert.ok(!between.has(state.route));
          between.add(state.route);
          assert.ok(between.size <= (seen.has(wanted) ? 2 : 3));
        }
        seen.add(state.route);
        const next = advance(state);
        gaps.add(next.gap);
        assert.deepEqual(arrivals(state), rows);                  // looking ahead consumes nothing
        // Each prediction counts down to the bus that really comes: every route but the one that just went
        // is due the gap sooner.
        for (const r of arrivals(next)) {
          if (r.route !== state.route) assert.equal(r.minutes, rows.find((o) => o.route === r.route).minutes - next.gap);
        }
        state = next;
      }
      assert.deepEqual(returns, new Set([1, 2]));
      assert.deepEqual(gaps, new Set([2, 3, 4]));
      assert.deepEqual(seen, new Set([...stop.wanted, ...stop.passing]));
      // Every running route has a time, however far off (82 minutes has been seen at C; the board says 尚未發車).
      assert.ok([...etas].every((m) => Number.isInteger(m) && m >= 0), [...etas]);
    });
  }
}

test('the board lists every route in rough numerical order, the trunk lines last', () => {
  assert.deepEqual(boardOrder('a'), ['204', '212', '262', '262-shuttle', '299', '605', 'zhongxiao']);
  assert.deepEqual(boardOrder('b'), ['254', '262', '262-shuttle', '630', '688', '707', '905', '913', 'dunhua']);
  assert.deepEqual(boardOrder('c'), ['279', '282', '288', '306', '307', '652', '668', '675']);
});

test('some rounds one passing route is out: the board says so and it never comes', () => {
  for (const stop of stops) {
    const random = seeded(`out ${stop.id}`), kinds = new Set(), routesOut = new Set();
    let none = 0;
    for (let round = 0; round < 200; round++) {
      const wanted = stop.wanted[round % stop.wanted.length];
      let state = startRound({ stop: stop.id, wanted, random });
      if (!state.out) { none++; continue; }
      const { route, status } = state.out;
      kinds.add(status);
      routesOut.add(route);
      assert.ok(stop.passing.includes(route) && !stop.wanted.includes(route), route);
      for (let bus = 0; bus < 60; bus++) {
        assert.notEqual(state.route, route);
        const rows = arrivals(state);
        assert.deepEqual(rows.find((r) => r.route === route), { route, minutes: null, status });
        assert.ok(rows.every((r) => r.route === route || Number.isInteger(r.minutes)), rows);
        assert.deepEqual(advance(state).out, state.out);                 // the same all round
        state = advance(state);
      }
    }
    assert.ok(none > 60 && none < 140, none);                          // about half the rounds
    assert.deepEqual(kinds, new Set(['last', 'none']));
    assert.deepEqual(routesOut, new Set(stop.passing));
  }
});

test('a far-off bus says 尚未發車 until it is NOT_YET minutes away, then counts down in minutes', () => {
  let changed = 0;
  for (let round = 0; round < 50 && changed < 3; round++) {
    let state = startRound({ stop: 'b', wanted: '254', random: seeded(`far ${round}`) });
    for (let bus = 0; bus < 40; bus++) {
      const before = arrivals(state), next = advance(state), after = arrivals(next);
      for (const r of after) {
        const was = before.find((o) => o.route === r.route);
        if (was.status === 'notyet' && r.status === null) {
          assert.ok(was.minutes > NOT_YET && r.minutes <= NOT_YET && r.minutes === was.minutes - next.gap, [was, r]);
          changed++;
        }
      }
      state = next;
    }
  }
  assert.ok(changed >= 3, changed);
});

test('a crossing comes in from off the left, is slowest at the stop, and leaves off the right', () => {
  const lane = 840, bus = 550, stop = stopAt(lane, bus);
  assert.equal(crossing(0, lane, bus), -bus);
  assert.equal(crossing(AT_STOP, lane, bus), stop);
  assert.equal(crossing(1, lane, bus), lane);
  assert.equal(crossing(-1, lane, bus), -bus);
  assert.equal(crossing(2, lane, bus), lane);
  const steps = 200, speeds = [];
  for (let i = 1; i <= steps; i++) {
    const v = crossing(i / steps, lane, bus) - crossing((i - 1) / steps, lane, bus);
    assert.ok(v > 0, `moving forward at ${i}`);                    // never stops, never backs up
    speeds.push(v);
  }
  const slowest = speeds.indexOf(Math.min(...speeds));
  assert.ok(Math.abs(slowest / steps - AT_STOP) <= 1 / steps + 1e-9, slowest);
  const average = (lane + bus) / steps;
  assert.ok(Math.min(...speeds) >= 0.15 * average && Math.min(...speeds) <= 0.3 * average);
});

test('the arrivals match advancing one bus at a time', () => {
  const options = { stop: 'b', wanted: '254' };
  const rows = arrivals(startRound({ ...options, random: seeded('long board') }));
  let state = startRound({ ...options, random: seeded('long board') }), minutes = 0;
  const firsts = new Map();
  while (firsts.size < rows.filter((r) => r.minutes !== null).length) {
    if (!firsts.has(state.route)) firsts.set(state.route, minutes);
    state = advance(state);
    minutes += state.gap;
  }
  assert.deepEqual(rows, boardOrder('b').map((route) => route === state.out?.route
    ? { route, minutes: null, status: state.out.status }
    : { route, minutes: firsts.get(route), status: firsts.get(route) > NOT_YET ? 'notyet' : null }));
});

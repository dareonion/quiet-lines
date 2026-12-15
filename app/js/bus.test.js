import { test } from 'node:test';
import assert from 'node:assert/strict';
import { advance, board, busStems, routes, startRound, stops, waitDeck } from './bus.js';
import { seeded } from './random.js';

test('both stops share 262 and every route has a sign and the clips it uses', () => {
  assert.deepEqual(stops, [
    { id: 'a', kind: 'curb', wanted: ['262', '299', '204', 'zhongxiao'], passing: ['212', '605'] },
    { id: 'b', kind: 'island', wanted: ['262', '254'], passing: ['630', '688', '707', '905', '913', 'dunhua'] },
  ]);
  const digits = ['262', '299', '204', '212', '605', '254', '630', '688', '707', '905', '913'];
  assert.deepEqual(routes, {
    ...Object.fromEntries(digits.map((id) => [id, { digits: id }])),
    zhongxiao: { hanzi: '忠孝幹線' }, dunhua: { hanzi: '敦化幹線' },
  });
  const wanted = ['262', '299', '204', 'zhongxiao', '254'];
  assert.deepEqual(busStems().sort(), [
    ...Object.keys(routes).map((id) => `bus.num.${id}`),
    ...wanted.flatMap((id) => [`bus.ask.${id}`, `bus.here.${id}`]),
  ].sort());
});

test('each stop deals every wanted route before refilling, with no repeat at the boundary', () => {
  for (const { id, wanted } of stops) {
    const random = seeded(id);
    let previous;
    const orders = new Set();
    for (let i = 0; i < 100; i++) {
      const deck = waitDeck(id, previous, random);
      assert.deepEqual([...deck].sort(), [...wanted].sort());
      assert.notEqual(deck[0], previous);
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
          const rows = board(state);
          const first = rows.findIndex((row) => row.route === wanted);
          firstIndices.add(first);
          assert.equal(new Set(rows.slice(0, first).map((row) => row.route)).size, first);
        }
        assert.deepEqual(firstIndices, new Set(soon ? [0, 1] : [1, 2, 3]));
      }

      let state = startRound({ stop: stop.id, wanted, random });
      const seen = new Set(), returns = new Set(), gaps = new Set();
      const between = new Set();
      for (let tap = 0; tap < 3000; tap++) {
        const rows = board(state);
        assert.equal(rows.length, 4);
        assert.deepEqual(rows[0], { route: state.route, minutes: 0 });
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
        for (let i = 1; i < rows.length; i++) gaps.add(rows[i].minutes - rows[i - 1].minutes);

        const next = advance(state);
        assert.deepEqual(board(state), rows);
        assert.deepEqual(board(next, 3), rows.slice(1).map(({ route, minutes }) => ({
          route, minutes: minutes - rows[1].minutes,
        })));
        state = next;
      }
      assert.deepEqual(returns, new Set([1, 2]));
      assert.deepEqual(gaps, new Set([2, 3, 4]));
      assert.deepEqual(seen, new Set([...stop.wanted, ...stop.passing]));
    });
  }
}

test('a longer board predicts the same arrivals as advancing one bus at a time', () => {
  const options = { stop: 'a', wanted: '299' };
  let state = startRound({ ...options, random: seeded('long board') });
  const rows = board(startRound({ ...options, random: seeded('long board') }), 40);
  assert.equal(rows.length, 40);
  for (const { route } of rows) {
    assert.equal(state.route, route);
    state = advance(state);
  }
});

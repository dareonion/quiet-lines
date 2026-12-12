import test from 'node:test';
import assert from 'node:assert/strict';
import { findDeck, findPool, roundFits } from './find.js';
import { seeded } from './random.js';
import { wordEntries } from './words.js';

const entries = wordEntries('Bo', ['BO', 'Mommy', 'Mo', 'Kiki'].map((text, id) => ({ text, id })));

test('the name represents its spelling, and a full picker has no room for Find', () => {
  const pool = findPool(entries, 2, true);
  assert.deepEqual(pool.map((w) => w.text), ['Bo', 'Mommy', 'Mo', 'Kiki']);
  assert.equal(pool[0].id, 'name');
  assert.deepEqual(findPool(entries, 0, true), []);
  assert.deepEqual(findPool(entries, 3, false), []);
  assert.deepEqual(findPool(entries.slice(0, 2), 2, true), []);
  const eleven = [...entries, ...Array(6).fill(entries[0])];
  assert.deepEqual(findPool(eleven, 3, true), pool);
  assert.deepEqual(findPool([...eleven, entries[0]], 3, true), []);
});

test('each spelling is asked once per cycle, changes position, and never repeats at the join', () => {
  for (const count of [2, 3]) {
    const pool = findPool(entries, count, true), next = findDeck(seeded('find'));
    let last;
    const positions = new Set();
    for (let cycle = 0; cycle < 20; cycle++) {
      const targets = new Set();
      for (let i = 0; i < pool.length; i++) {
        const round = next(pool, count);
        assert.equal(round.choices.length, count);
        assert.equal(new Set(round.choices.map((w) => w.text.toLowerCase())).size, count);
        assert.ok(roundFits(round, pool, count));
        positions.add(round.choices.indexOf(round.target));
        assert.notEqual(round.target.text, last);
        last = round.target.text;
        targets.add(last);
      }
      assert.equal(targets.size, pool.length);
    }
    assert.deepEqual([...positions].sort(), [...Array(count).keys()]);
  }
});

test('a smaller pool gives fewer choices, and a rename or removal makes the old round stale', () => {
  const pool = findPool(entries.slice(0, 3), 3, true);
  const round = findDeck(seeded('two'))(pool, 3);
  assert.ok(roundFits(round, pool, 3));
  assert.equal(round.choices.length, 2);
  assert.ok(!roundFits(round, pool.slice(1), 3));
  assert.ok(!roundFits(round, [{ ...pool[0], text: 'BO' }, pool[1]], 3));
  assert.ok(!roundFits(round, [{ ...pool[0], id: 'replacement' }, pool[1]], 3));
});

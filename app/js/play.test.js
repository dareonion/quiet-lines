import { test } from 'node:test';
import assert from 'node:assert/strict';
import { availableActivities, berryGrid, bowlLimit, changeDucks, dealDots, duckAmount, requestDeck, supplySize } from './play.js';
import { armPrompt, takePrompt } from './prompt.js';
import { seeded } from './random.js';

test('six cards cover the quantities and arrangements, with clear space around every dot', () => {
  const random = seeded('dots');
  const orders = new Set();
  for (let round = 0; round < 100; round++) {
    const cards = dealDots(random);
    assert.equal(cards.length, 6);
    assert.equal(new Set(cards.map((c) => c.n)).size, 5);
    assert.equal(new Set(cards.map((c) => c.pattern)).size, 4);
    assert.equal(new Set(cards.map((c) => c.n + c.pattern)).size, 6);
    orders.add(cards.map((c) => c.n).join(''));
    for (const { n, dots, radius } of cards) {
      assert.equal(dots.length, n);
      dots.forEach(([x, y], i) => {
        assert.ok(x >= radius && x <= 120 - radius && y >= radius && y <= 80 - radius);
        for (const [a, b] of dots.slice(0, i)) assert.ok(Math.hypot(x - a, y - b) > 2 * radius);
      });
    }
  }
  assert.ok(orders.size > 1);
});

test('each bowl limit has two spare berries and a shuffled cycle without immediate repeats', () => {
  const random = seeded('bowl');
  assert.equal(bowlLimit({}), 5);
  assert.equal(bowlLimit({ bowl: 20 }), 5);   // not a choice: back to the default
  for (const [limit, supply] of [[3, 5], [5, 7], [10, 12], [15, 17]]) {
    assert.equal(bowlLimit({ bowl: limit }), limit);
    assert.equal(supplySize(limit), supply);
    let previous;
    for (let round = 0; round < 50; round++) {
      const deck = requestDeck(limit, previous, random);
      assert.deepEqual([...deck].sort((a, b) => a - b), Array.from({ length: limit }, (_, i) => i + 1));
      assert.notEqual(deck[0], previous);
      previous = deck.at(-1);
    }
  }
});

test('each tray has a place for every strawberry, in rows that fit a wide and a tall iPad', () => {
  assert.deepEqual(berryGrid(5), { wide: [5, 1], tall: [5, 1] });
  assert.deepEqual(berryGrid(7), { wide: [4, 2], tall: [4, 2] });
  assert.deepEqual(berryGrid(12), { wide: [6, 2], tall: [6, 2] });
  assert.deepEqual(berryGrid(17), { wide: [9, 2], tall: [6, 3] });
  for (const supply of [5, 7, 12, 17]) {
    for (const [cols, rows] of Object.values(berryGrid(supply))) {
      assert.ok(cols * rows >= supply && cols * (rows - 1) < supply, `${supply}: ${cols} × ${rows}`);
    }
  }
});

test('the pond stops at either shore and uses the counting phrase for three', () => {
  for (let n = 0; n <= 10; n++) {
    assert.equal(changeDucks(n, 1), n === 10 ? 10 : n + 1);
    assert.equal(changeDucks(n, -1), n === 0 ? 0 : n - 1);
    assert.equal(duckAmount(n), n === 3 ? 'count.3' : `ducks.${n}`);
  }
});

test('activities require all reachable clips in each selected language, including spare berries', () => {
  const en = { lang: 'en', bowl: 5 };
  const both = { ...en, lang: 'both' };
  const onlyEnglish = (id) => id.endsWith('.en');
  assert.deepEqual(availableActivities(onlyEnglish, en), ['dots', 'bowl', 'pond']);
  assert.deepEqual(availableActivities(onlyEnglish, both), []);
  for (const missing of ['bowl.ask.5.zh', 'bowl.has.0.en', 'bowl.has.7.en', 'num.7.zh']) {
    assert.deepEqual(availableActivities((id) => id !== missing, both), ['dots', 'pond']);
  }
  assert.deepEqual(availableActivities((id) => id !== 'num.5.en', en), ['pond']);
  assert.deepEqual(availableActivities((id) => id !== 'count.3.zh', both), ['dots', 'bowl']);
  assert.deepEqual(availableActivities((id) => id !== 'num.12.en', { ...en, bowl: 10 }), ['dots', 'pond']);
  for (const missing of ['bowl.ask.15.en', 'bowl.has.17.en', 'num.17.en']) {
    assert.deepEqual(availableActivities((id) => id.endsWith('.en') && id !== missing, { ...en, bowl: 15 }), ['dots', 'pond']);
    assert.deepEqual(availableActivities((id) => id.endsWith('.en') && id !== missing, { ...en, bowl: 10 }), ['dots', 'bowl', 'pond']);
  }
  // "Just right. Thank you!" is a nicety: a copy that hasn't recorded it still offers Bear's bowl.
  assert.deepEqual(availableActivities((id) => id.endsWith('.en') && !id.startsWith('bowl.right'), en), ['dots', 'bowl', 'pond']);
});

test('only the tapped destination speaks, and a history visit stays quiet', () => {
  const bowl = '#/play/bowl';
  assert.equal(takePrompt(bowl), false);
  armPrompt(bowl);
  assert.equal(takePrompt(bowl), true);
  assert.equal(takePrompt(bowl), false);
  armPrompt(bowl);
  assert.equal(takePrompt('#/'), false);
  assert.equal(takePrompt(bowl), false);
});

test('the pond says each language whole: the change, then the amount', async () => {
  const { pondClips } = await import('./play.js');
  assert.deepEqual(pondClips(1, 3, ['en', 'zh']), ['pond.more.en', 'count.3.en', 'pond.more.zh', 'count.3.zh']);
  assert.deepEqual(pondClips(-1, 0, ['zh']), ['pond.fewer.zh', 'ducks.0.zh']);
});

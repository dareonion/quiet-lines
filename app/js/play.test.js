import { test } from 'node:test';
import assert from 'node:assert/strict';
import { availableActivities, bowlLimit, changeDucks, COMPARE_MAX, compareDeck, comparePairs, dealDots, duckAmount,
  requestDeck, supplySize } from './play.js';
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
  for (const [limit, supply] of [[3, 5], [5, 7], [10, 12]]) {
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
  assert.deepEqual(availableActivities(onlyEnglish, en), ['dots', 'bowl', 'pond', 'compare', 'bus']);
  assert.deepEqual(availableActivities(onlyEnglish, both), []);
  for (const missing of ['bowl.ask.5.zh', 'bowl.has.0.en', 'bowl.has.7.en', 'num.7.zh']) {
    assert.deepEqual(availableActivities((id) => id !== missing, both), ['dots', 'pond', 'compare', 'bus']);
  }
  assert.deepEqual(availableActivities((id) => id !== 'num.5.en', en), ['pond', 'compare', 'bus']);   // 5 is never the smaller row
  assert.deepEqual(availableActivities((id) => id !== 'count.3.zh', both), ['dots', 'bowl', 'compare', 'bus']);
  assert.deepEqual(availableActivities((id) => id !== 'num.12.en', { ...en, bowl: 10 }), ['dots', 'pond', 'compare', 'bus']);
  const missingBus = (id) => id !== 'bus.num.dunhua.zh';
  assert.deepEqual(availableActivities(missingBus, both), ['dots', 'bowl', 'pond', 'compare']);
  assert.ok(availableActivities(missingBus, en).includes('bus'));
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

test('which has more: twelve unequal pairs up to 6, the larger at least half as many again', () => {
  assert.deepEqual(comparePairs, [[1, 2], [1, 3], [1, 4], [1, 5], [1, 6], [2, 3], [2, 4], [2, 5], [2, 6], [3, 5], [3, 6], [4, 6]]);
  for (const [small, big] of comparePairs) assert.ok(big > small && big <= COMPARE_MAX && big >= 1.5 * small);
});

test('which has more: each pair once a deck, the larger on top in half, no pair twice running', () => {
  const random = seeded('compare');
  let previous;
  const firstSides = new Set();
  for (let round = 0; round < 200; round++) {
    const deck = compareDeck(previous, random);
    assert.equal(deck.length, comparePairs.length);
    const keys = deck.map((r) => [Math.min(r.top, r.bottom), Math.max(r.top, r.bottom)].join());
    assert.deepEqual([...keys].sort(), comparePairs.map((p) => p.join()).sort());
    assert.equal(deck.filter((r) => r.top > r.bottom).length, comparePairs.length / 2);
    if (previous) assert.notEqual(keys[0], [Math.min(previous.top, previous.bottom), Math.max(previous.top, previous.bottom)].join());
    firstSides.add(deck[0].top > deck[0].bottom);
    previous = deck.at(-1);
  }
  assert.equal(firstSides.size, 2);
});

test('which has more shows only when its question, totals and counts can play', () => {
  const all = () => true;
  assert.ok(availableActivities(all, { lang: 'both' }).includes('compare'));
  const without = (id) => (clip) => clip !== id;
  assert.ok(!availableActivities(without('more.is.6.zh'), { lang: 'both' }).includes('compare'));
  assert.ok(availableActivities(without('more.is.6.zh'), { lang: 'en' }).includes('compare'));
  assert.ok(!availableActivities(without('more.ask.en'), { lang: 'en' }).includes('compare'));
  // Exactly what it can play: a self-hosted copy with these recorded offers it (5 and 6 are never smaller).
  const recorded = new Set(['more.ask.en', ...[2, 3, 4, 5, 6].map((n) => `more.is.${n}.en`), ...[1, 2, 3, 4].map((n) => `num.${n}.en`)]);
  assert.ok(availableActivities((id) => recorded.has(id), { lang: 'en' }).includes('compare'));
  recorded.delete('num.4.en');
  assert.ok(!availableActivities((id) => recorded.has(id), { lang: 'en' }).includes('compare'));
});

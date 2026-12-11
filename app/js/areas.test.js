import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageCount, pageOf, pageRange } from './areas.js';

const sizes = (n) => Array.from({ length: pageCount(n) }, (_, p) => pageRange(n, p)).map(([a, b]) => b - a);

test('pages hold up to 12 and are spread evenly', () => {
  assert.deepEqual(sizes(11), [11]);
  assert.deepEqual(sizes(41), [11, 10, 10, 10]);  // 0–10, 11–20, 21–30, 31–40
  assert.deepEqual(sizes(13), [7, 6]);        // shapes
  assert.deepEqual(sizes(26), [9, 9, 8]);     // A–Z
  assert.deepEqual(sizes(31), [11, 10, 10]);  // 中文
  for (let n = 1; n <= 60; n++) {
    const s = sizes(n);
    assert.equal(s.reduce((a, b) => a + b), n);
    assert.ok(Math.max(...s) <= 12 && Math.max(...s) - Math.min(...s) <= 1, `${n}: ${s}`);
  }
});

test('an item goes back to the page that shows it', () => {
  for (const n of [11, 13, 26, 31, 41]) {
    for (let p = 0; p < pageCount(n); p++) {
      const [a, b] = pageRange(n, p);
      for (let i = a; i < b; i++) assert.equal(pageOf(n, i), p, `${n} items, item ${i}`);
    }
  }
});

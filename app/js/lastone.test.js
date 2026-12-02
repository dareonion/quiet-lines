// Last one's states (lastone.js): only the parent's button, his tile and moon taps, and the parent
// area opening change them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, lastOne, next } from './lastone.js';

test('armed, then out at a Home tile, then asleep at the moon', () => {
  assert.equal(next('off', 'arm'), 'armed');
  assert.equal(next('armed', 'tile'), 'out');
  assert.equal(next('out', 'moon'), 'asleep');
});

test('a tap out of turn changes nothing', () => {
  assert.equal(next('off', 'tile'), 'off');
  assert.equal(next('off', 'moon'), 'off');
  assert.equal(next('armed', 'moon'), 'armed');     // a Home button before he has picked: there is none
  assert.equal(next('out', 'tile'), 'out');         // back on Home some other way: still his last one
  assert.equal(next('asleep', 'tile'), 'asleep');
  assert.equal(next('asleep', 'moon'), 'asleep');
});

test('the parent area opening ends it from any state, and arming starts over', () => {
  for (const s of ['off', 'armed', 'out', 'asleep']) {
    assert.equal(next(s, 'parent'), 'off');
    assert.equal(next(s, 'arm'), 'armed');
  }
});

function memoryStore() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
}

test('kept in storage; off leaves nothing behind', () => {
  const s = memoryStore();
  assert.equal(lastOne(s), 'off');
  act('arm', s);
  act('tile', s);
  assert.equal(lastOne(s), 'out');
  assert.equal(s.m.get('toddler.lastone.v1'), 'out');
  act('parent', s);
  assert.equal(lastOne(s), 'off');
  assert.equal(s.m.size, 0);
});

test('storage that throws: it lives in memory', () => {
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } };
  assert.equal(act('arm', broken), 'armed');
  assert.equal(lastOne(broken), 'armed');
  assert.equal(act('tile', broken), 'out');
  assert.equal(act('parent', broken), 'off');
  assert.equal(lastOne(broken), 'off');
});

test('a store that fills up partway: memory decides from then on, so the moon still ends it', () => {
  const s = memoryStore();
  act('arm', s);
  act('tile', s);
  s.setItem = () => { throw new Error('QuotaExceededError'); };
  assert.equal(act('moon', s), 'asleep');
  assert.equal(s.m.get('toddler.lastone.v1'), 'out');   // what the store still holds
  assert.equal(lastOne(s), 'asleep');
  assert.equal(act('parent', s), 'off');                // removeItem still works; memory is off
  assert.equal(lastOne(s), 'off');
});

test('a working store is the truth: an unknown value, or none, is off', () => {
  const s = memoryStore();
  act('arm', s);
  act('tile', s);
  act('moon', s);                                       // this page remembers asleep
  s.m.set('toddler.lastone.v1', 'sleepy');
  assert.equal(lastOne(s), 'off');
  s.m.delete('toddler.lastone.v1');                     // a later page in the tab turned it off
  assert.equal(lastOne(s), 'off');
});

// Last one's states (lastone.js): only the parent's button or hold on Home, his tile and moon taps, and the
// parent area opening change them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, homeHeld, installLastOne, lastOne, next } from './lastone.js';

test('armed, then out at a Home tile, then asleep at the moon', () => {
  assert.equal(next('off', 'arm'), 'armed');
  assert.equal(next('armed', 'tile'), 'out');
  assert.equal(next('out', 'moon'), 'asleep');
});

test('a hold on Home makes what he is doing the last one, and is no way out of it', () => {
  assert.equal(next('off', 'here'), 'out');
  assert.equal(next('armed', 'here'), 'out');       // set in the parent area, then on a screen some other way
  assert.equal(next('out', 'here'), 'out');         // holding the moon doesn't bring the house back
  assert.equal(next('asleep', 'here'), 'asleep');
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

// ---------- the hold on Home ----------
// A page of one Home button and some other place, with node's clock in place of the real three seconds.
function page(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const listeners = {};
  const doc = { hidden: false, addEventListener: (type, fn) => (listeners[type] ??= []).push(fn) };
  const home = { isConnected: true, getBoundingClientRect: () => ({ left: 0, top: 0, right: 88, bottom: 88 }),
    closest: (s) => (s === '[data-act="home"]' ? home : null) };
  const elsewhere = { closest: () => null };
  let sets = 0;
  installLastOne(() => { sets++; }, doc);
  act('parent');                                        // off, whatever the test before left
  const fire = (type, target = home, more = {}) => {
    const e = { target, pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0, clientX: 44, clientY: 44,
      defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopImmediatePropagation() {}, ...more };
    for (const fn of listeners[type] ?? []) fn(e);
    return !e.defaultPrevented;                         // whether the button's own handler would act on it
  };
  const wait = (ms) => { now += ms; t.mock.timers.tick(ms); };
  return { doc, elsewhere, fire, wait, sets: () => sets };
}

test('a short tap on Home goes through; a hold sets it, and its lift is no tap on the moon', (t) => {
  const p = page(t);
  p.fire('pointerdown'); p.wait(1000); p.fire('pointerup');
  assert.equal(p.fire('click'), true);
  assert.equal(lastOne(), 'off');
  p.fire('pointerdown'); p.wait(2900); p.fire('pointerup');
  assert.equal(p.fire('click'), false);                  // it fell short: nothing, not Home
  p.wait(5000);
  assert.deepEqual([lastOne(), p.sets()], ['off', 0]);
  p.fire('pointerdown'); p.wait(3000);
  assert.deepEqual([lastOne(), p.sets()], ['out', 1]);
  p.fire('pointerup');
  assert.equal(p.fire('click'), false);
  assert.equal(lastOne(), 'out');
  p.fire('pointerdown'); p.wait(4000); p.fire('pointerup');   // the moon, however long he presses it
  assert.equal(p.fire('click'), true);
  assert.equal(lastOne(), 'asleep');
});

test('his finger or Pencil under the hold neither ends it nor lets its lift through', (t) => {
  for (const his of [{ pointerId: 2, isPrimary: false }, { pointerId: 2, pointerType: 'pen' }]) {
    const p = page(t);
    p.fire('pointerdown'); p.wait(1000);
    p.fire('pointerdown', p.elsewhere, his); p.fire('pointerup', p.elsewhere, his);
    p.wait(2000);
    assert.equal(lastOne(), 'out');
    p.fire('pointerdown', undefined, his);               // on the moon, and off it with no click
    p.fire('pointerup', p.elsewhere, his);
    p.fire('pointerup');
    assert.equal(p.fire('click'), false);
    assert.equal(lastOne(), 'out');
    t.mock.reset(); t.mock.timers.reset();
  }
});

test('a hold that lost its lift, slid off, was cancelled or went to the background sets nothing', (t) => {
  const ends = {
    lost: (p) => p.fire('pointerdown', p.elsewhere, { pointerId: 7 }),   // a first touch again: no finger was down
    off: (p) => p.fire('pointermove', undefined, { clientX: 200 }),
    cancelled: (p) => p.fire('pointercancel'),
    hidden: (p) => { p.doc.hidden = true; p.fire('visibilitychange'); p.doc.hidden = false; },
  };
  for (const [how, end] of Object.entries(ends)) {
    const p = page(t);
    p.fire('pointerdown'); p.wait(1000);
    assert.equal(homeHeld(), true);
    end(p);
    assert.equal(homeHeld(), false, how);
    p.wait(5000);
    assert.deepEqual([lastOne(), p.sets()], ['off', 0], how);
    p.fire('pointerup');
    t.mock.reset(); t.mock.timers.reset();
  }
});

test('a long press whose lift made no click does not swallow a later one', (t) => {
  const p = page(t);
  p.fire('pointerdown'); p.wait(2000); p.fire('pointerup');
  p.wait(700);
  assert.equal(p.fire('click'), true);                   // a key press on Home: no pointer first
});

test('a finger that slid off Home and stays down does not swallow a tap there', (t) => {
  const p = page(t), pencil = { pointerId: 2, pointerType: 'pen' };
  p.fire('pointerdown'); p.fire('pointermove', undefined, { clientX: 200 }); p.wait(2000);
  p.fire('pointerdown', p.elsewhere, pencil); p.fire('pointerup', p.elsewhere, pencil);
  p.fire('pointerdown', undefined, pencil); p.wait(100); p.fire('pointerup', undefined, pencil);
  assert.equal(p.fire('click', undefined, pencil), true);
  assert.equal(lastOne(), 'off');
});

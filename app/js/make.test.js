import test from 'node:test';
import assert from 'node:assert/strict';
import { deal, makeLayout, placeMode, snapPlace } from './make.js';
import { seeded } from './random.js';

const orientations = (w, h) => [{ w: w - 24, h: h - 132 }, { w: h - 24, h: w - 132 }];
const pairs = [[820, 1180], [768, 1024], [744, 1133], [459, 752], [459, 620]];
for (const [w, h] of pairs) {
  test(`blocks, picture and deal fit ${w} × ${h} both ways up`, () => {
    const sizes = orientations(w, h);
    for (const text of ['M', 'Bo', 'iii', 'Kiki', 'Mommy', 'MmmMmmMmmM', 'WWWWWWiiiiii']) {
      for (const picture of [false, true]) for (const wanted of ['first', 'all']) {
        const mode = placeMode(text.length, sizes, picture, wanted);
        assert.equal(mode, placeMode(text.length, sizes.slice().reverse(), picture, wanted));
        for (const size of sizes) {
          const layout = makeLayout(text.length, size, picture, mode);
          assert.ok(layout, JSON.stringify({ text, size, picture, mode }));
          const { places, slots } = layout;
          assert.equal(places.length, text.length);
          assert.equal(slots.length, mode === 'all' ? text.length : 1);
          const blocks = [...places, ...slots];
          assert.ok(blocks.every((r) => r.w >= 88 && r.h >= 88));
          if (picture) blocks.push(layout.picture);
          for (const [i, a] of blocks.entries()) {
            assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= size.w && a.y + a.h <= size.h + 1e-6);
            for (const b of blocks.slice(i + 1)) {
              assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);
            }
          }
          for (let seed = 0; seed < 12; seed++) {
            const order = deal(text, mode, seeded(String(seed)));
            assert.equal(new Set(order).size, slots.length);
            if (mode === 'all' && new Set(text).size > 1) assert.notEqual(order.map((i) => text[i]).join(''), text);
            order.forEach((index, k) => assert.equal(snapPlace(text[index], slots[k], text, places, new Set()), -1));
          }
        }
      }
    }
  });
}

test('a word that fits only upright gets First in both orientations', () => {
  const sizes = orientations(459, 752);
  assert.ok(makeLayout(10, sizes[0], true, 'all'));
  assert.equal(makeLayout(10, sizes[1], true, 'all'), null);
  assert.equal(placeMode(10, sizes, true, 'all'), 'first');
  assert.deepEqual(deal('Mommy', 'first'), [0]);
  // An identity shuffle of mostly identical letters still changes the visible order.
  assert.notEqual(deal('mmmMm', 'all', () => 0.9999).map((i) => 'mmmMm'[i]).join(''), 'mmmMm');
});

test('nearest empty letter in the same case, inclusive radius and interchangeable duplicates', () => {
  const p = (x, w = 100, h = 100) => ({ x, y: 0, w, h });
  const places = [p(0), p(110), p(220)];
  const snap = (x, used = []) => snapPlace('m', p(x), 'Mmm', places, new Set(used));
  assert.equal(snap(0), -1);                     // uppercase M
  assert.equal(snap(165.5), 2);
  assert.equal(snap(165.5, [2]), 1);
  assert.equal(snap(166, [2]), 1);               // minimum radius 56
  assert.equal(snap(166.01, [2]), -1);
  assert.equal(snap(220, [1, 2]), -1);
  const big = [p(0, 220, 160)];
  assert.equal(snapPlace('B', p(80, 220, 160), 'B', big, new Set()), 0);
  assert.equal(snapPlace('B', p(80.1, 220, 160), 'B', big, new Set()), -1);
});

test('blocks and picture stay 16 px in from the edges where there is room, and only then', () => {
  const roomy = makeLayout(5, { w: 1156, h: 688 }, true, 'all');
  const rects = [roomy.picture, ...roomy.places, ...roomy.slots];
  assert.ok(rects.every((r) => r.x >= 16 && r.y >= 16 && r.x + r.w <= 1156 - 16 && r.y + r.h <= 688 - 16));
  // Split View on its side: a 10-letter word with a picture fits First letter only without the margin.
  const tight = makeLayout(10, { w: 728, h: 327 }, true, 'first');
  assert.ok(tight);
  assert.ok([tight.picture, ...tight.places, ...tight.slots].some((r) => r.y < 16 || r.y + r.h > 327 - 16));
});

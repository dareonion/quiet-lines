import test from 'node:test';
import assert from 'node:assert/strict';
import { allPlacesFilled, deal, makeFit, makeLayout, placeMode, snapPlace, spareLetters, speakerFits } from './make.js';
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

test('spares respect case, are distinct, and leave at most twelve loose tiles', () => {
  for (const [text, mode, count] of [
    ['MOMMY', 'all', 2], ['Mommy', 'all', 2], ['AAAAAAAAAAAB', 'all', 0],
    ['AAAAAAAAAAB', 'all', 1], ['AAAAAAAAAAAB', 'first', 0], ['AAAAAAAAAAB', 'first', 2],
  ]) {
    for (let seed = 0; seed < 12; seed++) {
      const draw = () => spareLetters(text, mode, 2, seeded(String(seed)));
      const spare = draw();
      assert.equal(spare, draw());
      assert.equal(new Set(spare).size, count);
      assert.equal(spare.length, count);
      assert.equal(spare, text === text.toUpperCase() ? spare.toUpperCase() : spare.toLowerCase());
      assert.ok([...spare].every((ch) => !text.toLowerCase().includes(ch.toLowerCase())));
      const order = deal(text, mode, seeded(String(seed)), count);
      const required = mode === 'all' ? text.length : 1;
      const expected = [...Array(required).keys(), ...Array.from(spare, (_, i) => text.length + i)];
      assert.deepEqual(order.slice().sort((a, b) => a - b), expected);
      if (required > 1) assert.notEqual(order.filter((i) => i < text.length).map((i) => text[i]).join(''), text);
    }
  }
});

test('the last empty place finishes the word even with loose spares', () => {
  const tiles = [{ place: 1 }, { place: -1 }, { place: -1 }, { place: -1 }];
  assert.equal(allPlacesFilled(2, tiles), false);
  tiles[1].place = 0;
  assert.equal(allPlacesFilled(2, tiles), true);
});

for (const [w, h] of pairs) {
  test(`model, places and tray with spares fit ${w} × ${h} both ways up`, () => {
    const sizes = orientations(w, h);
    for (const [text, picture, wanted] of [
      ['MMMMMMWWWWWW', false, 'all'], ['Watermelon', true, 'first'], ['Watermelon', true, 'all'],
      ['Bo', false, 'all'], ['M', true, 'first'],
    ]) {
      const n = text.length, mode = placeMode(n, sizes, picture, wanted, 2, true);
      const allFit = sizes.every((size) => makeLayout(n, size, picture, 'all', 2, true));
      assert.equal(mode, wanted === 'all' && allFit ? 'all' : 'first');
      const spare = spareLetters(text, mode, 2, seeded(text));
      const tiles = text + spare;
      for (const area of sizes) {
        const size = { ...area };
        let layout = makeLayout(n, size, picture, mode, spare.length, true);
        // In a short Split View First can scroll; all full iPad orientations must fit as dealt.
        if (!layout) assert.ok(w < 500 && mode === 'first');
        while (!layout && size.h < 2000) {
          size.h += 88;
          layout = makeLayout(n, size, picture, mode, spare.length, true);
        }
        assert.ok(layout);
        const { model, places, slots } = layout;
        assert.equal(places.length, n);
        assert.equal(slots.length, (mode === 'all' ? n : 1) + spare.length);
        assert.ok(layout.side >= 88);
        if (picture) assert.ok(layout.picture.y + layout.picture.h < model.y);
        assert.ok(model.y + model.h < places[0].y);
        const ys = [...new Set(places.map((p) => p.y))];
        assert.deepEqual(model.lines, ys.map((y) => [...places.keys()].filter((i) => places[i].y === y)));
        const rects = [model, ...places, ...slots];
        if (picture) rects.push(layout.picture);
        for (const [i, a] of rects.entries()) {
          assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= size.w && a.y + a.h <= size.h + 1e-6);
          for (const b of rects.slice(i + 1)) {
            assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);
          }
        }
        deal(text, mode, seeded('tray'), spare.length).forEach((index, i) => {
          assert.equal(snapPlace(tiles[index], slots[i], text, places, new Set()), -1);
          if (index >= n) for (const place of places) {
            assert.equal(snapPlace(tiles[index], place, text, places, new Set()), -1);
          }
        });
      }
    }
  });
}

test('All must fit the combination of the model and spares both ways up', () => {
  const sizes = orientations(459, 752);
  assert.equal(placeMode(7, sizes, true, 'all', 2, false), 'all');
  assert.equal(placeMode(7, sizes, true, 'all', 0, true), 'all');
  for (const order of [sizes, sizes.slice().reverse()]) {
    assert.equal(placeMode(7, order, true, 'all', 2, true), 'first');
  }
});

test('placed letters, the loose group and the speaker keep within twelve content choices', () => {
  for (let n = 1; n <= 12; n++) {
    for (const mode of ['all', 'first']) {
      const spares = spareLetters('A'.repeat(n), mode, 2, seeded('long')).length;
      let most = 0;
      for (let placed = mode === 'first' ? n - 1 : 0; placed <= n; placed++) {
        const contents = placed + Number(placed < n || spares > 0);
        assert.ok(contents <= 12);
        most = Math.max(most, contents);
      }
      assert.equal(speakerFits(n, spares), most < 12, `${n} ${mode}`);   // once, for the whole word
    }
  }
});

test('makeFit keeps what fits, then drops All, the spares and the model in that order', () => {
  const roomy = [{ w: 1156, h: 688 }, { w: 796, h: 1048 }];
  assert.deepEqual(makeFit(5, roomy, true, 'all', 2, true), { mode: 'all', spares: 2, model: true });
  // Split View 459 wide with Home, Back, the speaker and Start over: the bar takes two rows (about 100
  // px more), so the play area is 435 × 520 one way up and 728 × 327 the other.
  const narrow = [{ w: 435, h: 520 }, { w: 728, h: 327 }];
  const fit = makeFit(10, narrow, true, 'all', 2, true);
  assert.deepEqual(fit, { mode: 'first', spares: 2, model: false });   // the spares kept, the model gone
  for (const size of narrow) assert.ok(makeLayout(10, size, true, fit.mode, fit.spares, fit.model), JSON.stringify(fit));
  const order = [makeFit(10, narrow, true, 'first', 2, true), makeFit(10, narrow, true, 'first', 0, true),
    makeFit(10, narrow, true, 'first', 0, false)];
  for (const f of order) for (const size of narrow) assert.ok(makeLayout(10, size, true, f.mode, f.spares, f.model));
  // Nothing fits at all: First letter alone, which the screen scrolls.
  assert.deepEqual(makeFit(10, [{ w: 300, h: 150 }], true, 'all', 2, true), { mode: 'first', spares: 0, model: false });
});

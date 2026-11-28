import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fits, question, quizLetters } from './quiz.js';

const catalog = JSON.parse(fs.readFileSync(new URL('../content/catalog.json', import.meta.url)));
const letters = catalog.items.filter((i) => i.kind === 'letter');
const byId = Object.fromEntries(letters.map((i) => [i.id, i]));

test('every question has three different pictures and exactly one that fits', () => {
  let asked = 0;
  for (const item of letters) {
    const targets = item.words.filter((w) => w.quiz);
    for (let visit = 0; visit < Math.max(1, targets.length) * 2; visit++) {
      const q = question(item, catalog, visit);
      if (!targets.length) { assert.equal(q, null, item.id); continue; }
      asked++;
      assert.equal(q.choices.length, 3, item.id);
      assert.equal(new Set(q.choices.map((w) => w.emoji)).size, 3, item.id);
      assert.equal(new Set(q.choices.map((w) => w.clip)).size, 3, item.id);
      assert.deepEqual(q.choices.filter((w) => fits(w, item.phonics)), [q.target], `${item.id} visit ${visit}`);
      assert.equal(q.target, targets[visit % targets.length], 'the right picture takes turns');
      assert.equal(q.prompt, item.phonics.prompt);
      assert.equal(q.sound, item.phonics.sound);
    }
  }
  assert.ok(asked > 100);
});

test('the same letter and visit give the same pictures in the same places', () => {
  const a = question(byId['letter.b'], catalog, 3);
  const b = question(byId['letter.b'], catalog, 3);
  assert.deepEqual(a.choices.map((w) => w.word), b.choices.map((w) => w.word));
  const places = new Set(letters.flatMap((i) => [0, 1, 2, 3].map((v) => question(i, catalog, v)))
    .filter(Boolean).map((q) => q.choices.indexOf(q.target)));
  assert.deepEqual([...places].sort(), [0, 1, 2], 'the right picture is not always in one place');
});

test('a shared first sound never makes a second right answer', () => {
  const s = byId['letter.s'];
  for (let v = 0; v < 12; v++) {
    for (const w of question(s, catalog, v).choices) {
      if (w !== question(s, catalog, v).target) assert.notEqual(w.first, 's', w.word);
    }
  }
  const q = byId['letter.q'];   // /kw/: no /k/ word (cat, kite) may be offered
  for (let v = 0; v < 12; v++) {
    const qq = question(q, catalog, v);
    if (qq) for (const w of qq.choices) if (w !== qq.target) assert.notEqual(w.first, 'k', w.word);
  }
  const x = byId['letter.x'];   // ends with /ks/: no word ending in /s/ (bus, grapes)
  assert.equal(x.phonics.at, 'end');
  for (let v = 0; v < 12; v++) {
    const qq = question(x, catalog, v);
    for (const w of qq.choices) if (w !== qq.target) assert.notEqual(w.last, 's', w.word);
  }
});

test('a picture that fits by another common name is never a wrong choice', () => {
  // 🎩 is also "top hat" (T), 🐰 "bunny" (B), 🐶 "puppy" and 📦 "package" (P), ⚽ "soccer ball"
  // (S), 🍁 "maple leaf" (M).
  const never = { 'letter.t': ['🎩'], 'letter.b': ['🐰'], 'letter.p': ['🐶', '📦'], 'letter.s': ['⚽'], 'letter.m': ['🍁'] };
  for (const [id, emoji] of Object.entries(never)) {
    for (let v = 0; v < 40; v++) {
      const q = question(byId[id], catalog, v);
      assert.ok(!q.choices.some((w) => emoji.includes(w.emoji) && w !== q.target), `${id} visit ${v}`);
    }
  }
  assert.ok(fits(byId['letter.h'].words.find((w) => w.word === 'hat'), byId['letter.t'].phonics));
});

test('only playable clips: silent prompts or pictures are never offered', () => {
  const b = byId['letter.b'];
  assert.equal(question(b, catalog, 0, (id) => id !== b.phonics.prompt), null, 'no prompt, no question');
  assert.equal(question(b, catalog, 0, (id) => id !== b.phonics.sound), null, 'no sound, no question');
  assert.equal(question(b, catalog, 0, (id) => !b.words.some((w) => w.clip === id)), null, 'no right picture');
  const recorded = new Set([b.phonics.prompt, b.phonics.sound, b.words[0].clip, 'word.cat.en', 'word.dog.en']);
  const q = question(b, catalog, 5, (id) => recorded.has(id));
  assert.equal(q.target, b.words[0]);
  assert.deepEqual(q.choices.map((w) => w.clip).sort(), ['word.ball.en', 'word.cat.en', 'word.dog.en']);
  assert.equal(question(b, catalog, 0, (id) => recorded.has(id) && id !== 'word.dog.en'), null,
    'fewer than two other pictures: no question');
  assert.deepEqual(quizLetters(catalog, (id) => recorded.has(id)).map((i) => i.id), ['letter.b']);
});

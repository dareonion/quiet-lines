import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { availableModes, clash, matchDeck, matchItems, MODES, nameClips, questionClip, roundFits } from './match.js';
import { hasMnemonic, MNEMONIC_CHARS } from './mnemonics.js';
import { seeded } from './random.js';

const catalog = JSON.parse(readFileSync(new URL('../content/catalog.json', import.meta.url)));
const drawn = hasMnemonic;
const hanzi = (text) => catalog.items.find((i) => i.kind === 'hanzi' && i.text === text);

test('every drawing is of a character in the catalog, and every game uses all of them', () => {
  for (const ch of MNEMONIC_CHARS) assert.ok(hanzi(ch), ch);
  for (const mode of MODES) {
    assert.deepEqual(matchItems(catalog, mode, { drawn }).map((i) => i.text).sort(), [...MNEMONIC_CHARS].sort(), mode);
  }
  assert.deepEqual(availableModes(catalog, { drawn }), MODES);
});

test('look-alikes never share a round; sound-alikes only where nothing is said', () => {
  assert.ok(clash(hanzi('日'), hanzi('月'), 'char-pic'));
  assert.ok(clash(hanzi('人'), hanzi('大'), 'hear-pic'));
  assert.ok(clash(hanzi('雨'), hanzi('魚'), 'hear-char'));
  assert.ok(clash(hanzi('山'), hanzi('三'), 'hear-pic'));
  assert.ok(!clash(hanzi('雨'), hanzi('魚'), 'char-pic'));
  assert.ok(!clash(hanzi('山'), hanzi('火'), 'hear-char'));
  assert.ok(clash(hanzi('水'), hanzi('雨'), 'char-pic'));   // both pictures show water
});

test('the picture game asks in the toddler\'s own word; the character game by the character', () => {
  assert.equal(questionClip(hanzi('木'), 'hear-pic'), 'match.mu4.word.zh');
  assert.equal(questionClip(hanzi('木'), 'hear-char'), 'match.mu4.zh');
  // Without "哪一個是樹？" the picture game leaves 木 out rather than ask for it by a name the child may not know.
  assert.equal(questionClip(hanzi('木'), 'hear-pic', (id) => id !== 'match.mu4.word.zh'), null);
  assert.equal(questionClip(hanzi('木'), 'hear-char', (id) => id !== 'match.mu4.word.zh'), 'match.mu4.zh');
  assert.equal(questionClip(hanzi('山'), 'hear-pic'), 'match.shan1.zh');
  assert.equal(questionClip(hanzi('山'), 'char-pic'), null);
  assert.equal(questionClip(hanzi('山'), 'hear-char', () => false), null);
});

test('only characters whose clips can play are offered, and the spoken games need their question', () => {
  const silent = new Set(['char.shan1.zh', 'match.huo3.zh']);
  const has = (id) => !silent.has(id);
  const spoken = matchItems(catalog, 'hear-char', { has, drawn }).map((i) => i.text);
  const looked = matchItems(catalog, 'char-pic', { has, drawn }).map((i) => i.text);
  assert.ok(!spoken.includes('山') && !spoken.includes('火'));
  assert.ok(!looked.includes('山') && looked.includes('火'));
  assert.deepEqual(availableModes(catalog, { has: () => false, drawn }), []);
  // Two characters that clash are not a game.
  const onlyRainAndFish = (id) => ['char.yu3.zh', 'match.yu3.zh', 'char.yu2.zh', 'match.yu2.zh'].includes(id);
  assert.deepEqual(availableModes(catalog, { has: onlyRainAndFish, drawn }), ['char-pic']);
});

test('the everyday word follows 木 日 月 口; without it they are left out', () => {
  assert.deepEqual(nameClips(hanzi('木')), ['char.mu4.zh', 'gloss.shu4.zh']);
  const noTree = (id) => id !== 'gloss.shu4.zh';
  for (const mode of MODES) {
    const texts = matchItems(catalog, mode, { has: noTree, drawn }).map((i) => i.text);
    assert.ok(!texts.includes('木') && texts.includes('日'), mode);
  }
  const noTreeQuestion = (id) => id !== 'match.mu4.word.zh';
  assert.ok(!matchItems(catalog, 'hear-pic', { has: noTreeQuestion, drawn }).some((i) => i.text === '木'));
  assert.ok(matchItems(catalog, 'hear-char', { has: noTreeQuestion, drawn }).some((i) => i.text === '木'));
  assert.deepEqual(nameClips(hanzi('山')), ['char.shan1.zh']);
  for (const ch of ['木', '日', '月', '口']) assert.ok(hanzi(ch).clips.gloss, ch);
});

test('each character is asked once per deck, never twice running, with choices that never clash', () => {
  for (const mode of MODES) {
    for (const count of [2, 3]) {
      const items = matchItems(catalog, mode, { drawn });
      const next = matchDeck(seeded(`${mode}${count}`));
      let last;
      const positions = new Set();
      for (let deck = 0; deck < 12; deck++) {
        const targets = new Set();
        for (let i = 0; i < items.length; i++) {
          const round = next(items, count, mode);
          assert.equal(round.choices.length, count);
          assert.ok(round.choices.includes(round.target));
          assert.notEqual(round.target.id, last);
          last = round.target.id;
          targets.add(round.target.id);
          positions.add(round.choices.indexOf(round.target));
          for (const a of round.choices) for (const b of round.choices) if (a !== b) assert.ok(!clash(a, b, mode), `${a.text}${b.text}`);
          assert.ok(roundFits(round, items, count, mode));
          assert.ok(!roundFits(round, items, count === 2 ? 3 : 2, mode));
        }
        assert.equal(targets.size, items.length);
      }
      assert.equal(positions.size, count);
    }
  }
});

test('a small set gives what it can: two that clash give no round', () => {
  const pick = (...chars) => chars.map(hanzi);
  const next = matchDeck(seeded('small'));
  assert.equal(next(pick('雨', '魚'), 2, 'hear-pic'), null);
  const round = next(pick('雨', '魚', '山'), 3, 'hear-pic');
  assert.equal(round.choices.length, 2);
});

test('the right answer never stays in one place for long', () => {
  for (const count of [2, 3]) {
    const items = matchItems(catalog, 'hear-pic', { drawn });
    const next = matchDeck(seeded(`places${count}`));
    let run = 0, prev = -1, longest = 0;
    for (let i = 0; i < 300; i++) {
      const round = next(items, count, 'hear-pic');
      const at = round.choices.indexOf(round.target);
      run = at === prev ? run + 1 : 1;
      prev = at;
      longest = Math.max(longest, run);
    }
    assert.ok(longest <= 2, `count ${count}: ${longest} running`);
  }
});

test('three choices whenever three fit, even where one pick would rule out the rest', () => {
  // 山 日 月 口: a round for 山 with 日 can't have a third (日 looks like 月 and 口), but 山 月 口 fits.
  const items = ['山', '日', '月', '口'].map(hanzi);
  for (let seed = 0; seed < 200; seed++) {
    const deal = matchDeck(seeded(String(seed)));
    for (let i = 0; i < 8; i++) {
      const round = deal(items, 3, 'char-pic');
      if (round.target.text === '山') assert.equal(round.choices.length, 3, `seed ${seed}`);
      else assert.ok(round.choices.length >= 2);
    }
  }
});

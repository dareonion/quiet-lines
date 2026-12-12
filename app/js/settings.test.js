// What the last counted object says (settings.js countDoneClips).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countDoneClips, getSettings, saveSettings } from './settings.js';

const five = { kind: 'number', clips: { en: 'num.5.en', zh: 'num.5.zh' }, count_clips: { en: 'count.5.en', zh: 'count.5.zh' } };
const has = (ids) => (id) => ids.includes(id);
const all = has(['count.5.en', 'count.5.zh']);

test('the phrase, in each chosen language', () => {
  assert.deepEqual(countDoneClips(five, 5, all, { lang: 'en' }), ['count.5.en']);
  assert.deepEqual(countDoneClips(five, 5, all, { lang: 'zh' }), ['count.5.zh']);
  assert.deepEqual(countDoneClips(five, 5, all, { lang: 'both' }), ['count.5.en', 'count.5.zh']);
});

test('without every chosen phrase (a self-hosted copy part-recorded), the number again, as before', () => {
  const enOnly = has(['count.5.en']);
  assert.deepEqual(countDoneClips(five, 5, enOnly, { lang: 'both' }), ['num.5.en', 'num.5.zh', 'num.5.en', 'num.5.zh']);
  assert.deepEqual(countDoneClips(five, 5, enOnly, { lang: 'en' }), ['count.5.en']);
  assert.deepEqual(countDoneClips(five, 5, enOnly, { lang: 'zh' }), ['num.5.zh', 'num.5.zh']);
  assert.deepEqual(countDoneClips(five, 5, has([]), { lang: 'en' }), ['num.5.en', 'num.5.en']);
});

test('above ten: the total, then the tens and the rest, each language before the next, every clip needed', () => {
  const item = { kind: 'number', clips: { en: 'num.14.en', zh: 'num.14.zh' },
    teen_clips: { en: 'teen.14.en', zh: 'teen.14.zh' }, count_clips: { en: 'count.14.en', zh: 'count.14.zh' } };
  const phrases = ['count.14.en', 'teen.14.en', 'count.14.zh', 'teen.14.zh'];   // "fourteen cookies… ten and four more"
  assert.deepEqual(countDoneClips(item, 14, has(phrases), { lang: 'both' }), phrases);
  assert.deepEqual(countDoneClips(item, 14, has(phrases.slice(2)), { lang: 'zh' }), phrases.slice(2));
  for (const missing of phrases) {
    assert.deepEqual(countDoneClips(item, 14, (id) => id !== missing, { lang: 'both' }),
      ['num.14.en', 'num.14.zh', 'num.14.en', 'num.14.zh']);
  }
});

test('old settings keep their choices and get the defaults for turned pieces and word activities', (t) => {
  let stored = '{"edges":"wavy"}';
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: () => stored, setItem: (_, value) => { stored = value; },
  } });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else delete globalThis.localStorage;
  });
  assert.equal(getSettings().turn, 'off');
  saveSettings({ turn: 'on' });
  assert.equal(getSettings().turn, 'on');
  assert.equal(getSettings().edges, 'wavy');
  const { guide, spare, find } = getSettings();
  assert.deepEqual([guide, spare, find], ['faint', 0, 0]);
  saveSettings({ guide: 'above', spare: 2, find: 3 });
  assert.deepEqual([getSettings().guide, getSettings().spare, getSettings().find], ['above', 2, 3]);
});

// A letter card's big letter (letterClips): its name, then a consonant's sound when that can play.
import { letterClips } from './settings.js';

test('a consonant says its name then its sound; a vowel only its name', () => {
  const b = { id: 'letter.b', kind: 'letter', clips: { en: 'letter.b.en' }, phonics: { sound: 'sound.b.en' } };
  const a = { id: 'letter.a', kind: 'letter', clips: { en: 'letter.a.en' }, phonics: { sound: 'sound.a.en' } };
  const x = { id: 'letter.x', kind: 'letter', clips: { en: 'letter.x.en' }, phonics: { sound: 'sound.x.en', at: 'end' } };
  const any = () => true;
  assert.deepEqual(letterClips(b, any, { lang: 'zh' }), ['letter.b.en', 'sound.b.en']);   // letters are English
  assert.deepEqual(letterClips(a, any, { lang: 'both' }), ['letter.a.en']);
  assert.deepEqual(letterClips(x, any, { lang: 'en' }), ['letter.x.en', 'sound.x.en']);
  // A self-hosted copy where nobody has recorded the sound: the name, as before.
  assert.deepEqual(letterClips(b, (id) => id !== 'sound.b.en', { lang: 'en' }), ['letter.b.en']);
  // The sound recorded but not the name: no sound on its own (the name, which plays nothing there).
  assert.deepEqual(letterClips(b, (id) => id === 'sound.b.en', { lang: 'en' }), ['letter.b.en']);
});

test('21 consonants get a sound, 5 vowels do not', async () => {
  const fs = await import('node:fs');
  const catalog = JSON.parse(fs.readFileSync(new URL('../content/catalog.json', import.meta.url)));
  const letters = catalog.items.filter((i) => i.kind === 'letter');
  const withSound = letters.filter((i) => letterClips(i, () => true, { lang: 'en' }).length === 2);
  assert.equal(withSound.length, 21);
  assert.deepEqual(letters.filter((i) => !withSound.includes(i)).map((i) => i.text).join(''), 'AEIOU');
});

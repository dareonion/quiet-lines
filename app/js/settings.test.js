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

test('teen counts finish each language before the next and need every chosen clip', () => {
  const item = { kind: 'number', clips: { en: 'num.14.en', zh: 'num.14.zh' },
    teen_clips: { en: 'teen.14.en', zh: 'teen.14.zh' }, count_clips: { en: 'count.14.en', zh: 'count.14.zh' } };
  const phrases = ['teen.14.en', 'count.14.en', 'teen.14.zh', 'count.14.zh'];
  assert.deepEqual(countDoneClips(item, 14, has(phrases), { lang: 'both' }), phrases);
  assert.deepEqual(countDoneClips(item, 14, has(phrases.slice(2)), { lang: 'zh' }), phrases.slice(2));
  for (const missing of phrases) {
    assert.deepEqual(countDoneClips(item, 14, (id) => id !== missing, { lang: 'both' }),
      ['num.14.en', 'num.14.zh', 'num.14.en', 'num.14.zh']);
  }
});

test('old settings start with turned pieces off and remember a parent’s choice', (t) => {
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
});

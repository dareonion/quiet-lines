import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanWord, MAX_WORDS, wordEntries } from './words.js';

test('word spelling keeps case, drops nonletters, and stops at ten', () => {
  assert.equal(cleanWord(' Mo-m?!2my 嗎'), 'Mommy');
  assert.equal(cleanWord('aBcDeFgHiJKLM'), 'aBcDeFgHiJ');
  assert.equal(cleanWord(undefined), '');
  assert.equal(cleanWord('123'), '');
});

test('up to eleven ordered words follow the optional, twelve-letter name', () => {
  const list = Array.from({ length: MAX_WORDS }, (_, i) => ({ id: String(i), text: 'Bo' }));
  const entries = wordEntries('MMmmWWwwIiIi', list);
  assert.equal(entries.length, 12);
  assert.equal(entries[0].text, 'MMmmWWwwIiIi');
  assert.equal(entries[0].id, 'name');
  assert.deepEqual(entries.slice(1), list);
  assert.deepEqual(wordEntries('', list), list);
  assert.deepEqual(wordEntries('', null), []);
});

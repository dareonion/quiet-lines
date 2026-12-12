import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickVoice } from './speak.js';

const v = (name, lang, voiceURI, more = {}) => ({ name, lang, voiceURI, localService: true, default: false, ...more });

// Shaped like an iPad's list: compact voices, novelty and Eloquence voices, other languages.
const IPAD = [
  v('Bells', 'en-US', 'com.apple.speech.synthesis.voice.Bells'),
  v('Eddy (English (US))', 'en-US', 'com.apple.eloquence.en-US.Eddy'),
  v('Grandma (English (UK))', 'en-GB', 'com.apple.eloquence.en-GB.Grandma'),
  v('Daniel', 'en-GB', 'com.apple.voice.compact.en-GB.Daniel'),
  v('Samantha', 'en-US', 'com.apple.voice.compact.en-US.Samantha', { default: true }),
  v('Meijia', 'zh-TW', 'com.apple.voice.compact.zh-TW.Meijia'),
];

test('an iPad with only the built-in voices gets Samantha, never a novelty or Eloquence voice', () => {
  assert.equal(pickVoice(IPAD).name, 'Samantha');
  assert.equal(pickVoice(IPAD.filter((x) => x.name !== 'Samantha')).name, 'Daniel');
});

test('a downloaded Premium voice beats Enhanced, which beats a compact one; en-US first', () => {
  const list = [...IPAD, v('Karen (Enhanced)', 'en-AU', 'com.apple.voice.enhanced.en-AU.Karen'),
    v('Ava (Premium)', 'en-US', 'com.apple.voice.premium.en-US.Ava'),
    v('Zoe (Premium)', 'en-GB', 'com.apple.voice.premium.en-GB.Zoe')];
  assert.equal(pickVoice(list).name, 'Ava (Premium)');
  assert.equal(pickVoice(list.filter((x) => !/Premium/.test(x.name))).name, 'Karen (Enhanced)');
});

test('Alex, under the novelty voices\' URI prefix, is a voice to use', () => {
  const alex = v('Alex', 'en-US', 'com.apple.speech.synthesis.voice.Alex');
  assert.equal(pickVoice([v('Bells', 'en-US', 'com.apple.speech.synthesis.voice.Bells'), alex]).name, 'Alex');
  assert.equal(pickVoice([v('Whisper', 'en-US', 'com.apple.speech.synthesis.voice.Whisper')]), null);
  assert.equal(pickVoice([v('Bad News', 'en-US', 'com.apple.speech.synthesis.voice.BadNews')]), null);
});

test('a novelty voice reported under another URI is still left out', () => {
  assert.equal(pickVoice([v('Zarvox', 'en-US', 'Zarvox'), v('Fred', 'en_US', 'x.Fred')]), null);
});

test('remote voices are never used, and no English voice means none', () => {
  const desktop = [v('Google US English', 'en-US', 'Google US English', { localService: false }),
    v('Microsoft Aria Online (Natural)', 'en-US', 'aria', { localService: false })];
  assert.equal(pickVoice(desktop), null);
  assert.equal(pickVoice([...desktop, v('English (America)', 'en-US', 'espeak-en-us')]).name, 'English (America)');
  assert.equal(pickVoice([v('Meijia', 'zh-TW', 'm')]), null);
  assert.equal(pickVoice([v('Unsure', 'en-US', 'u', { localService: undefined })]), null);   // not said to be local
  assert.equal(pickVoice([]), null);
  assert.equal(pickVoice(undefined), null);
});

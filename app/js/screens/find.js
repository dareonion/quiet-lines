import { sayWord, silence, wordVoice } from '../audio.js';
import { findDeck, findPool, roundFits } from '../find.js';
import { icons } from '../icons.js';
import { wordSVG } from '../name.js';
import { getSettings } from '../settings.js';
import { refreshWords, wordEntries, wordsFresh } from '../words.js';

const deal = findDeck();

export function findOptions() {
  const { name, find: count } = getSettings();
  const entries = wordEntries(name);
  return { entries, pool: findPool(entries, count, wordVoice()), count };
}

function ask(round) {
  return sayWord(`Where's ${round.target.text}?`);
}

// Called inside the ear's click. Returning the same round to the router lets the question
// continue through the handoff without asking WebKit to start speech after navigation.
export function askFirstRound() {
  if (!wordsFresh()) { refreshWords(); return null; }   // another window's change is still being read
  const { pool, count } = findOptions();
  if (!pool.length) return null;
  const round = deal(pool, count);
  return ask(round) ? round : null;
}

// On a cold load iPadOS can list no voices until a moment later: an otherwise playable Find waits this
// long for them (Home and Back there all the while) before going back to the words.
const VOICE_WAIT = 1500;

export function renderFind(root, { go, glyphs, firstRound }) {
  const first = findOptions();
  const voicesLate = !first.pool.length && !wordVoice() && findPool(first.entries, first.count, {}).length
    && window.speechSynthesis && !window.speechSynthesis.getVoices().length;
  if (!first.pool.length && !voicesLate) {
    silence();
    location.replace(first.entries.length ? '#/words' : '#/');
    return () => {};
  }
  let round = null;
  const el = document.createElement('section');
  el.className = 'screen find';
  el.innerHTML = `<div class="bar"><div class="bar-group">
    <button class="round" data-act="home" aria-label="Home">${icons.home}</button>
    <button class="round" data-act="back" aria-label="Back to the words">${icons.back}</button></div>
    <div class="bar-group">
    <button class="round" data-act="say" aria-label="Hear the question">${icons.speaker}</button>
    <button class="round" data-act="next" aria-label="Next words">${icons.next}</button></div></div>
    <div class="find-words"></div>`;
  el.querySelector('[data-act="home"]').onclick = () => go('#/');
  el.querySelector('[data-act="back"]').onclick = () => go('#/words');
  const grid = el.querySelector('.find-words');
  el.querySelector('[data-act="say"]').hidden = el.querySelector('[data-act="next"]').hidden = true;
  // Every choice's letters at one size, as on a page: fitting each word to its own tile would draw a short
  // word bigger than a long one, a cue that isn't reading. One scale fits the widest drawing to 86% of a
  // (square) tile and the tallest (a long name on two lines) to 56%.
  const viewBox = (svg) => (/viewBox="[^ "]+ [^ "]+ ([^ "]+) ([^ "]+)"/.exec(svg) || []).slice(1).map(Number);
  function paint() {
    grid.replaceChildren();
    const drawings = round.choices.map((word) => wordSVG(word.text, glyphs));
    const boxes = drawings.map(viewBox);
    const scale = Math.min(86 / Math.max(...boxes.map(([w]) => w || 1)), 56 / Math.max(...boxes.map(([, h]) => h || 1)));
    round.choices.forEach((word, i) => {
      const b = document.createElement('button');
      b.className = 'tile word-tile';
      b.setAttribute('aria-label', word.text);
      b.innerHTML = drawings[i];
      const svg = b.querySelector('svg'), [w, h] = boxes[i];
      if (svg && w && h) Object.assign(svg.style, { width: `${(w * scale).toFixed(2)}%`, height: 'auto', maxHeight: 'none' });
      b.onclick = () => tap('word', word, b);
      grid.append(b);
    });
  }
  function tap(action, word, button) {
    if (!round) return;                                  // still waiting for a voice
    if (!wordsFresh()) { refreshWords(); return; }       // another window's change not yet read: try again
    const { entries, pool, count } = findOptions();
    if (!pool.length) { location.replace(entries.length ? '#/words' : '#/'); return; }
    if (action === 'next' || !roundFits(round, pool, count)) {
      round = deal(pool, count);
      paint();
      ask(round);
    } else if (action === 'say') ask(round);
    else {
      sayWord(word.text);
      if (word.id === round.target.id) button.classList.add('found');
    }
  }
  el.querySelector('[data-act="say"]').onclick = () => tap('say');
  el.querySelector('[data-act="next"]').onclick = () => tap('next');
  // A round from the ear's click (its question already being said), else a silent one.
  function start() {
    const { pool, count } = findOptions();
    round = firstRound;
    if (!roundFits(round, pool, count)) {
      if (round) silence(); // the just-asked word changed before it could be shown
      round = deal(pool, count);
    }
    el.querySelector('[data-act="say"]').hidden = el.querySelector('[data-act="next"]').hidden = false;
    paint();
  }
  let waiting = null;
  const stopWaiting = () => {
    clearTimeout(waiting);
    window.speechSynthesis?.removeEventListener?.('voiceschanged', voicesCame);
  };
  function voicesCame() {
    if (!findOptions().pool.length) return;
    stopWaiting();
    start();
  }
  root.append(el);
  if (voicesLate) {
    window.speechSynthesis.addEventListener?.('voiceschanged', voicesCame);
    waiting = setTimeout(() => {
      stopWaiting();
      if (!el.isConnected || location.hash !== '#/find') return;   // the child already left (Home, Back)
      if (findOptions().pool.length) start();                       // voices listed without the event
      else location.replace('#/words');
    }, VOICE_WAIT);
  } else start();
  return () => { stopWaiting(); silence(); };
}

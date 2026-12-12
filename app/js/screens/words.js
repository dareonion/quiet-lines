import { askFirstRound, findOptions } from './find.js';
import { icons } from '../icons.js';
import { columns } from '../areas.js';
import { wordSVG } from '../name.js';
import { onWordList, showWordPicture } from '../words.js';
import { getSettings } from '../settings.js';

export function renderWords(root, { go, glyphs, entries, openFind }) {
  const el = document.createElement('section');
  el.className = 'screen picker words';
  el.innerHTML = `<div class="bar"><button class="round" data-act="home" aria-label="Home">${icons.home}</button>
    <button class="round" data-act="find" aria-label="Find the word" hidden>${icons.ear}</button></div>
    <div class="picker-body"><div class="picker-grid"></div></div>`;
  el.querySelector('[data-act="home"]').onclick = () => go('#/');
  const ear = el.querySelector('[data-act="find"]');
  function showEar() {
    ear.hidden = entries.length > 11 || !findOptions().pool.length;
  }
  ear.onclick = () => {
    const round = askFirstRound();
    if (round) openFind(round);
    else go('#/words'); // the list or voice changed since the picker opened
  };
  showEar();
  window.speechSynthesis?.addEventListener?.('voiceschanged', showEar);
  window.addEventListener('storage', showEar);
  document.addEventListener('visibilitychange', showEar);
  const grid = el.querySelector('.picker-grid');
  const pictures = [];
  // Keep the tiles under the child's fingers. Only the ear's availability follows edits in another window.
  const off = onWordList(showEar);
  grid.style.setProperty('--cols-wide', columns(entries.length, 4));
  grid.style.setProperty('--cols-tall', columns(entries.length, 3));
  for (const word of entries) {
    const button = document.createElement('button');
    button.className = 'tile word-tile';
    button.dataset.word = word.id;
    button.setAttribute('aria-label', word.text);
    button.innerHTML = wordSVG(word.text, glyphs);
    if (word.pic && getSettings().wordpics !== 'hide') {
      const thumb = document.createElement('span');
      thumb.className = 'word-thumb';
      button.append(thumb);
      pictures.push(showWordPicture(thumb, word.id, 'thumb'));
    }
    button.onclick = () => go(`#/make/${word.id}`);
    grid.append(button);
  }
  root.append(el);
  return () => {
    off();
    pictures.forEach((release) => release());
    window.speechSynthesis?.removeEventListener?.('voiceschanged', showEar);
    window.removeEventListener('storage', showEar);
    document.removeEventListener('visibilitychange', showEar);
  };
}

import { icons } from '../icons.js';
import { columns } from '../areas.js';
import { wordSVG } from '../name.js';
import { showWordPicture } from '../words.js';
import { getSettings } from '../settings.js';

export function renderWords(root, { go, glyphs, entries }) {
  const el = document.createElement('section');
  el.className = 'screen picker words';
  el.innerHTML = `<div class="bar"><button class="round" data-act="home" aria-label="Home">${icons.home}</button></div>
    <div class="picker-body"><div class="picker-grid"></div></div>`;
  el.querySelector('[data-act="home"]').onclick = () => go('#/');
  const grid = el.querySelector('.picker-grid');
  grid.style.setProperty('--cols-wide', columns(entries.length, 4));
  grid.style.setProperty('--cols-tall', columns(entries.length, 3));
  const pictures = [];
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
  return () => pictures.forEach((release) => release());
}

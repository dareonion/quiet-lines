import { playSequence, silence } from '../audio.js';
import { langsFor } from '../settings.js';
import { changeDucks, duckAmount, playClips, pondClips } from '../play.js';
import { playScreen } from './play.js';

// The arrows point into or out of the water. Both controls keep their position at the bounds.
function duckButton(action, label, arrow) {
  return `<button class="duck-control" data-act="${action}" aria-label="${label}">
    <span aria-hidden="true">🦆</span><svg viewBox="0 0 48 56" aria-hidden="true">
    <path class="water" d="M4 45 Q12 50 20 45 T36 45 T46 45"/><path d="${arrow}"/></svg></button>`;
}

export function renderPond(root, { go }) {
  const langs = langsFor('number');
  let ducks = 1 + Math.floor(Math.random() * 5);
  const el = playScreen(root, go, 'pond', `<div class="pond-body">
    <button class="duck-pond" data-act="amount" aria-label="How many ducks?"></button>
    <div class="duck-controls">${duckButton('more', 'Bring one duck in', 'M24 7 V34 M14 24 L24 34 L34 24')}
    ${duckButton('fewer', 'Take one duck out', 'M24 34 V7 M14 17 L24 7 L34 17')}</div></div>`);
  const pond = el.querySelector('.duck-pond');
  const more = el.querySelector('[data-act="more"]');
  const fewer = el.querySelector('[data-act="fewer"]');
  for (let i = 0; i < 10; i++) {
    const duck = document.createElement('span');
    duck.textContent = '🦆';
    duck.setAttribute('aria-hidden', 'true');
    duck.classList.toggle('present', i < ducks);
    pond.append(duck);
  }
  const amount = () => playClips(duckAmount(ducks), langs);
  function move(delta) {
    const next = changeDucks(ducks, delta);
    if (next === ducks) return;
    pond.children[Math.min(ducks, next)].classList.toggle('present', delta > 0);
    ducks = next;
    more.disabled = ducks === 10;
    fewer.disabled = ducks === 0;
    playSequence(pondClips(delta, ducks, langs));
  }
  more.onclick = () => move(1);
  fewer.onclick = () => move(-1);
  pond.onclick = () => playSequence(amount());
  return silence;
}

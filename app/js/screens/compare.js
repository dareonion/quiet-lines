import { icons } from '../icons.js';
import { playSequence, silence } from '../audio.js';
import { langsFor } from '../settings.js';
import { COMPARE_MAX, compareDeck, playClips } from '../play.js';
import { playScreen, roundButton } from './play.js';

// "Which has more?" (asked for on 2026-12-10). Two rows of the same picture, one above the other and lined
// up from the left, so the extra pictures have no partner below or above. Never equal. The question is said
// only after a tap (the tile, the ear, ›). A tap on the row with more fills it in softly and says "Four is
// more." / 四個比較多。; it stays filled until the next round. A tap on the other row says its number,
// with no mark.
const PICTURES = ['🍪', '🍎', '🧁', '🍊'];

let deck = [];
let lastRound;
let lastPicture;

export function renderCompare(root, { go, sayNow }) {
  const langs = langsFor('number');
  const el = playScreen(root, go, 'compare', `
    <div class="compare-body">
      <button class="compare-row" data-row="top"></button>
      <button class="compare-row" data-row="bottom"></button>
    </div>`, roundButton('ask', 'Hear the question', icons.ear) + roundButton('next', 'New rows', icons.next));
  const rows = [...el.querySelectorAll('.compare-row')];
  let round;
  const ask = () => playSequence(playClips('more.ask', langs));

  function choose(row) {
    const n = round[row.dataset.row];
    if (n === Math.max(round.top, round.bottom)) {
      row.classList.add('found');      // on the tap itself: a quick ear tap that cuts the clip can't lose it
      playSequence(playClips(`more.is.${n}`, langs));
    } else {
      playSequence(playClips(`num.${n}`, langs));
    }
  }

  function newRound() {
    if (!deck.length) deck = compareDeck(lastRound);
    round = deck.shift();
    lastRound = round;
    const others = PICTURES.filter((p) => p !== lastPicture);
    const picture = others[Math.floor(Math.random() * others.length)];
    lastPicture = picture;
    for (const row of rows) {
      const n = round[row.dataset.row];
      row.classList.remove('found');
      row.setAttribute('aria-label', `A row of ${n}`);
      row.replaceChildren(...Array.from({ length: n }, () => {
        const s = document.createElement('span');
        s.setAttribute('aria-hidden', 'true');
        s.textContent = picture;
        return s;
      }));
    }
  }

  for (const row of rows) row.onclick = () => choose(row);
  el.querySelector('[data-act="ask"]').onclick = ask;
  el.querySelector('[data-act="next"]').onclick = () => { newRound(); ask(); };
  el.style.setProperty('--compare-cols', COMPARE_MAX);
  newRound();
  if (sayNow) ask();
  return silence;
}

import { icons } from '../icons.js';
import { playSequence, silence } from '../audio.js';
import { getSettings, langsFor } from '../settings.js';
import { berryGrid, bowlLimit, playClips, requestDeck, supplySize } from '../play.js';
import { playScreen, roundButton } from './play.js';

let lastRequest;
let lastLimit;
let deck = [];

export function renderBowl(root, { go, sayNow }) {
  const settings = getSettings();
  const langs = langsFor('number', settings);
  const limit = bowlLimit(settings);
  const supply = supplySize(limit);
  const grid = berryGrid(supply);
  const el = playScreen(root, go, 'bowl', `
    <div class="bowl-body">
      <div class="bear-and-sign">
        <button data-act="bear" aria-label="Give Bear the bowl">🐻</button>
        <button data-act="sign" aria-label="Repeat Bear’s request"></button>
      </div>
      <div class="berry-trays">
        <div class="berry-bowl" role="group" aria-label="Bear’s bowl"></div>
        <div class="berry-supply" role="group" aria-label="Strawberry supply"></div>
      </div>
    </div>`, roundButton('ask', 'Hear Bear’s request', icons.ear) + roundButton('next', 'New request', icons.next));
  for (const [shape, [cols, rows]] of Object.entries(grid)) {
    el.style.setProperty(`--berry-cols-${shape}`, cols);
    el.style.setProperty(`--berry-rows-${shape}`, rows);
  }
  // Seventeen strawberries need the width: Bear and his sign go above the bowl, as on a tall screen.
  el.classList.toggle('many', supply > 12);
  const bowl = el.querySelector('.berry-bowl');
  const tray = el.querySelector('.berry-supply');
  const sign = el.querySelector('[data-act="sign"]');
  const bear = el.querySelector('[data-act="bear"]');
  let request;
  const say = (stem) => playSequence(playClips(stem, langs));
  const ask = () => say(`bowl.ask.${request}`);

  function moveBerry(berry, home) {
    const adding = berry.parentNode !== bowl;
    const before = berry.getBoundingClientRect();
    // Each berry keeps its own slot in the supply, left open while it's in the bowl. The bowl packs
    // from the top left for counting.
    (adding ? bowl : home).append(berry);
    berry.setAttribute('aria-label', adding ? 'Return a strawberry' : 'Give Bear a strawberry');
    const after = berry.getBoundingClientRect();
    const fruit = berry.firstElementChild;
    fruit.getAnimations().forEach((animation) => animation.cancel());
    fruit.animate([
      { transform: `translate(${before.left - after.left}px, ${before.top - after.top}px)` },
      { transform: 'none' },
    ], { duration: 180, easing: 'ease-out' });
    unmark();
    match(false);
    if (bowl.childElementCount) say(`num.${bowl.childElementCount}`);
    else silence();
  }

  const unmark = () => { for (const b of el.querySelectorAll('.berry.counted')) b.classList.remove('counted'); };

  // What he asked for: Bear, his sign and the bowl fill in together (one look says it matches).
  const match = (on) => { for (const part of [bowl, bear, sign]) part.classList.toggle('found', on); };

  // Tapping Bear hands him the bowl. He counts it aloud, marking each strawberry as its number is
  // said, and names the total ("one, two, three, four. Bear has four strawberries."): counting, then
  // the whole set named. When that's what he asked for, Bear, his sign and the bowl fill in softly as
  // the total is said, and he says "Just right. Thank you!" (a self-hosted copy without that clip
  // just fills in). When it isn't, he asks again, with nothing else to mark it.
  function give() {
    const berries = [...bowl.children], count = berries.length, right = count === request;
    unmark();
    match(false);   // a second handover counts afresh, and fills again at its total
    const ids = [];
    for (let k = 1; k <= count; k++) ids.push(...playClips(`num.${k}`, langs));
    ids.push(...playClips(`bowl.has.${count}`, langs));
    ids.push(...playClips(right ? 'bowl.right' : `bowl.ask.${request}`, langs));
    playSequence(ids, {
      onClip(id) {
        const number = /^num\.(\d+)\./.exec(id);
        if (number) berries[number[1] - 1]?.classList.add('counted');
        else if (right && id.startsWith('bowl.has.')) match(true);
      },
    });
  }

  function newRound() {
    if (!deck.length || limit !== lastLimit) deck = requestDeck(limit, lastRequest);
    lastLimit = limit;
    request = deck.shift();
    lastRequest = request;
    sign.textContent = request;
    bowl.replaceChildren();
    tray.replaceChildren();
    match(false);
    for (let i = 0; i < supply; i++) {
      const home = document.createElement('div');
      home.className = 'berry-slot';
      const berry = document.createElement('button');
      berry.className = 'berry';
      berry.setAttribute('aria-label', 'Give Bear a strawberry');
      berry.innerHTML = '<span aria-hidden="true">🍓</span>';
      berry.onclick = () => moveBerry(berry, home);
      home.append(berry);
      tray.append(home);
    }
  }
  el.querySelector('[data-act="ask"]').onclick = ask;
  sign.onclick = ask;
  bear.onclick = give;
  el.querySelector('[data-act="next"]').onclick = () => { newRound(); ask(); };
  newRound();
  if (sayNow) ask();
  return silence;
}

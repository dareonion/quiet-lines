import { icons } from '../icons.js';
import { playSequence, silence } from '../audio.js';
import { getSettings, langsFor } from '../settings.js';
import { bowlLimit, playClips, requestDeck, supplySize } from '../play.js';
import { playScreen, roundButton } from './play.js';

let lastRequest;
let lastLimit;
let deck = [];

export function renderBowl(root, { go, sayNow }) {
  const settings = getSettings();
  const langs = langsFor('number', settings);
  const limit = bowlLimit(settings);
  // Quiet (a parent setting, asked for on 2026-12-11): a strawberry going in or out says nothing, so
  // stopping at the number is all the child's. Bear's check is the same either way.
  const quiet = settings.berries === 'quiet';
  // After a match (a parent setting, asked for on 2026-12-11): › waits until Bear has counted the right
  // number. A change to the bowl makes it wait again; handing Bear the same bowl again doesn't.
  const waitForMatch = settings.bowlnext === 'match';
  const supply = supplySize(limit);
  const columns = supply <= 5 ? supply : Math.ceil(supply / 2);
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
  el.style.setProperty('--berry-cols', columns);
  el.style.setProperty('--berry-rows', Math.ceil(supply / columns));
  const bowl = el.querySelector('.berry-bowl');
  const tray = el.querySelector('.berry-supply');
  const sign = el.querySelector('[data-act="sign"]');
  const next = el.querySelector('[data-act="next"]');
  let request;
  let matched = false;   // Bear has counted the right number, and the bowl hasn't changed since
  const lockNext = () => { next.disabled = waitForMatch && !matched; };
  let checking = null;   // Bear's count while it plays: a change to the bowl stops it
  const say = (stem) => playSequence(playClips(stem, langs));
  const ask = () => { checking = null; say(`bowl.ask.${request}`); };

  function moveBerry(berry, home) {
    const adding = berry.parentNode === tray;
    const before = berry.getBoundingClientRect();
    // The supply keeps each berry's home open. The bowl packs from the top left for counting.
    berry.style.gridArea = adding ? 'auto' : home;
    (adding ? bowl : tray).append(berry);
    berry.setAttribute('aria-label', adding ? 'Return a strawberry' : 'Give Bear a strawberry');
    const after = berry.getBoundingClientRect();
    const fruit = berry.firstElementChild;
    fruit.getAnimations().forEach((animation) => animation.cancel());
    fruit.animate([
      { transform: `translate(${before.left - after.left}px, ${before.top - after.top}px)` },
      { transform: 'none' },
    ], { duration: 180, easing: 'ease-out' });
    unmark();
    bowl.classList.remove('found');
    matched = false;
    lockNext();
    if (!quiet) {
      if (bowl.childElementCount) say(`num.${bowl.childElementCount}`);
      else silence();
    } else if (checking) {
      // Quiet: Bear's count, now out of date, stops. A question plays on (nothing new replaces it).
      checking = null;
      silence();
    }
  }

  const unmark = () => { for (const b of el.querySelectorAll('.berry.counted')) b.classList.remove('counted'); };

  // Tapping Bear hands him the bowl. He counts it aloud, marking each strawberry as its number is
  // said, and names the total ("one, two, three, four. Bear has four strawberries."): counting, then
  // the whole set named. When that's what he asked for, the bowl fills in softly as the total is said.
  // When it isn't, he asks again, with nothing else to mark it.
  function give() {
    const berries = [...bowl.children], count = berries.length, right = count === request;
    unmark();
    bowl.classList.remove('found');   // a second handover counts afresh, and fills again at its total
    const ids = [];
    for (let k = 1; k <= count; k++) ids.push(...playClips(`num.${k}`, langs));
    ids.push(...playClips(`bowl.has.${count}`, langs));
    if (!right) ids.push(...playClips(`bowl.ask.${request}`, langs));
    const mine = checking = {};
    playSequence(ids, {
      // His question again plays on like any other, from the moment his count is over (not only once
      // its clip has loaded and started).
      onNext(id) { if (id.startsWith('bowl.ask.') && checking === mine) checking = null; },
      onClip(id) {
        const number = /^num\.(\d+)\./.exec(id);
        if (number) berries[number[1] - 1]?.classList.add('counted');
        else if (right && id.startsWith('bowl.has.')) {
          bowl.classList.add('found');
          matched = true;
          lockNext();
        }
      },
    });
  }

  function newRound() {
    if (!deck.length || limit !== lastLimit) deck = requestDeck(limit, lastRequest);
    lastLimit = limit;
    request = deck.shift();
    checking = null;
    matched = false;
    lockNext();
    lastRequest = request;
    sign.textContent = request;
    bowl.replaceChildren();
    tray.replaceChildren();
    bowl.classList.remove('found');
    for (let i = 0; i < supply; i++) {
      const berry = document.createElement('button');
      berry.className = 'berry';
      berry.setAttribute('aria-label', 'Give Bear a strawberry');
      berry.innerHTML = '<span aria-hidden="true">🍓</span>';
      const home = `${1 + Math.floor(i / columns)} / ${1 + i % columns}`;
      berry.style.gridArea = home;
      berry.onclick = () => moveBerry(berry, home);
      tray.append(berry);
    }
  }
  el.querySelector('[data-act="ask"]').onclick = ask;
  sign.onclick = ask;
  el.querySelector('[data-act="bear"]').onclick = give;
  next.onclick = () => { newRound(); ask(); };
  newRound();
  if (sayNow) ask();
  return silence;
}

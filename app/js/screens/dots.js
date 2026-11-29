import { icons } from '../icons.js';
import { playSequence, silence } from '../audio.js';
import { countClips } from '../settings.js';
import { dealDots } from '../play.js';
import { playScreen, roundButton } from './play.js';

function dotPicture({ pattern, dots, radius }) {
  const frame = pattern === 'frame'
    ? '<g fill="none" stroke="var(--guide)" stroke-width="1.5"><rect x="5" y="28" width="110" height="24" rx="3"/><path d="M27 28v24 M49 28v24 M71 28v24 M93 28v24"/></g>'
    : '';
  const circles = dots.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${radius}"/>`).join('');
  return `<svg viewBox="0 0 120 80" fill="var(--trace)" aria-hidden="true">${frame}${circles}</svg>`;
}

export function renderDots(root, { go }) {
  const el = playScreen(root, go, 'dots', '<div class="dot-cards"></div>',
    roundButton('next', 'Deal new dot cards', icons.next));
  const grid = el.querySelector('.dot-cards');
  const deal = () => {
    grid.replaceChildren();
    for (const card of dealDots()) {
      const tile = document.createElement('button');
      tile.className = 'tile dot-card';
      tile.setAttribute('aria-label', `${card.n} ${card.n === 1 ? 'dot' : 'dots'}`);
      tile.innerHTML = dotPicture(card);
      tile.onclick = () => playSequence(countClips(card.n));
      grid.append(tile);
    }
  };
  deal();
  el.querySelector('[data-act="next"]').onclick = () => { silence(); deal(); };
  return silence;
}

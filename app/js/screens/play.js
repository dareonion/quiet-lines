import { icons } from '../icons.js';
import { hasClip } from '../audio.js';
import { availableActivities } from '../play.js';
import { armPrompt } from '../prompt.js';
import { busTile } from '../bus-art.js';

const tiles = {
  dots: ['Dots', icons.play],
  bowl: ["Bear's bowl", '🐻'],
  pond: ['More and fewer', '🦆'],
  // Two framed rows lined up, the lower one short: "Which has more?"
  compare: ['Which has more?', `<svg viewBox="0 0 100 100" aria-hidden="true">
    <rect x="6" y="18" width="88" height="28" rx="8" fill="none" stroke="#d8ccb8" stroke-width="3"/>
    <rect x="6" y="54" width="88" height="28" rx="8" fill="none" stroke="#d8ccb8" stroke-width="3"/>
    <g fill="#6f8fad">${[[22, 32], [42, 32], [62, 32], [22, 68]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="7"/>`).join('')}</g></svg>`],
  bus: ['Bus stop', busTile],
};

export function roundButton(action, label, icon) {
  return `<button class="round" data-act="${action}" aria-label="${label}">${icon}</button>`;
}

export function playScreen(root, go, name, body, actions = '') {
  const el = document.createElement('section');
  el.className = `screen ${name}`;
  const home = roundButton('home', 'Home', icons.home);
  const back = name === 'play' ? '' : roundButton('back', 'Back to Number play', icons.back);
  el.innerHTML = `<div class="bar"><div class="bar-group">${home}${back}</div>
    <div class="bar-group">${actions}</div></div>${body}`;
  el.querySelector('[data-act="home"]').onclick = () => go('#/');
  const backButton = el.querySelector('[data-act="back"]');
  if (backButton) backButton.onclick = () => go('#/play');
  root.append(el);
  return el;
}

export function renderPlay(root, { go }) {
  const choices = availableActivities(hasClip);
  if (!choices.length) { location.replace('#/'); return () => {}; }
  const el = playScreen(root, go, 'play', '<div class="activity-tiles"></div>');
  const grid = el.querySelector('.activity-tiles');
  grid.dataset.count = choices.length;
  for (const id of choices) {
    const [label, picture] = tiles[id];
    const tile = document.createElement('button');
    tile.className = 'tile';
    tile.dataset.activity = id;
    tile.setAttribute('aria-label', label);
    tile.innerHTML = picture;
    tile.onclick = () => {
      const hash = `#/play/${id}`;
      if (['bowl', 'compare', 'bus'].includes(id)) armPrompt(hash);   // their question, said once on arrival
      go(hash);
    };
    grid.append(tile);
  }
  return () => {};
}

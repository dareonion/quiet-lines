import { icons } from '../icons.js';
import { hasClip } from '../audio.js';
import { availableActivities } from '../play.js';
import { armPrompt } from '../prompt.js';

const tiles = {
  dots: ['Dots', icons.play],
  bowl: ["Bear's bowl", '🐻'],
  pond: ['More and fewer', '🦆'],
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
  for (const id of choices) {
    const [label, picture] = tiles[id];
    const tile = document.createElement('button');
    tile.className = 'tile';
    tile.dataset.activity = id;
    tile.setAttribute('aria-label', label);
    tile.innerHTML = picture;
    tile.onclick = () => {
      const hash = `#/play/${id}`;
      if (id === 'bowl') armPrompt(hash);
      go(hash);
    };
    grid.append(tile);
  }
  return () => {};
}

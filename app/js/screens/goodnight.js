import { icons } from '../icons.js';
import { holdToOpen } from '../hold.js';

/**
 * Last one's end (lastone.js): a still moon on the paper, nothing for him to tap, no sound. Only the
 * parent gear (the 3-second hold) leaves it.
 */
export function renderGoodnight(root, { openParent }) {
  const el = document.createElement('section');
  el.className = 'screen goodnight';
  el.innerHTML = `
    <div class="goodnight-art">${MOON}</div>
    <button class="parent-corner" aria-label="Parents: press and hold">${icons.gear}</button>`;
  const unHold = holdToOpen(el.querySelector('.parent-corner'), openParent);
  root.append(el);
  return unHold;
}

// A crescent (a disc with an offset disc taken out) and three small stars beside it.
const MOON = `<svg viewBox="0 0 200 200" aria-hidden="true">
  <defs><mask id="goodnight-crescent"><rect width="200" height="200" fill="white"/>
    <circle cx="124" cy="80" r="62" fill="black"/></mask></defs>
  <circle cx="96" cy="108" r="70" fill="#e3cf96" mask="url(#goodnight-crescent)"/>
  <circle cx="176" cy="44" r="5" fill="#c9bfae"/>
  <circle cx="152" cy="20" r="3.5" fill="#c9bfae"/>
  <circle cx="190" cy="80" r="3" fill="#c9bfae"/>
</svg>`;

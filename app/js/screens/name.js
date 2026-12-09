import { icons } from '../icons.js';
import { playSequence, silence } from '../audio.js';
import { clipsToSay, getSettings } from '../settings.js';
import { fitName, letterBox, letterSVG, nameLetters, wordRange } from '../name.js';
import { whenResized } from '../resized.js';

/**
 * His name (asked for on 2026-12-09), as a parent typed it, one block per letter. A tap says that
 * letter's name and shades its block while it speaks; nothing plays unasked. Letter names only, never
 * sounds: the letters of a name often don't make their usual sound. There is no clip of the name itself.
 * main.js sends a visit with no name back to Home.
 */
export function renderName(root, { catalog, glyphs, go }) {
  const letters = nameLetters(getSettings().name, catalog);
  const boxes = letters.map((l) => letterBox(l.ch, glyphs));
  const range = wordRange(boxes);
  const el = document.createElement('section');
  el.className = 'screen name';
  el.innerHTML = `
    <div class="bar">
      <button class="round" data-act="home" aria-label="Home">${icons.home}</button>
    </div>
    <div class="name-body"></div>`;
  const body = el.querySelector('.name-body');
  const H = range.y1 - range.y0;
  body.style.setProperty('--H', H.toFixed(1));

  // A quick second tap interrupts the first clip: only the latest tap's clip clears the shading.
  let speaking = 0;
  const speak = async (btn, ids) => {
    const mine = ++speaking;
    body.querySelectorAll('.speaking').forEach((b) => b.classList.remove('speaking'));
    btn.classList.add('speaking');
    await playSequence(ids);
    if (mine === speaking) btn.classList.remove('speaking');
  };
  const blocks = letters.map(({ ch, item }, i) => {
    const b = document.createElement('button');
    b.className = 'name-letter';
    b.dataset.letter = ch;
    b.setAttribute('aria-label', ch);
    b.style.setProperty('--w', (boxes[i].x1 - boxes[i].x0).toFixed(1));
    b.innerHTML = letterSVG(boxes[i], range);
    b.addEventListener('click', () => speak(b, clipsToSay(item)));
    return b;
  });
  // Measured, not left to CSS: a narrow letter's block is wider than its glyph (88 pt at least), so only
  // the real widths say whether the name fits on one row (resized.js: again when the iPad turns).
  let shape = '';                    // the rows as laid out now: regroup only when they change
  const fit = () => {
    const css = getComputedStyle(body);
    const width = body.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
    const height = body.clientHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom);
    const widths = boxes.map((b) => b.x1 - b.x0);
    const { rows, px, g } = fitName(widths, H, { width, height, max: Math.min(260, window.innerHeight * 0.34) });
    body.style.setProperty('--g', `${g.toFixed(1)}px`);
    body.style.setProperty('--px', `${px}px`);
    if (JSON.stringify(rows) === shape) return;    // same rows: keep the blocks (and any focus) in place
    shape = JSON.stringify(rows);
    body.replaceChildren(...rows.map((row) => {
      const line = document.createElement('div');
      line.className = 'name-row';
      line.append(...row.map((i) => blocks[i]));
      return line;
    }));
  };
  el.querySelector('[data-act="home"]').addEventListener('click', () => go('#/'));
  root.append(el);
  fit();
  const unwatch = whenResized(body, fit);
  return () => { unwatch(); silence(); };
}

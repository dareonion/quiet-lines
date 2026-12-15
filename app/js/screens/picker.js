import { icons } from '../icons.js';
import { AREAS, columns, itemsOf, itemHash, pageCount, pageRange } from '../areas.js';
import { glyphSVG } from '../glyph.js';
import { mnemonicSVG } from '../mnemonics.js';
import { matchModes, openMatch } from './match.js';

/** A page of up to 12 items, with big prev/next arrows where there's more. Nothing to read. 中文's pages also
 *  have the matching games' button (screens/match.js), once a game can be played: a mountain with 山 in it. */
export function renderPicker(root, { catalog, glyphs, go, areaId, page }) {
  const area = AREAS.find((a) => a.id === areaId);
  const items = itemsOf(catalog, area.kind);
  const pages = pageCount(items.length);
  const p = Math.min(Math.max(0, page | 0), pages - 1);
  const el = document.createElement('section');
  el.className = `screen picker picker-${area.id}`;
  el.innerHTML = `
    <div class="bar">
      <button class="round" data-act="home" aria-label="Home">${icons.home}</button>
      ${area.id === 'hanzi' && matchModes(catalog).length
        ? `<button class="round match-btn" data-act="match" aria-label="Matching games" data-ink="shown">${mnemonicSVG('山', glyphs)}</button>`
        : '<span></span>'}
    </div>
    <div class="picker-body">
      <button class="round arrow" data-act="prev" aria-label="Back a page" ${p === 0 ? 'hidden' : ''}>${icons.prev}</button>
      <div class="picker-grid"></div>
      <button class="round arrow" data-act="next" aria-label="Next page" ${p >= pages - 1 ? 'hidden' : ''}>${icons.next}</button>
    </div>`;
  const grid = el.querySelector('.picker-grid');
  const shown = items.slice(...pageRange(items.length, p));
  grid.style.setProperty('--cols-wide', columns(shown.length, 4));
  grid.style.setProperty('--cols-tall', columns(shown.length, 3));
  for (const item of shown) {
    const b = document.createElement('button');
    b.className = 'tile item-tile';
    b.dataset.item = item.id;
    b.setAttribute('aria-label', item.label?.en || item.word || item.text || item.id);
    b.innerHTML = glyphSVG(item.glyph, glyphs) || `<span class="glyph">${item.text ?? ''}</span>`;
    b.addEventListener('click', () => go(itemHash(item)));
    grid.append(b);
  }
  el.querySelector('[data-act="home"]').addEventListener('click', () => go('#/'));
  el.querySelector('[data-act="match"]')?.addEventListener('click', () => openMatch(go, p));
  el.querySelector('[data-act="prev"]').addEventListener('click', () => go(`#/area/${area.id}/${p - 1}`));
  el.querySelector('[data-act="next"]').addEventListener('click', () => go(`#/area/${area.id}/${p + 1}`));
  root.append(el);
  return () => {};
}

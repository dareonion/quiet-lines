import { icons } from '../icons.js';
import { columns, pageCount, pageRange } from '../areas.js';
import { photoList, photoThumbs } from '../photos.js';

/**
 * The puzzle photos: up to 12 a page, like the other pickers, with big prev/next arrows. Tapping a
 * photo opens its puzzle. Thumbnails are CSS backgrounds, not <img>: a long press on an image starts
 * iPadOS's own drag, with its lift animation.
 */
export function renderPhotos(root, { go, page }) {
  const list = photoList() || [];
  // No photos (all removed, or storage unreadable this launch): Home, where the tile isn't shown.
  // replace, so Home's update takeover runs and Back doesn't return here.
  if (!list.length) { location.replace('#/'); return () => {}; }
  const pages = pageCount(list.length);
  const p = Math.min(Math.max(0, page | 0), pages - 1);
  const el = document.createElement('section');
  el.className = 'screen picker picker-photos';
  el.innerHTML = `
    <div class="bar">
      <button class="round" data-act="home" aria-label="Home">${icons.home}</button>
      <span></span>
    </div>
    <div class="picker-body">
      <button class="round arrow" data-act="prev" aria-label="Back a page" ${p === 0 ? 'hidden' : ''}>${icons.prev}</button>
      <div class="picker-grid"></div>
      <button class="round arrow" data-act="next" aria-label="Next page" ${p >= pages - 1 ? 'hidden' : ''}>${icons.next}</button>
    </div>`;
  const grid = el.querySelector('.picker-grid');
  const shown = list.slice(...pageRange(list.length, p));
  grid.style.setProperty('--cols-wide', columns(shown.length, 4));
  grid.style.setProperty('--cols-tall', columns(shown.length, 3));
  const tiles = new Map();
  for (const photo of shown) {
    const b = document.createElement('button');
    b.className = 'tile photo-tile';
    b.dataset.photo = photo.id;
    b.setAttribute('aria-label', 'Puzzle');
    b.addEventListener('click', () => go(`#/puzzle/${photo.id}`));
    grid.append(b);
    tiles.set(photo.id, b);
  }
  // Thumbnails arrive a moment later. If the child has already left, they're dropped and released.
  let alive = true;
  const urls = [];
  photoThumbs(shown.map((x) => x.id)).then((thumbs) => {
    if (!alive) return;
    for (const [id, blob] of thumbs) {
      const url = URL.createObjectURL(blob);
      urls.push(url);
      tiles.get(id)?.style.setProperty('background-image', `url("${url}")`);
    }
  }, () => { /* unreadable now: plain tiles, still tappable */ });
  el.querySelector('[data-act="home"]').addEventListener('click', () => go('#/'));
  el.querySelector('[data-act="prev"]').addEventListener('click', () => go(`#/photos/${p - 1}`));
  el.querySelector('[data-act="next"]').addEventListener('click', () => go(`#/photos/${p + 1}`));
  root.append(el);
  return () => {
    alive = false;
    for (const url of urls) URL.revokeObjectURL(url);
  };
}

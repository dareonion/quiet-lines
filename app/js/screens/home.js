import { icons } from '../icons.js';
import { AREAS } from '../areas.js';
import { hasClip } from '../audio.js';
import { availableActivities } from '../play.js';
import { palm } from '../pen.js';
import { loadPhotos, photoList } from '../photos.js';

const HOLD_MS = 3000;

/** Home offers Number play once an activity can speak, and Puzzles once there are photos. */
export function renderHome(root, { go, openParent, swStatus, onSwStatus }) {
  const el = document.createElement('section');
  el.className = 'screen home';
  el.innerHTML = `
    <div class="home-grid"></div>
    <button class="parent-corner" aria-label="Parents: press and hold">${icons.gear}</button>
    <div class="release-tag"></div>`;
  const grid = el.querySelector('.home-grid');
  const photos = photoList();
  // Storage not read yet (slow or failed at launch): try again now. A tile that comes of it appears on
  // the next visit to Home, never while Home is showing (calm rule 2).
  if (!photos) loadPhotos();
  for (const area of AREAS) {
    if (area.id === 'play' && !availableActivities(hasClip).length) continue;
    if (area.photos && !photos?.length) continue;
    const b = document.createElement('button');
    b.className = 'tile';
    b.dataset.area = area.id;
    b.setAttribute('aria-label', area.label);
    b.innerHTML = area.icon ?? `<span class="glyph area-text">${area.text}</span>`;
    b.addEventListener('click', () => go(area.hash ?? `#/area/${area.id}/0`));
    grid.append(b);
  }

  if (grid.children.length === 7) grid.classList.add('seven-tiles');

  // Parents: press and hold the gear for 3 s, without sliding off it. A tap does nothing.
  const gear = el.querySelector('.parent-corner');
  let timer = null;
  const cancel = () => { clearTimeout(timer); timer = null; };
  gear.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    cancel();
    if (palm.isPalm(e.pointerId)) return;      // a hand resting while the Pencil is in use (pen.js)
    const id = e.pointerId;
    // Touch pointers are implicitly captured, so pointerleave wouldn't fire when the finger
    // slides away: release the capture, and also check the position on every move.
    if (gear.hasPointerCapture?.(e.pointerId)) gear.releasePointerCapture(e.pointerId);
    timer = setTimeout(() => { timer = null; if (!palm.isPalm(id)) openParent(); }, HOLD_MS);
  });
  gear.addEventListener('pointermove', (e) => {
    const r = gear.getBoundingClientRect();
    if (e.clientX < r.left - 8 || e.clientX > r.right + 8 || e.clientY < r.top - 8 || e.clientY > r.bottom + 8) cancel();
  });
  for (const t of ['pointerup', 'pointercancel', 'pointerleave']) gear.addEventListener(t, cancel);

  // A tiny tag for parents: the release, and ✓ once this copy works offline.
  const tag = el.querySelector('.release-tag');
  const show = (s) => {
    const id = s.release ? s.release.slice(0, 6) : '';
    // ✓ only inside the Home Screen app: a Safari tab's offline copy isn't the app's.
    // "!" when nothing is downloading and the last attempt failed (e.g. a first install cut off),
    // so a parent doesn't wait on "…" for something that has stopped. The parent screen explains.
    const stopped = !s.installing && !s.waiting && !s.switching && s.lastCheck === 'failed';
    const mark = !s.standalone ? ' (browser tab)' : s.controlled && !s.installing ? ' ✓' : stopped ? ' !' : ' …';
    tag.textContent = `${id}${mark}`;
  };
  show(swStatus());
  const off = onSwStatus(show);

  root.append(el);
  return () => { cancel(); off(); };
}

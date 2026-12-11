import { icons } from '../icons.js';
import { AREAS } from '../areas.js';
import { hasClip } from '../audio.js';
import { availableActivities } from '../play.js';
import { holdToOpen } from '../hold.js';
import { lastOne } from '../lastone.js';
import { loadPhotos, photoList } from '../photos.js';
import { getSettings } from '../settings.js';
import { cleanName, wordSVG } from '../name.js';
import { loadWords, wordList, wordEntries } from '../words.js';

/** Home offers Number play once an activity can speak, Puzzles once there are photos, and his name once
 *  a parent has typed it. */
export function renderHome(root, { go, glyphs, openParent, swStatus, onSwStatus }) {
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
  const name = cleanName(getSettings().name);
  // Read again each visit (another window may have changed the words); what that finds shows on the next
  // visit to Home, never while Home is showing (calm rule 2).
  const words = wordList(), entries = wordEntries(name, words);
  loadWords();
  for (const area of AREAS) {
    if (area.id === 'play' && !availableActivities(hasClip).length) continue;
    if (area.photos && !photos?.length) continue;
    if (area.name && !name) continue;
    if (area.id === 'words' && !entries.length) continue;
    const b = document.createElement('button');
    b.className = 'tile';
    b.dataset.area = area.id;
    b.setAttribute('aria-label', area.label);
    b.innerHTML = area.name ? wordSVG(name, glyphs) : area.icon ?? `<span class="glyph area-text">${area.text}</span>`;
    b.addEventListener('click', () => {
      if (area.id === 'words') {
        // Straight to the only entry, but only once the words are known: an unread list may hold more.
        const list = wordList(), current = wordEntries(getSettings().name, list);
        go(list && current.length === 1 ? `#/make/${current[0].id}` : area.hash);
      } else go(area.hash ?? `#/area/${area.id}/0`);
    });
    grid.append(b);
  }

  if (grid.children.length >= 7) grid.classList.add('many-tiles');
  if (grid.children.length === 9) grid.classList.add('nine-tiles');

  // Parents: press and hold the gear for 3 s, without sliding off it. A tap does nothing.
  const unHold = holdToOpen(el.querySelector('.parent-corner'), openParent);

  // A tiny tag for parents: the release, and ✓ once this copy works offline. "· last one" while Last
  // one is set (lastone.js), so the parent can see it took.
  const tag = el.querySelector('.release-tag');
  const lastOneSet = ['armed', 'out'].includes(lastOne());
  const show = (s) => {
    const id = s.release ? s.release.slice(0, 6) : '';
    // ✓ only inside the Home Screen app: a Safari tab's offline copy isn't the app's.
    // "!" when nothing is downloading and the last attempt failed (e.g. a first install cut off),
    // so a parent doesn't wait on "…" for something that has stopped. The parent screen explains.
    const stopped = !s.installing && !s.waiting && !s.switching && s.lastCheck === 'failed';
    const mark = !s.standalone ? ' (browser tab)' : s.controlled && !s.installing ? ' ✓' : stopped ? ' !' : ' …';
    tag.textContent = `${id}${mark}${lastOneSet ? ' · last one' : ''}`;
  };
  show(swStatus());
  const off = onSwStatus(show);

  root.append(el);
  return () => { unHold(); off(); };
}

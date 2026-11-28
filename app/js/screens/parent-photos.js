import { MAX_PHOTOS, addPhotos, loadPhotos, photoList, photoThumbs, removePhoto } from '../photos.js';

const CONFIRM_MS = 4000;      // "Tap again to remove" waits this long for the second tap

/**
 * The parent area's puzzle photos: add from the iPad's Photos, see them, remove one (two taps, no
 * browser dialog). Everything refreshes in place: leaving and re-entering the parent screen would need
 * the 3-second hold again. While photos are being added, `busy(true)` lets the screen hold Done.
 */
export function mountParentPhotos(box, { busy }) {
  box.innerHTML = `
    <h2>Puzzle photos</h2>
    <div class="photo-list" data-role="list"></div>
    <p class="voice-note" data-role="photo-status" aria-live="polite"></p>
    <input type="file" accept="image/*" multiple hidden data-role="file">
    <button class="pbtn" data-act="add-photos">Add photos</button>`;
  const listEl = box.querySelector('[data-role="list"]');
  const status = box.querySelector('[data-role="photo-status"]');
  const input = box.querySelector('[data-role="file"]');
  const addBtn = box.querySelector('[data-act="add-photos"]');
  let alive = true;
  let working = false;
  let urls = [];
  let generation = 0;          // only the latest refresh shows (and later frees) its thumbnails
  const timers = new Set();

  const say = (text) => { status.textContent = text; };
  const release = () => { for (const u of urls) URL.revokeObjectURL(u); urls = []; };

  async function paint() {
    const mine = ++generation;
    const list = photoList();
    if (!list) {
      listEl.replaceChildren();
      addBtn.disabled = true;
      say("This copy of the app can't reach its storage just now, so photos can't be added or shown. Close the app and open it again.");
      return;
    }
    addBtn.disabled = working || list.length >= MAX_PHOTOS;
    if (!working && !status.dataset.kept) {
      say(list.length ? `${list.length} of ${MAX_PHOTOS} photos.` : 'No photos yet. Puzzles appear on the home screen once you add one.');
    }
    const tiles = list.map((photo) => {
      const item = document.createElement('div');
      item.className = 'photo-item';
      item.dataset.photo = photo.id;
      const remove = document.createElement('button');
      remove.className = 'pbtn photo-remove';
      remove.textContent = 'Remove';
      remove.disabled = working;
      remove.addEventListener('click', () => onRemove(photo.id, remove));
      item.append(remove);
      return item;
    });
    listEl.replaceChildren(...tiles);
    let thumbs;
    try { thumbs = await photoThumbs(list.map((p) => p.id)); } catch { return; }
    if (!alive || mine !== generation) return;
    release();
    for (const item of tiles) {
      const blob = thumbs.get(item.dataset.photo);
      if (!blob || !item.isConnected) continue;
      const url = URL.createObjectURL(blob);
      urls.push(url);
      item.style.backgroundImage = `url("${url}")`;
    }
  }

  function onRemove(id, button) {
    if (working) return;
    if (!button.dataset.armed) {
      button.dataset.armed = '1';
      button.textContent = 'Tap again to remove';
      const t = setTimeout(() => {
        timers.delete(t);
        if (button.isConnected) { delete button.dataset.armed; button.textContent = 'Remove'; }
      }, CONFIRM_MS);
      timers.add(t);
      return;
    }
    button.disabled = true;
    working = true;
    busy(true);                                  // Done waits until the list (and Home's tile) is right
    removePhoto(id).then(
      () => { delete status.dataset.kept; },
      () => { status.dataset.kept = '1'; say("That photo couldn't be removed just now. Try again."); },
    ).finally(() => {
      working = false;
      if (!alive) return;
      busy(false);
      paint();
    });
  }

  addBtn.addEventListener('click', () => { if (!working) input.click(); });
  input.addEventListener('change', async () => {
    const files = [...(input.files || [])];
    input.value = '';
    if (!files.length || working) return;
    working = true;
    busy(true);
    paint();
    delete status.dataset.kept;
    say(`Adding 1 of ${files.length}…`);
    const r = await addPhotos(files, (done, total) => {
      if (alive && done < total) say(`Adding ${done + 1} of ${total}…`);
    });
    working = false;
    if (!alive) return;
    busy(false);
    const parts = [r.added === 1 ? 'Added 1 photo.' : `Added ${r.added} photos.`];
    if (r.unreadable) parts.push(`${r.unreadable} couldn't be read.`);
    if (r.over) parts.push(`${r.over} didn't fit: puzzles hold up to ${MAX_PHOTOS} photos.`);
    if (r.unsaved) parts.push(`${r.unsaved} couldn't be saved (the iPad may be short of space).`);
    status.dataset.kept = '1';
    say(parts.join(' '));
    if (r.over) await loadPhotos();
    if (alive) paint();
  });

  // Read the list afresh: another window (a Safari tab) may have changed it.
  if (photoList()) paint();
  else say('Reading the photos…');
  loadPhotos().then(() => { if (alive && !working) paint(); });

  return () => {
    alive = false;
    for (const t of timers) clearTimeout(t);
    release();
  };
}

import { icons } from './icons.js';

/**
 * Last one: a parent's way to end a session (CLAUDE.md, Content decisions). The parent taps "Last one"
 * in the parent area and the app goes back to Home, where he picks his last thing. From that tile on,
 * every Home button is a moon. A puzzle or trace he finishes leaves only the moon. The moon shows the
 * goodnight screen, which stays until a parent opens the parent area (the 3-second hold) or the app
 * restarts. Nothing moves on by itself: he taps the tile, and he taps the moon.
 *
 * States: off; armed (set, Home showing); out (he tapped a Home tile); asleep (he tapped the moon).
 * They change only on those taps and on the parent area opening, never on a route, so history,
 * a reload or a screen that sends itself back to Home can't start or end his last one.
 *
 * Kept in sessionStorage, so a reload (an update takes over on Home by reloading) keeps it and closing
 * the app ends it. Where storage throws (or once it refuses a write), it lives in memory and a reload
 * clears it.
 */
const KEY = 'toddler.lastone.v1';
const STATES = new Set(['off', 'armed', 'out', 'asleep']);
let memory = 'off';
// A storage that refused a write: from then on memory decides, or a full store that kept "out" would
// send the moon back to Home's tiles.
const refused = new WeakSet();

/** What an action does: arm (the parent's button), tile (a Home tile), moon, parent (the area opened). */
export function next(state, action) {
  if (action === 'arm') return 'armed';
  if (action === 'parent') return 'off';
  if (action === 'tile' && state === 'armed') return 'out';
  if (action === 'moon' && state === 'out') return 'asleep';
  return state;
}

function store() {
  try { return window.sessionStorage; } catch { return null; }
}

/** The current state. `storage` is for the tests. */
export function lastOne(storage = store()) {
  if (!storage || refused.has(storage)) return memory;
  try {
    // A working store is the truth: nothing there is off, even if this page remembers otherwise (a
    // parent may have turned it off in a later page of the same tab).
    const v = storage.getItem(KEY);
    return STATES.has(v) ? v : 'off';
  } catch {
    return memory;
  }
}

export function act(action, storage = store()) {
  const v = next(lastOne(storage), action);
  memory = v;
  try {
    if (v === 'off') storage?.removeItem(KEY);
    else storage?.setItem(KEY, v);
  } catch {
    if (storage) refused.add(storage);   // memory only, for the rest of this page's life
  }
  return v;
}

/**
 * Watch for his two taps (main.js, once, after the palm guard: a hand's click it cancels never gets
 * here). Capture phase, so the state changes before the button's own handler routes.
 */
export function installLastOne(doc = document) {
  doc.addEventListener('click', (e) => {
    if (e.defaultPrevented) return;
    const state = lastOne();
    if (state === 'armed' && e.target.closest?.('.home .tile')) act('tile');
    else if (state === 'out' && e.target.closest?.('[data-act="home"]')) act('moon');
  }, { capture: true });
}

/** After a screen renders: while he's out, its Home button is the moon. */
export function markScreen(root) {
  if (lastOne() !== 'out') return;
  for (const b of root.querySelectorAll('[data-act="home"]')) {
    b.innerHTML = icons.moon;
    b.classList.add('moon');
    b.setAttribute('aria-label', 'Goodnight');
  }
}

/** A puzzle or trace was finished: while he's out, only the moon is left on its screen (app.css). */
export function finished(el) {
  if (lastOne() === 'out') el.classList.add('last-done');
}

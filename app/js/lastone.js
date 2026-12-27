import { HOLD_MS } from './hold.js';
import { icons } from './icons.js';

/**
 * Last one: a parent's way to end a session (CLAUDE.md, Content decisions). Set in one of two ways:
 * - In the middle of something, the parent holds that screen's Home button for 3 seconds. What he's doing
 *   stays just as it is and becomes his last thing.
 * - In the parent area, the parent taps "Last one" and the app goes back to Home, where he picks his last thing.
 * From then on (the hold, or his tile) every Home button is a moon. A puzzle, trace or word he finishes leaves
 * only the moon. The moon shows the goodnight screen, which stays until a parent opens the parent area (the
 * 3-second hold) or the app restarts. Nothing moves on by itself: he taps the tile, and he taps the moon.
 *
 * States: off; armed (set in the parent area, Home showing); out (he's on his last thing); asleep (he tapped the
 * moon). They change only on those taps and holds and on the parent area opening, never on a route, so history,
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

/** What an action does: arm (the parent's button), here (the hold on Home), tile (a Home tile), moon, parent (the
 *  area opened). */
export function next(state, action) {
  if (action === 'arm') return 'armed';
  if (action === 'parent') return 'off';
  if (action === 'here' && (state === 'off' || state === 'armed')) return 'out';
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

// A press on Home this long was a parent's hold, even one that fell short: lifting it does nothing. Otherwise a
// parent who let go at 2.8 s would go Home, and lose what he was in the middle of. A child's tap is shorter.
const TAP_MS = 1500;
const SLOP = 8;             // as the parent gate (hold.js): this far off the button is off it
const CLICK_MS = 600;       // a click follows its lift at once; this is generous (as in pen.js)
let press = null;           // the last press on a Home button that wasn't yet the moon
const down = () => !!press && press.upAt === null && press.button.isConnected;

/** Whether a finger is down on a Home button (a parent's, perhaps, holding it), and hasn't slid off. */
export const homeHeld = () => down() && !press.off;

/**
 * Watch for his two taps and the parent's hold on Home (main.js, once, after the palm guard: a hand's click it
 * cancels never gets here). Capture phase, so the state changes before the button's own handler routes. `onSet`
 * runs when a hold has made the screen he's on his last thing.
 *
 * The hold counts a touch that pen.js takes for a resting hand: while he draws or traces with the Pencil, that is
 * every touch, a parent's finger too. The cost is a moon if his other hand lies still on Home for 3 seconds.
 */
export function installLastOne(onSet = () => {}, doc = document) {
  const homeButton = (e) => e.target.closest?.('[data-act="home"]');
  const forget = () => { clearTimeout(press?.timer); press = null; };
  doc.addEventListener('pointerdown', (e) => {
    if (down()) {
      // Under the hold, his own finger or Pencil changes nothing, wherever it lands. A first touch of the same kind
      // means the hold lost its lift: it's over. One that slid off gives way to the next press on Home.
      if (e.isPrimary && e.pointerType === press.type) forget();
      else if (!press.off) return;
    }
    const button = homeButton(e);
    if (!button) return;
    forget();
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!['off', 'armed'].includes(lastOne())) return;      // the moon already: every tap on it is his
    const mine = { button, id: e.pointerId, type: e.pointerType, at: performance.now(), upAt: null, off: false, set: false };
    mine.timer = setTimeout(() => {
      if (press !== mine || !button.isConnected || doc.hidden || act('here') !== 'out') return;
      mine.set = true;
      onSet();
    }, HOLD_MS);
    press = mine;
  }, { capture: true, passive: true });
  doc.addEventListener('pointermove', (e) => {
    if (e.pointerId !== press?.id || press.upAt !== null) return;
    const r = press.button.getBoundingClientRect();
    if (e.clientX < r.left - SLOP || e.clientX > r.right + SLOP || e.clientY < r.top - SLOP || e.clientY > r.bottom + SLOP) {
      clearTimeout(press.timer);
      press.off = true;
    }
  }, { capture: true, passive: true });
  for (const type of ['pointerup', 'pointercancel']) {
    doc.addEventListener(type, (e) => {
      if (e.pointerId !== press?.id || press.upAt !== null) return;
      clearTimeout(press.timer);
      press.upAt = performance.now();
    }, { capture: true, passive: true });
  }
  doc.addEventListener('visibilitychange', () => { if (doc.hidden) forget(); });   // its lift may never come
  doc.addEventListener('click', (e) => {
    if (e.defaultPrevented) return;
    const state = lastOne(), button = homeButton(e);
    // The click a long press's lift makes: not a tap on Home, nor on the moon the hold has just made of it. (An
    // iPad may make none, so it isn't waited for long: a later key press is a tap.)
    if (press && press.upAt !== null && performance.now() - press.upAt > CLICK_MS) press = null;
    if (button && button === press?.button && (press.set || (press.upAt ?? performance.now()) - press.at >= TAP_MS)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (press.upAt !== null) press = null;
      return;
    }
    if (state === 'armed' && e.target.closest?.('.home .tile')) act('tile');
    else if (state === 'out' && button) act('moon');
  }, { capture: true });
}

/** After a screen renders, or a hold sets it there: while he's out, its Home button is the moon. */
export function markScreen(root) {
  if (lastOne() !== 'out') return;
  for (const b of root.querySelectorAll('[data-act="home"]')) {
    b.innerHTML = icons.moon;
    b.classList.add('moon');
    b.setAttribute('aria-label', 'Goodnight');
  }
}

/** A puzzle, trace or word was just finished: while he's out, only the moon is left on its screen (app.css). One
 *  finished before the hold keeps its other buttons: he can have one more, or tap the moon. */
export function finished(el) {
  if (lastOne() === 'out') el.classList.add('last-done');
}

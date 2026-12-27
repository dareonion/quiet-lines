import { palm } from './pen.js';

export const HOLD_MS = 3000;

/**
 * The parent gate (calm rule 8): press and hold `gear` for 3 s without sliding off it. A tap does
 * nothing, nor does a hand resting while the Pencil is in use (pen.js). Used on Home and on the
 * goodnight screen. Returns the cleanup, which also runs if the app is hidden mid-hold (the lift
 * that would cancel it may never arrive).
 */
export function holdToOpen(gear, open) {
  let timer = null;
  const cancel = () => { clearTimeout(timer); timer = null; };
  gear.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    cancel();
    if (palm.isPalm(e.pointerId)) return;
    const id = e.pointerId;
    // Touch pointers are implicitly captured, so pointerleave wouldn't fire when the finger
    // slides away: release the capture, and also check the position on every move.
    if (gear.hasPointerCapture?.(e.pointerId)) gear.releasePointerCapture(e.pointerId);
    timer = setTimeout(() => { timer = null; if (!palm.isPalm(id)) open(); }, HOLD_MS);
  });
  gear.addEventListener('pointermove', (e) => {
    const r = gear.getBoundingClientRect();
    if (e.clientX < r.left - 8 || e.clientX > r.right + 8 || e.clientY < r.top - 8 || e.clientY > r.bottom + 8) cancel();
  });
  for (const t of ['pointerup', 'pointercancel', 'pointerleave']) gear.addEventListener(t, cancel);
  const onHidden = () => { if (document.hidden) cancel(); };
  document.addEventListener('visibilitychange', onHidden);
  return () => { cancel(); document.removeEventListener('visibilitychange', onHidden); };
}

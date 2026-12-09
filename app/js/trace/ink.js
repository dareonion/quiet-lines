// The child's tracing ink and Apple Pencil pressure (asked for on 2026-12-10, to encourage a firmer press).
// With the parent setting at Gentle or Firm, a light Pencil touch draws a thin line and a firmer press a
// bold one, like a crayon. Even (the default) draws today's line at any press. Fingers and a mouse have no
// real pressure and always draw the even line. Ink always appears (calm rule 6): no press gives nothing.

export const EVEN_WIDTH = 12;
const THIN = 3;
const BOLD = 16;
/** The pressure (0–1, as the browser reports it) that gives a full, bold line. */
export const FULL_AT = { gentle: 0.25, firm: 0.5 };

const reading = (p) => Number.isFinite(p) && p > 0;

/**
 * Ink width in CSS px for one pointer event. A Pencil event with no pressure reading (0 or missing: an
 * iPad or browser that doesn't measure it) keeps the trail's last width, or the even line to begin
 * with, so no reading never turns every line thin.
 */
export function inkWidth(pointerType, pressure, press, prev) {
  prev ??= EVEN_WIDTH;
  const full = FULL_AT[press];
  if (!full || pointerType !== 'pen') return EVEN_WIDTH;
  if (!reading(pressure)) return prev;
  return THIN + (BOLD - THIN) * Math.min(1, pressure / full);
}

/**
 * How hard a Pencil trace pressed: its typical (median) and firmest pressure, skipping samples with no
 * reading. `{none: true}` for a trace with no reading at all. `steady`: five or more readings, all the
 * same, which a real press never gives: the Pencil probably doesn't measure pressure (the browser then
 * reports a fixed 0.5).
 */
export function pressSummary(pressures) {
  const ps = pressures.filter(reading).sort((a, b) => a - b);
  if (!ps.length) return { none: true };
  const mid = ps.length >> 1;
  const typical = ps.length % 2 ? ps[mid] : (ps[mid - 1] + ps[mid]) / 2;
  const firmest = ps[ps.length - 1];
  return ps.length >= 5 && ps[0] === firmest ? { typical, firmest, steady: true } : { typical, firmest };
}

// The last Pencil trace's summary, for the parent area. In memory only: never stored or sent.
let last = null;

export function notePencilTrace(pressures) {
  last = pressSummary(pressures);
}

export function lastPencil() {
  return last;
}

// "Trace counts: Bold line only" (asked for on 2026-12-10, a parent's opt-in exception to calm rule 6): a
// Pencil sample counts toward the trace only once it presses hard enough for the bold line. Counting starts
// at that pressure and stops below STOP_BELOW of it, so a press hovering at the line doesn't flicker. A
// sample with no reading keeps the state it had. The ink itself always appears.
export const STOP_BELOW = 0.8;

/** The Pencil line's look: with the gate on, Even follows Gentle, so the bold line shows when it counts. */
export function lineMode(press, gate) {
  return gate === 'bold' && !FULL_AT[press] ? 'gentle' : press;
}

/**
 * The Pencil's width with Bold line only: bold (16 px) exactly while it counts, so the line shows when it
 * counts; below that a thinner line, 3 px at the lightest touch to 8 px just short of the bold line.
 */
export const LIGHT_MAX = 8;
export function gateWidth(pointerType, pressure, press, counting, prev) {
  if (pointerType !== 'pen') return EVEN_WIDTH;
  if (counting) return BOLD;
  if (!reading(pressure)) return Math.min(prev ?? THIN, LIGHT_MAX);
  return THIN + (LIGHT_MAX - THIN) * Math.min(1, pressure / FULL_AT[lineMode(press, 'bold')]);
}

/** Whether this sample counts: always for fingers, a mouse or the gate off. */
export function counts(pointerType, pressure, press, gate, wasCounting) {
  if (gate !== 'bold' || pointerType !== 'pen') return true;
  const full = FULL_AT[lineMode(press, gate)];
  if (!reading(pressure)) return !!wasCounting;
  return pressure >= (wasCounting ? full * STOP_BELOW : full);
}

import { shuffle } from './random.js';

// Geometry in CSS pixels. Tiles and places use the same square blocks and the same glyph baseline.
const MIN = 88;
const GAP = 12;
const BETWEEN = 24;
const MAX = 184;

function grid(n, rows, side, width, top, rowGap) {
  const rects = [];
  for (let row = 0; row < rows; row++) {
    const count = Math.ceil((n - rects.length) / (rows - row));
    const left = (width - count * side - (count - 1) * GAP) / 2;
    for (let col = 0; col < count; col++) {
      rects.push({ x: left + col * (side + GAP), y: top + row * (side + rowGap), w: side, h: side });
    }
  }
  return rects;
}

/** Favour an unbroken word while the blocks are comfortable, then balanced, centred rows.
 *  null means even the smallest blocks don't fit. Width and height are the play area; everything
 *  stays PAD in from its edges where it fits, so no block or picture sits against the tray's border. */
const PAD = 16;
export function makeLayout(n, { w, h }, picture, mode, spares = 0, model = false) {
  // In a very small window (Split View) the margin goes before the blocks drop under 88 px.
  const loose = looseCount(n, mode, spares);
  const fit = (pad) => fitLayout(n, loose, w - 2 * pad, h - 2 * pad, picture, model);
  let pad = PAD, inner = fit(pad);
  if (!inner) { pad = 0; inner = fit(pad); }
  if (!inner) return null;
  const shift = (r) => ({ ...r, x: r.x + pad, y: r.y + pad });
  return { ...inner, model: inner.model && shift(inner.model), picture: inner.picture && shift(inner.picture),
    places: inner.places.map(shift), slots: inner.slots.map(shift) };
}

function looseCount(n, mode, spares) {
  // All twelve places will become tappable letters. Even in First, a spare left at that
  // finish would be a thirteenth content choice.
  const extra = n < 12 && [1, 2].includes(spares) ? spares : 0;
  return Math.min(12, (mode === 'first' ? 1 : n) + extra);
}

function fitLayout(n, loose, w, h, picture, model) {
  let best = null;
  for (let cols = Math.max(n, loose); cols >= 1; cols--) {
    const rows = Math.ceil(n / cols), trayRows = Math.ceil(loose / cols);
    if (cols !== Math.max(Math.ceil(n / rows), Math.ceil(loose / trayRows))) continue; // balanced rows never use this many columns
    const count = rows + trayRows;
    // One full-ink model line for each row of places, with room for ascenders and descenders.
    const modelHeight = model ? rows * 32 : 0;
    const tight = modelHeight + (model ? GAP : 0) + count * MIN + (count - 2) * GAP + BETWEEN + (picture ? 32 + GAP : 0) > h;
    const rowGap = tight ? 8 : GAP, between = tight ? 12 : BETWEEN;
    const gaps = (count - 2) * rowGap + between;
    // The picture is a cue, not a touch target. Keep it modest and give letters the room first.
    const band = model ? modelHeight + rowGap : 0;
    const photo = picture ? Math.min(152, h * 0.22, h - band - count * MIN - gaps - rowGap) : 0;
    if (picture && photo < 32) continue;
    const reserved = band + (picture ? photo + rowGap : 0);
    const side = Math.floor(Math.min(MAX, (w - (cols - 1) * GAP) / cols, (h - reserved - gaps) / count));
    if (side < MIN || (best && side <= best.side)) continue;
    let extra = h - reserved - gaps - count * side;
    // Room left over goes to the model first, up to a line about half a block tall, so a word to copy is
    // big enough to read from; the blocks were sized with the smallest model and keep their size.
    const grow = model ? Math.max(0, Math.min(rows * (Math.min(96, side * 0.55) - 32), extra * 0.6)) : 0;
    const modelLines = modelHeight + grow;
    extra -= grow;
    const top = extra / 3 + reserved + grow;
    const trayTop = top + rows * side + (rows - 1) * rowGap + between + extra / 3;
    const photoWidth = Math.min(w, photo * 4 / 3);
    const places = grid(n, rows, side, w, top, rowGap);
    const lines = [];
    if (model) places.forEach((place, i) => {
      if (!i || place.y !== places[i - 1].y) lines.push([]);
      lines.at(-1).push(i);
    });
    best = {
      side, model: model ? { x: 0, y: top - band - grow, w, h: modelLines, lines } : null,
      picture: photo ? { x: (w - photoWidth) / 2, y: extra / 3, w: photoWidth, h: photo } : null,
      places, slots: grid(loose, trayRows, side, w, trayTop, rowGap),
    };
    if (side >= 140) break;
  }
  return best;
}

export function placeMode(n, sizes, picture, wanted, spares = 0, model = false) {
  return wanted !== 'first' && sizes.every((size) => makeLayout(n, size, picture, 'all', spares, model)) ? 'all' : 'first';
}

/** The parent's choices for this word, cut back until they fit at 88 px both ways up: All becomes First
 *  letter, then the spares go, then the model comes back off with the spares kept (the places' faint
 *  letters stand in for it), then both go. With nothing left to cut (a very small window), First letter
 *  alone, which may scroll. */
export function makeFit(n, sizes, picture, wanted, spares = 0, model = false) {
  const fits = (mode, s, m) => sizes.every((size) => makeLayout(n, size, picture, mode, s, m));
  const tries = [['first', spares, model], ['first', 0, model], ['first', spares, false], ['first', 0, false]];
  if (wanted !== 'first') tries.unshift(['all', spares, model]);
  const [mode, s, m] = tries.find(([mode, s, m]) => fits(mode, s, m)) || ['first', 0, false];
  return { mode, spares: s, model: m };
}

export function spareLetters(text, mode, wanted, random = Math.random) {
  const count = looseCount(text.length, mode, wanted) - looseCount(text.length, mode, 0);
  if (!count) return '';
  const unused = [...'abcdefghijklmnopqrstuvwxyz'].filter((ch) => !text.toLowerCase().includes(ch));
  const spare = shuffle(unused, random).slice(0, count).join('');
  return text === text.toUpperCase() ? spare.toUpperCase() : spare;
}

/** Spares follow the word in the tile array, even when only its first letter is loose. */
export function deal(text, mode, random = Math.random, spares = 0) {
  const required = mode === 'first' ? 1 : text.length;
  const order = Array.from({ length: required }, (_, i) => i);
  for (let i = 0; i < spares; i++) order.push(text.length + i);
  shuffle(order, random);
  // Reading just the word tiles in the tray mustn't give away the answer.
  const positions = [...order.keys()].filter((pos) => order[pos] < text.length);
  if (positions.every((pos, i) => text[order[pos]] === text[i])) {
    const first = positions[0], other = positions.find((pos) => text[order[pos]] !== text[order[first]]);
    if (other !== undefined) [order[first], order[other]] = [order[other], order[first]];
  }
  return order;
}

/** Whether the speaker fits beside the word's letters within 12 content choices (calm rule 5) at every
 *  point of making it: each placed letter is a choice (a tap says its name), and loose letters are one.
 *  Decided once per word, so the speaker never comes or goes mid-game (it's missing only for 11 or 12
 *  letters, the name's length limit, or 11 with spares). */
export function speakerFits(n, spares) {
  return n + Number(spares > 0) < 12;
}

export function allPlacesFilled(n, tiles) {
  const occupied = new Set(tiles.map((t) => t.place));
  for (let i = 0; i < n; i++) if (!occupied.has(i)) return false;
  return true;
}

/** Compare block centres. A repeated letter may fill any free copy in the same case. */
export function snapPlace(ch, tile, text, places, occupied) {
  let best = -1, distance = Math.max(56, Math.min(tile.w, tile.h) / 2);
  places.forEach((p, i) => {
    if (text[i] !== ch || occupied.has(i)) return;
    const d = Math.hypot(tile.x + tile.w / 2 - p.x - p.w / 2, tile.y + tile.h / 2 - p.y - p.h / 2);
    if (d <= distance && (best < 0 || d < distance)) { best = i; distance = d; }
  });
  return best;
}

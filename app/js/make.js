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
export function makeLayout(n, { w, h }, picture, mode) {
  // In a very small window (Split View) the margin goes before the blocks drop under 88 px.
  const pad = fitLayout(n, { w: w - 2 * PAD, h: h - 2 * PAD }, picture, mode) ? PAD : 0;
  const inner = fitLayout(n, { w: w - 2 * pad, h: h - 2 * pad }, picture, mode);
  if (!inner) return null;
  const shift = (r) => ({ ...r, x: r.x + pad, y: r.y + pad });
  return { ...inner, picture: inner.picture && shift(inner.picture),
    places: inner.places.map(shift), slots: inner.slots.map(shift) };
}

function fitLayout(n, { w, h }, picture, mode) {
  const loose = mode === 'first' ? 1 : n;
  let best = null;
  for (let cols = n; cols >= 1; cols--) {
    const rows = Math.ceil(n / cols), trayRows = Math.ceil(loose / cols);
    if (cols !== Math.ceil(n / rows)) continue; // balanced rows never use this many columns
    const count = rows + trayRows;
    const tight = count * MIN + (count - 2) * GAP + BETWEEN + (picture ? 32 + GAP : 0) > h;
    const rowGap = tight ? 8 : GAP, between = tight ? 12 : BETWEEN;
    const gaps = (count - 2) * rowGap + between;
    // The picture is a cue, not a touch target. Keep it modest and give letters the room first.
    const photo = picture ? Math.min(152, h * 0.22, h - count * MIN - gaps - rowGap) : 0;
    if (picture && photo < 32) continue;
    const reserved = picture ? photo + rowGap : 0;
    const side = Math.floor(Math.min(MAX, (w - (cols - 1) * GAP) / cols, (h - reserved - gaps) / count));
    if (side < MIN || (best && side <= best.side)) continue;
    const extra = h - reserved - gaps - count * side;
    const top = extra / 3 + reserved;
    const trayTop = top + rows * side + (rows - 1) * rowGap + between + extra / 3;
    const photoWidth = Math.min(w, photo * 4 / 3);
    best = {
      side, picture: photo ? { x: (w - photoWidth) / 2, y: extra / 3, w: photoWidth, h: photo } : null,
      places: grid(n, rows, side, w, top, rowGap), slots: grid(loose, trayRows, side, w, trayTop, rowGap),
    };
    if (side >= 140) break;
  }
  return best;
}

export function placeMode(n, sizes, picture, wanted) {
  return wanted !== 'first' && sizes.every((size) => makeLayout(n, size, picture, 'all')) ? 'all' : 'first';
}

/** Indexes of the loose letters in reading order in the tray. */
export function deal(text, mode, random = Math.random) {
  if (mode === 'first') return [0];
  const order = Array.from(text, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  if (order.every((index, i) => text[index] === text[i])) {
    const other = order.findIndex((index) => text[index] !== text[order[0]]);
    if (other > 0) [order[0], order[other]] = [order[other], order[0]];
  }
  return order;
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

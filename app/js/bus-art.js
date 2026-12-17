// Bus stop's drawings (asked for on 2026-12-16): a Taipei city bus from the side, the stops (a box-pole sign on
// a sidewalk, and a shelter on an island in a centre bus lane, which two stops share) with their arrival boards, and
// the route signs.
// Flat shapes in the app's muted palette. Every sign is a dot-matrix LED, as in photos of Taipei's buses and stops
// (the owner asked for signs "more monospace" and like the real ones; the dots are app/js/led.js's hand-drawn font,
// never a font file). On a bus and the card: a numbered route's big red number, or a trunk line's emblem and blue
// name. On a board: each row's route and minutes in its own colour (green, blue, amber in turn) and statuses in red,
// in fixed columns; a bus coming now is led in by a bus icon scrolling through the status column, then blinks a
// little (arriveSign).

import { routes } from './bus.js';
import { BUS_ICON, EMBLEM, ledText } from './led.js';

export const LED = '#3a3631';        // a sign's dark panel
const RED = '#e2694f';               // a bus's number and a board's statuses: LED red, softened (calm rule 1)
const BLUE = '#7ba5dc';              // a trunk line's name, and a board's second row
const GREEN = '#8fbf72', AMBER = '#e2a54f';
const EMBLEM_COLOURS = { g: GREEN, o: '#e39a58', b: BLUE, w: '#e4dcef' };   // and the bus icon's b and w
/** A board's rows take turns in these, the route and its minutes alike, as on the owner's video of a Taipei shelter
 *  board (asked for on 2026-12-16, "do the row colors"); a status (即將進站, 尚未發車, …) is red on any row. */
export const ROW_COLOURS = [GREEN, BLUE, AMBER];

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Text as round LED dots, one path per colour, in dot units: its markup and box (x0, y0, w, h). `tight` boxes the
 *  lit dots alone (a sign centred on its text); otherwise the box is the whole line, so rows align. */
function ledMarks(text, colour, { big = false, tight = false } = {}) {
  const { dots, w, h } = ledText(text, { big });
  const paths = new Map();
  for (const [x, y, k] of dots) paths.set(k, (paths.get(k) ?? '') + `M${x}.08 ${y}.5a.42 .42 0 1 0 .84 0a.42 .42 0 1 0-.84 0`);
  const marks = `<g data-led="${esc(text)}">` +
    [...paths].map(([k, d]) => `<path d="${d}" fill="${k === '#' ? colour : EMBLEM_COLOURS[k]}"/>`).join('') + '</g>';
  if (!tight) return { marks, x0: 0, y0: 0, w, h, pad: 0.5 };
  const xs = dots.map((d) => d[0]), ys = dots.map((d) => d[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  return { marks, x0, y0, w: Math.max(...xs) + 1 - x0, h: Math.max(...ys) + 1 - y0, pad: 0.5 };
}

/** A route as a bus shows it: a number big and red, or a trunk line's emblem and its name in blue. */
function busSign(route) {
  const r = routes[route];
  return r.digits ? ledMarks(r.digits, RED, { big: true, tight: true }) : ledMarks(EMBLEM + r.hanzi, BLUE, { big: true, tight: true });
}

/** A nested <svg> that fits `m` into the box at (x, y, w, h), centred. */
function fit(m, x, y, w, h, align = 'xMidYMid') {
  const p = m.pad ?? 4;
  return `<svg x="${x}" y="${y}" width="${w}" height="${h}" viewBox="${m.x0 - p} ${m.y0 - p} ${m.w + 2 * p} ${m.h + 2 * p}" preserveAspectRatio="${align} meet" overflow="visible">${m.marks}</svg>`;
}

/** A route's sign on its own (the card), as its bus shows it, filling the SVG. */
export function routeSign(route, label = '') {
  const aria = label ? `role="img" aria-label="${esc(label)}"` : 'aria-hidden="true"';
  return `<svg class="route-sign" viewBox="0 0 300 120" ${aria}><rect width="300" height="120" rx="14" fill="${LED}"/>` +
    fit(busSign(route), 22, 16, 256, 88) + '</svg>';
}

// Liveries: an off-white body with a coloured skirt and roof line. 262's is green, as the electric 262 is; the
// trunk lines share a blue badge. The rest take the palette in turn.
const SKIRTS = ['#c98b6b', '#6f8fad', '#d4b36a', '#a8705a', '#8f9f88'];
function livery(route) {
  if (Number.parseInt(routes[route]?.digits, 10) === 262) return '#7f9f7b';     // 262區 runs the same buses
  if (routes[route]?.hanzi) return '#5f82a3';
  const ids = Object.keys(routes).filter((id) => !/\D/.test(routes[id].digits ?? ''));
  return SKIRTS[ids.indexOf(route) % SKIRTS.length];
}

/** A bus from the side, nose to the right (it comes in from the left and stops at the stop, on the right). Its front
 *  door's two leaves slide open when the bus gets the class `open`. The route is large on the panel along its side. */
export function busSVG(route) {
  const c = livery(route);
  const glass = '#a9bcc6';
  const windows = [[30, 66], [100, 156], [218, 300]].map(([a, b]) =>
    `<rect x="${a}" y="80" width="${b - a}" height="28" rx="5" fill="${glass}"/>`).join('');
  return `<svg class="bus-svg" viewBox="0 0 420 176" aria-hidden="true">
    <rect x="8" y="10" width="404" height="140" rx="20" fill="#f4f0e8" stroke="#cbc1b2" stroke-width="3"/>
    <path d="M8 120 H412 V130 Q412 150 392 150 H28 Q8 150 8 130 Z" fill="${c}"/>
    <rect x="30" y="10" width="340" height="8" rx="4" fill="${c}"/>
    <path d="M376 24 H398 Q410 24 410 40 V108 H376 Z" fill="${glass}"/>
    ${windows}
    <rect x="160" y="74" width="54" height="76" rx="4" fill="#ddd5c8"/>
    <rect x="163" y="78" width="23" height="68" rx="3" fill="${glass}"/><rect x="188" y="78" width="23" height="68" rx="3" fill="${glass}"/>
    <rect x="314" y="30" width="58" height="120" rx="4" fill="#6f665b"/>
    <g class="door-l"><rect x="317" y="34" width="25" height="112" rx="3" fill="${glass}" stroke="#cbc1b2" stroke-width="2"/></g>
    <g class="door-r"><rect x="344" y="34" width="25" height="112" rx="3" fill="${glass}" stroke="#cbc1b2" stroke-width="2"/></g>
    <rect x="26" y="20" width="282" height="54" rx="8" fill="${LED}"/>
    ${fit(busSign(route), 40, 25, 254, 44)}
    <circle cx="86" cy="150" r="21" fill="#4a4036"/><circle cx="86" cy="150" r="8" fill="#cbc1b2"/>
    <circle cx="300" cy="150" r="21" fill="#4a4036"/><circle cx="300" cy="150" r="8" fill="#cbc1b2"/>
  </svg>`;
}

// The board, as Taipei's LED boards are laid out: routes left-aligned in a column four characters wide, minutes or a
// status right-aligned in one five wide, every row at one dot size and in its colour (ROW_COLOURS). In dots. Unlike a
// real board, which pages through a few rows, it lists every route at once (the owner's choice).
const FIELD = 64, STATUS_W = 80, BOARD_W = FIELD + 8 + STATUS_W, LINE = 20, EDGE = 3;
const STATUS = { notyet: '尚未發車', last: '末班車已過', none: '今日未營運' };
/** What a board row says for a route: 即將進站 for the bus at the stop, its minutes, or its status. */
export const statusText = ({ minutes, status }) => STATUS[status] ?? (minutes === 0 ? '即將進站' : `${minutes}分`);
function board(rows, slots) {
  const marks = rows.map((row, i) => {
    const r = routes[row.route];
    const colour = ROW_COLOURS[i % ROW_COLOURS.length];
    const name = ledMarks(r.digits ?? r.hanzi, colour);
    const status = ledMarks(statusText(row), row.minutes > 0 && !row.status ? colour : RED);
    const soon = row.minutes === 0 && !row.status;
    // The bus coming now: its 即將進站 (data-arrive), and the same led in by the bus icon, hidden until the screen
    // scrolls it through the status column, which clips it.
    const lead = soon && ledMarks(BUS_ICON + statusText(row), RED);
    return `<g transform="translate(0 ${i * LINE})">${name.marks}</g>` +
      `<g transform="translate(${BOARD_W - status.w} ${i * LINE})"${soon ? ' data-arrive' : ''}>${status.marks}</g>` +
      (lead ? `<svg class="board-marquee" x="${BOARD_W - STATUS_W}" y="${i * LINE}" width="${STATUS_W}" height="16" overflow="hidden">` +
        `<g data-w="${lead.w}" visibility="hidden">${lead.marks}</g></svg>` : '');
  }).join('');
  return { marks, x0: 0, y0: 0, w: BOARD_W, h: slots * LINE - (LINE - 16), pad: EDGE };
}
// A bus coming now, as a Taipei shelter board shows it (asked for on 2026-12-16, from the owner's video of one): the
// bus icon and 即將進站 come in at the status column's right edge and scroll left through it, a dot at a time, and out
// at its left; then 即將進站 shows in its place and blinks three times, and stays. (The real board then says it in
// English and starts again; the owner asked for Chinese only, and here it plays once per bus.) Measured from the
// video: about 50 dots a second, a blink about 0.3 s on and 0.3 s off.
export const SCROLL_DOTS_PER_S = 50, ARRIVE_GAP_MS = 200, BLINK_MS = 300, BLINKS = 3;
/** The sign `ms` after a bus became the one coming now, for a lead-in `leadW` dots wide: `x`, the lead-in's left edge
 *  from the status column's left (null when it's hidden), whether 即將進站 is lit in its place, and whether it's done. */
export function arriveSign(ms, leadW, columnW = STATUS_W) {
  const scrollMs = (columnW + leadW) * 1000 / SCROLL_DOTS_PER_S;
  if (ms < scrollMs) return { x: columnW - Math.floor(Math.max(0, ms) * SCROLL_DOTS_PER_S / 1000), lit: false, done: false };
  const k = Math.floor((ms - scrollMs - ARRIVE_GAP_MS) / BLINK_MS);    // on, off, on, off, on, off, then on to stay
  if (k < 0) return { x: null, lit: false, done: false };
  if (k >= 2 * BLINKS) return { x: null, lit: true, done: true };
  return { x: null, lit: k % 2 === 0, done: false };
}

/** The board's height for its width: the dots are square. */
const boardH = (w, slots) => w * (slots * LINE - (LINE - 16) + 2 * EDGE) / (BOARD_W + 2 * EDGE);

/** The stop with its board, a row for each of the stop's routes: 'curb', a grey box-pole sign with a blue top and
 *  route cards; 'island', a glass shelter with a shallow curved roof, a bench and the board hanging under the roof.
 *  No stop name (kept off the public app). */
export function stopSVG(kind, rows) {
  const slots = rows.length;
  const svg = (w, h, inner) => `<svg class="stop-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMaxYMax meet" aria-hidden="true">${inner}</svg>`;
  // Street trees behind the stop: still, soft canopies.
  const trees = (spots) => spots.map(([x, y, r]) => `<rect x="${x - 5}" y="${y}" width="10" height="${r * 2.2}" rx="4" fill="#b9a993"/>` +
    `<circle cx="${x}" cy="${y}" r="${r}" fill="#cdd9c3"/><circle cx="${x - r * 0.55}" cy="${y + r * 0.25}" r="${r * 0.7}" fill="#c4d2b9"/>` +
    `<circle cx="${x + r * 0.6}" cy="${y + r * 0.2}" r="${r * 0.65}" fill="#d3ddca"/>`).join('');
  const b = board(rows, slots);
  if (kind === 'curb') {
    // As wide as the island's board allows, so its dots are nearly as big.
    const top = 84, bw = 220, bh = boardH(bw, slots), cardsTop = top + bh + 16, bottom = cardsTop + 70;
    const cards = [0, 1].map((i) => {
      const x = 96 + i * 68, y = cardsTop + 8;
      return `<rect x="${x}" y="${y}" width="60" height="52" rx="3" fill="#f7f4ee"/><rect x="${x + 5}" y="${y + 5}" width="20" height="11" fill="#c9806f"/>` +
        `<path d="M${x + 6} ${y + 30} H${x + 54} M${x + 6} ${y + 40} H${x + 42}" stroke="#c8c0b4" stroke-width="2"/>`;
    }).join('');
    return svg(320, bottom + 30, `${trees([[24, 70, 34], [296, 56, 34]])}
      <rect x="40" y="16" width="240" height="${bottom - 6}" rx="12" fill="#d8d2c8" stroke="#b9b0a3" stroke-width="3"/>
      <path d="M40 28 Q40 16 52 16 H268 Q280 16 280 28 V68 H40 Z" fill="#5f86aa"/>
      <rect x="134" y="26" width="52" height="30" rx="6" fill="#fbf8f2"/>
      <g fill="#5f86aa"><rect x="139" y="31" width="42" height="10" rx="2"/><circle cx="147" cy="54" r="5"/><circle cx="173" cy="54" r="5"/></g>
      <rect class="board-panel" x="48" y="${top - 2}" width="224" height="${bh + 4}" rx="6" fill="${LED}"/>
      ${fit(b, 50, top, bw, bh)}
      <rect x="50" y="${cardsTop}" width="220" height="66" rx="4" fill="#e9eef0"/>
      ${cards}
      <rect x="56" y="${bottom + 10}" width="208" height="14" rx="4" fill="#a9a196"/>`);
  }
  // The shelter is as tall as its board needs, with the bench under it.
  const top = 64, bw = 240, bh = boardH(bw, slots), H = Math.max(312, Math.ceil(top + bh + 76));
  return svg(400, H, `${trees([[52, 48, 38], [200, 50, 44], [348, 48, 38]])}
    <rect x="44" y="40" width="10" height="${H - 50}" rx="4" fill="#b8b1a7"/><rect x="346" y="40" width="10" height="${H - 50}" rx="4" fill="#b8b1a7"/>
    <rect x="54" y="74" width="292" height="${H - 106}" fill="#dfe8ec" opacity="0.75"/>
    <path d="M24 46 Q200 12 376 46 L376 58 Q200 26 24 58 Z" fill="#c4beb5" stroke="#a9a297" stroke-width="2"/>
    <rect class="board-panel" x="78" y="${top - 2}" width="244" height="${bh + 4}" rx="6" fill="${LED}"/>
    ${fit(b, 80, top, bw, bh)}
    <rect x="116" y="${H - 50}" width="168" height="12" rx="4" fill="#b98f63"/><rect x="128" y="${H - 38}" width="8" height="28" fill="#9c9488"/><rect x="264" y="${H - 38}" width="8" height="28" fill="#9c9488"/>`);
}

/** The next-bus button: a small bus with an arrow pointing the way buses go. */
export const nextBusIcon = `<svg viewBox="0 0 120 80" aria-hidden="true">
  <rect x="6" y="14" width="74" height="44" rx="9" fill="#f4f0e8" stroke="#8a7f72" stroke-width="4"/>
  <rect x="16" y="22" width="44" height="14" rx="3" fill="#a9bcc6"/><rect x="66" y="22" width="9" height="24" rx="2" fill="#a9bcc6"/>
  <circle cx="24" cy="60" r="8" fill="#4a4036"/><circle cx="64" cy="60" r="8" fill="#4a4036"/>
  <path d="M90 36 H112 M100 24 L112 36 L100 48" fill="none" stroke="#8a7f72" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

/** Number play's tile: a bus beside a stop sign. */
export const busTile = `<svg viewBox="0 0 100 100" aria-hidden="true">
  <rect x="74" y="20" width="6" height="66" rx="3" fill="#b8b1a7"/><rect x="66" y="12" width="22" height="22" rx="5" fill="#5f86aa"/>
  <rect x="8" y="40" width="58" height="36" rx="8" fill="#f4f0e8" stroke="#8a7f72" stroke-width="3"/>
  <path d="M8 66 H66 V70 Q66 76 60 76 H14 Q8 76 8 70 Z" fill="#7f9f7b"/>
  <rect x="14" y="45" width="36" height="10" rx="2" fill="${LED}"/><rect x="54" y="45" width="8" height="21" rx="2" fill="#a9bcc6"/>
  <circle cx="20" cy="78" r="6" fill="#4a4036"/><circle cx="54" cy="78" r="6" fill="#4a4036"/>
</svg>`;

/** The fare reader (asked for on 2026-12-17: a step where the child taps a payment card, as on boarding a Taipei bus):
 *  an upright reader, yellow as Taipei's are, with three lights on top, a dark screen and a paler pad, and an original
 *  transit card beside it (a plain card of the app's own, no real card's design). When the tile gets the class `paid`
 *  the card moves onto the pad, the green light comes on and the screen lights (app.css): no text, no fare, no balance. */
export const fareSVG = `<svg class="fare-svg" viewBox="0 0 100 100" aria-hidden="true">
  <rect x="48" y="4" width="44" height="92" rx="9" fill="#d8b86a" stroke="#b8974f" stroke-width="2"/>
  <circle cx="60" cy="13" r="3.2" fill="#b98a78"/><circle cx="70" cy="13" r="3.2" fill="#cfae6e"/>
  <circle class="fare-green" cx="80" cy="13" r="3.2" fill="#9aa58a"/>
  <rect x="55" y="21" width="30" height="22" rx="3" fill="${LED}"/>
  <g class="fare-lit"><rect x="59" y="27" width="22" height="3.4" rx="1.7" fill="${GREEN}"/>
    <rect x="59" y="34" width="14" height="3.4" rx="1.7" fill="${GREEN}"/></g>
  <rect x="53" y="50" width="34" height="40" rx="6" fill="#efe3c2"/>
  <rect x="58" y="60" width="24" height="16" rx="3" fill="none" stroke="#c8ab68" stroke-width="1.6"/>
  <g class="fare-card">
    <rect x="-19" y="-12" width="38" height="24" rx="4" fill="#86a9c4" stroke="#6f8fad" stroke-width="1"/>
    <path d="M-19 3.5 Q-7 -2 5 3.5 T19 2.5 V8 Q19 12 15 12 H-15 Q-19 12 -19 8 Z" fill="#f4f0e8" opacity="0.9"/>
    <circle cx="-11" cy="-5" r="3.6" fill="#f4f0e8"/><rect x="-4" y="-6.6" width="15" height="3.2" rx="1.6" fill="#f4f0e8"/>
  </g>
</svg>`;

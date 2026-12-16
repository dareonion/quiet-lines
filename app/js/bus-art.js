// Bus stop's drawings (asked for on 2026-12-16): a Taipei city bus from the side, the two stops (a box-pole sign on
// a sidewalk, and a shelter on an island in a centre bus lane) with their arrival boards, and the route signs.
// Flat shapes in the app's muted palette. Route digits are the app's own glyph strokes (latin.json), so the 2 on a
// bus is the 2 on his number cards. The trunk lines' names (忠孝幹線) and the board's 分 and 即將進站 are set in the
// iPad's Taiwan font (a display exception to "never a font": nothing here is traced), stretched to a fixed width
// so the layout doesn't depend on which CJK font a browser has.

import { letterBox } from './name.js';
import { routes } from './bus.js';

export const LED = '#3a3631';        // a sign's dark panel
export const AMBER = '#e2a54f';      // its lit text
const ZH_FONT = `font-family="PingFang TC, Heiti TC, Noto Sans CJK TC, sans-serif" font-weight="600"`;
const STROKE = 10;                    // a little bolder than a card's 8.5: lit dots read as a heavier line
const GAP = 12;

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Digits as glyph strokes: the inner markup and its box (x0, y0, w, h) in glyph units. */
function digitMarks(text, glyphs, color) {
  const boxes = [...text].map((ch) => letterBox(ch, glyphs)).filter(Boolean);
  const y0 = Math.min(...boxes.map((b) => b.y0)), y1 = Math.max(...boxes.map((b) => b.y1));
  let pen = 0;
  const marks = boxes.map((b) => {
    const dx = pen - b.x0;
    pen += b.x1 - b.x0 + GAP;
    return `<g transform="translate(${dx.toFixed(2)} 0)">` + b.strokes.map((d) =>
      `<path d="${esc(d)}" fill="none" stroke="${color}" stroke-width="${STROKE}" stroke-linecap="round" stroke-linejoin="round"/>`).join('') + '</g>';
  }).join('');
  return { marks, x0: 0, y0, w: pen - GAP, h: y1 - y0 };
}

/** Chinese text at a fixed width (textLength), so every font fills the same box. */
function zhText(text, color, width = 100 * text.length) {
  return { marks: `<text x="0" y="88" font-size="100" ${ZH_FONT} fill="${color}" lang="zh-Hant-TW" textLength="${width}" lengthAdjust="spacingAndGlyphs">${esc(text)}</text>`,
    x0: 0, y0: 0, w: width, h: 104 };
}

function routeMarks(route, glyphs, color) {
  const r = routes[route];
  return r.digits ? digitMarks(r.digits, glyphs, color) : zhText(r.hanzi, color);
}

/** A nested <svg> that fits `m` into the box at (x, y, w, h), centred. */
function fit(m, x, y, w, h, align = 'xMidYMid') {
  return `<svg x="${x}" y="${y}" width="${w}" height="${h}" viewBox="${m.x0 - 4} ${m.y0 - 4} ${m.w + 8} ${m.h + 8}" preserveAspectRatio="${align} meet" overflow="visible">${m.marks}</svg>`;
}

/** A route's sign on its own (the card): amber on the dark panel, filling the SVG. */
export function routeSign(route, glyphs, label = '') {
  const aria = label ? `role="img" aria-label="${esc(label)}"` : 'aria-hidden="true"';
  return `<svg class="route-sign" viewBox="0 0 300 120" ${aria}><rect width="300" height="120" rx="14" fill="${LED}"/>` +
    fit(routeMarks(route, glyphs, AMBER), 22, 16, 256, 88) + '</svg>';
}

// Liveries: an off-white body with a coloured skirt and roof line. 262's is green, as the electric 262 is; the
// trunk lines share a blue badge. The rest take the palette in turn.
const SKIRTS = ['#c98b6b', '#6f8fad', '#d4b36a', '#a8705a', '#8f9f88'];
function livery(route) {
  if (route === '262') return '#7f9f7b';
  if (routes[route]?.hanzi) return '#5f82a3';
  const ids = Object.keys(routes);
  return SKIRTS[ids.indexOf(route) % SKIRTS.length];
}

/** A bus from the side, nose to the right (it comes in from the left and stops at the stop, on the right). Its front
 *  door's two leaves slide open when the bus gets the class `open`. The route is large on the panel along its side. */
export function busSVG(route, glyphs) {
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
    ${fit(routeMarks(route, glyphs, AMBER), 40, 25, 254, 44)}
    <circle cx="86" cy="150" r="21" fill="#4a4036"/><circle cx="86" cy="150" r="8" fill="#cbc1b2"/>
    <circle cx="300" cy="150" r="21" fill="#4a4036"/><circle cx="300" cy="150" r="8" fill="#cbc1b2"/>
  </svg>`;
}

/** The arrival board's rows: route, then 即將進站 for the bus at the stop or its minutes ("6分"). */
function boardRows(rows, glyphs, x, y, w, rowH) {
  const routeW = w * 0.5;
  return rows.map(({ route, minutes }, i) => {
    const top = y + i * rowH;
    const status = minutes === 0
      ? fit(zhText('即將進站', AMBER), x + routeW + 6, top + rowH * 0.2, w - routeW - 14, rowH * 0.6)
      : fit((() => {
        const d = digitMarks(String(minutes), glyphs, AMBER);
        // the minutes' digits, then 分 at the digits' height, a little apart
        const fen = zhText('分', AMBER, 90);
        const scale = d.h / fen.h;
        return { marks: d.marks + `<g transform="translate(${d.w + 14} ${d.y0}) scale(${scale})">${fen.marks}</g>`,
          x0: 0, y0: d.y0, w: d.w + 14 + 90 * scale, h: d.h };
      })(), x + routeW + 6, top + rowH * 0.22, w - routeW - 14, rowH * 0.56, 'xMaxYMid');
    return `${i ? `<line x1="${x + 6}" x2="${x + w - 6}" y1="${top}" y2="${top}" stroke="#55504a" stroke-width="1.5"/>` : ''}` +
      fit(routeMarks(route, glyphs, AMBER), x + 10, top + rowH * 0.18, routeW - 16, rowH * 0.64, 'xMinYMid') + status;
  }).join('');
}

/** The stop with its board: 'curb', a grey box-pole sign with a blue top and route cards; 'island', a glass shelter
 *  with a shallow curved roof, a bench and the board hanging under the roof. No stop name (kept off the public app).
 *  The board always has room for four rows, so a short last page leaves rows dark rather than resizing the sign. */
export function stopSVG(kind, rows, glyphs, slots = 4) {
  const n = slots;
  const svg = (w, h, inner) => `<svg class="stop-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMaxYMax meet" aria-hidden="true">${inner}</svg>`;
  // Street trees behind the stop: still, soft canopies.
  const trees = (spots) => spots.map(([x, y, r]) => `<rect x="${x - 5}" y="${y}" width="10" height="${r * 2.2}" rx="4" fill="#b9a993"/>` +
    `<circle cx="${x}" cy="${y}" r="${r}" fill="#cdd9c3"/><circle cx="${x - r * 0.55}" cy="${y + r * 0.25}" r="${r * 0.7}" fill="#c4d2b9"/>` +
    `<circle cx="${x + r * 0.6}" cy="${y + r * 0.2}" r="${r * 0.65}" fill="#d3ddca"/>`).join('');
  if (kind === 'curb') {
    const rowH = 44, top = 86, h = n * rowH, cardsTop = top + h + 18, bottom = cardsTop + 70;
    const cards = [0, 1].map((i) => {
      const x = 86 + i * 68, y = cardsTop + 8;
      return `<rect x="${x}" y="${y}" width="60" height="52" rx="3" fill="#f7f4ee"/><rect x="${x + 5}" y="${y + 5}" width="20" height="11" fill="#c9806f"/>` +
        `<path d="M${x + 6} ${y + 30} H${x + 54} M${x + 6} ${y + 40} H${x + 42}" stroke="#c8c0b4" stroke-width="2"/>`;
    }).join('');
    return svg(320, bottom + 30, `${trees([[56, 70, 40], [268, 56, 38]])}
      <rect x="70" y="16" width="180" height="${bottom - 6}" rx="12" fill="#d8d2c8" stroke="#b9b0a3" stroke-width="3"/>
      <path d="M70 28 Q70 16 82 16 H238 Q250 16 250 28 V68 H70 Z" fill="#5f86aa"/>
      <rect x="134" y="26" width="52" height="30" rx="6" fill="#fbf8f2"/>
      <g fill="#5f86aa"><rect x="139" y="31" width="42" height="10" rx="2"/><circle cx="147" cy="54" r="5"/><circle cx="173" cy="54" r="5"/></g>
      <rect x="78" y="${top - 6}" width="164" height="${h + 12}" rx="8" fill="${LED}"/>
      ${boardRows(rows, glyphs, 80, top, 160, rowH)}
      <rect x="80" y="${cardsTop}" width="160" height="66" rx="4" fill="#e9eef0"/>
      ${cards}
      <rect x="86" y="${bottom + 10}" width="148" height="14" rx="4" fill="#a9a196"/>`);
  }
  const rowH = 44, top = 64, h = n * rowH;
  return svg(400, 312, `${trees([[52, 48, 38], [200, 50, 44], [348, 48, 38]])}
    <rect x="44" y="40" width="10" height="262" rx="4" fill="#b8b1a7"/><rect x="346" y="40" width="10" height="262" rx="4" fill="#b8b1a7"/>
    <rect x="54" y="74" width="292" height="206" fill="#dfe8ec" opacity="0.75"/>
    <path d="M24 46 Q200 12 376 46 L376 58 Q200 26 24 58 Z" fill="#c4beb5" stroke="#a9a297" stroke-width="2"/>
    <rect x="78" y="${top - 6}" width="244" height="${h + 12}" rx="8" fill="${LED}"/>
    ${boardRows(rows, glyphs, 80, top, 240, rowH)}
    <rect x="116" y="262" width="168" height="12" rx="4" fill="#b98f63"/><rect x="128" y="274" width="8" height="28" fill="#9c9488"/><rect x="264" y="274" width="8" height="28" fill="#9c9488"/>`);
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

// Drawn pictures, for picture words that have no emoji (a word's `art` in the catalog, instead of
// its `emoji`). Flat shapes in the app's own palette, in a 100-unit box, sized like an emoji (1em
// tall at the picture's font size).

const SNOW = '#e8eff2';
const SNOW_EDGE = '#7f97a8';
const DOOR = '#4f6070';

// Snow blocks in rows, an arched entrance in front.
const igloo = `<g transform="translate(0 -7)">
  <ellipse cx="50" cy="81" rx="48" ry="5" fill="#e6dccb"/>
  <path d="M4 80 A46 46 0 0 1 96 80 Z" fill="${SNOW}" stroke="${SNOW_EDGE}" stroke-width="3" stroke-linejoin="round"/>
  <g stroke="${SNOW_EDGE}" stroke-width="2.2" stroke-linecap="round" fill="none">
    <path d="M6 66 H94 M13 53 H87 M24 42 H76"/>
    <path d="M18 80 V66 M82 80 V66 M30 66 V53 M70 66 V53 M50 66 V53 M38 53 V42 M62 53 V42"/>
  </g>
  <path d="M28 80 V65 A22 22 0 0 1 72 65 V80 Z" fill="${SNOW}" stroke="${SNOW_EDGE}" stroke-width="3" stroke-linejoin="round"/>
  <path d="M37 80 V67 A13 13 0 0 1 63 67 V80 Z" fill="${DOOR}"/></g>`;

// A patchwork quilt: nine patches, stitched, inside a binding.
const PATCHES = ['#c98b6b', '#e8d3a3', '#7f9f7b', '#e8d3a3', '#6f8fad', '#d9a99b', '#7f9f7b', '#d9a99b', '#e8d3a3'];
const quilt = `
  <ellipse cx="50" cy="91" rx="44" ry="4" fill="#e6dccb"/>
  <rect x="6" y="8" width="88" height="80" rx="9" fill="#a8705a"/>
  ${PATCHES.map((c, i) => `<rect x="${12 + (i % 3) * 25.33}" y="${14 + Math.floor(i / 3) * 22.67}" width="25.34" height="22.68" fill="${c}"/>`).join('')}
  <g stroke="#fbf8f2" stroke-width="1.6" stroke-dasharray="3 2.5" fill="none">
    <path d="M37.33 14 V82 M62.67 14 V82 M12 36.67 H88 M12 59.33 H88"/>
    <rect x="9" y="11" width="82" height="74" rx="6"/>
  </g>`;

// A zipper on a jacket front: brass teeth closed down the middle, opening into a V at the bottom,
// and a slider with its pull tab. (The only zipper emoji is a face, 🤐; the owner found it odd.)
const FABRIC = '#6f8fad';
const FABRIC_EDGE = '#4f6070';
const TEETH = '#d9b968';
const TEETH_EDGE = '#9a7b3a';
const METAL = '#a9b1b8';
const METAL_EDGE = '#5f6a73';
const tooth = (x, y) => `<rect x="${x}" y="${y}" width="7" height="3.6" rx="1"/>`;
const closed = Array.from({ length: 9 }, (_, i) => tooth(i % 2 ? 49 : 44, 8 + i * 5)).join('');
const open = Array.from({ length: 6 }, (_, i) => tooth(-3.5, 6 + i * 5.4)).join('');
const zipper = `
  <ellipse cx="50" cy="93" rx="40" ry="4" fill="#e6dccb"/>
  <path d="M41 58 L50 58 L59 58 L64 91 L36 91 Z" fill="#e8d3a3"/>
  <path d="M50 58 V4 H20 Q12 4 12 12 V91 H36 Z" fill="${FABRIC}" stroke="${FABRIC_EDGE}" stroke-width="3" stroke-linejoin="round"/>
  <path d="M50 58 V4 H80 Q88 4 88 12 V91 H64 Z" fill="${FABRIC}" stroke="${FABRIC_EDGE}" stroke-width="3" stroke-linejoin="round"/>
  <g fill="${TEETH}" stroke="${TEETH_EDGE}" stroke-width="1">
    ${closed}
    <g transform="translate(50 58) rotate(23)">${open}</g>
    <g transform="translate(50 58) rotate(-23)">${open}</g>
  </g>
  <g fill="${METAL}" stroke="${METAL_EDGE}" stroke-width="2" stroke-linejoin="round">
    <path d="M42 48 H58 L56 62 H44 Z"/>
    <rect x="45" y="60" width="10" height="24" rx="4"/>
  </g>
  <rect x="48" y="71" width="4" height="9" rx="2" fill="${METAL_EDGE}"/>`;

export const ART = { igloo, quilt, zipper };

/** Show a picture word in `el`: its drawing, or its emoji. */
export function showPicture(el, word) {
  if (word.art) {
    el.innerHTML = `<svg class="art" viewBox="0 0 100 100" aria-hidden="true">${ART[word.art]}</svg>`;
  } else {
    el.textContent = word.emoji;
  }
}

/** One key per picture, so a quiz never shows the same picture twice. */
export function pictureKey(word) {
  return word.art ? `art:${word.art}` : word.emoji;
}

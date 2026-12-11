import { icons } from './icons.js';

/** A picker shows up to 12 items a page (calm rule 5). */
export const PAGE = 12;

/** Pages for n items, spread evenly: the first pages take one more where it doesn't divide
 *  (26 letters: 9/9/8, not 12/12/2; 31 characters: 11/10/10). */
export function pageCount(n) {
  return Math.max(1, Math.ceil(n / PAGE));
}

/** [start, end) of page p for n items. */
export function pageRange(n, p) {
  const pages = pageCount(n);
  const size = Math.floor(n / pages);
  const extra = n % pages;
  const start = p * size + Math.min(p, extra);
  return [start, start + size + (p < extra ? 1 : 0)];
}

/** The page that shows item `index` of n. */
export function pageOf(n, index) {
  for (let p = 0; p < pageCount(n); p++) if (index < pageRange(n, p)[1]) return p;
  return 0;
}

/** Grid columns for a page of n tiles: up to 4 across in landscape, 3 in portrait, rows even. */
export function columns(n, across) {
  const rows = Math.max(1, Math.ceil(n / across));
  return Math.max(1, Math.ceil(n / rows));
}

/** The things on Home. Puzzles shows only once a parent has added a photo (photos.js), and the name once a
 *  parent has typed it (name.js). */
export const AREAS = [
  { id: 'draw', icon: icons.draw, label: 'Draw', hash: '#/draw' },
  { id: 'shapes', kind: 'shape', icon: icons.shapes, label: 'Shapes' },
  { id: 'numbers', kind: 'number', text: '123', label: 'Numbers' },
  { id: 'play', icon: icons.play, label: 'Number play', hash: '#/play' },
  { id: 'letters', kind: 'letter', text: 'ABC', label: 'Letters' },
  { id: 'hanzi', kind: 'hanzi', text: '中文', label: 'Chinese' },
  { id: 'puzzles', icon: icons.puzzle, label: 'Puzzles', hash: '#/photos/0', photos: true },
  { id: 'name', label: 'Name', hash: '#/name', name: true },
  { id: 'words', label: 'Words to make', icon: icons.words, hash: '#/words' },
];

export function areaOf(kind) {
  return AREAS.find((a) => a.kind === kind);
}

export function itemsOf(catalog, kind) {
  return catalog.items.filter((i) => i.kind === kind);
}

/** The picker page an item sits on, for the "back to the list" button. */
export function pickerHashFor(catalog, item) {
  const list = itemsOf(catalog, item.kind);
  const page = pageOf(list.length, Math.max(0, list.findIndex((i) => i.id === item.id)));
  return `#/area/${areaOf(item.kind).id}/${page}`;
}

/** Where tapping an item goes: its card (tap to hear it, then trace from there). */
export function itemHash(item) {
  return `#/card/${item.id}`;
}

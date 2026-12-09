// Pure rules shared by the activities and by their recording availability checks.
import { getSettings, langsFor } from './settings.js';

function numbers(first, last) {
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

export function playClips(stem, langs) {
  return langs.map((lang) => `${stem}.${lang}`);
}

export function bowlLimit(settings) {
  return [3, 5, 10].includes(settings.bowl) ? settings.bowl : 5;
}

export const supplySize = (limit) => limit + 2;
export const duckAmount = (n) => n === 3 ? 'count.3' : `ducks.${n}`;
export const changeDucks = (n, delta) => Math.max(0, Math.min(10, n + delta));

/** "One more… four ducks", each language whole in turn ("both": English, then 中文). */
export function pondClips(delta, n, langs) {
  return langs.flatMap((lang) => [`${delta > 0 ? 'pond.more' : 'pond.fewer'}.${lang}`, `${duckAmount(n)}.${lang}`]);
}

export function availableActivities(has, settings = getSettings()) {
  const langs = langsFor('number', settings);
  const limit = bowlLimit(settings);
  const supply = supplySize(limit);
  const stems = {
    dots: numbers(1, 5).map((n) => `num.${n}`),
    bowl: [...numbers(1, limit).map((n) => `bowl.ask.${n}`),
      ...numbers(0, supply).map((n) => `bowl.has.${n}`), ...numbers(1, supply).map((n) => `num.${n}`)],
    pond: ['pond.more', 'pond.fewer', ...numbers(0, 10).map(duckAmount)],
    // The larger row says "N is more"; only the smaller says its bare number.
    compare: ['more.ask', ...new Set(comparePairs.map(([, big]) => `more.is.${big}`)),
      ...new Set(comparePairs.map(([small]) => `num.${small}`))],
  };
  return Object.keys(stems).filter((id) => stems[id].every((stem) => playClips(stem, langs).every(has)));
}

function shuffle(values, random) {
  for (let i = values.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [values[i], values[j]] = [values[j], values[i]];
  }
  return values;
}

/** Deal each request once before refilling. At a refill, keep the last request out of first place. */
export function requestDeck(limit, previous, random = Math.random) {
  const deck = shuffle(numbers(1, limit), random);
  if (deck[0] === previous) {
    const j = 1 + Math.floor(random() * (limit - 1));
    [deck[0], deck[j]] = [deck[j], deck[0]];
  }
  return deck;
}

// Card coordinates are 120 × 80. Scatter jitters within separated patches so circles stay apart.
const die = [
  [[60, 40]], [[40, 20], [80, 60]], [[40, 20], [60, 40], [80, 60]],
  [[40, 20], [80, 20], [40, 60], [80, 60]],
  [[40, 20], [80, 20], [60, 40], [40, 60], [80, 60]],
];
const patterns = ['die', 'line', 'scatter', 'frame'];

function layout(n, pattern, random) {
  if (pattern === 'die') return die[n - 1];
  if (pattern === 'scatter') {
    return shuffle([[18, 24], [57, 15], [96, 26], [37, 58], [80, 59]], random)
      .slice(0, n).map(([x, y]) => [x + random() * 8 - 4, y + random() * 8 - 4]);
  }
  if (pattern === 'line') {
    // Level, with clear gaps: up to 30 apart, and 24 for five (radius 8: an 8-unit gap).
    const step = n > 1 ? Math.min(30, 96 / (n - 1)) : 0;
    return numbers(0, n - 1).map((i) => [60 + step * (i - (n - 1) / 2), 40]);
  }
  return numbers(0, n - 1).map((i) => [16 + 22 * i, 40]);
}

export function dealDots(random = Math.random) {
  const order = shuffle([...patterns], random);
  const cards = numbers(1, 5).map((n, i) => ({ n, pattern: order[i % order.length] }));
  const repeated = cards[1 + Math.floor(random() * 4)];
  const other = shuffle(patterns.filter((p) => p !== repeated.pattern), random)[0];
  cards.push({ n: repeated.n, pattern: other });
  return shuffle(cards, random).map(({ n, pattern }) => ({
    n, pattern, dots: layout(n, pattern, random), radius: pattern === 'frame' || pattern === 'line' ? 8 : 10,
  }));
}

// "Which has more?" (asked for on 2026-12-10): two rows of the same picture, one above the other and lined
// up, never equal. The pairs have the larger at most 6 and at least half as many again as the smaller
// (1 against 2 up to 4 against 6).
export const COMPARE_MAX = 6;
export const comparePairs = numbers(1, COMPARE_MAX).flatMap((small) =>
  numbers(small + 1, COMPARE_MAX).filter((big) => big >= 1.5 * small).map((big) => [small, big]));

/**
 * Each pair once before refilling, the larger on top in half the rounds. At a refill, the last pair
 * isn't first. A round is {top, bottom}.
 */
export function compareDeck(previous, random = Math.random) {
  const tops = shuffle(comparePairs.map((_, i) => i < comparePairs.length / 2), random);
  const deck = shuffle(comparePairs.map(([small, big], i) => (tops[i] ? { top: big, bottom: small } : { top: small, bottom: big })), random);
  const same = (r) => previous && Math.min(r.top, r.bottom) === Math.min(previous.top, previous.bottom)
    && Math.max(r.top, r.bottom) === Math.max(previous.top, previous.bottom);
  if (same(deck[0])) {
    const j = 1 + Math.floor(random() * (deck.length - 1));
    [deck[0], deck[j]] = [deck[j], deck[0]];
  }
  return deck;
}

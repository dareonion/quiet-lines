// The name comes first in entries, so it represents a spelling it shares with an added word.
import { shuffle } from './random.js';

export function findPool(entries, count, voice) {
  if (!voice || ![2, 3].includes(count) || entries.length > 11) return [];
  const seen = new Set();
  const pool = entries.filter(({ text }) => {
    const key = text.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return pool.length >= 2 ? pool : [];
}

/** Only spellings go in the deck. The buttons always use the current entries and their case. */
export function findDeck(random = Math.random) {
  let remaining = [], last, spellingSet;
  return (pool, count) => {
    const keys = pool.map((word) => word.text.toLowerCase());
    const set = [...keys].sort().join(' ');
    if (!remaining.length || set !== spellingSet) {
      remaining = shuffle(keys, random);
      if (remaining[0] === last) [remaining[0], remaining[1]] = [remaining[1], remaining[0]];
      spellingSet = set;
    }
    last = remaining.shift();
    const target = pool.find((word) => word.text.toLowerCase() === last);
    const others = shuffle(pool.filter((word) => word !== target), random);
    const choices = shuffle([target, ...others.slice(0, count - 1)], random);
    return { target, choices };
  };
}

export function roundFits(round, pool, count) {
  return round?.choices.length === Math.min(pool.length, count) &&
    round.choices.every((choice) => pool.some((word) => word.id === choice.id && word.text === choice.text));
}

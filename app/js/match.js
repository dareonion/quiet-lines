/**
 * 中文 matching: three games over the characters that have a picture mnemonic (mnemonics.js), easiest first.
 * - hear-pic: "哪一個是山？" and two or three pictures. For 木 日 月 口 it asks in the toddler's own word
 *   ("哪一個是樹？"): a child who calls it 樹 can't yet find "木" by ear.
 * - char-pic: a character, and two or three pictures; no question (the task is to look).
 * - hear-char: "哪一個是山？" (for 木, "哪一個是木？") and two or three characters; the picture appears around
 *   the right one.
 * Pure, so it can be tested without a page.
 *
 * Each round's choices keep apart characters a child could confuse: look-alikes, pictures that show the same
 * thing (water in the stream, the rain and the fish's splash), and in the games that ask aloud, sound-alikes
 * (雨 yǔ and 魚 yú differ only in tone; Taiwan Mandarin often says 山 shān as sān).
 */

import { shuffle } from './random.js';

export const MODES = ['hear-pic', 'char-pic', 'hear-char'];
export const SPOKEN = new Set(['hear-char', 'hear-pic']);

export const LOOK_ALIKE = [['口', '日'], ['日', '月'], ['人', '大'], ['一', '二'], ['二', '三'], ['一', '三'], ['上', '下'], ['木', '水'], ['魚', '鳥'],
  ['水', '雨'], ['水', '魚']];   // the last two: their pictures both show water
export const SOUND_ALIKE = [['雨', '魚'], ['山', '三'], ['木', '目']];

const pairs = (list) => new Set(list.flatMap(([a, b]) => [`${a}${b}`, `${b}${a}`]));
const LOOKS = pairs(LOOK_ALIKE);
const SOUNDS = pairs(SOUND_ALIKE);

/** True if a and b shouldn't share a round of this game. */
export function clash(a, b, mode) {
  if (a.text === b.text) return true;
  return LOOKS.has(`${a.text}${b.text}`) || (SPOKEN.has(mode) && SOUNDS.has(`${a.text}${b.text}`));
}

/** The question for a character in a spoken game: in the picture game, in the toddler's own word where the
 *  catalog has one (木 日 月 口: "哪一個是樹？"); else by the character's name. Null if it can't play: a
 *  self-hosted copy missing "哪一個是樹？" leaves 木 out of the picture game rather than ask for it as 木. */
export function questionClip(item, mode, has = () => true) {
  if (!SPOKEN.has(mode)) return null;
  const { ask, askword } = item.clips ?? {};
  const id = mode === 'hear-pic' && askword ? askword : ask;
  return id && has(id) ? id : null;
}

/**
 * The characters a game can use: drawn, with a name that can play (and for 木 日 月 口 the everyday word a tap
 * says after it), and in the spoken games a question that can play (a self-hosted copy plays only what has
 * been recorded). `drawn(char)`: mnemonics.js hasMnemonic.
 */
export function matchItems(catalog, mode, { has = () => true, drawn = () => true } = {}) {
  return catalog.items.filter((item) => item.kind === 'hanzi' && drawn(item.text) && item.clips?.zh && has(item.clips.zh)
    && (!item.clips.gloss || has(item.clips.gloss))
    && (!SPOKEN.has(mode) || questionClip(item, mode, has)));
}

/** The games that can be played: at least two characters that can share a round. */
export function availableModes(catalog, opts) {
  return MODES.filter((mode) => {
    const items = matchItems(catalog, mode, opts);
    return items.some((a) => items.some((b) => !clash(a, b, mode)));
  });
}

/** What a choice says when tapped: its name, then for 木 日 月 口 the word a toddler uses (樹, 太陽, 月亮, 嘴巴). */
export function nameClips(item) {
  return item.clips.gloss ? [item.clips.zh, item.clips.gloss] : [item.clips.zh];
}

/** Up to `need` characters that clash with neither the target nor each other, in `pool`'s order: the first
 *  set that fills the round, so a pick that rules out the rest (日 rules out 口 and 月) doesn't cost a choice. */
function partners(target, pool, need, mode) {
  const cand = pool.filter((o) => !clash(o, target, mode));
  let best = [];
  const walk = (start, chosen) => {
    if (chosen.length > best.length) best = [...chosen];
    if (best.length >= need) return true;
    for (let i = start; i < cand.length; i++) {
      if (chosen.some((p) => clash(cand[i], p, mode))) continue;
      chosen.push(cand[i]);
      if (walk(i + 1, chosen)) return true;
      chosen.pop();
    }
    return false;
  };
  walk(0, []);
  return best;
}

/**
 * A dealer for one game: every character is the target once per deck, never the same one twice in a row
 * (across decks too), with `count - 1` others that clash with neither it nor each other. Fewer only when no
 * such set exists (never fewer than two: a character with no partner is never the target).
 */
export function matchDeck(random = Math.random) {
  let remaining = [], last, setKey, places = [];
  return (items, count, mode) => {
    const key = items.map((i) => i.id).sort().join(' ');
    // Only targets that have at least one partner.
    const ok = items.filter((t) => items.some((o) => !clash(t, o, mode)));
    if (!ok.length) return null;
    if (key !== setKey || !remaining.length) {
      remaining = shuffle(ok.map((i) => i.id), random);
      if (remaining.length > 1 && remaining[0] === last) [remaining[0], remaining[1]] = [remaining[1], remaining[0]];
      setKey = key;
    }
    let target;
    while (remaining.length && !(target = ok.find((i) => i.id === remaining[0]))) remaining.shift();
    if (!target) return null;
    remaining.shift();
    last = target.id;
    const others = partners(target, shuffle(ok.filter((i) => i !== target), random), count - 1, mode);
    // The right answer's place comes from shuffled runs of every place, so it is never in one place for long
    // (with two choices, at most twice running).
    const n = others.length + 1;
    if (!places.length || places.some((p) => p >= n)) places = shuffle([...Array(n).keys()], random);
    const choices = shuffle(others, random);
    choices.splice(places.shift(), 0, target);
    return { target, choices, count, mode };
  };
}

/** A round still fits if it was dealt for this game and count, and every choice is still in the set. */
export function roundFits(round, items, count, mode) {
  return !!round && round.count === count && round.mode === mode && round.choices.every((c) => items.includes(c));
}

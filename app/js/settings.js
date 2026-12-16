// Parent settings, kept on the device. localStorage can throw or be empty (private mode,
// cleared site data), so every access is guarded and defaults always work.

const KEY = 'toddler.settings.v1';
// pieces: about how many pieces a puzzle has (4–24, all out from the start); edges:
// classic knobs or wavy; turn: off or on (tap to rotate a loose piece); join: into the frame or free (pieces join each other); under: the faint photo
// in the frame; lines: the pieces' shapes drawn in the frame; click: a light click when a piece goes in
// or joins another. bowl: the largest number Bear asks for in Number play (3, 5 or 10); berries: whether a
// strawberry going in or out of his bowl says the running count (count) or nothing (quiet); bowlnext: whether
// › gives a new request any time (any) or only once Bear has counted the right number (match). name: the child's
// name as typed (name.js; the first word in Words to make). press: how the Pencil's pressure shapes the tracing ink
// (even, gentle or firm: trace/ink.js); gate: when a Pencil trace counts (any press, or bold line only).
// place: Words to make's letters to place (all, or first: the rest already in place; make.js); wordpics:
// pictures on the word tiles (show or hide). guide: faint in place, above or hidden; spare: number of
// extra loose letters; find: number of word choices (0 turns Find off). Words live in IndexedDB (words.js).
// match: 中文 matching's choices per round (2 or 3); matchink: the character inside its pictures (shown, faint or
// hidden; screens/match.js).
// buses: Bus stop's buses come on the bus button (button) or by themselves (own; screens/bus.js).
const DEFAULTS = { lang: 'both', ease: 'easy', press: 'even', gate: 'any', voices: {}, bowl: 5, berries: 'count', bowlnext: 'any', pieces: 9, edges: 'classic', turn: 'off', join: 'frame', under: 'faint', lines: 'show', click: 'on', name: '', place: 'all', wordpics: 'show',
  guide: 'faint', spare: 0, find: 0, match: 2, matchink: 'shown', buses: 'button' };

export function getSettings() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(patch) {
  const next = { ...getSettings(), ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* keep defaults */ }
  return next;
}

/** The languages numbers and shapes are said in, in order. ABC is English, 中文 is Mandarin. */
export function langsFor(kind, settings = getSettings()) {
  if (kind === 'letter') return ['en'];
  if (kind === 'hanzi') return ['zh'];
  if (settings.lang === 'en') return ['en'];
  if (settings.lang === 'zh') return ['zh'];
  return ['en', 'zh'];
}

/** Which of an item's clips to say for its name, in order. */
export function clipsToSay(item, settings = getSettings()) {
  const c = item.clips || {};
  return langsFor(item.kind, settings).map((l) => c[l]).filter(Boolean);
}

const VOWELS = new Set(['a', 'e', 'i', 'o', 'u']);

/**
 * A letter card's big letter: its name, then for a consonant its sound, "B… b" (asked for on 2026-12-09),
 * when that clip can play (`has`: audio.js hasClip). Vowels say only their name: their cards' pictures mix
 * the short sound the clip makes with long ones (ice cream on I).
 */
export function letterClips(item, has, settings = getSettings()) {
  const ids = clipsToSay(item, settings);
  const sound = item.phonics?.sound;
  // Only after the name: a self-hosted copy with the sound recorded but not the name says nothing new.
  if (sound && ids.length && ids.every(has) && !VOWELS.has(item.id.split('.')[1]) && has(sound)) ids.push(sound);
  return ids;
}

/** The clips for saying a running count, in the chosen language(s) (plan, "Counting"). */
export function countClips(n, settings = getSettings()) {
  return langsFor('number', settings).map((l) => `num.${n}.${l}`);
}

/**
 * After the last object: what was counted, "five turtles" / 五隻烏龜, in the chosen language(s). Above
 * ten it then says the tens and the rest, "fourteen cookies… ten and four more" / 十四片餅乾…十片，再加四片
 * (the total first since 2026-12-11; it came second before). Unless every chosen language's phrase can
 * play (a self-hosted copy where nobody has recorded them yet), it says the count and then the number
 * again, as before there were phrases. `has` says whether a clip can play (audio.js hasClip).
 */
export function countDoneClips(item, n, has, settings = getSettings()) {
  const langs = langsFor('number', settings);
  const phrases = langs.flatMap((l) => n > 10
    ? [item.count_clips?.[l], item.teen_clips?.[l]]
    : [item.count_clips?.[l]]);
  if (phrases.every((id) => id && has(id))) return phrases;
  return [...countClips(n, settings), ...clipsToSay(item, settings)];
}

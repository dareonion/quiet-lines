// Parent settings, kept on the device. localStorage can throw or be empty (private mode,
// cleared site data), so every access is guarded and defaults always work.

const KEY = 'toddler.settings.v1';
// pieces: about how many pieces a puzzle has (4–24; above 12, at most 12 are out at a time); edges:
// classic knobs or wavy; turn: off or on (tap to rotate a loose piece); join: into the frame or free (pieces join each other); under: the faint photo
// in the frame; lines: the pieces' shapes drawn in the frame; click: a light click when a piece goes in
// or joins another. bowl: the largest number Bear asks for in Number play (3, 5 or 10).
const DEFAULTS = { lang: 'both', ease: 'easy', voices: {}, bowl: 5, pieces: 9, edges: 'classic', turn: 'off', join: 'frame', under: 'faint', lines: 'show', click: 'on' };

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

/** The clips for saying a running count, in the chosen language(s) (plan, "Counting"). */
export function countClips(n, settings = getSettings()) {
  return langsFor('number', settings).map((l) => `num.${n}.${l}`);
}

/**
 * After the last object: what was counted, "five turtles" / 五隻烏龜, in the chosen language(s).
 * Unless every chosen language's phrase can play (a self-hosted copy where nobody has recorded
 * them yet), it says the count and then the number again, as before there were phrases. `has`
 * says whether a clip can play (audio.js hasClip).
 */
export function countDoneClips(item, n, has, settings = getSettings()) {
  const langs = langsFor('number', settings);
  const phrases = langs.flatMap((l) => n > 10
    ? [item.teen_clips?.[l], item.count_clips?.[l]]
    : [item.count_clips?.[l]]);
  if (phrases.every((id) => id && has(id))) return phrases;
  return [...countClips(n, settings), ...clipsToSay(item, settings)];
}

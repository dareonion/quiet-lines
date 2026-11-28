/**
 * The phonics question for a letter: "Which one starts with /b/?" and three pictures, exactly one of
 * which fits. Pure, so it can be tested without a page.
 *
 * - The right picture is one of the letter's quiz words (`quiz: true`), taking turns visit by visit.
 * - The other two come from other letters' quiz words that DON'T share the asked sound, by any name
 *   a child gives the picture (`also`: 🎩 is also "top hat", 🐰 "bunny"): for a start question the
 *   first phoneme differs from the sound's first (S rules out "star" as well as "sun"; Q's /kw/
 *   rules out every /k/ word), for an end question the last differs from the sound's last (X's /ks/
 *   rules out every word ending in /s/).
 * - Only playable clips are used (a self-hosted copy plays only what has been recorded): no question
 *   if the prompt, the sound or every right picture is silent, and silent pictures are never offered.
 */

export function fits(word, phonics) {
  const one = (w) => (phonics.at === 'end' ? w.last === phonics.last : w.first === phonics.first);
  return one(word) || (word.also || []).some(one);
}

export function question(item, catalog, visit = 0, playable = () => true) {
  const ph = item.phonics;
  if (!ph || !playable(ph.prompt) || !playable(ph.sound)) return null;
  const targets = (item.words || []).filter((w) => w.quiz && playable(w.clip));
  if (!targets.length) return null;
  const target = targets[visit % targets.length];
  const seen = new Set([target.emoji, target.clip]);
  const pool = [];
  for (const other of catalog.items) {
    if (other.kind !== 'letter' || other.id === item.id) continue;
    for (const w of other.words || []) {
      if (!w.quiz || fits(w, ph) || !playable(w.clip) || seen.has(w.emoji) || seen.has(w.clip)) continue;
      seen.add(w.emoji);
      seen.add(w.clip);
      pool.push(w);
    }
  }
  if (pool.length < 2) return null;
  const rand = seeded(`${item.id}:${visit}`);
  const a = pool.splice(Math.floor(rand() * pool.length), 1)[0];
  const b = pool[Math.floor(rand() * pool.length)];
  const choices = [a, b];
  choices.splice(Math.floor(rand() * 3), 0, target);
  return { target, choices, prompt: ph.prompt, sound: ph.sound };
}

/** Letters in order that have a question now (for the quiz's ‹ › arrows). */
export function quizLetters(catalog, playable = () => true) {
  return catalog.items.filter((i) => i.kind === 'letter' && question(i, catalog, 0, playable));
}

// A small deterministic generator (mulberry32 over a string hash): the same letter and visit give
// the same three pictures in the same places, so a test can predict them.
function seeded(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

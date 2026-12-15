import { icons } from '../icons.js';
import { hasClip, playSequence, silence } from '../audio.js';
import { glyphSVG } from '../glyph.js';
import { armPrompt } from '../prompt.js';
import { availableModes, matchDeck, matchItems, nameClips, questionClip, SPOKEN } from '../match.js';
import { hasMnemonic, mnemonicSVG } from '../mnemonics.js';
import { getSettings } from '../settings.js';

/**
 * 中文 matching (match.js): from the 中文 picker's button, three games over the characters that have a
 * picture (mnemonics.js), easiest first.
 * - Hear → picture: "哪一個是山？" (for 木 日 月 口, in the toddler's word: "哪一個是樹？") and two or three
 *   pictures, each with its character drawn in.
 * - Character → picture: a character at the top (a clue to look at, not a button), and pictures with their
 *   characters drawn in as a parent sets (Shown, Faint, Hidden). The right picture's character darkens.
 * - Hear → character: "哪一個是山？" and two or three bare characters. The right one fills in softly, says its
 *   name, and its picture fades in around it: the picture comes after the answer, never as the cue.
 * Calm rules: the question is said only after a tap (the game's tile, the ear, ›), never on a direct load,
 * reload or history visit. Any choice says its name (for 木 日 月 口, then the word a toddler uses: "木… 樹").
 * The others get no mark: as in the quiz, any choice is tinted only while it speaks, right or wrong. Nothing advances by itself; › deals a new round.
 */
const opts = { has: hasClip, drawn: hasMnemonic };
const decks = {};   // one per game, for this session: each character is asked once per deck

// The 中文 page the games were opened from rides in the address (#/match/1, #/match/hear-pic/1), so Back
// returns there after a reload or a history visit too. Page 0 leaves it out.
const gamesHash = (page) => (page ? `#/match/${page}` : '#/match');
const gameHash = (mode, page) => (page ? `#/match/${mode}/${page}` : `#/match/${mode}`);

/** The 中文 picker's button. */
export function openMatch(go, page) {
  go(gamesHash(page));
}

export function matchModes(catalog) {
  return availableModes(catalog, opts);
}

// The games' tiles: what's given, then what's found. An ear for a question; 山 for a character; the
// mountain for a picture (the 山 drawing with its character hidden).
function tileIcon(mode, glyphs) {
  const ear = `<span class="mt-part mt-ear">${icons.ear}</span>`;
  const char = `<span class="mt-part mt-char">${glyphSVG('hanzi:山', glyphs)}</span>`;
  const pic = `<span class="mt-part mt-pic" data-ink="hidden">${mnemonicSVG('山', glyphs)}</span>`;
  const [from, to] = { 'hear-char': [ear, char], 'char-pic': [char, pic], 'hear-pic': [ear, pic] }[mode];
  return `${from}<span class="mt-arrow">${icons.next}</span>${to}`;
}

const LABEL = { 'hear-char': 'Hear it, find the character', 'char-pic': 'Find the picture for the character', 'hear-pic': 'Hear it, find the picture' };

export function renderMatchGames(root, { catalog, glyphs, go, page }) {
  const modes = matchModes(catalog);
  if (!modes.length) { location.replace(`#/area/hanzi/${page}`); return () => {}; }
  const el = document.createElement('section');
  el.className = 'screen match-games';
  el.innerHTML = `<div class="bar"><div class="bar-group">
      <button class="round" data-act="home" aria-label="Home">${icons.home}</button>
      <button class="round" data-act="back" aria-label="Back to the characters">${icons.back}</button></div></div>
    <div class="activity-tiles match-tiles"></div>`;
  const grid = el.querySelector('.match-tiles');
  for (const mode of modes) {
    const tile = document.createElement('button');
    tile.className = 'tile match-tile';
    tile.dataset.mode = mode;
    tile.setAttribute('aria-label', LABEL[mode]);
    tile.innerHTML = tileIcon(mode, glyphs);
    tile.onclick = () => {
      const hash = gameHash(mode, page);
      if (SPOKEN.has(mode)) armPrompt(hash);   // its question, said once on arrival
      go(hash);
    };
    grid.append(tile);
  }
  el.querySelector('[data-act="home"]').onclick = () => go('#/');
  el.querySelector('[data-act="back"]').onclick = () => go(`#/area/hanzi/${page}`);
  root.append(el);
  return () => {};
}

export function renderMatch(root, { catalog, glyphs, go, mode, page, sayNow }) {
  if (!matchModes(catalog).includes(mode)) { location.replace(gamesHash(page)); return () => {}; }
  const spoken = SPOKEN.has(mode);
  const { match: count, matchink } = getSettings();
  const items = matchItems(catalog, mode, opts);
  const deal = (decks[mode] ??= matchDeck());

  const el = document.createElement('section');
  el.className = `screen match match-${mode}`;
  el.innerHTML = `<div class="bar"><div class="bar-group">
      <button class="round" data-act="home" aria-label="Home">${icons.home}</button>
      <button class="round" data-act="back" aria-label="Back to the games">${icons.back}</button></div>
      <div class="bar-group">
      ${spoken ? `<button class="round" data-act="ask" aria-label="Hear the question">${icons.speaker}</button>` : ''}
      <button class="round" data-act="next" aria-label="Next">${icons.next}</button></div></div>
    <div class="match-body">
      ${mode === 'char-pic' ? '<div class="match-prompt" role="img"></div>' : ''}
      <div class="match-choices"></div>
    </div>`;
  const prompt = el.querySelector('.match-prompt');
  const box = el.querySelector('.match-choices');

  let round = null, found = false, speaking = 0;
  const speak = async (btn, ids) => {
    const mine = ++speaking;
    el.querySelectorAll('.speaking').forEach((b) => b.classList.remove('speaking'));
    btn?.classList.add('speaking');
    await playSequence(ids);
    if (mine === speaking) btn?.classList.remove('speaking');
  };
  const ask = (btn) => speak(btn, [questionClip(round.target, mode, hasClip)]);

  function paint() {
    found = false;
    box.replaceChildren();
    box.classList.toggle('three', round.choices.length === 3);
    if (prompt) {
      prompt.innerHTML = glyphSVG(round.target.glyph, glyphs);
      prompt.setAttribute('aria-label', round.target.text);
    }
    for (const item of round.choices) {
      const b = document.createElement('button');
      b.className = 'match-choice';
      b.setAttribute('aria-label', mode === 'hear-char' ? item.text : item.label?.en ?? item.text);
      b.dataset.char = item.text;
      // The character alone (its picture waits for the answer); the picture with its character drawn in; or,
      // in the middle game, the character as the parent sets (Faint and Hidden take the shape-match away).
      b.dataset.pic = mode === 'hear-char' ? 'off' : 'on';
      b.dataset.ink = mode === 'char-pic' ? matchink : 'shown';
      b.innerHTML = mnemonicSVG(item.text, glyphs);
      b.onclick = () => {
        if (item === round.target && !found) {
          found = true;
          b.classList.add('found');
          b.dataset.pic = 'on';
          b.dataset.ink = 'shown';
        }
        speak(b, nameClips(item));
      };
      box.append(b);
    }
  }
  function next(asking = spoken) {
    round = deal(items, count, mode);
    paint();
    // A new round stops what the last one was saying; in the spoken games it asks its question.
    if (asking) ask(el.querySelector('[data-act="ask"]'));
    else { speaking++; silence(); }
  }

  el.querySelector('[data-act="ask"]')?.addEventListener('click', (e) => ask(e.currentTarget));
  el.querySelector('[data-act="next"]').onclick = () => next();
  el.querySelector('[data-act="home"]').onclick = () => go('#/');
  el.querySelector('[data-act="back"]').onclick = () => go(gamesHash(page));
  root.append(el);
  round = deal(items, count, mode);
  paint();
  if (spoken && sayNow) ask(el.querySelector('[data-act="ask"]'));
  return () => silence();
}

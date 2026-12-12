import { click, playSequence, sayWord, silence, wordVoice } from '../audio.js';
import { icons } from '../icons.js';
import { finished } from '../lastone.js';
import { allPlacesFilled, deal, makeFit, makeLayout, snapPlace, spareLetters, speakerFits } from '../make.js';
import { letterBox, letterSVG, nameLetters, wordRange, wordSVG } from '../name.js';
import { palm, TAP_SLOP } from '../pen.js';
import { whenResized } from '../resized.js';
import { clipsToSay, getSettings } from '../settings.js';
import { showWordPicture } from '../words.js';

const clamp = (v, max) => Math.max(0, Math.min(v, max));

export function renderMake(root, { go, word, entries, glyphs, catalog }) {
  let settings;
  const el = document.createElement('section');
  el.className = 'screen make';
  el.innerHTML = `<div class="bar"><div class="bar-group">
    <button class="round" data-act="home" aria-label="Home">${icons.home}</button>
    ${entries.length > 1 ? `<button class="round" data-act="back" aria-label="Back to the words">${icons.back}</button>` : ''}
    </div><div class="bar-group">
    <button class="round" data-act="say" aria-label="Say the word" hidden>${icons.speaker}</button>
    <button class="round" data-act="restart" aria-label="Start over" hidden>${icons.restart}</button></div></div>
    <div class="make-body"><div class="make-stage"></div></div>`;
  el.querySelector('[data-act="home"]').onclick = () => go('#/');
  const back = el.querySelector('[data-act="back"]');
  if (back) back.onclick = () => go('#/words');
  const restart = el.querySelector('[data-act="restart"]');
  // The voice can arrive after the screen does. In a long name the letters may take all twelve choices,
  // but the finishing drop still has its own gesture for saying the word.
  const speaker = el.querySelector('[data-act="say"]');
  // If the voice can't say it, Not shown's blank places get their faint letters back for this deal.
  const unspoken = () => { voiceFailed = true; voiced(); };
  speaker.onclick = () => { voiced(); if (!sayWord(word.text, { onFail: unspoken })) unspoken(); };
  const body = el.querySelector('.make-body'), stage = el.querySelector('.make-stage');
  const n = word.text.length;
  const picture = document.createElement('div'), model = document.createElement('div');
  picture.className = 'make-picture';
  model.className = 'make-model';
  let tiles = [], places, mode, spares = '';
  let pictureReady = false, showModel = false, voiceFailed = false;
  el.classList.toggle('long-word', n > 10);
  function voiced() {
    speaker.hidden = !wordVoice() || !speakerFits(n, spares.length);
    const hideLetters = showModel
      || (settings.guide === 'hidden' && ((!speaker.hidden && !voiceFailed) || pictureReady));
    stage.classList.toggle('empty-places', hideLetters);
  }
  const releasePicture = word.pic ? showWordPicture(picture, word.id, 'image', (ready) => {
    pictureReady = ready;
    voiced();
  }) : () => {};
  window.speechSynthesis?.addEventListener?.('voiceschanged', voiced);
  function buildBlocks(letters) {
    const boxes = letters.map(({ ch }) => letterBox(ch, glyphs)), range = wordRange(boxes);
    // A shared scale and baseline, even for wide capitals, narrow letters and descenders.
    const extent = Math.max(range.y1 - range.y0, ...boxes.map((b) => b.x1 - b.x0));
    function block(tag, cls, i) {
      const b = document.createElement(tag);
      b.className = cls;
      b.dataset.letter = letters[i].ch;
      b.innerHTML = letterSVG(boxes[i], range);
      const svg = b.firstElementChild;
      svg.style.width = `${78 * (boxes[i].x1 - boxes[i].x0) / extent}%`;
      svg.style.height = `${78 * (range.y1 - range.y0) / extent}%`;
      stage.append(b);
      return b;
    }
    stage.replaceChildren();
    if (word.pic) stage.append(picture);
    if (showModel) stage.append(model);
    places = letters.slice(0, n).map((_, i) => block('div', 'make-place', i));
    tiles = letters.map(({ ch, item }, i) => {
      const b = block('button', 'make-letter', i);
      b.dataset.index = i;
      b.classList.toggle('spare', i >= n);
      b.setAttribute('aria-label', ch);
      const place = mode === 'first' && i > 0 && i < n ? i : -1;
      return { b, ch, item, place, x: 0, y: 0 };
    });
  }
  root.append(el);
  const size = () => ({ w: body.clientWidth, h: body.clientHeight });
  const touches = new Map(), clicks = new Set();
  let order, layout, done = false, keptMove = false, z = 2;
  function hush() {
    for (const t of clicks) clearTimeout(t);
    clicks.clear();
  }
  // Going into the background can lose a finger's lift: let go of every held letter now (a dragged one goes
  // back to where it was picked up), so none is left refusing new touches, and its late lift does nothing.
  function hidden() {
    if (!document.hidden) { voiced(); return; }   // back from Settings, perhaps with a new voice
    hush();
    for (const hold of touches.values()) {
      const t = tiles[hold.i];
      if (t.place < 0) { t.x = hold.fromX; t.y = hold.fromY; t.b.style.zIndex = hold.layer; draw(t); }
    }
    touches.clear();
    restart.hidden = !keptMove;          // a cancelled first drag isn't a move (as with a palm)
  }
  document.addEventListener('visibilitychange', hidden);
  function position(element, r) {
    element.style.width = r.w + 'px';
    element.style.height = r.h + 'px';
    element.style.transform = `translate(${r.x}px, ${r.y}px)`;
  }
  function draw(tile) {
    const home = layout.places[tile.place];
    if (home) { tile.x = home.x; tile.y = home.y; }
    position(tile.b, { x: tile.x, y: tile.y, w: layout.side, h: layout.side });
    tile.b.classList.toggle('placed', !!home);
    // A placed letter stays put but still says its name on a tap, as on the name screen; once a word is
    // finished during Last one, only the moon is left.
    tile.b.disabled = el.classList.contains('last-done');
    if (home) tile.b.style.zIndex = '1';
  }
  function fit(fresh = false) {
    keptMove ||= [...touches.values()].some((hold) => hold.moved);
    touches.clear();
    const area = size();
    if (!area.w || !area.h) return;
    // A window resized mid-game can become smaller than either original orientation. Keep the
    // game and 88px targets, with vertical scrolling if the window can no longer hold them.
    const above = showModel;
    let h = area.h;
    layout = makeLayout(n, area, word.pic, mode, spares.length, above);
    while (!layout) {
      h += 88;
      layout = makeLayout(n, { w: Math.max(88, area.w), h }, word.pic, mode, spares.length, above);
    }
    stage.style.height = h + 'px';
    if (layout.picture) position(picture, layout.picture);
    if (layout.model) {
      position(model, layout.model);
      model.innerHTML = wordSVG(word.text, glyphs, { rows: layout.model.lines });
    }
    places.forEach((p, i) => position(p, layout.places[i]));
    const loose = order.filter((i) => tiles[i].place < 0);
    // Re-deal an untouched tray, or loose blocks that the new tray would cut off or cover.
    const redeal = fresh || restart.hidden || loose.some((i, k) => {
      const t = tiles[i], s = layout.side;
      return t.x + s > area.w || t.y + s > h || t.y < layout.slots[0].y ||
        loose.slice(k + 1).some((j) => Math.abs(t.x - tiles[j].x) < s && Math.abs(t.y - tiles[j].y) < s);
    });
    if (redeal) loose.forEach((i, k) => Object.assign(tiles[i], { x: layout.slots[k].x, y: layout.slots[k].y }));
    for (const t of tiles) { t.b.classList.remove('gliding'); draw(t); }
  }
  // The window the other way up. Its bar may take one row where it now takes two (or the reverse): the
  // buttons wrap in a narrow window (app.css), so the bar's height is worked out for the turned width.
  function turnedSize(now) {
    const bar = el.querySelector('.bar'), groups = [...bar.children];
    const barStyle = getComputedStyle(bar), rowGap = parseFloat(barStyle.rowGap) || 0;
    const rowH = Math.max(...groups.map((g) => g.offsetHeight));
    const wrapped = groups.at(-1).offsetTop > groups[0].offsetTop;
    const oneRow = bar.offsetHeight - (wrapped ? rowH + rowGap : 0);
    const need = groups.reduce((w, g) => w + g.offsetWidth, 0) + (parseFloat(barStyle.columnGap) || 0)
      + parseFloat(barStyle.paddingLeft) + parseFloat(barStyle.paddingRight);
    const turnedBar = oneRow + (need > innerHeight ? rowH + rowGap : 0);
    return { w: innerHeight - (innerWidth - now.w), h: innerWidth - (innerHeight - now.h) - (turnedBar - bar.offsetHeight) };
  }
  function reset() {
    hush();
    silence();
    done = false;
    touches.clear();
    keptMove = false;
    el.classList.remove('done');
    restart.hidden = true;
    settings = getSettings();
    voiceFailed = false;
    el.classList.toggle('hidden-word', settings.guide === 'hidden');
    voiced();
    const now = size(), turned = turnedSize(now);
    // What fits this iPad both ways up: the parent's choices where they fit, else First letter, then no
    // spares, then no model (its faint letters stand in), before the last resort of scrolling.
    const fitted = makeFit(n, [now, turned], word.pic, settings.place, settings.spare, settings.guide === 'above');
    mode = fitted.mode;
    showModel = fitted.model;
    spares = spareLetters(word.text, mode, fitted.spares);
    buildBlocks([...nameLetters(word.text, catalog), ...nameLetters(spares, catalog)]);
    voiced();
    order = deal(word.text, mode, Math.random, spares.length);
    fit(true);
  }
  restart.onclick = reset;
  reset();
  const unwatch = whenResized(body, fit);

  function say(i) { playSequence(clipsToSay(tiles[i].item)); }
  stage.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('.make-letter');
    if (!b || b.disabled || palm.isPalm(e.pointerId)) return;
    const i = Number(b.dataset.index), t = tiles[i];
    if ([...touches.values()].some((hold) => hold.i === i)) return;
    e.preventDefault();
    stage.setPointerCapture(e.pointerId);
    touches.set(e.pointerId, { i, x: e.clientX, y: e.clientY, fromX: t.x, fromY: t.y, moved: false, layer: b.style.zIndex });
    if (t.place < 0) b.style.zIndex = ++z;
  });
  function move(e, hold) {
    const dx = e.clientX - hold.x, dy = e.clientY - hold.y;
    hold.moved ||= Math.hypot(dx, dy) > TAP_SLOP || (e.getCoalescedEvents?.() || [])
      .some((s) => Math.hypot(s.clientX - hold.x, s.clientY - hold.y) > TAP_SLOP);
    const tile = tiles[hold.i];
    if (!hold.moved || tile.place >= 0) return;
    tile.x = clamp(hold.fromX + dx, stage.clientWidth - layout.side);
    tile.y = clamp(hold.fromY + dy, stage.clientHeight - layout.side);
    draw(tile);
    restart.hidden = false;
  }
  stage.addEventListener('pointermove', (e) => {
    const hold = touches.get(e.pointerId);
    if (hold) move(e, hold);
  });
  stage.addEventListener('pointerup', (e) => {
    voiced();
    const hold = touches.get(e.pointerId);
    if (!hold) return;
    touches.delete(e.pointerId);
    move(e, hold);
    const i = hold.i, tile = tiles[i];
    if (!hold.moved) { if (!tile.b.disabled) say(i); return; }   // disabled: finished in Last one
    if (done) { clearWord(); return; }
    if (tile.place >= 0) return;
    keptMove = true;
    const occupied = new Set(tiles.map((t) => t.place));
    tile.place = snapPlace(tile.ch, { x: tile.x, y: tile.y, w: layout.side, h: layout.side },
      word.text, layout.places, occupied);
    if (tile.place < 0) return;
    void tile.b.offsetWidth; // commit the drop point before gliding to the place
    tile.b.classList.add('gliding');
    if (settings.click !== 'off') {
      const timer = setTimeout(() => { clicks.delete(timer); click(); }, 200);
      clicks.add(timer);
    }
    voiced();
    done = allPlacesFilled(n, tiles);
    if (done) {
      el.classList.add('done');
      finished(el);
      if (el.classList.contains('last-done')) touches.clear();
      tiles.forEach(draw);
      clearWord();
      sayWord(word.text, { onFail: unspoken });   // once, inside this drop's gesture (the click lands as it starts)
    } else draw(tile);
  });
  // A finished word shows whole and every block stays reachable: a spare left lying on the word's letters
  // (or dropped there afterwards) glides back to a free slot in the tray, as part of the same drop.
  function clearWord() {
    const s = layout.side, held = new Set([...touches.values()].map((hold) => hold.i));
    const over = (t, r) => Math.abs(t.x - r.x) < s && Math.abs(t.y - r.y) < s;
    const loose = tiles.filter((t) => t.place < 0);
    for (const t of loose) {
      if (held.has(tiles.indexOf(t)) || !layout.places.some((p) => over(t, p))) continue;
      const slot = layout.slots.find((r) => !loose.some((o) => o !== t && over(o, r)));
      if (!slot) continue;
      void t.b.offsetWidth;
      t.b.classList.add('gliding');
      Object.assign(t, { x: slot.x, y: slot.y });
      draw(t);
    }
  }
  // Keyboard/assistive activation. Pointer taps are handled at lift, before any generated click.
  stage.addEventListener('click', (e) => {
    const b = e.target.closest('.make-letter');
    if (e.detail === 0 && b && !b.disabled) say(Number(b.dataset.index));
  });
  for (const event of ['pointercancel', 'lostpointercapture']) {
    stage.addEventListener(event, (e) => {
      keptMove ||= !!touches.get(e.pointerId)?.moved;
      touches.delete(e.pointerId);
    });
  }
  const unPalm = palm.onPalms((ids) => {
    for (const id of ids) {
      const hold = touches.get(id);
      if (!hold) continue;
      touches.delete(id);
      const t = tiles[hold.i];
      t.x = hold.fromX; t.y = hold.fromY; t.b.style.zIndex = hold.layer;
      draw(t);
    }
    restart.hidden = !keptMove && ![...touches.values()].some((hold) => hold.moved);
  });
  return () => {
    unwatch(); unPalm(); releasePicture(); hush(); silence();
    document.removeEventListener('visibilitychange', hidden);
    window.speechSynthesis?.removeEventListener?.('voiceschanged', voiced);
  };
}

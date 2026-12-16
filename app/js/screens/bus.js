import { icons } from '../icons.js';
import { audioReady, playSequence, silence } from '../audio.js';
import { palm } from '../pen.js';
import { getSettings, langsFor } from '../settings.js';
import { playClips } from '../play.js';
import { AT_STOP, CROSSING_MS, advance, arrivals, crossing, pages, startRound, stopAt, stops, waitDeck } from '../bus.js';
import { busSVG, nextBusIcon, routeSign, stopSVG } from '../bus-art.js';
import { playScreen, roundButton } from './play.js';

// Bus stop (asked for on 2026-12-16). The card shows the bus to wait for. Buses move as buses do (asked for the same
// day), in one of two ways a parent chooses:
// - Bus button (the default): a bus stands short of the stop. The bus button sends it on: it pulls away as the next
//   drives up, and the button stays faded until that bus has stopped, so quick taps can't flick through buses.
// - Come by themselves (the owner's choice over the calm rules): once the question has been said, buses come one at
//   a time, each crossing the road in about 2 s and slowing as it passes the stop.
// The arrival board pages through every route at the stop, in rough numerical order, with the minutes to each one's
// next bus; the minutes step on as buses come, not with a clock. A tap on the bus there says its number. The hand
// waves to the driver, as you do in Taipei: the wanted bus stops (at the stop if it hasn't passed it, else where it
// is) and opens its door; any other bus just says its number. A missed bus comes again one or two buses later. ›
// starts a new round at the other stop, once the bus has been caught (asked for: quick taps kept changing the round).
// The board, and buses that come by themselves, go still 45 s after the last tap, in the background, and at the
// catch; a tap starts them again.

const MOTION = 300;           // the hand, a stop at the stop, the door, the card
const LEAVE_MS = 1000;        // Bus button: the bus there pulls away…
const ARRIVE_AFTER = 400;     // …and the next comes in this much later…
const ARRIVE_MS = 1300;       // …taking this long to drive up and stop
const PAGE_MS = 5000;         // the board turns a page
const IDLE_MS = 45000;        // no tap for this long, and the board (and buses on their own) go still
const FIRST_MS = 400;         // the pause before the first bus, once buses on their own start
const MINUTE_MS = 500;        // the pause between buses on their own, per minute of the board's gap (2–4: 1–2 s)
let stopIndex = 0;            // the next round's stop, kept across visits (rounds alternate)
const decks = {}, lastWanted = {};

const easeIn = (u) => u * u;
const easeOut = (u) => 1 - (1 - u) ** 2;
const clamp01 = (u) => Math.min(1, Math.max(0, u));

export function renderBus(root, { go, sayNow, glyphs }) {
  const langs = langsFor('number');
  const own = getSettings().buses === 'own';
  const el = playScreen(root, go, 'bus', `
    <div class="bus-body">
      <button class="bus-card" data-act="card" aria-label="Hear which bus to wait for"></button>
      <div class="bus-stop"></div>
      <div class="bus-road"><div class="bus-lane"></div></div>
      <div class="bus-actions">
        <button class="bus-wave" data-act="wave" aria-label="Wave to the driver"><span aria-hidden="true">✋</span></button>
        ${own ? '' : `<button class="bus-next" data-act="next-bus" aria-label="Next bus">${nextBusIcon}</button>`}
      </div>
    </div>`, roundButton('ask', 'Hear which bus to wait for', icons.ear) + roundButton('next', 'Wait for another bus', icons.next));
  const body = el.querySelector('.bus-body');
  const card = el.querySelector('.bus-card');
  const stopEl = el.querySelector('.bus-stop');
  const lane = el.querySelector('.bus-lane');
  const wave = el.querySelector('.bus-wave');
  const nextBus = el.querySelector('.bus-next');
  const nextRound = el.querySelector('[data-act="next"]');

  let state, first = true, page = 0, pageCount = 1, pageTimer = 0, lastTap = -Infinity;
  // The road: 'still' (empty, nothing coming), 'pause' (empty until `due`), 'drive' (crossing by itself), 'arrive'
  // (driving up to wait), 'wait' (standing short of the stop) or 'caught' (the wanted bus, stopping or stopped).
  let phase = 'still', due = 0, bus = null, frame = 0;
  let ride = null;            // the bus's own motion: {at, ms, path(u, w) → x, done(t)}
  let gone = null;            // Bus button: the bus pulling away, {el, at, ms, path}
  let pull = null;            // the caught bus stopping: {from, to, at, ms}, in bus widths from the stop
  let asking = 0;             // the latest question; only it may start buses on their own when it ends
  let asked = false;          // this round's question has been said (buses on their own wait for it)
  let pending = false;        // a question is playing that will start buses on their own
  let askOnClick = false;     // the hand came down on a still road with nothing said: its click asks

  const now = () => performance.now();
  const say = (stem) => playSequence(playClips(stem, langs));
  const ask = () => say(`bus.ask.${state.wanted}`);
  const width = () => ({ lane: lane.clientWidth, bus: (bus ?? gone?.el)?.offsetWidth ?? 0 });
  const waitAt = (w) => stopAt(w.lane, w.bus) - Math.min(96, window.innerWidth * 0.1);   // as .bus-vehicle's --approach
  const place = (b, x) => { b.style.transform = `translateX(${x}px)`; };
  // A caught bus's place is kept in bus widths from the stop, so a turn of the iPad while it stops (or after) keeps it
  // the same share of the way, on the new road.
  const fromStop = (x, w) => (x - stopAt(w.lane, w.bus)) / w.bus;
  const atStop = (k, w) => stopAt(w.lane, w.bus) + k * w.bus;

  function setPhase(p) {
    phase = p;
    lane.dataset.phase = p;   // for the tests
    if (nextBus) nextBus.disabled = p !== 'wait';
    nextRound.disabled = p !== 'caught';
  }

  function drawBoard() {
    const all = pages(arrivals(state));
    pageCount = all.length;
    page %= pageCount;
    stopEl.innerHTML = stopSVG(state.kind, all[page], glyphs);
    // for the tests: the page as drawn, which page, and every route's minutes
    stopEl.dataset.board = all[page].map((r) => `${r.route}:${r.minutes}`).join(' ');
    stopEl.dataset.page = `${page + 1}/${pageCount}`;
    stopEl.dataset.eta = all.flat().map((r) => `${r.route}:${r.minutes}`).join(' ');
  }

  // The board turns a page every 5 s within 45 s of a tap, while buses on their own are coming (if they are the
  // mode). Never at the catch or in the background.
  const paging = () => !document.hidden && phase !== 'caught' && now() - lastTap < IDLE_MS &&
    (!own || phase === 'pause' || phase === 'drive');
  function turnPage() {
    pageTimer = 0;
    if (!paging()) return;
    page = (page + 1) % pageCount;
    drawBoard();
    pageTimer = setTimeout(turnPage, PAGE_MS);
  }
  function armPaging() { if (!pageTimer && paging()) pageTimer = setTimeout(turnPage, PAGE_MS); }
  // A tap of the child's (only a tap: a question ending isn't one) keeps the board and the buses going.
  function touched() { lastTap = now(); armPaging(); }

  function makeBus(route) {
    const b = document.createElement('button');
    b.className = 'bus-vehicle';
    b.dataset.route = route;
    b.setAttribute('aria-label', 'The bus');
    b.innerHTML = busSVG(route, glyphs);
    b.onclick = () => {
      settle();
      touched();
      say(phase === 'caught' && b === bus ? `bus.here.${route}` : `bus.num.${route}`);
    };
    return b;
  }

  // One frame loop moves the buses: a crossing, a bus pulling away or driving up, a caught bus stopping. Positions
  // come from the time, so a slow frame never slows a bus, and a turn of the iPad rescales the next frame.
  function loop() { if (!frame) frame = requestAnimationFrame(tick); }
  function tick() {
    frame = 0;
    const t = now();
    if (phase === 'pause' && t >= due) {
      if (t - lastTap >= IDLE_MS) setPhase('still');      // 45 s with no tap: no more buses
      else {
        bus = makeBus(state.route);
        bus.classList.add('driving');
        lane.append(bus);
        ride = { at: due, ms: CROSSING_MS, path: (u, w) => crossing(u, w.lane, w.bus), done: passed };
        lane.dataset.since = due;                          // for the tests: when this crossing began (performance.now)
        setPhase('drive');
      }
    }
    for (const m of [ride, gone]) {
      if (!m) continue;
      const u = (t - m.at) / m.ms;
      place(m === gone ? gone.el : bus, m.path(clamp01(u), width()));
      if (u < 1) continue;
      if (m === gone) { gone.el.remove(); gone = null; } else { ride = null; m.done(t); }
    }
    if (pull) {
      const u = clamp01((t - pull.at) / pull.ms);
      place(bus, atStop(pull.from + (pull.to - pull.from) * easeOut(u), width()));
      if (u >= 1) park();
    }
    if (ride || gone || pull || phase === 'pause') loop();
  }

  // Buses on their own: one has gone by. The next comes after a pause, unless 45 s have passed with no tap.
  function passed(t) {
    bus.remove();
    bus = null;
    state = { ...advance(state), kind: state.kind };
    drawBoard();
    if (t - lastTap >= IDLE_MS) { setPhase('still'); return; }
    due = t + Math.min(2000, Math.max(500, state.gap * MINUTE_MS));
    setPhase('pause');
  }

  function start() {
    if (!own || phase !== 'still' || document.hidden) return;
    asking++;
    pending = false;
    due = now() + FIRST_MS;
    setPhase('pause');
    armPaging();
    loop();
  }

  // Buses on their own go still: the one on the road goes (it comes again when they start), the board stays put, and
  // a question still playing won't start them.
  function still() {
    asking++;
    pending = false;
    if (phase !== 'pause' && phase !== 'drive') return;
    bus?.remove();
    bus = null;
    ride = null;
    setPhase('still');
  }

  // The question, then (buses on their own) the road if it's still. Only the latest question can start it: one that
  // ends after leaving, the background or a newer question does nothing more. One cut by a tap starts it at once.
  // One held back because sound isn't running yet (a keyboard before any touch) ends at once without being heard:
  // the road then waits for the next tap.
  function askThenStart() {
    const mine = ++asking, live = audioReady();
    asked = true;
    pending = own && phase === 'still';
    ask().then(() => {
      if (mine !== asking) return;
      pending = false;
      if (live) start();
    });
  }

  // Bus button: the bus there pulls away as the next drives up; the button waits for that bus to stop.
  function bringNext() {
    if (phase !== 'wait') return;
    settle();
    silence();
    touched();
    const t = now(), old = bus, w = width();
    old.classList.add('driving', 'leaving');
    old.disabled = true;
    gone = { el: old, at: t, ms: LEAVE_MS, path: (u, v) => waitAt(v) + (v.lane - waitAt(v)) * easeIn(u) };
    state = { ...advance(state), kind: state.kind };
    bus = makeBus(state.route);
    bus.classList.add('driving');
    lane.append(bus);
    ride = { at: t + ARRIVE_AFTER, ms: ARRIVE_MS, path: (u, v) => -v.bus + (waitAt(v) + v.bus) * easeOut(u), done: arrived };
    place(old, waitAt(w));
    place(bus, -w.bus);
    setPhase('arrive');
    drawBoard();
    loop();
  }
  function arrived() {
    bus.classList.remove('driving');
    bus.style.transform = '';
    setPhase('wait');
  }

  // The caught bus at rest, --over bus widths past the stop (0 if it hadn't passed it). Then its front door opens.
  function park() {
    if (!pull) return;
    const over = Math.max(0, pull.to);
    pull = null;
    bus.classList.remove('driving');
    bus.style.transform = '';
    bus.style.setProperty('--over', String(over));
    bus.classList.add('at-stop', 'open');
  }

  // A tap during a motion of the child's ends it at once, then acts: the hand, a caught bus stopping, its door and the
  // card. A bus driving (by itself, or up after the bus button) isn't cut short, so the button's wait holds.
  function settle() {
    park();
    for (const a of body.getAnimations?.({ subtree: true }) ?? []) a.finish();
  }

  // The bus a wave would reach: the one standing, driving up or crossing (not one pulling away), where it is now, and
  // whether it can still stop: standing, coming in, or (on its own) on its way out with at least half of it in sight.
  function sighting() {
    if (!bus || !['wait', 'arrive', 'drive'].includes(phase)) return null;
    const w = width();
    if (phase === 'wait') return { route: bus.dataset.route, x: waitAt(w), catchable: true, coming: true, rest: 0 };
    const u = clamp01((now() - ride.at) / ride.ms), x = ride.path(u, w);
    if (x + w.bus <= 0) return null;                       // not in sight yet
    const coming = phase === 'arrive' || u <= AT_STOP;
    const rest = phase === 'arrive' ? (1 - u) * ride.ms : (AT_STOP - u) * CROSSING_MS;
    return { route: bus.dataset.route, x, u, rest, coming, catchable: coming || w.lane - x >= w.bus / 2 };
  }

  function catchBus(s) {
    const w = width(), t = now();
    // Standing or coming in, it goes on to the stop, slowing all the way. Going out, it slows to a stop within 300 ms,
    // never more than two thirds of a bus past the stop, so a third of it and the 12 px inset show at any width.
    if (s.coming) pull = { from: fromStop(s.x, w), to: 0, at: t, ms: Math.max(MOTION, s.rest) };
    else {
      const v = (crossing(s.u + 0.01, w.lane, w.bus) - s.x) / (0.01 * CROSSING_MS);   // px per ms
      const from = fromStop(s.x, w);
      pull = { from, to: Math.max(from, Math.min(fromStop(s.x + v * MOTION / 2, w), 2 / 3)), at: t, ms: MOTION };
    }
    ride = null;
    bus.classList.add('driving');
    place(bus, s.x);
    setPhase('caught');
    card.classList.add('found');
    clearTimeout(pageTimer);
    pageTimer = 0;
    loop();
  }

  // The hand acts as the finger comes down (a slow lift can't miss the bus he saw, nor catch one that came after), or
  // on a click with no pointer (a keyboard). A question it asks waits for the click: until the first lift the iPad
  // holds sound back, and a held question would end at once and start the buses under it.
  function waveHand(down) {
    settle();
    touched();
    wave.firstElementChild.animate([{ transform: 'none' }, { transform: 'translateY(-14px) rotate(-12deg)' }, { transform: 'none' }],
      { duration: MOTION, easing: 'ease-in-out' });
    if (phase === 'caught') { say(`bus.here.${state.wanted}`); return; }
    const s = sighting();
    if (!s) {
      // No bus in sight. Buses on their own that are still start: after the question if it hasn't been said this
      // round, at once if it has (unless it's still playing, and will start them as it ends).
      if (own && phase === 'still' && !pending) {
        if (asked) start();
        else if (down) askOnClick = true;
        else askThenStart();
      }
      return;
    }
    if (s.route !== state.wanted || !s.catchable) { say(`bus.num.${s.route}`); return; }
    catchBus(s);
    say(`bus.here.${state.wanted}`);
  }

  function newRound() {
    settle();
    still();
    for (const b of lane.querySelectorAll('.bus-vehicle')) b.remove();
    bus = ride = gone = pull = null;
    const stop = stops[stopIndex];
    stopIndex = (stopIndex + 1) % stops.length;
    if (!decks[stop.id]?.length) decks[stop.id] = waitDeck(stop.id, lastWanted[stop.id]);
    const wanted = decks[stop.id].shift();
    lastWanted[stop.id] = wanted;
    state = { ...startRound({ stop: stop.id, wanted, soon: first }), kind: stop.kind };
    first = false;
    asked = false;
    page = 0;
    body.dataset.stop = stop.kind;
    card.classList.remove('found');
    card.dataset.route = wanted;
    card.innerHTML = routeSign(wanted, glyphs);
    if (own) setPhase('still');
    else {
      bus = makeBus(state.route);
      lane.append(bus);
      setPhase('wait');
    }
    drawBoard();
  }

  function askAgain() {
    settle();
    touched();
    if (own && phase === 'still') askThenStart();
    else { asked = true; ask(); }
  }
  card.onclick = askAgain;
  el.querySelector('[data-act="ask"]').onclick = askAgain;
  nextRound.onclick = () => {
    if (phase !== 'caught') return;
    newRound();
    touched();
    askThenStart();
  };
  if (nextBus) nextBus.onclick = bringNext;
  // One finger at a time, never a resting hand while the Pencil is in use (pen.js), and a left button for a mouse.
  wave.onpointerdown = (e) => {
    askOnClick = false;
    if (!e.isPrimary || palm.isPalm(e.pointerId) || (e.pointerType === 'mouse' && e.button !== 0)) return;
    waveHand(true);
  };
  wave.onpointercancel = () => { askOnClick = false; };
  wave.onclick = (e) => {
    if (e.detail === 0) waveHand(false);
    else if (askOnClick && phase === 'still' && !asked) askThenStart();
    askOnClick = false;
  };

  // The background: nothing moves, and nothing starts again by itself on the way back; the next tap does it. A bus
  // driving up after the bus button is there by then.
  function rest() {
    settle();
    still();
    if (gone) { gone.el.remove(); gone = null; }
    if (ride && !own) { ride = null; arrived(); }
    cancelAnimationFrame(frame);
    frame = 0;
    clearTimeout(pageTimer);
    pageTimer = 0;
    lastTap = -Infinity;
    askOnClick = false;
  }
  const hidden = () => { if (document.hidden) rest(); };
  document.addEventListener('visibilitychange', hidden);
  window.addEventListener('pagehide', rest);

  newRound();
  if (sayNow) { touched(); askThenStart(); }
  return () => {
    document.removeEventListener('visibilitychange', hidden);
    window.removeEventListener('pagehide', rest);
    rest();
    silence();
  };
}

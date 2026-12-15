import { icons } from '../icons.js';
import { playSequence, silence } from '../audio.js';
import { langsFor } from '../settings.js';
import { playClips } from '../play.js';
import { advance, board, startRound, stops, waitDeck } from '../bus.js';
import { busSVG, nextBusIcon, routeSign, stopSVG } from '../bus-art.js';
import { playScreen, roundButton } from './play.js';

// Bus stop (asked for on 2026-12-16). The card shows the bus to wait for. One bus at a time stands short of the stop;
// "next bus" sends it on and brings the next, and only then does the arrival board step on (its minutes are steps,
// not a clock). A tap on a bus says its number. The hand waves to the driver, as you do in Taipei: the wanted bus
// pulls in and opens its door; any other just says its number. A missed bus is already on the board again, one or
// two buses later. › starts a new round, at the other stop. Every motion follows a tap and lasts 300 ms.

const MOTION = 300;
let stopIndex = 0;                 // the next round's stop, kept across visits (rounds alternate)
const decks = {}, lastWanted = {};

export function renderBus(root, { go, sayNow, glyphs }) {
  const langs = langsFor('number');
  const el = playScreen(root, go, 'bus', `
    <div class="bus-body">
      <button class="bus-card" data-act="card" aria-label="Hear which bus to wait for"></button>
      <div class="bus-stop"></div>
      <div class="bus-road"><div class="bus-lane"></div></div>
      <div class="bus-actions">
        <button class="bus-wave" data-act="wave" aria-label="Wave to the driver"><span aria-hidden="true">✋</span></button>
        <button class="bus-next" data-act="next-bus" aria-label="Next bus">${nextBusIcon}</button>
      </div>
    </div>`, roundButton('ask', 'Hear which bus to wait for', icons.ear) + roundButton('next', 'Wait for another bus', icons.next));
  const body = el.querySelector('.bus-body');
  const card = el.querySelector('.bus-card');
  const stopEl = el.querySelector('.bus-stop');
  const lane = el.querySelector('.bus-lane');
  const wave = el.querySelector('.bus-wave');
  const nextBus = el.querySelector('.bus-next');
  let state, caught = false, first = true, bus = null;

  const say = (stem) => playSequence(playClips(stem, langs));
  const ask = () => say(`bus.ask.${state.wanted}`);

  // A tap during a motion ends it at once, then acts: there is never a queue. That covers the scripted motions
  // (a bus leaving or coming, the hand) and the catch's CSS transitions (pulling in, the door, the card). A
  // departing bus goes at once, not when its finish event comes round.
  function settle() {
    for (const a of body.getAnimations?.({ subtree: true }) ?? []) a.finish();
    for (const b of lane.querySelectorAll('.leaving')) b.remove();
  }

  function makeBus(route) {
    const b = document.createElement('button');
    b.className = 'bus-vehicle';
    b.dataset.route = route;
    b.setAttribute('aria-label', 'The bus');
    b.innerHTML = busSVG(route, glyphs);
    b.onclick = () => { settle(); say(caught && state.isWanted ? `bus.here.${state.route}` : `bus.num.${state.route}`); };
    return b;
  }

  function drawBoard() {
    const rows = board(state);
    stopEl.innerHTML = stopSVG(state.kind, rows, glyphs);
    stopEl.dataset.board = rows.map((r) => `${r.route}:${r.minutes}`).join(' ');   // for the tests: the board as drawn
  }

  function newRound() {
    settle();
    const stop = stops[stopIndex];
    stopIndex = (stopIndex + 1) % stops.length;
    if (!decks[stop.id]?.length) decks[stop.id] = waitDeck(stop.id, lastWanted[stop.id]);
    const wanted = decks[stop.id].shift();
    lastWanted[stop.id] = wanted;
    state = { ...startRound({ stop: stop.id, wanted, soon: first }), kind: stop.kind };
    first = false;
    caught = false;
    body.dataset.stop = stop.kind;
    card.classList.remove('found');
    card.dataset.route = wanted;
    card.innerHTML = routeSign(wanted, glyphs);
    nextBus.disabled = false;
    bus?.remove();
    bus = makeBus(state.route);
    lane.append(bus);
    drawBoard();
  }

  // The bus there drives on (a short slide right, fading) as the next fades in from the left: 300 ms in all.
  function bringNext() {
    if (caught) return;
    settle();
    silence();
    const old = bus;
    old.disabled = true;
    old.classList.add('leaving');
    old.animate([{ transform: 'translateX(0)', opacity: 1 }, { transform: 'translateX(60px)', opacity: 0 }],
      { duration: MOTION, easing: 'ease-in', fill: 'forwards' }).onfinish = () => old.remove();
    state = { ...advance(state), kind: state.kind };
    bus = makeBus(state.route);
    lane.append(bus);
    bus.animate([{ transform: 'translateX(-60px)', opacity: 0 }, { transform: 'translateX(0)', opacity: 1 }],
      { duration: MOTION, easing: 'ease-out' });
    drawBoard();
  }

  function waveHand() {
    settle();
    wave.firstElementChild.animate([{ transform: 'none' }, { transform: 'translateY(-14px) rotate(-12deg)' }, { transform: 'none' }],
      { duration: MOTION, easing: 'ease-in-out' });
    if (caught) { say(`bus.here.${state.route}`); return; }
    if (!state.isWanted) { say(`bus.num.${state.route}`); return; }
    // The wanted bus: it pulls up to the stop and opens its front door, in one 300 ms motion. Next bus fades and stops
    // responding, so the caught bus can't be sent away; the card fills in softly.
    caught = true;
    nextBus.disabled = true;
    card.classList.add('found');
    bus.classList.add('at-stop', 'open');
    say(`bus.here.${state.route}`);
  }

  card.onclick = () => { settle(); ask(); };
  wave.onclick = waveHand;
  nextBus.onclick = bringNext;
  el.querySelector('[data-act="ask"]').onclick = () => { settle(); ask(); };
  el.querySelector('[data-act="next"]').onclick = () => { newRound(); ask(); };
  newRound();
  if (sayNow) ask();
  return () => { settle(); silence(); };
}

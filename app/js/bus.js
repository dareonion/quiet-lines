// Bus stop (asked for on 2026-12-16): the child waits at a Taipei bus stop for the bus on the card and waves when it
// comes. Two stops modelled on real ones (a curbside stop and an island in a centre bus lane), each with routes that
// really stop there. Any of a stop's buses can pass while another is wanted, near look-alikes included (the owner's
// call). Route numbers are said digit by digit, as Taipei says them. 600 was left out: its Mandarin reading
// (六零零 or 六百) wasn't settled. Pure, so node:test covers it.
import { seeded, shuffle } from './random.js';

export const stops = [
  { id: 'a', kind: 'curb', wanted: ['262', '299', '204', 'zhongxiao'], passing: ['212', '605'] },
  { id: 'b', kind: 'island', wanted: ['262', '254'], passing: ['630', '688', '707', '905', '913', 'dunhua'] },
];

const signs = { zhongxiao: '忠孝幹線', dunhua: '敦化幹線' };
const routeIds = [...new Set(stops.flatMap((s) => [...s.wanted, ...s.passing]))];
export const routes = Object.fromEntries(routeIds.map((id) => [id, signs[id] ? { hanzi: signs[id] } : { digits: id }]));

export function busStems() {
  const wanted = [...new Set(stops.flatMap((s) => s.wanted))];
  return [...wanted.flatMap((id) => [`bus.ask.${id}`, `bus.here.${id}`]), ...routeIds.map((id) => `bus.num.${id}`)];
}

export function waitDeck(stopId, previous, random = Math.random) {
  const stop = stops.find((s) => s.id === stopId);
  const deck = shuffle([...stop.wanted], random);
  if (deck.length > 1 && deck[0] === previous) {
    const j = 1 + Math.floor(random() * (deck.length - 1));
    [deck[0], deck[j]] = [deck[j], deck[0]];
  }
  return deck;
}

// Deal through the next wanted bus. A seed per visit lets the board look ahead any distance
// without consuming future arrivals or keeping a growing history.
function deal(stop, wanted, seed, visit, soon) {
  const random = seeded(`${seed}/${visit}`);
  const count = soon ? Math.floor(random() * 2) : 1 + Math.floor(random() * (visit === 0 ? 3 : 2));
  const station = stops.find((s) => s.id === stop);
  const others = [...station.wanted, ...station.passing].filter((id) => id !== wanted);
  const buses = [...shuffle(others, random).slice(0, count), wanted];
  return buses.map((route) => ({ route, gap: 2 + Math.floor(random() * 3) }));
}

function arrive(stop, wanted, seed, visit, [bus, ...remaining]) {
  return { stop, wanted, seed, visit, ...bus, isWanted: bus.route === wanted, remaining };
}

export function startRound({ stop, wanted, soon = false, random = Math.random }) {
  const seed = Math.floor(random() * 0x100000000);
  return arrive(stop, wanted, seed, 0, deal(stop, wanted, seed, 0, soon));
}

export function advance({ stop, wanted, seed, visit, remaining }) {
  if (remaining.length) return arrive(stop, wanted, seed, visit, remaining);
  return arrive(stop, wanted, seed, visit + 1, deal(stop, wanted, seed, visit + 1, false));
}

export function board(state, n = 4) {
  const rows = [];
  let minutes = 0;
  for (let i = 0; i < n; i++) {
    if (i > 0) {
      state = advance(state);
      minutes += state.gap;
    }
    rows.push({ route: state.route, minutes });
  }
  return rows;
}

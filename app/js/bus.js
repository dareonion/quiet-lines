// Bus stop (asked for on 2026-12-16): the child waits at a Taipei bus stop for the bus on the card and waves when it
// comes. Three stops modelled on real ones (a curbside stop, an island in a centre bus lane, and a second island added
// on 2026-12-17 for 668, which stops at neither), each with routes that really stop there. Any
// of a stop's buses can pass while another is wanted, near look-alikes included (the owner's call). Route numbers are
// said digit by digit, as Taipei says them. 600 was left out: its Mandarin reading (六零零 or 六百) wasn't settled, as
// were route variants other than 262區 (asked for on 2026-12-17), two-digit routes and, at C, its trunk lines. Pure,
// so node:test covers it.
import { seeded, shuffle } from './random.js';

export const stops = [
  { id: 'a', kind: 'curb', wanted: ['262', '299', '204', 'zhongxiao', '262-shuttle'], passing: ['212', '605'] },
  { id: 'b', kind: 'island', wanted: ['262', '254', '630', '262-shuttle'],
    passing: ['688', '707', '905', '913', 'dunhua'] },
  { id: 'c', kind: 'island', wanted: ['668'], passing: ['279', '282', '288', '306', '307', '652', '675'] },
];

// The stops in the order rounds visit them: A every other round, B and C in turn between. C has one bus to wait for,
// so every round there is 668: a quarter of the rounds.
export const rotation = ['a', 'b', 'a', 'c'];

const signs = { zhongxiao: '忠孝幹線', dunhua: '敦化幹線' };
// A short-turn run (區間車) shows its number and 區 in red, as on Taipei's boards and buses: 262區 ("two six two
// shuttle" in English, after the 262Sh. on the owner's video of a board's English page).
const shortTurns = { '262-shuttle': '262區' };
const routeIds = [...new Set(stops.flatMap((s) => [...s.wanted, ...s.passing]))];
/** Each route's sign: `digits`, a numbered route's red text (with 區 for a short-turn run), or `hanzi`, a trunk line's
 *  name in blue after its emblem. */
export const routes = Object.fromEntries(routeIds.map((id) => [id,
  signs[id] ? { hanzi: signs[id] } : { digits: shortTurns[id] ?? id }]));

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

// Some rounds (about half; the owner asked for the board's special statuses "sometimes"), one of the stop's passing
// routes, never one that can be the wanted bus, is out for the round: the board says 末班車已過 (its last bus has
// gone) or 今日未營運 (not running today), and it doesn't come. Chosen once per round, from the round's seed.
function outage(stop, seed) {
  const random = seeded(`${seed}/out`);
  if (random() < 0.5) return null;
  const { passing } = stops.find((s) => s.id === stop);
  return { route: passing[Math.floor(random() * passing.length)], status: random() < 0.5 ? 'last' : 'none' };
}

// Deal through the next wanted bus: one to three others first on a visit's first round (none or one when the
// wanted bus should come soon), then one or two. The others come from a pool, a shuffled deck of the stop's other
// running routes that refills when it runs out, so every running route comes by now and then and the board can say
// when. A seed per visit lets the board look ahead any distance without consuming future arrivals.
function deal(stop, wanted, seed, visit, soon, pool, out) {
  const random = seeded(`${seed}/${visit}`);
  const count = soon ? Math.floor(random() * 2) : 1 + Math.floor(random() * (visit === 0 ? 3 : 2));
  const station = stops.find((s) => s.id === stop);
  const others = [...station.wanted, ...station.passing].filter((id) => id !== wanted && id !== out?.route);
  const picked = [];
  while (picked.length < count) {
    // A refill puts the routes already picked this time at the back, so no route comes twice before the wanted one.
    if (!pool.length) pool = [...shuffle(others.filter((id) => !picked.includes(id)), random), ...picked];
    picked.push(pool[0]);
    pool = pool.slice(1);
  }
  return { buses: [...picked, wanted].map((route) => ({ route, gap: 2 + Math.floor(random() * 3) })), pool };
}

function arrive(stop, wanted, seed, out, visit, pool, [bus, ...remaining]) {
  return { stop, wanted, seed, out, visit, pool, ...bus, isWanted: bus.route === wanted, remaining };
}

export function startRound({ stop, wanted, soon = false, random = Math.random }) {
  const seed = Math.floor(random() * 0x100000000), out = outage(stop, seed);
  const { buses, pool } = deal(stop, wanted, seed, 0, soon, [], out);
  return arrive(stop, wanted, seed, out, 0, pool, buses);
}

export function advance({ stop, wanted, seed, out, visit, pool, remaining }) {
  if (remaining.length) return arrive(stop, wanted, seed, out, visit, pool, remaining);
  const next = deal(stop, wanted, seed, visit + 1, false, pool, out);
  return arrive(stop, wanted, seed, out, visit + 1, next.pool, next.buses);
}

// The board lists every route at the stop in rough numerical order, as Taipei's boards do: the numbered routes
// ascending, then the named trunk lines.
export function boardOrder(stopId) {
  const station = stops.find((s) => s.id === stopId);
  const rank = (id) => {
    const { digits } = routes[id];
    if (!digits) return 1e4 + Object.keys(signs).indexOf(id);
    return Number.parseInt(digits, 10) + (/\D/.test(digits) ? 0.5 : 0);      // 262區 just after 262
  };
  return [...station.wanted, ...station.passing].sort((a, b) => rank(a) - rank(b));
}

// A bus more than this many minutes off shows 尚未發車 (not yet left its terminal), as Taipei's boards say before a
// bus sets out. The model has no terminals: this is the app's stand-in, so far-off buses read that way now and then
// (about one row in five at B, one in seven at C, one in thirteen at the curb) and turn to minutes as they near.
export const NOT_YET = 30;

/** Every route at the stop, in board order: `minutes` until its next bus (0: the bus coming now), and `status`:
 *  null, 'notyet' (minutes over NOT_YET), or for the round's out route (minutes null) 'last' or 'none'. */
export function arrivals(state) {
  const order = boardOrder(state.stop), out = state.out;
  const running = order.length - (out ? 1 : 0);
  const eta = new Map();
  let minutes = 0;
  // Every running route comes within two turns of the pool, so the look-ahead always ends; the cap is a backstop.
  for (let i = 0; i < 400 && eta.size < running; i++) {
    if (i) {
      state = advance(state);
      minutes += state.gap;
    }
    if (!eta.has(state.route)) eta.set(state.route, minutes);
  }
  return order.map((route) => route === out?.route ? { route, minutes: null, status: out.status }
    : { route, minutes: eta.get(route), status: eta.get(route) > NOT_YET ? 'notyet' : null });
}

// A crossing (the owner's choice, 2026-12-16: buses come by themselves, about 2 s each). The bus comes in from
// beyond the lane's left edge, slows as its front nears the stop, and pulls away off the right edge without
// stopping: it is at its slowest, about a fifth of its average speed, at the stop.
export const CROSSING_MS = 2000;
export const AT_STOP = 0.55;          // the share of the crossing spent coming in to the stop
const SLOW = 0.2;                     // the blend of steady speed that keeps it moving past the stop

/** The bus's left edge, in px from the lane's left, at progress p (0 to 1) of its crossing. */
export function crossing(p, lane, bus, inset = 12) {
  const start = -bus, stop = lane - bus - inset, end = lane;
  const q = Math.min(1, Math.max(0, p));
  if (q <= AT_STOP) {
    const u = q / AT_STOP;
    return start + (stop - start) * ((1 - SLOW) * (1 - (1 - u) ** 2) + SLOW * u);
  }
  const u = (q - AT_STOP) / (1 - AT_STOP);
  return stop + (end - stop) * ((1 - SLOW) * u * u + SLOW * u);
}

/** Where the stop is for a bus of that width: the left edge of a bus at the stop. */
export const stopAt = (lane, bus, inset = 12) => lane - bus - inset;

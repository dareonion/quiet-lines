// Voice clips via Web Audio. Calm rules: sound only on his action; a new clip stops the previous
// one (never overlapping); a missing clip plays nothing (there is no TTS fallback). The one thing said
// by the device's own voice is a made word (sayWord, below), which no clip can say.
//
// iPad Safari specifics:
// - Audio can only start inside a user gesture (pointerup/touchend). main.js calls unlock() on
//   every such gesture; it creates or revives the AudioContext there.
// - A Home Screen app coming back from the background can find its context "interrupted" or
//   unable to resume. If a resume didn't take, the next gesture replaces the context.
// - A trace finishes during a pointermove, which isn't a gesture. If audio isn't running yet, the
//   clip is held and played by the lift (pointerup) that follows, if that comes within 6 s.

import { getSettings } from './settings.js';
import { pickVoice } from './speak.js';

let ctx = null;
let resumeFailed = false;
let current = null;            // {src, resolve, id} of the clip playing now
let available = {};            // release key -> {take_id, sha256}
let catalog = {};              // logical clip id -> {lang, ...}
let packs = {};
let defaults = {};             // language -> shipped default pack id
const buffers = new Map();     // "clip@take" -> AudioBuffer (successes only)
let token = 0;                 // bumps on every play/sequence/silence; stale work gives up
let held = null;               // {ids, at, onClip, onNext}: asked to play before audio was running

/** Install the release's recordings and the catalog used to resolve their language. */
export function setAvailable(clips, voices, catalogClips) {
  available = clips ?? {};
  catalog = catalogClips ?? {};
  packs = voices?.packs ?? {};
  defaults = {};
  for (const [id, pack] of Object.entries(packs)) {
    if (pack.default) defaults[pack.lang] = id;
  }
}

export function selectedVoice(lang, choices = getSettings().voices) {
  const id = choices?.[lang];
  return packs[id]?.lang === lang ? id : defaults[lang];
}

function resolveClip(id, choices) {
  const lang = catalog[id]?.lang;
  if (lang && defaults[lang]) {
    const selected = `${selectedVoice(lang, choices)}/${id}`;
    if (available[selected]) return selected;
    const fallback = `${defaults[lang]}/${id}`;
    if (available[fallback]) return fallback;
  }
  return id;
}

export function hasClip(id) {
  return !!(id && available[resolveClip(id, getSettings().voices)]);
}

// A context marked resumeFailed may say "running" but be silent (after backgrounding, below), and
// the next lift replaces it. Until then a clip waits for that lift (held) instead of starting on it.
function running() {
  return ctx && ctx.state === 'running' && !resumeFailed;
}

/** Whether a clip asked for now starts now, rather than waiting for the next lift (audio not yet running). */
export function audioReady() {
  return !!running();
}

/** Call inside a user gesture. */
export function unlock() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  if (!ctx || ctx.state === 'closed' || ctx.state === 'interrupted' || resumeFailed) {
    try { ctx?.close(); } catch { /* already closed */ }
    ctx = new AC();
    buffers.clear();             // decoded buffers belong to the old context on some WebKits
    resumeFailed = false;
  }
  if (ctx.state !== 'running') {
    const c = ctx;
    c.resume().then(() => { if (c === ctx && c.state !== 'running') resumeFailed = true; })
      .catch(() => { if (c === ctx) resumeFailed = true; });
    // A resume that never settles (seen on WebKit after backgrounding) counts as failed too.
    setTimeout(() => { if (c === ctx && c.state !== 'running') resumeFailed = true; }, 1000);
  }
  // A one-sample silent buffer completes the unlock on older iPadOS.
  try {
    const src = ctx.createBufferSource();
    src.buffer = ctx.createBuffer(1, 1, 22050);
    src.connect(ctx.destination);
    src.start(0);
  } catch { /* nothing to unlock with */ }
  const waiting = held;
  held = null;
  if (waiting && performance.now() - waiting.at < 6000) {
    playSequence(waiting.ids, { onClip: waiting.onClip, onNext: waiting.onNext });
    // Still not running (the resume hasn't taken yet): playSequence held it again, synchronously. Keep
    // that for the next lift, within the first request's 6 s, instead of dropping it.
    if (held) held.at = waiting.at;
  }
}

async function bufferFor(id) {
  const key = `${id}@${available[id].take_id}`;
  if (buffers.has(key)) return buffers.get(key);
  try {
    const r = await fetch(`audio/${id}.m4a`);
    if (!r.ok) return null;
    const buf = await decode(await r.arrayBuffer());
    if (buf) buffers.set(key, buf);   // a failure is retried on the next tap
    window.__loaded?.push(id);        // test hook: a download and decode that finished
    return buf;
  } catch {
    return null;
  }
}

function decode(data) {
  // The promise form is missing on some older Safari builds: use the callback form.
  return new Promise((resolve) => ctx.decodeAudioData(data, resolve, () => resolve(null)));
}

function stopCurrent() {
  if (beeping) {                       // the fare reader's beep, cut short with a quick fade (no click)
    const { osc, gain, at } = beeping, t = osc.context.currentTime, g = gain.gain;   // its own context's clock
    beeping = null;
    g.cancelScheduledValues(t);
    g.setValueAtTime(beepLevel(t - at), t);            // from where the envelope is, so nothing jumps
    g.setTargetAtTime(0, t, 0.004);
    try { osc.stop(t + 0.03); } catch { /* already stopped */ }
  }
  if (current) {
    const { src, resolve, id } = current;
    current = null;
    window.__cut?.push(id);   // test hook: a clip stopped before its end
    try { src.onended = null; src.stop(); } catch { /* already stopped */ }
    resolve(false); // interrupted: a waiting sequence stops here
  }
}

/** Plays one clip; resolves true when it finished, false if missing/interrupted. */
async function playOne(id, mine, starting) {
  const buf = await bufferFor(id);
  if (!buf || mine !== token) return false;
  if (ctx.state !== 'running') await ctx.resume().catch(() => {});
  if (mine !== token || ctx.state !== 'running') return false;   // cancelled while resuming
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(ctx.destination);
  return new Promise((resolve) => {
    current = { src, resolve, id };
    src.onended = () => { if (current?.src === src) current = null; resolve(true); };
    src.start(0);
    window.__started?.push(id);   // test hook: what actually started, in order
    starting?.();
  });
}

/**
 * Says clips one after another (e.g. English then 中文). Any later call cancels this one. `onClip`,
 * if given, hears each clip's id (without its voice pack) as that clip starts, so a screen can mark
 * what is being said: Bear's count marks each strawberry as its number is said. `onNext` hears it
 * earlier, as the sequence moves on to the clip, before it loads.
 */
export async function playSequence(ids, { onClip, onNext } = {}) {
  const choices = getSettings().voices;
  const resolved = ids.map((id) => resolveClip(id, choices));
  window.__plays?.push(resolved);       // test hook: what was asked for, before missing clips drop out
  const mine = ++token;
  held = null;                     // any newer request replaces a held one, even a silent one
  stopCurrent();
  cancelSpeech();                  // even when no clip is there to play: a letter tap cuts the word
  const wanted = resolved.filter((id) => available[id]);
  if (!wanted.length) return;
  if (!running()) {
    held = { ids: wanted, at: performance.now(), onClip, onNext };   // the coming pointerup will play it
    if (ctx) await ctx.resume().catch(() => {});
    if (!running() || mine !== token) return;
    held = null;
  }
  const logical = (id) => id.slice(id.indexOf('/') + 1);
  for (const id of wanted) {
    if (mine !== token) return;
    onNext?.(logical(id));
    if (!(await playOne(id, mine, onClip && (() => onClip(logical(id)))))) return;
  }
}

/**
 * The fare reader's beep (Bus stop, asked for on 2026-12-17): one soft, short, flat tone, as a Taipei bus's reader
 * gives an ordinary fare, never a rising chime (that would read as a reward). Made here, not a file. It comes inside
 * the child's click; if sound is still waking up (the lift's unlock has asked it to resume), it waits for that, up to
 * 300 ms, and otherwise doesn't play rather than beep late. Not a clip, but like one it gives way: a clip asked for
 * after it, or silence(), cancels one still waiting and cuts one sounding.
 */
let beeping = null;      // {osc, gain, at}: the beep sounding now, and when it started (its context's time)
// The beep's envelope: up to 0.12 in 8 ms, held, down to nothing from 110 to 140 ms.
const beepLevel = (s) => (s < 0 ? 0 : s < 0.008 ? 0.12 * s / 0.008 : s < 0.11 ? 0.12 : s < 0.14 ? 0.12 * (0.14 - s) / 0.03 : 0);
export function beep() {
  const mine = token;
  const play = () => {
    const t = ctx.currentTime, osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 1500;
    gain.gain.setValueAtTime(beepLevel(0), t);
    gain.gain.linearRampToValueAtTime(beepLevel(0.008), t + 0.008);
    gain.gain.setValueAtTime(beepLevel(0.11), t + 0.11);
    gain.gain.linearRampToValueAtTime(beepLevel(0.14), t + 0.14);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.15);
    beeping = { osc, gain, at: t };
    osc.onended = () => { if (beeping?.osc === osc) beeping = null; };
    window.__beeps?.push(Date.now());   // test hook: a beep that actually started
  };
  if (running()) { play(); return; }
  if (!ctx || ctx.state === 'closed') return;
  const c = ctx, asked = performance.now();
  c.resume().then(() => {
    if (mine === token && c === ctx && running() && performance.now() - asked < 300) play();
  }).catch(() => {});
}

/**
 * A light click: a puzzle piece going into place, or joining another (asked for on 2026-11-28). Made
 * here, not a file: a 30 ms burst of noise through a band-pass filter, quiet. It follows the child's
 * lift, so audio is already running; if it isn't, there's no click. It neither stops nor counts as a
 * clip (puzzles have none).
 */
let clickNoise = null;
export function click() {
  if (!running()) return;
  const t = ctx.currentTime, n = Math.round(ctx.sampleRate * 0.03);
  if (clickNoise?.sampleRate !== ctx.sampleRate) {
    clickNoise = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = clickNoise.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (n / 6));
  }
  const src = ctx.createBufferSource(), band = ctx.createBiquadFilter(), gain = ctx.createGain();
  src.buffer = clickNoise;
  band.type = 'bandpass';
  band.frequency.value = 2200;
  band.Q.value = 0.9;
  gain.gain.value = 0.35;
  src.connect(band).connect(gain).connect(ctx.destination);
  src.start(t);
  window.__clicks?.push(Date.now());   // test hook: a click that actually started
}

/** Cancel any sequence, held clip, the clip that's playing and a word being said. */
export function silence() {
  token++;
  held = null;
  stopCurrent();
  cancelSpeech();
}

// A made word, said by the device's own speech synthesis (asked for on 2026-12-12: a word a parent types
// on the iPad has no clip; the owner chose the iPad's voice over pre-made clips of set words, and before
// recording a parent's own). It takes its turn like a clip: it stops the clip playing, and any clip stops
// it. iPadOS lets speech start only during a gesture, so sayWord is called inside the child's pointerup
// or click, never from a timer. Only a voice the browser marks as on the device is used (speak.js).
let utterance = null;   // the app's own outstanding speech (kept referenced: some browsers drop the events
                        // of one that isn't)

function synth() {
  try { return window.speechSynthesis || null; } catch { return null; }
}

/** The voice made words are said in, or null (then they aren't said). The list can fill in late. */
export function wordVoice() {
  try { return pickVoice(synth()?.getVoices()); } catch { return null; }
}

function cancelSpeech() {
  const u = utterance, s = synth();
  utterance = null;
  if (!u) return;
  u.onend = u.onerror = null;   // a late event from it can't touch a newer word
  // Cancel only when something is outstanding: an idle cancel just before speak() is a known way to
  // lose the new utterance on some WebKit builds.
  try { if (s && (s.speaking || s.pending)) s.cancel(); } catch { /* nothing to cancel */ }
  window.__unspoken?.push(u.text);   // test hook: a word cut short (or ended before it was replaced)
}

/** Say a word (A–Z letters) once, now. Call it inside a pointerup or click. True if it was asked for.
 *  With nothing to say it in, it leaves whatever is playing alone (a letter's name runs on). `onFail`
 *  hears of an utterance the synthesizer couldn't say (not one cut short by the next sound). */
export function sayWord(text, { onFail } = {}) {
  const s = synth(), voice = wordVoice();
  if (!s || !voice || typeof window.SpeechSynthesisUtterance !== 'function') return false;
  let u;
  try {
    u = new window.SpeechSynthesisUtterance(text);
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = 0.9;
  } catch {
    return false;
  }
  token++;
  held = null;
  stopCurrent();
  cancelSpeech();
  u.onend = () => { if (utterance === u) utterance = null; };
  u.onerror = (e) => {
    if (utterance === u) utterance = null;
    if (!['canceled', 'interrupted'].includes(e?.error)) onFail?.();
  };
  utterance = u;
  try {
    s.speak(u);
  } catch {
    if (utterance === u) utterance = null;
    return false;
  }
  window.__spoken?.push(text);   // test hook: a word asked to be said
  return true;
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') silence();
  // WebKit Home Screen apps can come back with a context that says "running" but is silent
  // (WebKit bug 291892). Replace it on the first tap after returning.
  else if (ctx) resumeFailed = true;
});

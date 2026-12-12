// Which of the device's own speech-synthesis voices says a made word (asked for on 2026-12-12: a word a
// parent types on the iPad has no generated clip, and the owner chose the iPad's voice for now). Pure, so
// it can be tested without a browser; audio.js does the speaking.

// Apple's novelty voices (Bells, Bubbles, Zarvox…), its old robotic ones (Fred, Junior, Kathy, Ralph) and
// its Eloquence voices (Eddy, Flo, Grandma…) are not for saying a word to a toddler. Matched by URI, and by
// name in case a WebKit reports another URI. Alex shares the novelty voices' URI prefix and is kept.
const ODD_URI = new RegExp('^com\\.apple\\.(eloquence\\.|speech\\.synthesis\\.voice\\.(albert|badnews|bahh|bells|boing|'
  + 'bubbles|cellos|deranged|goodnews|hysterical|jester|organ|princess|superstar|trinoids|whisper|wobble|zarvox|'
  + 'fred|junior|kathy|ralph)(\\b|$))', 'i');
const ODD_NAME = new Set(['albert', 'bad news', 'bahh', 'bells', 'boing', 'bubbles', 'cellos', 'deranged',
  'eddy', 'flo', 'fred', 'good news', 'grandma', 'grandpa', 'hysterical', 'jester', 'junior', 'kathy', 'organ',
  'princess', 'ralph', 'reed', 'rocko', 'sandy', 'shelley', 'superstar', 'trinoids', 'whisper', 'wobble', 'zarvox']);

const plainName = (v) => String(v.name || '').replace(/\s*\(.*\)\s*$/, '').trim().toLowerCase();
const quality = (v) => {
  const s = `${v.voiceURI || ''} ${v.name || ''}`.toLowerCase();
  return /premium/.test(s) ? 2 : /enhanced/.test(s) ? 1 : 0;
};

/** The voice to say an English word in, or null. Only voices the browser marks as on the device: a
 *  remote one (desktop Chrome's Google voices) would send the word (or the child's name) away and needs
 *  the network, so with none the word isn't said, never left to the browser's own choice of voice. */
export function pickVoice(voices) {
  const usable = [...(voices || [])].filter((v) => /^en([-_]|$)/i.test(v.lang || '') && v.localService === true
    && !ODD_URI.test(v.voiceURI || '') && !ODD_NAME.has(plainName(v)));
  const rank = (v) => [quality(v), /^en[-_]us$/i.test(v.lang) ? 1 : 0, v.default ? 1 : 0];
  usable.sort((a, b) => {
    const ra = rank(a), rb = rank(b);
    for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return rb[i] - ra[i];
    return 0;
  });
  return usable[0] || null;
}

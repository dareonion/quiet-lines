// Family words live in their own per-folder database. A metadata read never opens pictures or takes.
import { cleanName } from './name.js';
import { shrink } from './photos.js';

export const MAX_WORDS = 11;
export const cleanWord = (s) => cleanName(s).slice(0, 10);
const stores = ['words', 'pictures', 'takes'];
const SIZES = ['thumb', 'image'];   // a picture's records in `pictures`: `<id>:thumb`, `<id>:image`
let cache = null;
const listeners = new Set();

export function onWordList(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function setList(list) {
  cache = list;
  for (const listener of listeners) listener();
}

// Another window of the app (a second Safari tab) hears of each change and rereads the list, so a picker
// left open there doesn't open a word that's gone. One Home Screen app window is the usual case.
// Until a reread started after the latest notice succeeds, the cached list may be out of date:
// wordsFresh() says so, and Find the word answers nothing meanwhile rather than accept a word that was
// just renamed or removed. A reread that fails or times out leaves it stale; refreshWords() (a tap in
// Find, or the app coming back on screen) tries again.
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('quiet-lines-words') : null;
let notices = 0, settled = 0, rereading = false;
export function wordsFresh() { return settled === notices; }
export function refreshWords() {
  if (wordsFresh() || rereading) return;
  rereading = true;
  const upTo = notices;
  readWords().then((ok) => {
    rereading = false;
    if (ok) settled = Math.max(settled, upTo);
    if (!wordsFresh()) refreshWords();   // another notice came while it read
  });
}
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshWords(); });
}
if (channel) {
  channel.onmessage = () => {
    notices++;
    refreshWords();
  };
  channel.unref?.();   // Node (the unit tests) would otherwise never exit; browsers have no unref
}

export function wordList() {
  return cache && cache.map((word) => ({ ...word }));
}

export function wordEntries(name, list = wordList()) {
  const text = cleanName(name);
  return [...(text ? [{ id: 'name', text, pic: false }] : []), ...(list || [])];
}

// WebKit can lose a backgrounded connection or stall on open or during a transaction.
function open(timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('quiet-lines-words:' + new URL('./', location.href).pathname, 1);
    let late = false;
    const fail = () => {
      late = true;
      clearTimeout(timer);
      reject(new Error('Could not open word storage'));
    };
    const timer = setTimeout(fail, timeoutMs);
    req.onblocked = req.onerror = fail;
    req.onupgradeneeded = () => {
      for (const store of stores) req.result.createObjectStore(store, { keyPath: 'id' });
    };
    req.onsuccess = () => {
      clearTimeout(timer);
      if (late) req.result.close();
      else resolve(req.result);
    };
  });
}

// work issues requests in this transaction. Return its result only after the writes commit.
async function run(names, mode, work, openMs = 3000) {
  for (let attempt = 0; ; attempt++) {
    let db, timer;
    try {
      db = await open(openMs);
      const tx = db.transaction(names, mode);
      const committed = new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error || new Error('Word storage unavailable'));
      });
      const result = new Promise((resolve, reject) => {
        try { work(tx, resolve); }
        catch (error) { tx.abort(); reject(error); }
      });
      const stalled = new Promise((_, reject) => {
        timer = setTimeout(() => {
          try { tx.abort(); } catch { /* already closed */ }
          reject(new Error('Word storage timed out'));
        }, 4000);
      });
      const [value] = await Promise.race([Promise.all([result, committed]), stalled]);
      return value;
    } catch (error) {
      if (attempt) throw error;
    } finally {
      clearTimeout(timer);
      db?.close();
    }
  }
}

function readList(tx, done) {
  const req = tx.objectStore('words').getAll();
  req.onsuccess = () => done(req.result.sort((a, b) => a.added - b.added));
}

export async function loadWords(timeoutMs = 3000) {
  await readWords(timeoutMs);
  return wordList();
}

// True if the list was read; on a failure or timeout the last known list stays (null on a slow launch).
async function readWords(timeoutMs = 3000) {
  let timer;
  try {
    const deadline = new Promise((_, reject) => { timer = setTimeout(reject, timeoutMs); });
    setList(await Promise.race([run(['words'], 'readonly', readList, timeoutMs), deadline]));
    return true;
  } catch { return false; }
  finally { clearTimeout(timer); }
}

// Reading the list, checking limits, updating related stores and taking the new snapshot are atomic.
async function change(names, edit) {
  try {
    setList(await run(['words', ...names], 'readwrite', (tx, done) => {
      readList(tx, (words) => {
        if (!edit(tx, words)) { tx.abort(); return; }
        readList(tx, done);
      });
    }));
  } finally {
    channel?.postMessage('changed');   // even after a failure: it may have committed after all
  }
}

export function newWordId() {
  return 'w-' + Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Add a word. A caller that may retry passes the same `id` each time: a retry after an add whose commit
 *  timed out then finds that word (and updates its spelling) instead of adding it again. */
export async function addWord(spelling, id = newWordId()) {
  const text = cleanWord(spelling);
  if (!text) throw new Error('Empty word');
  try {
    await change([], (tx, words) => {
      const there = words.find((w) => w.id === id);
      if (there) {
        if (there.text !== text) tx.objectStore('words').put({ ...there, text, rev: there.rev + 1 });
        return true;
      }
      if (words.length >= MAX_WORDS) return false;
      const added = Math.max(Date.now(), (words.at(-1)?.added || 0) + 1);
      tx.objectStore('words').add({ id, text, added, rev: 1, pic: false });
      return true;
    });
  } catch (error) {
    // The timer can give up on a transaction that then commits: look before reporting a failure, so a
    // parent's retry doesn't add the same word twice under a new id.
    if (!(await loadWords())?.some((w) => w.id === id)) throw error;
  }
  return id;
}

export async function renameWord(id, spelling) {
  const text = cleanWord(spelling);
  await change(['takes'], (tx, words) => {
    const word = words.find((w) => w.id === id);
    if (!word || !text) return false;
    if (word.text !== text) {
      tx.objectStore('words').put({ ...word, text, rev: word.rev + 1 });
      tx.objectStore('takes').delete(id);
    }
    return true;
  });
}

export async function setWordPicture(id, file) {
  const picture = file && await shrink(file);
  await change(['pictures'], (tx, words) => {
    const word = words.find((w) => w.id === id);
    if (!word) return false;
    // Two records, so the picker's thumbnails never read the full pictures.
    const pictures = tx.objectStore('pictures');
    for (const size of SIZES) {
      if (picture) pictures.put({ id: `${id}:${size}`, data: picture[size] });
      else pictures.delete(`${id}:${size}`);
    }
    tx.objectStore('words').put({ ...word, pic: !!picture });
    return true;
  });
}

export async function removeWord(id) {
  await change(['pictures', 'takes'], (tx) => {
    tx.objectStore('words').delete(id);
    tx.objectStore('takes').delete(id);
    for (const size of SIZES) tx.objectStore('pictures').delete(`${id}:${size}`);
    return true;
  });
}

export async function wordPictureURL(id, size = 'image') {
  const bytes = await run(['pictures'], 'readonly', (tx, done) => {
    const req = tx.objectStore('pictures').get(`${id}:${size}`);
    req.onsuccess = () => done(req.result?.data);
  });
  return bytes ? URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' })) : null;
}

// CSS backgrounds avoid iPadOS's native image drag. The caller releases even a late read on exit.
export function showWordPicture(el, id, size, onAvailable) {
  let alive = true, url;
  const available = (ok) => { if (alive) onAvailable?.(ok); };
  wordPictureURL(id, size).then((value) => {
    if (!value) { available(false); return; }
    if (!alive) { URL.revokeObjectURL(value); return; }
    url = value;
    if (onAvailable) {
      // A stored blob URL can still contain an unreadable JPEG. Count the cue only once decoded.
      const image = new Image();
      image.onload = () => available(true);
      image.onerror = () => available(false);
      image.src = url;
    }
    el.style.backgroundImage = `url("${url}")`;
  }, () => available(false));
  return () => {
    alive = false;
    if (url) URL.revokeObjectURL(url);
  };
}

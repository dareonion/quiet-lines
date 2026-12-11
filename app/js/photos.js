// Puzzle photos. A parent picks them from the iPad's Photos in the parent area; they are kept only on
// this iPad, in IndexedDB. They are never uploaded, never part of a release, and the service worker
// never sees them.
//
// iPadOS details this works around:
// - WebKit drops IndexedDB connections while an app is in the background ("Connection to Indexed
//   Database server lost"), and a Home Screen app stays open for days. So every operation opens a
//   fresh connection, and a failed one is tried once more. `indexedDB.open` can also hang: it times out.
// - Image bytes are stored as ArrayBuffers: Blobs in IndexedDB had bugs in older WebKit.
// - Three stores, so listing reads no image bytes and the parent's thumbnails read no full photos.
//   An add or a removal is one transaction across all three.
// - One database per copy of the app (its folder), like the worker's caches: the public site's
//   github.io origin also holds other projects and the preview.
// - A file is decoded by trying, never by its type or name (the picker may hand over HEIC). An <img>
//   applies the EXIF orientation; re-encoding to JPEG drops all EXIF, location included.

export const MAX_PHOTOS = 24;
const STORES = ['photos', 'thumbs', 'images'];
const LONG_SIDE = 2048;       // the stored photo
const THUMB_SIDE = 480;       // tiles and the parent's list
const QUALITY = 0.85;
const MIN_ASPECT = 3 / 4;     // photos are centre-cropped to between 3:4 and 4:3, so pieces stay
const MAX_ASPECT = 4 / 3;     //   near square and fit around the board on every iPad
const OPEN_MS = 3000;
const TX_MS = 4000;           // a transaction that hasn't finished by then is abandoned (aborted)

let cache = null;             // the metadata list, oldest first; null until it has been read
let lastAdded = 0;            // keeps `added` increasing, so photos keep the order they were added in

/** The photos known now (oldest first), or null if storage hasn't been read (or couldn't be). */
export function photoList() {
  return cache ? cache.map((p) => ({ ...p })) : null;
}

/**
 * Read the list (metadata only). Never rejects, and gives up after `timeoutMs` in all (opening and
 * reading both can stall in WebKit): the list then stays unknown (null) and Home tries again later.
 */
export async function loadPhotos(timeoutMs = OPEN_MS) {
  let timer;
  const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timed out')), timeoutMs); });
  try {
    const read = run(['photos'], 'readonly', (tx) => request(tx.objectStore('photos').getAll()), timeoutMs);
    read.catch(() => {});
    const all = await Promise.race([read, deadline]);
    cache = all.sort((a, b) => a.added - b.added || (a.id < b.id ? -1 : 1));
  } catch {
    /* unknown */
  } finally {
    clearTimeout(timer);
  }
  return photoList();
}

/**
 * Add picked files, one at a time. `progress(done, total)` after each. Returns how many were added,
 * how many couldn't be read, how many didn't fit under MAX_PHOTOS and how many couldn't be saved.
 */
export async function addPhotos(files, progress = () => {}) {
  const list = [...files];
  const result = { added: 0, unreadable: 0, over: 0, unsaved: 0 };
  if (!cache) await loadPhotos();
  if (!cache) { result.unsaved = list.length; return result; }
  if (list.length) persistOnce();
  for (let i = 0; i < list.length; i++) {
    if (cache.length >= MAX_PHOTOS) { result.over = list.length - i; break; }
    let shrunk;
    try {
      shrunk = await shrink(list[i]);
    } catch {
      result.unreadable++;
      progress(i + 1, list.length);
      continue;
    }
    lastAdded = Math.max(Date.now(), lastAdded + 1, ...cache.map((p) => p.added + 1));
    const meta = { id: newId(), added: lastAdded, w: shrunk.w, h: shrunk.h };
    let full = false;
    try {
      await run(STORES, 'readwrite', (tx) => {
        // Counted inside the transaction that adds, so two windows can't both take the last place.
        const count = tx.objectStore('photos').count();
        count.onsuccess = () => {
          if (count.result >= MAX_PHOTOS) { full = true; tx.abort(); return; }
          tx.objectStore('photos').put(meta);
          tx.objectStore('thumbs').put({ id: meta.id, data: shrunk.thumb });
          tx.objectStore('images').put({ id: meta.id, data: shrunk.image });
        };
      });
      cache = [...cache, meta];        // only once the transaction has committed
      result.added++;
    } catch {
      if (full) { result.over = list.length - i; break; }
      result.unsaved++;                 // e.g. storage full: nothing of it was saved
    }
    progress(i + 1, list.length);
  }
  return result;
}

export async function removePhoto(id) {
  await run(STORES, 'readwrite', (tx) => { for (const s of STORES) tx.objectStore(s).delete(id); });
  if (cache) cache = cache.filter((p) => p.id !== id);
}

/** The stored photo as a JPEG Blob, or null if it's gone. */
export async function photoImage(id) {
  const rec = await run(['images'], 'readonly', (tx) => request(tx.objectStore('images').get(id)));
  return rec ? new Blob([rec.data], { type: 'image/jpeg' }) : null;
}

/** Thumbnails as JPEG Blobs, by id (missing ones left out). */
export async function photoThumbs(ids) {
  const recs = await run(['thumbs'], 'readonly',
    (tx) => Promise.all(ids.map((id) => request(tx.objectStore('thumbs').get(id)))));
  const out = new Map();
  for (const rec of recs) if (rec) out.set(rec.id, new Blob([rec.data], { type: 'image/jpeg' }));
  return out;
}

// ---------- IndexedDB ----------

// Named for the app's first name, Quiet Lines: renaming it would strand every saved photo.
function dbName() {
  return `quiet-lines:${new URL('./', location.href).pathname}`;
}

function request(r) {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function open(timeoutMs) {
  return new Promise((resolve, reject) => {
    let late = false;
    const timer = setTimeout(() => { late = true; reject(new Error('IndexedDB open timed out')); }, timeoutMs);
    let req;
    try {
      req = indexedDB.open(dbName(), 1);
    } catch (error) {
      clearTimeout(timer);
      reject(error);
      return;
    }
    req.onupgradeneeded = () => {
      for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s, { keyPath: 'id' });
    };
    req.onsuccess = () => {
      clearTimeout(timer);
      if (late) req.result.close();    // it came after all: don't leave it open
      else resolve(req.result);
    };
    req.onerror = () => { clearTimeout(timer); reject(req.error); };
    req.onblocked = () => { clearTimeout(timer); reject(new Error('IndexedDB blocked')); };
  });
}

/**
 * One transaction on a fresh connection. `work(tx)` issues its requests at once and may return a
 * promise of a result. Resolves when the transaction has committed. Every step has a deadline (a
 * stalled one is aborted, so nothing waits for ever), and a failure is tried once more.
 */
async function run(names, mode, work, timeoutMs = OPEN_MS) {
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    let db = null;
    let timer = null;
    try {
      db = await open(timeoutMs);
      const tx = db.transaction(names, mode);
      const committed = new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
      });
      const stalled = new Promise((_, reject) => {
        timer = setTimeout(() => {
          try { tx.abort(); } catch { /* already finished */ }
          reject(new Error('IndexedDB transaction stalled'));
        }, TX_MS);
      });
      committed.catch(() => {});
      const done = Promise.all([Promise.resolve(work(tx)), committed]);
      done.catch(() => {});
      const [result] = await Promise.race([done, stalled]);
      return result;
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timer);
      try { db?.close(); } catch { /* already closed */ }
    }
  }
  throw lastError;
}

let persisted = false;
function persistOnce() {
  if (persisted) return;
  persisted = true;
  // Asked for, not relied on: WebKit may say no, and iOS may still clear storage when space is short.
  try { navigator.storage?.persist?.().catch(() => {}); } catch { /* not offered */ }
}

function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (b) => (b % 36).toString(36)).join('');
}

// ---------- shrinking a picked file ----------

export async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();                          // rejects for anything it can't read
    const w0 = img.naturalWidth;
    const h0 = img.naturalHeight;
    if (!w0 || !h0) throw new Error('empty image');
    let sx = 0, sy = 0, sw = w0, sh = h0;
    if (sw / sh > MAX_ASPECT) { sw = Math.round(sh * MAX_ASPECT); sx = Math.round((w0 - sw) / 2); }
    else if (sw / sh < MIN_ASPECT) { sh = Math.round(sw / MIN_ASPECT); sy = Math.round((h0 - sh) / 2); }
    const image = await encode(img, [sx, sy, sw, sh], LONG_SIDE);
    const thumb = await encode(img, [sx, sy, sw, sh], THUMB_SIDE);
    img.src = '';
    return { w: image.w, h: image.h, image: image.data, thumb: thumb.data };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function encode(img, [sx, sy, sw, sh], longSide) {
  const k = Math.min(1, longSide / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * k));
  const h = Math.max(1, Math.round(sh * k));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  try {
    const g = canvas.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('could not encode'))), 'image/jpeg', QUALITY);
    });
    return { w, h, data: await blob.arrayBuffer() };
  } finally {
    canvas.width = 0;                            // Safari caps total canvas memory: give it back now
    canvas.height = 0;
  }
}

import { icons } from '../icons.js';
import { pageOf } from '../areas.js';
import { palm } from '../pen.js';
import { getSettings } from '../settings.js';
import { photoImage, photoList } from '../photos.js';
import { cut, grid } from '../jigsaw/cut.js';
import {
  cancel, createPuzzle, drop, homeOf, isDone, layout, moveTo, pickAt, putBack, relayout, restart,
} from '../jigsaw/board.js';

/**
 * A jigsaw of one photo (calm rules, CLAUDE.md):
 * - The pieces start around the board, never on it. A piece follows the finger from where it was
 *   grabbed. Dropped near its own place it glides in (200 ms) and stays; anywhere else it stays exactly
 *   where it was dropped. No bounce, no sound, no mark: there is no wrong place.
 * - When the last piece goes in, the outlines fade while it glides (both within 300 ms of the lift)
 *   and the photo is whole. Then the app waits.
 * - Start over appears once a piece is placed, so the screen never offers more than 12 things to
 *   touch besides Home and Back.
 * - A hand resting while the Pencil is used moves nothing; a drag the Pencil shows was a palm goes
 *   back to where it started.
 */
const GLIDE_MS = 200;
const FADE_MS = 150;          // Start over: out, then in (300 ms in all)
const visits = new Map();     // this session's visits per photo: Start over and returning reshuffle
const lastStart = new Map();  // each photo's last starting arrangement, so the next visit differs

export function renderPuzzle(root, { go, id }) {
  const list = photoList() || [];
  const at = list.findIndex((p) => p.id === id);
  if (at < 0) { location.replace(list.length ? '#/photos/0' : '#/'); return () => {}; }
  const photo = list[at];
  const settings = getSettings();
  const el = document.createElement('section');
  el.className = 'screen puzzle';
  el.innerHTML = `
    <div class="bar">
      <div class="bar-group">
        <button class="round" data-act="home" aria-label="Home">${icons.home}</button>
        <button class="round" data-act="back" aria-label="Back to the photos">${icons.back}</button>
      </div>
      <button class="round" data-act="restart" aria-label="Start over" hidden>${icons.restart}</button>
    </div>
    <div class="puzzle-stage">
      <div class="puzzle-board${settings.under === 'off' ? ' bare' : ''}"><canvas></canvas><svg aria-hidden="true"></svg></div>
    </div>`;
  const stage = el.querySelector('.puzzle-stage');
  const boardEl = el.querySelector('.puzzle-board');
  const boardCanvas = boardEl.querySelector('canvas');
  const boardSvg = boardEl.querySelector('svg');
  const restartBtn = el.querySelector('[data-act="restart"]');
  el.querySelector('[data-act="home"]').addEventListener('click', () => go('#/'));
  el.querySelector('[data-act="back"]').addEventListener('click', () => go(`#/photos/${pageOf(list.length, at)}`));
  root.append(el);

  const aspect = photo.w / photo.h;
  const { cols, rows } = grid(Number(settings.pieces) || 9, aspect);
  const puzzle = cut({ cols, rows, aspect, seed: `${photo.id}:${cols}x${rows}` });
  const seedFor = () => {
    const visit = visits.get(photo.id) ?? 0;
    visits.set(photo.id, visit + 1);
    return `${photo.id}:${cols}x${rows}:${visit}`;
  };

  let alive = true;
  let bitmap = null;
  let state = null;
  let lay = null;
  const els = [];               // per piece: {wrap, canvas, svg}
  const timers = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); };

  const stageSize = () => {
    const r = stage.getBoundingClientRect();
    return { w: r.width, h: r.height };
  };

  // ---------- drawing ----------
  function drawBoard() {
    const { board } = lay;
    Object.assign(boardEl.style, { left: `${board.x}px`, top: `${board.y}px`, width: `${board.w}px`, height: `${board.h}px` });
    const dpr = window.devicePixelRatio || 1;
    boardCanvas.width = Math.round(board.w * dpr);
    boardCanvas.height = Math.round(board.h * dpr);
    // Drawn even when the picture under the pieces is off: it shows when the puzzle is done (app.css).
    boardCanvas.getContext('2d').drawImage(bitmap, 0, 0, boardCanvas.width, boardCanvas.height);
    boardSvg.setAttribute('viewBox', `0 0 ${aspect} 1`);
    boardSvg.setAttribute('preserveAspectRatio', 'none');
    boardSvg.innerHTML = puzzle.pieces.map((p) => `<path d="${p.d}"/>`).join('');
  }

  function drawPiece(i) {
    const piece = puzzle.pieces[i];
    const { canvas, svg, wrap } = els[i];
    const s = lay.scale;
    const dpr = window.devicePixelRatio || 1;
    const b = piece.bbox;
    wrap.style.width = `${b.w * s}px`;
    wrap.style.height = `${b.h * s}px`;
    canvas.width = Math.max(1, Math.round(b.w * s * dpr));
    canvas.height = Math.max(1, Math.round(b.h * s * dpr));
    const g = canvas.getContext('2d');
    const k = canvas.width / b.w;                 // device px per board unit
    g.setTransform(k, 0, 0, k, -b.x * k, -b.y * k);
    g.clip(new Path2D(piece.d));
    g.drawImage(bitmap, 0, 0, bitmap.width, bitmap.height, 0, 0, aspect, 1);
    svg.setAttribute('viewBox', `${b.x} ${b.y} ${b.w} ${b.h}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.innerHTML = `<path d="${piece.d}"/>`;
  }

  // Where a piece's element goes: the model keeps the body's top-left; the element is its bounding
  // box, knobs included.
  function place(i) {
    const piece = puzzle.pieces[i];
    const pos = state.pieces[i];
    const s = lay.scale;
    const x = pos.x + (piece.bbox.x - piece.home.x) * s;
    const y = pos.y + (piece.bbox.y - piece.home.y) * s;
    const { wrap } = els[i];
    wrap.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    wrap.style.zIndex = String(pos.placed ? 1 : 10 + pos.z);
    wrap.classList.toggle('placed', pos.placed);
    wrap.classList.toggle('held', [...state.held.values()].some((h) => h.index === i));
  }

  function paintAll() {
    for (let i = 0; i < els.length; i++) place(i);
    restartBtn.hidden = !state.pieces.some((p) => p.placed);
    el.classList.toggle('done', isDone(state));
  }

  function build() {
    lay = layout(stageSize(), puzzle);
    state = createPuzzle(puzzle, lay, seedFor(), lastStart.get(`${photo.id}:${cols}x${rows}`) ?? null);
    lastStart.set(`${photo.id}:${cols}x${rows}`, state.start);
    for (let i = 0; i < puzzle.pieces.length; i++) {
      const wrap = document.createElement('div');
      wrap.className = 'piece';
      wrap.dataset.piece = puzzle.pieces[i].id;
      wrap.innerHTML = '<canvas></canvas><svg aria-hidden="true"></svg>';
      els.push({ wrap, canvas: wrap.querySelector('canvas'), svg: wrap.querySelector('svg') });
      stage.append(wrap);
    }
    drawBoard();
    for (let i = 0; i < els.length; i++) drawPiece(i);
    paintAll();
  }

  // ---------- input ----------
  const local = (e) => {
    const r = stage.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const heldIndex = (pointerId) => state?.held.get(pointerId)?.index ?? -1;

  let resetting = false;      // Start over is under way: no new drags until both fades are done
  stage.addEventListener('pointerdown', (e) => {
    if (!state || resetting || palm.isPalm(e.pointerId)) return;
    const i = pickAt(state, ...local(e), e.pointerId);
    if (i < 0) return;
    e.preventDefault();
    stage.setPointerCapture?.(e.pointerId);
    els[i].wrap.classList.remove('gliding');
    for (let j = 0; j < els.length; j++) place(j);   // it goes on top
  });
  stage.addEventListener('pointermove', (e) => {
    const i = heldIndex(e.pointerId);
    if (i < 0) return;
    e.preventDefault();
    moveTo(state, e.pointerId, ...local(e));
    place(i);
  });
  stage.addEventListener('pointerup', (e) => {
    if (heldIndex(e.pointerId) < 0) return;
    moveTo(state, e.pointerId, ...local(e));
    const r = drop(state, e.pointerId);
    if (!r) return;
    if (r.placed) {
      const { wrap } = els[r.index];
      wrap.classList.add('gliding');
      later(() => wrap.classList.remove('gliding'), GLIDE_MS + 50);
    }
    paintAll();   // the finishing fade, if this was the last piece, starts with the glide
  });
  // A cancelled touch (a system gesture), or capture lost without a lift: the piece stays where it is,
  // kept on the stage, and doesn't snap.
  const onCancel = (e) => {
    const i = heldIndex(e.pointerId);
    if (i < 0) return;
    cancel(state, e.pointerId);
    place(i);
  };
  stage.addEventListener('pointercancel', onCancel);
  stage.addEventListener('lostpointercapture', onCancel);
  // The Pencil landed: a touch dragging a piece was a resting hand. That piece goes back.
  const unPalm = palm.onPalms((ids) => {
    for (const pid of ids) {
      const i = heldIndex(pid);
      if (i < 0) continue;
      putBack(state, pid);
      place(i);
    }
  });

  // Start over: the stage fades out (150 ms), the pieces are rearranged with no transitions of their
  // own (a finished photo doesn't fade back), and it fades in (150 ms): 300 ms in all. One at a time.
  restartBtn.addEventListener('click', () => {
    if (!state || resetting) return;
    resetting = true;
    state.held.clear();
    stage.classList.add('clearing');
    later(() => {
      restart(state, seedFor());
      lastStart.set(`${photo.id}:${cols}x${rows}`, state.start);
      el.classList.add('resetting');
      for (const x of els) x.wrap.classList.remove('gliding');
      paintAll();
      void el.offsetWidth;             // apply the new state before transitions come back
      el.classList.remove('resetting');
      stage.classList.remove('clearing');
      later(() => { resetting = false; }, FADE_MS);
    }, FADE_MS);
  });

  // Rotation: holds end where they are, placed pieces stay placed, loose ones go to free slots.
  const onResize = () => {
    if (!state) return;
    const size = stageSize();
    if (!size.w || !size.h) return;
    lay = layout(size, puzzle);
    relayout(state, lay);
    for (const x of els) x.wrap.classList.remove('gliding');
    drawBoard();
    for (let i = 0; i < els.length; i++) drawPiece(i);
    paintAll();
  };
  window.addEventListener('resize', onResize);

  // ---------- the photo ----------
  photoImage(photo.id)
    .then((blob) => {
      if (!blob) throw new Error('gone');
      return createImageBitmap(blob);   // the stored JPEG has no EXIF, so there is nothing to orient
    })
    .then((bmp) => {
      if (!alive) { bmp.close?.(); return; }
      bitmap = bmp;
      build();
    })
    .catch(() => {
      // Unreadable now (storage cleared, or the connection lost twice): the photos, quietly.
      if (alive) location.replace('#/photos/0');
    });

  window.__puzzle = {
    ready: () => !!state,
    pieces: () => {
      if (!state) return [];
      const r = stage.getBoundingClientRect();
      return state.pieces.map((p, i) => {
        const h = homeOf(state, i);
        return {
          id: puzzle.pieces[i].id, placed: p.placed,
          x: r.left + p.x, y: r.top + p.y, w: h.w, h: h.h, home: { x: r.left + h.x, y: r.top + h.y },
        };
      });
    },
    board: () => {
      if (!lay) return null;
      const r = stage.getBoundingClientRect();
      return { ...lay.board, x: r.left + lay.board.x, y: r.top + lay.board.y };
    },
    grid: { cols, rows },
    done: () => !!state && isDone(state),
  };

  return () => {
    alive = false;
    for (const t of timers) clearTimeout(t);
    window.removeEventListener('resize', onResize);
    unPalm();
    for (const { canvas } of els) { canvas.width = 0; canvas.height = 0; }   // Safari's canvas memory cap
    boardCanvas.width = 0;
    boardCanvas.height = 0;
    bitmap?.close?.();
    window.__puzzle = null;
  };
}

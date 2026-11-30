import { icons } from '../icons.js';
import { click } from '../audio.js';
import { pageOf } from '../areas.js';
import { palm } from '../pen.js';
import { getSettings } from '../settings.js';
import { photoImage, photoList } from '../photos.js';
import { cut, grid } from '../jigsaw/cut.js';
import {
  cancel, chooseGrid, createPuzzle, drop, groupOf, homeOf, isDone, layout, moveTo, pickAt, putBack, relayout, restart, turnPiece,
} from '../jigsaw/board.js';

/**
 * A jigsaw of one photo (calm rules, CLAUDE.md):
 * - The pieces start around the board, never on it. A piece follows the finger from where it was
 *   grabbed. Dropped near its own place it glides in (200 ms) and stays; anywhere else it stays exactly
 *   where it was dropped. No bounce, no sound, no mark: there is no wrong place.
 * - When the last piece goes in, the outlines fade while it glides and the whole photo grows to fill
 *   the tray (all within 300 ms of the lift). Then the app waits.
 * - Start over appears once a piece is placed, so the screen never offers more than 12 things to
 *   touch besides Home and Back.
 * - A hand resting while the Pencil is used moves nothing; a drag the Pencil shows was a palm goes
 *   back to where it started.
 */
const GLIDE_MS = 200;
const TAP_MS = 500;
const FADE_MS = 150;          // Start over: out, then in (300 ms in all)
const FINISH_MARGIN = 12;     // the finished photo, grown: this far in from the tray's nearer edges
const visits = new Map();     // this session's visits per photo: Start over and returning reshuffle
const lastStart = new Map();  // each photo's last starting arrangement, so the next visit differs

export function renderPuzzle(root, { go, id }) {
  const list = photoList() || [];
  const at = list.findIndex((p) => p.id === id);
  if (at < 0) { location.replace(list.length ? '#/photos/0' : '#/'); return () => {}; }
  const photo = list[at];
  const settings = getSettings();
  // "To each other": no frame; pieces join their neighbours and then move together (board.js).
  const free = settings.join === 'free';
  const turn = settings.turn === 'on';
  const el = document.createElement('section');
  el.className = `screen puzzle${free ? ' free' : ''}`;
  el.innerHTML = `
    <div class="bar">
      <div class="bar-group">
        <button class="round" data-act="home" aria-label="Home">${icons.home}</button>
        <button class="round" data-act="back" aria-label="Back to the photos">${icons.back}</button>
      </div>
      <button class="round" data-act="restart" aria-label="Start over" hidden>${icons.restart}</button>
    </div>
    <div class="puzzle-stage">
      <div class="puzzle-layer">
        <div class="puzzle-board${settings.under === 'off' ? ' bare' : ''}${settings.lines === 'hide' ? ' no-lines' : ''}"><canvas></canvas><svg aria-hidden="true"></svg></div>
      </div>
    </div>`;
  const stage = el.querySelector('.puzzle-stage');
  // The board and the pieces, together: once the photo is whole this layer grows it to fill the tray.
  const layer = el.querySelector('.puzzle-layer');
  const boardEl = el.querySelector('.puzzle-board');
  const boardCanvas = boardEl.querySelector('canvas');
  const boardSvg = boardEl.querySelector('svg');
  const restartBtn = el.querySelector('[data-act="restart"]');
  el.querySelector('[data-act="home"]').addEventListener('click', () => go('#/'));
  el.querySelector('[data-act="back"]').addEventListener('click', () => go(`#/photos/${pageOf(list.length, at)}`));
  root.append(el);

  const stageSize = () => {
    const r = stage.getBoundingClientRect();
    return { w: r.width, h: r.height };
  };
  // The play area now, and after a rotation: the bar and margins stay, the window turns.
  function bothWays() {
    const now = stageSize(), dw = window.innerWidth - now.w, dh = window.innerHeight - now.h;
    return [now, { w: window.innerHeight - dw, h: window.innerWidth - dh }];
  }
  const aspect = photo.w / photo.h;
  const wanted = Number(settings.pieces) || 9;
  // Above 12, the grid is measured against this iPad's play area, both ways up (board.js).
  const { cols, rows } = wanted > 12 ? chooseGrid(wanted, aspect, bothWays(), { turn }) : grid(wanted, aspect);
  const style = settings.edges === 'wavy' ? 'wavy' : 'classic';
  const puzzle = cut({ cols, rows, aspect, seed: `${photo.id}:${cols}x${rows}`, style });
  const seedFor = () => {
    const visit = visits.get(photo.id) ?? 0;
    visits.set(photo.id, visit + 1);
    return `${photo.id}:${cols}x${rows}:${visit}`;
  };

  let alive = true;
  let bitmap = null;
  let state = null;
  let lay = null;
  const els = [];               // per piece: {wrap, canvas, svg, angle}
  const timers = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); };



  // ---------- drawing ----------
  // How much the finished photo grows: as large as the tray allows, keeping its shape.
  function finishScale() {
    const { w, h } = stageSize(), { board } = lay;
    return Math.min((w - 2 * FINISH_MARGIN) / board.w, (h - 2 * FINISH_MARGIN) / board.h);
  }
  // The layer's transform that takes the board, at `at` in the tray, to the middle of the tray, grown.
  function grown(at) {
    const { w, h } = stageSize(), k = finishScale();
    const x = (w - at.w * k) / 2 - at.x * k, y = (h - at.h * k) / 2 - at.y * k;
    return `translate(${x}px, ${y}px) scale(${k})`;
  }

  function drawBoard() {
    const { board } = lay;
    Object.assign(boardEl.style, { left: `${board.x}px`, top: `${board.y}px`, width: `${board.w}px`, height: `${board.h}px` });
    const dpr = window.devicePixelRatio || 1;
    // At the finished photo's size, so it is sharp once grown (during play it's shown smaller).
    const k = Math.max(1, finishScale());
    boardCanvas.width = Math.round(board.w * k * dpr);
    boardCanvas.height = Math.round(board.h * k * dpr);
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
    const cx = (piece.home.x + piece.home.w / 2 - b.x) * s;
    const cy = (piece.home.y + piece.home.h / 2 - b.y) * s;
    wrap.style.transformOrigin = `${cx}px ${cy}px`;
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
    wrap.style.transform = `translate3d(${x}px, ${y}px, 0) rotate(${els[i].angle}deg)`;
    wrap.style.zIndex = String(pos.placed ? 1 : 10 + pos.z);
    wrap.classList.toggle('placed', pos.placed);
    wrap.classList.toggle('waiting', !!pos.waiting);   // a big puzzle's pieces not yet out
    wrap.classList.toggle('held', [...state.held.values()].some((h) => groupOf(state, h.index).includes(i)));
  }

  const joined = () => state.pieces.some((p, i) => p.group !== i);   // free: some piece joined another

  function paintAll() {
    for (let i = 0; i < els.length; i++) place(i);
    const done = isDone(state);
    restartBtn.hidden = free ? !joined() : !state.pieces.some((p) => p.placed);
    let at = lay.board;
    if (free && done) {
      // The finished photo, whole, goes under the joined pieces (where the frame would be), so no seams show.
      const p = state.pieces[0], home = puzzle.pieces[0].home;
      at = { ...lay.board, x: p.x - home.x * lay.scale, y: p.y - home.y * lay.scale };
      Object.assign(boardEl.style, { left: `${at.x}px`, top: `${at.y}px` });
    }
    // Finished: the board and pieces grow together to fill the tray (300 ms, app.css); then the
    // pieces give way to the whole photo, drawn at that size.
    layer.style.transform = done ? grown(at) : '';
    el.classList.toggle('done', done);
  }
  const placeGroup = (i) => { for (const j of groupOf(state, i)) place(j); };

  function build() {
    lay = layout(stageSize(), puzzle, { turn });
    state = createPuzzle(puzzle, lay, seedFor(), lastStart.get(`${photo.id}:${cols}x${rows}`) ?? null, { free });
    lastStart.set(`${photo.id}:${cols}x${rows}`, state.start);
    for (let i = 0; i < puzzle.pieces.length; i++) {
      const wrap = document.createElement('div');
      wrap.className = 'piece';
      wrap.dataset.piece = puzzle.pieces[i].id;
      wrap.innerHTML = '<canvas></canvas><svg aria-hidden="true"></svg>';
      els.push({ wrap, angle: state.pieces[i].turn * 90, canvas: wrap.querySelector('canvas'), svg: wrap.querySelector('svg') });
      layer.append(wrap);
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
  // Where each finger came down, and whether it has really moved since: a tap without a drag never
  // places, joins or clicks (calm rule 3: sound after the child's own drop, never on a tap).
  const TAP_SLOP = 8;
  const touches = new Map();  // pointerId -> {x, y, moved, start}
  // Glides and turns end on a timer per piece (a newer glide replaces an older one's), and a pending click is
  // dropped by Start over or by the app going into the background.
  const motionTimers = new Map();
  const clickTimers = new Set();
  const settle = (j) => {
    clearTimeout(motionTimers.get(j));
    motionTimers.delete(j);
    els[j].wrap.classList.remove('gliding', 'turning');
  };
  const animate = (j, motion) => {
    clearTimeout(motionTimers.get(j));
    els[j].wrap.classList.add(motion);
    motionTimers.set(j, setTimeout(() => settle(j), GLIDE_MS + 50));
  };
  const dragTo = (i, pointerId, x, y) => {
    if (motionTimers.size) {
      for (const j of groupOf(state, i)) settle(j);
    }
    moveTo(state, pointerId, x, y);
  };
  const clickSoon = () => {
    const t = setTimeout(() => { clickTimers.delete(t); click(); }, GLIDE_MS);   // as it lands
    clickTimers.add(t);
  };
  const hush = () => { for (const t of clickTimers) clearTimeout(t); clickTimers.clear(); };
  const arrive = (j) => {
    const { wrap } = els[j];
    wrap.classList.remove('arriving');
    void wrap.offsetWidth;            // restart the fade if it was still running
    wrap.classList.add('arriving');
    later(() => wrap.classList.remove('arriving'), GLIDE_MS + 50);
  };
  const onHidden = () => { if (document.visibilityState === 'hidden') hush(); };
  document.addEventListener('visibilitychange', onHidden);

  stage.addEventListener('pointerdown', (e) => {
    if (!state || resetting || palm.isPalm(e.pointerId)) return;
    if (free && isDone(state)) return;            // finished: it stays as it is, like a filled frame
    const [x, y] = local(e);
    // CSS translations are measured before transform-origin is applied. The origin
    // is the body centre, so rotation never changes the translation of that centre.
    const drawn = new Map();
    for (const j of motionTimers.keys()) {
      const matrix = new DOMMatrixReadOnly(getComputedStyle(els[j].wrap).transform);
      const { home, bbox } = puzzle.pieces[j];
      drawn.set(j, {
        x: matrix.e + (home.x - bbox.x) * lay.scale,
        y: matrix.f + (home.y - bbox.y) * lay.scale,
        turn: Math.atan2(matrix.b, matrix.a) / (Math.PI / 2),
      });
    }
    const i = pickAt(state, x, y, e.pointerId, drawn);
    if (i < 0) return;
    e.preventDefault();
    stage.setPointerCapture?.(e.pointerId);
    touches.set(e.pointerId, { x, y, moved: false, start: e.timeStamp });
    // A group still turning or gliding stops where it's drawn, with the touched point under the finger:
    // otherwise it would slide away under a still finger and jump back on the first move.
    const moving = groupOf(state, i).filter((j) => motionTimers.has(j));
    if (moving.length) {
      for (const j of moving) settle(j);
      moveTo(state, e.pointerId, x, y);
    }
    for (let j = 0; j < els.length; j++) place(j);   // it goes on top (with its group)
  });
  stage.addEventListener('pointermove', (e) => {
    const i = heldIndex(e.pointerId);
    if (i < 0) return;
    e.preventDefault();
    const [x, y] = local(e), t = touches.get(e.pointerId);
    if (t && !t.moved) {
      const samples = e.getCoalescedEvents?.() ?? [];
      t.moved = Math.hypot(x - t.x, y - t.y) > TAP_SLOP || samples.some((sample) => {
        const [sx, sy] = local(sample);
        return Math.hypot(sx - t.x, sy - t.y) > TAP_SLOP;
      });
    }
    if (t && !t.moved) return;                    // a wobble isn't a drag: the piece doesn't budge
    dragTo(i, e.pointerId, x, y);
    placeGroup(i);
  });
  stage.addEventListener('pointerup', (e) => {
    const i = heldIndex(e.pointerId);
    if (i < 0) return;
    const [x, y] = local(e), t = touches.get(e.pointerId);
    touches.delete(e.pointerId);
    if (t && Math.hypot(x - t.x, y - t.y) > TAP_SLOP) t.moved = true;
    if (!t?.moved) {                               // a still press never fits or clicks
      cancel(state, e.pointerId);
      if (t && e.timeStamp - t.start < TAP_MS) {
        const result = turnPiece(state, i);
        if (result) {
          if (result.animate) {
            // Commit the settled pose on rapid re-taps before starting a fresh transition.
            void els[i].wrap.offsetWidth;
            animate(i, 'turning');
          }
          for (const j of groupOf(state, i)) {
            if (!result.animate) settle(j);
            els[j].angle += 90;
          }
          paintAll();                              // turning a whole photo upright finishes it
          return;
        }
      }
      placeGroup(i);
      return;
    }
    dragTo(i, e.pointerId, x, y);
    const r = drop(state, e.pointerId);
    if (!r) return;
    if (r.placed || r.joined) {
      // Into place, or onto its neighbours: it glides the last bit (200 ms), then one light click.
      for (const j of free ? r.moved : [r.index]) animate(j, 'gliding');
      if (settings.click !== 'off') clickSoon();
    }
    // A big puzzle: the next piece fades into a slot (200 ms), as part of this drop.
    for (const j of r.dealt) {
      els[j].angle = state.pieces[j].turn * 90;
      arrive(j);
    }
    paintAll();   // the finishing fade, if this was the last piece, starts with the glide
  });
  // A cancelled touch (a system gesture), or capture lost without a lift: the piece stays where it is,
  // kept on the stage, and doesn't snap.
  const onCancel = (e) => {
    touches.delete(e.pointerId);
    const i = heldIndex(e.pointerId);
    if (i < 0) return;
    cancel(state, e.pointerId);
    placeGroup(i);
  };
  stage.addEventListener('pointercancel', onCancel);
  stage.addEventListener('lostpointercapture', onCancel);
  // The Pencil landed: a touch dragging a piece was a resting hand. That piece goes back.
  const unPalm = palm.onPalms((ids) => {
    for (const pid of ids) {
      const i = heldIndex(pid);
      if (i < 0) continue;
      touches.delete(pid);
      putBack(state, pid);
      for (let j = 0; j < els.length; j++) place(j);   // its old layer too
    }
  });

  // Start over: the stage fades out (150 ms), the pieces are rearranged with no transitions of their
  // own (a finished photo doesn't fade back), and it fades in (150 ms): 300 ms in all. One at a time.
  restartBtn.addEventListener('click', () => {
    if (!state || resetting) return;
    resetting = true;
    state.held.clear();
    touches.clear();
    hush();                                      // a landing that hasn't clicked yet won't, now
    stage.classList.add('clearing');
    later(() => {
      restart(state, seedFor());
      lastStart.set(`${photo.id}:${cols}x${rows}`, state.start);
      el.classList.add('resetting');
      for (let j = 0; j < els.length; j++) {
        settle(j);
        els[j].angle = state.pieces[j].turn * 90;
      }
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
    lay = layout(size, puzzle, { turn });
    relayout(state, lay);
    touches.clear();
    for (let j = 0; j < els.length; j++) {
      settle(j);
      els[j].wrap.classList.remove('arriving');
    }
    drawBoard();
    for (let i = 0; i < els.length; i++) drawPiece(i);
    layer.style.transition = 'none';   // a finished photo refits at once, like everything else here
    paintAll();
    void layer.offsetWidth;
    layer.style.transition = '';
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
          id: puzzle.pieces[i].id, turn: p.turn, angle: els[i].angle, placed: p.placed, group: p.group, waiting: !!p.waiting,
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
    slots: () => lay?.slots.length ?? 0,
    style,
    free,
    done: () => !!state && isDone(state),
  };

  return () => {
    alive = false;
    for (const t of timers) clearTimeout(t);
    for (const t of motionTimers.values()) clearTimeout(t);
    hush();
    document.removeEventListener('visibilitychange', onHidden);
    window.removeEventListener('resize', onResize);
    unPalm();
    for (const { canvas } of els) { canvas.width = 0; canvas.height = 0; }   // Safari's canvas memory cap
    boardCanvas.width = 0;
    boardCanvas.height = 0;
    bitmap?.close?.();
    window.__puzzle = null;
  };
}

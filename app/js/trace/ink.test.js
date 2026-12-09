// Tracing ink and Pencil pressure (ink.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  counts, EVEN_WIDTH, FULL_AT, gateWidth, inkWidth, LIGHT_MAX, lastPencil, lineMode, notePencilTrace, pressSummary,
  STOP_BELOW,
} from './ink.js';

test('Even, fingers and a mouse draw the same line at any pressure', () => {
  for (const p of [0, 0.1, 0.5, 1]) {
    assert.equal(inkWidth('pen', p, 'even'), EVEN_WIDTH);
    assert.equal(inkWidth('touch', p, 'firm'), EVEN_WIDTH);
    assert.equal(inkWidth('mouse', p, 'gentle'), EVEN_WIDTH);
  }
  assert.equal(inkWidth('pen', 0.3, undefined), EVEN_WIDTH);    // an unknown setting is Even
  assert.equal(inkWidth('pen', 0.3, 'loud'), EVEN_WIDTH);
});

test('a firmer Pencil press draws a bolder line, up to the full line', () => {
  for (const press of ['gentle', 'firm']) {
    const full = FULL_AT[press];
    const widths = [0.02, 0.1, full / 2, full].map((p) => inkWidth('pen', p, press));
    for (let i = 1; i < widths.length; i++) assert.ok(widths[i] > widths[i - 1], `${press}: ${widths}`);
    assert.equal(inkWidth('pen', full, press), inkWidth('pen', 1, press));   // full from fullAt on
    assert.ok(inkWidth('pen', full, press) > EVEN_WIDTH, 'a full line is bolder than the even one');
  }
  assert.ok(inkWidth('pen', 0.25, 'firm') < inkWidth('pen', 0.25, 'gentle'), 'Firm needs more press');
});

test('no pressure reading keeps the line it had, or the even line', () => {
  for (const p of [0, -1, NaN, undefined, null]) {
    assert.equal(inkWidth('pen', p, 'firm'), EVEN_WIDTH, `${p}`);
    assert.equal(inkWidth('pen', p, 'gentle', 5.5), 5.5, `${p}`);
  }
  // A real light touch is thin but visible.
  const light = inkWidth('pen', 0.01, 'firm');
  assert.ok(light >= 3 && light < 4, `${light}`);
});

test('the readout: typical (median) and firmest press, zeros skipped', () => {
  assert.deepEqual(pressSummary([0.3, 0.1, 0.2]), { typical: 0.2, firmest: 0.3 });
  assert.deepEqual(pressSummary([0, 0.1, 0.4, 0.2, 0.3]), { typical: 0.25, firmest: 0.4 });
  assert.deepEqual(pressSummary([]), { none: true });
  assert.deepEqual(pressSummary([0, 0, NaN]), { none: true });
  // The same reading throughout: probably a Pencil that doesn't measure pressure.
  assert.deepEqual(pressSummary([0.5, 0.5, 0.5, 0.5, 0.5]), { typical: 0.5, firmest: 0.5, steady: true });
  assert.deepEqual(pressSummary([0.5, 0.5, 0.5]), { typical: 0.5, firmest: 0.5 });   // too few to tell
});

test('the last Pencil trace is the one shown, readings or not', () => {
  assert.equal(lastPencil(), null);
  notePencilTrace([0.2, 0.4]);
  assert.ok(Math.abs(lastPencil().typical - 0.3) < 1e-9);
  assert.equal(lastPencil().firmest, 0.4);
  notePencilTrace([0, 0]);                    // no reading: said, not hidden behind an older trace
  assert.deepEqual(lastPencil(), { none: true });
  notePencilTrace([0.6]);
  assert.deepEqual(lastPencil(), { typical: 0.6, firmest: 0.6 });
});

test('the gate off, fingers and a mouse: every sample counts', () => {
  for (const p of [0, 0.01, 0.5]) {
    assert.ok(counts('pen', p, 'firm', 'any', false));
    assert.ok(counts('touch', p, 'firm', 'bold', false));
    assert.ok(counts('mouse', p, 'gentle', 'bold', false));
  }
});

test('Bold line only: a Pencil sample counts from the bold line, and stops a little below it', () => {
  for (const press of ['gentle', 'firm']) {
    const full = FULL_AT[press];
    assert.ok(!counts('pen', full * 0.99, press, 'bold', false));
    assert.ok(counts('pen', full, press, 'bold', false));
    assert.ok(counts('pen', full * 0.85, press, 'bold', true));                 // hovering: still counting
    assert.ok(!counts('pen', full * STOP_BELOW * 0.99, press, 'bold', true));   // clearly lighter: stops
    for (const was of [true, false]) assert.equal(counts('pen', 0, press, 'bold', was), was);   // no reading
  }
  assert.ok(!counts('pen', 0.3, 'firm', 'bold', false) && counts('pen', 0.3, 'gentle', 'bold', false));
});

test('with the gate on, Even follows Gentle so the bold line shows when it counts', () => {
  assert.equal(lineMode('even', 'bold'), 'gentle');
  assert.equal(lineMode('even', 'any'), 'even');
  assert.equal(lineMode('firm', 'bold'), 'firm');
  assert.ok(!counts('pen', 0.2, 'even', 'bold', false) && counts('pen', 0.25, 'even', 'bold', false));
});

test('with Bold line only the line is bold exactly while it counts, and clearly thinner before', () => {
  for (const press of ['gentle', 'firm']) {
    const full = FULL_AT[press];
    assert.equal(gateWidth('pen', full * 0.99, press, false), 3 + (LIGHT_MAX - 3) * 0.99);
    assert.equal(gateWidth('pen', full, press, true), 16);
    assert.equal(gateWidth('pen', full * 0.85, press, true), 16);       // still counting: still bold
    assert.equal(gateWidth('pen', 0, press, false, 6), 6);              // no reading keeps the width
    assert.equal(gateWidth('pen', 0, press, false, 16), LIGHT_MAX);     // ...but a line that stopped counting isn't bold
  }
  assert.equal(gateWidth('pen', 0.2, 'even', false), 3 + (LIGHT_MAX - 3) * 0.8);   // Even follows Gentle
  assert.equal(gateWidth('touch', 0.9, 'firm', true), EVEN_WIDTH);
});

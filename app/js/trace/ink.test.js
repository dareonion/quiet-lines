// Tracing ink and Pencil pressure (ink.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EVEN_WIDTH, FULL_AT, inkWidth, lastPencil, notePencilTrace, pressSummary } from './ink.js';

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

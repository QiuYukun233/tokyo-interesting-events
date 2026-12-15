import test from 'node:test';
import assert from 'node:assert/strict';
import { validateVisit, hasEnded } from './visit.mjs';

test('a valid answer is normalized', () => {
  assert.deepEqual(validateVisit({ candidateId: 'a', outcome: 'loved', note: '  比想的好\n很多 ' }),
    { candidateId: 'a', outcome: 'loved', missedWhy: null, note: '比想的好 很多' });
});

test('missedWhy is kept only for a missed visit', () => {
  assert.equal(validateVisit({ candidateId: 'a', outcome: 'missed', missedWhy: 'company' }).missedWhy, 'company');
  assert.equal(validateVisit({ candidateId: 'a', outcome: 'missed' }).missedWhy, null);
  assert.equal(validateVisit({ candidateId: 'a', outcome: 'fine', missedWhy: 'company' }).missedWhy, null);
});

test('bad input is rejected', () => {
  assert.throws(() => validateVisit({ outcome: 'loved' }), /candidateId/);
  assert.throws(() => validateVisit({ candidateId: 'a', outcome: 'great' }), /outcome/);
  assert.throws(() => validateVisit({ candidateId: 'a', outcome: 'missed', missedWhy: 'rain' }), /missedWhy/);
  assert.throws(() => validateVisit({ candidateId: 'a', outcome: 'fine', note: 'x'.repeat(81) }), /note/);
});

test('hasEnded: over only after the last day has passed; never for ongoing places', () => {
  const now = '2026-12-16T12:00:00+09:00';
  assert.equal(hasEnded({ startDate: '2026-12-15' }, now), true);
  assert.equal(hasEnded({ startDate: '2026-12-16' }, now), false, 'still running today');
  assert.equal(hasEnded({ startDate: '2026-12-01', endDate: '2026-12-20' }, now), false);
  assert.equal(hasEnded({ startDate: '2026-08-01', ongoing: true }, now), false);
});

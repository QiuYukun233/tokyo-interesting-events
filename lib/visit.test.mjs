import test from 'node:test';
import assert from 'node:assert/strict';
import { validateVisit, hasEnded, editionYearOf, isStaleRoster, isOver } from './visit.mjs';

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

test('show stalls are never offered, but a want for one stays a standing want', () => {
  const stall = { startDate: '2026-08-28', ongoing: true, source: '東京ミネラルショー' };
  assert.equal(isStaleRoster(stall, '2026-12-22T12:00:00+09:00'), true);
  assert.equal(isOver(stall, '2026-12-22T12:00:00+09:00'), true);
  assert.equal(hasEnded(stall, '2026-12-22T12:00:00+09:00'), false);
});

test('a place from a past edition roster is no longer offered once that year has passed', () => {
  assert.equal(editionYearOf('おうめオープンファクトリー2025'), 2025);
  assert.equal(editionYearOf('東京の伝統工芸品'), null);
  const factory = { startDate: '2026-08-29', ongoing: true, source: 'おおたオープンファクトリー2025' };
  assert.equal(isStaleRoster(factory, '2026-12-21T12:00:00+09:00'), true);
  assert.equal(isOver(factory, '2026-12-21T12:00:00+09:00'), true);
  assert.equal(hasEnded(factory, '2026-12-21T12:00:00+09:00'), false, 'a want for it is not turned into a did-you-go question');
  const thisYear = { startDate: '2026-08-28', ongoing: true, source: 'モノマチ2026' };
  assert.equal(isOver(thisYear, '2026-12-31T23:30:00+09:00'), false, 'still this year in Tokyo');
  assert.equal(isOver(thisYear, '2027-01-01T00:30:00+09:00'), true);
  assert.equal(isStaleRoster({ startDate: '2026-12-25', source: 'なにかフェス2025' }, '2026-12-21T12:00:00+09:00'), false, 'dated events follow their own dates');
  assert.equal(isOver({ startDate: '2026-08-28', ongoing: true, source: '東京の伝統工芸品' }, '2027-06-01T00:00:00+09:00'), false);
  assert.equal(isOver({ startDate: '2026-12-15' }, '2026-12-21T12:00:00+09:00'), true);
});

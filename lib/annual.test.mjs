import test from 'node:test';
import assert from 'node:assert/strict';
import { occurrencesOf, nextOccurrence, matchAnnual, calendarMonths, annualCandidate, planAnnual, tokyoDate } from './annual.mjs';

const boroichi = {
  id: 'boroichi', name: '世田谷ボロ市', match: ['ボロ市'], url: 'https://example.test/boro', venue: '世田谷',
  months: [12, 1], rule: [{ month: 12, days: [15, 16] }, { month: 1, days: [15, 16] }], note: '约 700 个摊',
};
const fair = {
  id: 'bird', name: '鳥フェス', match: ['鳥フェス'], url: 'https://example.test/bird', months: [5],
  dates: [{ start: '2027-05-22', end: '2027-05-23', source: 'https://example.test/bird/2027' }],
};
const unknown = { id: 'hanabi', name: '花火', match: ['花火大会'], url: 'https://example.test/h', months: [7] };
const annual = { entries: [boroichi, fair, unknown] };
const NOW = '2026-12-16T09:00:00+09:00';

test('the Tokyo date rolls over at midnight JST, not UTC', () => {
  assert.equal(tokyoDate('2026-12-15T15:30:00Z'), '2026-12-16');
});

test('a rule yields one occurrence per listed month, every year in range', () => {
  assert.deepEqual(occurrencesOf(boroichi, { from: '2026-12-16', to: '2027-12-31' }).map((o) => [o.start, o.end, o.byRule]), [
    ['2026-12-15', '2026-12-16', true], ['2027-01-15', '2027-01-16', true], ['2027-12-15', '2027-12-16', true],
  ]);
});

test('an announced date replaces the rule for that month and no other', () => {
  const moved = { ...boroichi, dates: [{ start: '2027-01-16', end: '2027-01-17', source: 'https://example.test/n' }] };
  assert.deepEqual(occurrencesOf(moved, { from: '2027-01-01', to: '2027-12-31' }).map((o) => [o.start, o.byRule]),
    [['2027-01-16', false], ['2027-12-15', true]]);
});

test('nextOccurrence is the one under way or still to come, and null when nothing is dated', () => {
  assert.equal(nextOccurrence(boroichi, NOW).start, '2026-12-15', 'today is its second day');
  assert.equal(nextOccurrence(boroichi, '2026-12-17T09:00:00+09:00').start, '2027-01-15');
  assert.equal(nextOccurrence(fair, NOW).start, '2027-05-22');
  assert.equal(nextOccurrence(unknown, NOW), null);
});

test('matchAnnual ignores width and spacing, and needs a match term', () => {
  assert.equal(matchAnnual('第４４９回 世田谷 ボロ市 開催', annual).id, 'boroichi');
  assert.equal(matchAnnual('世田谷の古着市', annual), null);
  assert.equal(matchAnnual('', annual), null);
});

test('the calendar puts dated occurrences in their month and undated entries in their usual one', () => {
  const months = calendarMonths(annual, { now: NOW, months: 8 });
  const shape = Object.fromEntries(months.map((m) => [m.month, [m.dated.map((d) => d.entry.id), m.undated.map((u) => u.entry.id)]]));
  assert.deepEqual(shape['2026-12'], [['boroichi'], []]);
  assert.deepEqual(shape['2027-01'], [['boroichi'], []]);
  assert.deepEqual(shape['2027-05'], [['bird'], []]);
  assert.deepEqual(shape['2027-07'], [[], ['hanabi']]);
  assert.deepEqual(shape['2027-02'], [[], []]);
});

test('an occurrence becomes a pool candidate linking back to the organiser', () => {
  assert.deepEqual(annualCandidate(boroichi, { start: '2027-01-15', end: '2027-01-16' }), {
    id: 'annual-boroichi-2027-01-15', title: '世田谷ボロ市', place: '世田谷', startDate: '2027-01-15', endDate: '2027-01-16',
    sourceUrl: 'https://example.test/boro', source: '年中行事', sourceFamily: 'annual', description: '约 700 个摊',
    attribution: '手写年度日历；日期以主办方页面为准',
  });
  assert.equal(annualCandidate(fair, { start: '2027-05-22', end: '2027-05-22' }).endDate, null);
});

test('planAnnual writes what is due and unreported, and never an undated entry', () => {
  const plan = planAnnual(annual, [], { now: NOW, leadDays: 45 });
  assert.deepEqual(plan.write.map((c) => c.id), ['annual-boroichi-2026-12-15', 'annual-boroichi-2027-01-15']);
  assert.deepEqual(plan.undated, []);
  const june = planAnnual(annual, [], { now: '2027-06-10T09:00:00+09:00' });
  assert.deepEqual(june.write, []);
  assert.deepEqual(june.undated.map((e) => e.id), ['hanabi']);
});

test('planAnnual leaves alone what another source already reports, but not its own or ended rows', () => {
  const pool = [
    { title: '世田谷ボロ市 2027', source: 'city', startDate: '2027-01-15' },
    { title: '世田谷ボロ市', source: '年中行事', startDate: '2026-12-15' },
  ];
  const plan = planAnnual(annual, pool, { now: NOW });
  assert.deepEqual(plan.write, []);
  assert.equal(plan.covered.length, 2);
  const stale = planAnnual(annual, [{ title: 'ボロ市', source: 'city', startDate: '2026-01-15' }], { now: NOW });
  assert.equal(stale.write.length, 2, 'last year\'s row does not cover this year');
});

test('an entry without a link is never written: every card must lead back to the organiser', () => {
  const { url, ...noUrl } = boroichi;
  assert.ok(url);
  assert.deepEqual(planAnnual({ entries: [noUrl] }, [], { now: NOW }).write, []);
});

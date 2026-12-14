import assert from 'node:assert/strict';
import test from 'node:test';
import { createEventCandidate, dateFrom, groupById, mergeAndSelectEvents, mergeSameId, vibeFor } from './event-utils.mjs';

test('dateFrom converts Japanese dates to ISO dates', () => {
  assert.equal(dateFrom('2026年 8月3日（日）'), '2026-08-03');
  assert.equal(dateFrom('開催日未定'), null);
});

test('createEventCandidate normalizes source records', () => {
  const event = createEventCandidate({ sourceName: 'Fixture', sourceUrl: 'https://example.test/event', title: 'ロボット展示', startDate: '2026-09-01', text: '展示', visualIndex: 1 });
  assert.equal(event.titleZh, 'ロボット展示');
  assert.equal(event.vibe, '艺术现场');
  assert.equal(event.color, '#ef5b3f');
  assert.equal(event.source, 'Fixture');
});

test('mergeAndSelectEvents keeps existing event details on duplicate', () => {
  const now = new Date('2026-08-27T00:00:00+09:00');
  const base = { title: '同一活动', sourceUrl: 'https://example.test/a', startDate: '2026-08-28' };
  assert.deepEqual(mergeAndSelectEvents({ manual: [{ ...base, price: '手动' }], fetched: [{ ...base, price: '抓取' }], existing: [{ ...base, price: '保留' }], now }), [{ ...base, price: '保留' }]);
});

test('vibeFor keeps editorial labels', () => {
  assert.equal(vibeFor('現代美術展'), '艺术现场');
  assert.equal(vibeFor('インディーズライブ'), '小众音乐');
});

const dated = (overrides) => ({ id: 'same', title: '劇場ツアー', startDate: '2026-12-20', time: '2026/12/20', sourceUrl: 'https://example.test/tour', ...overrides });

test('groupById keeps first-appearance order and gathers rows that share an id', () => {
  const groups = groupById([dated({ id: 'a' }), dated({ id: 'b' }), dated({ id: 'a', startDate: '2026-12-26' })]);
  assert.deepEqual(groups.map((group) => group.map((event) => event.id)), [['a', 'a'], ['b']]);
});

test('mergeSameId folds dated sessions of one page into one candidate spanning them', () => {
  const merged = mergeSameId([dated({ startDate: '2026-12-26', time: '2026/12/26' }), dated()]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].startDate, '2026-12-20');
  assert.equal(merged[0].endDate, '2026-12-26');
  assert.equal(merged[0].time, '2026/12/26、2026/12/20');
});

test('mergeSameId keeps the earliest row as the base and the latest end of any row', () => {
  const [merged] = mergeSameId([
    dated({ title: '本公演', startDate: '2027-01-28', endDate: '2027-04-05', time: '限时60分' }),
    dated({ title: '【舞台挨拶付き】本公演', startDate: '2027-01-30', time: '限时60分' }),
  ]);
  assert.equal(merged.title, '本公演');
  assert.equal(merged.endDate, '2027-04-05');
  assert.equal(merged.time, '限时60分');
});

test('mergeSameId carries ongoing over and leaves lone rows untouched', () => {
  const lone = dated({ id: 'lone' });
  const merged = mergeSameId([dated({ ongoing: true }), dated({ startDate: '2027-01-05' }), lone]);
  assert.equal(merged[0].ongoing, true);
  assert.equal(merged[1], lone);
});

test('mergeSameId reports no end date when every row is the same single day', () => {
  const [merged] = mergeSameId([dated(), dated()]);
  assert.ok(!('endDate' in merged));
});

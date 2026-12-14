import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateCoLocated, isoDate, mapBigSightRow, normalizeAudience } from './tokyo-big-sight.mjs';

const source = { name: 'Tokyo Big Sight' };

/** A real row from the open data file, trimmed to the columns the mapper reads. */
const row = {
  '展示会名': 'Maker Faire Tokyo 2026',
  '会期(開始)': '2026/9/26',
  '会期(終了)': '2026/9/27',
  '利用施設': '西3・4ホール',
  '開催時間': '12:00-19:00 ',
  '来場対象者': '一般',
  '入場料について': 'ウェブをご参照ください',
  '内容': 'つくる楽しさを共有するDIYの祭典',
  'URL': 'https://makezine.jp/event/mft2026/',
};

test('reads Tokyo open data date formats', () => {
  assert.equal(isoDate('2026/9/2'), '2026-09-02');
  assert.equal(isoDate('2026-09-02'), '2026-09-02');
  assert.equal(isoDate('2026年9月2日'), '2026-09-02');
  assert.equal(isoDate(''), null);
  assert.equal(isoDate('未定'), null);
});

test('audience separators collapse to one vocabulary', () => {
  // The file uses both 商談/一般 and 商談・一般; publication must not depend on which.
  assert.equal(normalizeAudience('商談/一般'), '商談・一般');
  assert.equal(normalizeAudience('商談・一般'), '商談・一般');
  assert.equal(normalizeAudience('一般'), '一般');
  assert.equal(normalizeAudience('商談'), '商談');
  assert.equal(normalizeAudience(''), '不明');
});

test('maps a public event with the organiser link and venue hall', () => {
  const event = mapBigSightRow(row, source);
  assert.equal(event.title, 'Maker Faire Tokyo 2026');
  assert.equal(event.startDate, '2026-09-26');
  assert.equal(event.endDate, '2026-09-27');
  assert.equal(event.place, '东京Big Sight · 西3・4ホール');
  assert.equal(event.time, '12:00-19:00');
  assert.equal(event.audience, '一般');
  assert.equal(event.sourceUrl, 'https://makezine.jp/event/mft2026/');
  assert.equal(event.description, 'つくる楽しさを共有するDIYの祭典');
});

test('a trade-only row still maps, carrying the audience that will hold it back', () => {
  // Filtering happens downstream; the adapter's job is to report the fact.
  const event = mapBigSightRow({ ...row, '展示会名': 'ジャパンジュエリーフェア2026', '来場対象者': '商談' }, source);
  assert.equal(event.audience, '商談');
});

test('rows without a title or a start date are dropped', () => {
  assert.equal(mapBigSightRow({ ...row, '展示会名': '' }, source), null);
  assert.equal(mapBigSightRow({ ...row, '会期(開始)': '未定' }, source), null);
});

test('a missing organiser URL falls back to the venue calendar', () => {
  assert.equal(mapBigSightRow({ ...row, URL: '' }, source).sourceUrl, 'https://www.bigsight.jp/visitor/event/');
});

test('an event with no end date omits the field rather than emitting undefined', () => {
  const event = mapBigSightRow({ ...row, '会期(終了)': '' }, source);
  assert.ok(!('endDate' in event));
});

test('ids are stable across runs and distinct between events', () => {
  const first = mapBigSightRow(row, source);
  assert.equal(first.id, mapBigSightRow(row, source).id);
  assert.notEqual(first.id, mapBigSightRow({ ...row, '展示会名': '別の展示会', URL: 'https://other.example/' }, source).id);
});

const giftShow = (overrides) => mapBigSightRow({ ...row, '展示会名': '東京ギフト・ショー春2027', '会期(開始)': '2027/2/24', '会期(終了)': '2027/2/26', '来場対象者': '商談', 'URL': 'https://www.giftshow.example/tigs/', ...overrides }, source);

test('rows without an organiser URL get ids of their own instead of sharing the venue calendar', () => {
  const first = mapBigSightRow({ ...row, 'URL': '' }, source);
  const second = mapBigSightRow({ ...row, '展示会名': '別の展示会', 'URL': '' }, source);
  assert.equal(first.sourceUrl, second.sourceUrl);
  assert.notEqual(first.id, second.id);
  assert.equal(first.id, mapBigSightRow({ ...row, 'URL': '' }, source).id);
});

test('co-located shows sharing the organiser site fold into the first row, naming the rest', () => {
  const events = aggregateCoLocated([
    giftShow(),
    giftShow({ '展示会名': '東京ギフト・ショー春2027 ベビー＆キッズ', '会期(終了)': '2027/2/27', '来場対象者': '商談・一般' }),
    giftShow({ '展示会名': '東京ギフト・ショー春2027 生活雑貨' }),
    mapBigSightRow(row, source),
  ]);
  assert.equal(events.length, 2);
  const [show, other] = events;
  assert.equal(show.title, '東京ギフト・ショー春2027');
  assert.equal(show.endDate, '2027-02-27');
  assert.equal(show.audience, '商談・一般');
  assert.match(show.description, /併催：東京ギフト・ショー春2027 ベビー＆キッズ、東京ギフト・ショー春2027 生活雑貨$/);
  assert.equal(other.title, 'Maker Faire Tokyo 2026');
});

test('a long list of co-located shows is cut off with a count', () => {
  const rows = Array.from({ length: 8 }, (_, index) => giftShow(index ? { '展示会名': `分展${index}` } : {}));
  const [show] = aggregateCoLocated(rows);
  assert.match(show.description, /分展5 ほか2件$/);
});

test('the same show listed twice is not described as co-located with itself', () => {
  const [show] = aggregateCoLocated([giftShow(), giftShow()]);
  assert.ok(!/併催/.test(show.description));
});

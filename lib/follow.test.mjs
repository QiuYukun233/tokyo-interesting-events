import assert from 'node:assert/strict';
import test from 'node:test';
import { followEntry, followId, mergeFollows, upcomingFor, validateFollow } from './follow.mjs';
import { matchWatchlist } from './watchlist.mjs';

test('a follow is cleaned and keyed by its normalised name', () => {
  const follow = validateFollow({ name: '  劇団　ＡＢＣ ', kind: 'troupe' });
  assert.deepEqual(follow, { id: '劇団abc', name: '劇団 ＡＢＣ', kind: 'troupe', candidateId: null });
  assert.equal(followId('劇団 abc'), follow.id);
});

test('kind defaults to organizer', () => {
  assert.equal(validateFollow({ name: 'デザインフェスタ' }).kind, 'organizer');
});

test('names that would match half the pool are refused', () => {
  assert.throws(() => validateFollow({ name: '実行委員会' }), /generic/);
  assert.throws(() => validateFollow({ name: ' 東京 ' }), /generic/);
  assert.throws(() => validateFollow({ name: 'あ' }), /short/);
  assert.throws(() => validateFollow({ name: 'x'.repeat(41) }), /long/);
  assert.throws(() => validateFollow({ name: '劇団X', kind: 'friend' }), /kind/);
  assert.throws(() => validateFollow({}), /required/);
});

test('a longer name containing a generic word is fine', () => {
  assert.equal(validateFollow({ name: '博物ふぇす実行委員会' }).name, '博物ふぇす実行委員会');
});

test('follows join the watchlist and match like any entry', () => {
  const watchlist = { entries: [{ id: 'uketsu', kind: 'creator', names: { ja: '雨穴' } }] };
  const merged = mergeFollows(watchlist, [{ id: '劇団x', name: '劇団X', kind: 'troupe' }]);
  assert.equal(merged.entries.length, 2);
  assert.equal(matchWatchlist('劇団x 第12回公演', merged).entry.followed, true);
  assert.equal(watchlist.entries.length, 1, 'the repo list is not mutated');
});

test('a follow the repo list already covers is not added twice', () => {
  const watchlist = { entries: [{ id: 'uketsu', kind: 'creator', names: { ja: '雨穴' } }] };
  assert.equal(mergeFollows(watchlist, [{ id: '雨穴', name: '雨穴', kind: 'creator' }]).entries.length, 1);
});

test('no follows and no watchlist still yield a watchlist', () => {
  assert.deepEqual(mergeFollows(undefined, []), { entries: [] });
  assert.equal(mergeFollows(undefined, [{ id: 'ab', name: 'AB', kind: 'circle' }]).entries.length, 1);
});

test('upcoming lists what is not over, title hits first, soonest first', () => {
  const follows = [{ id: '劇団x', name: '劇団X', kind: 'troupe' }, { id: 'nobody', name: 'nobody', kind: 'circle' }];
  const candidates = [
    { id: 'old', title: '劇団X 旧作', startDate: '2026-11-01', endDate: '2026-11-03' },
    { id: 'mention', title: '合同公演', description: '出演：劇団X ほか', startDate: '2026-12-20' },
    { id: 'late', title: '劇団X 春公演', startDate: '2027-03-01' },
    { id: 'soon', title: '劇団X 冬公演', startDate: '2026-12-10', endDate: '2026-12-25' },
    { id: 'other', title: '別の劇団', startDate: '2026-12-20' },
  ];
  const [x, nobody] = upcomingFor(follows, candidates, { now: '2026-12-16T03:00:00Z' });
  assert.deepEqual(x.upcoming.map((c) => c.id), ['soon', 'late', 'mention']);
  assert.equal(x.total, 3);
  assert.equal(x.upcoming[2].inTitle, false);
  assert.deepEqual(nobody.upcoming, []);
});

test('upcoming is capped but the total is not', () => {
  const candidates = Array.from({ length: 8 }, (_, i) => ({ id: `c${i}`, title: `劇団X ${i}`, startDate: `2027-01-0${i + 1}` }));
  const [x] = upcomingFor([{ id: '劇団x', name: '劇団X', kind: 'troupe' }], candidates, { now: '2026-12-16T03:00:00Z', limit: 3 });
  assert.equal(x.upcoming.length, 3);
  assert.equal(x.total, 8);
});

test('followEntry carries the name as the Japanese name', () => {
  assert.deepEqual(followEntry({ id: 'ab', name: 'AB', kind: 'circle' }), { id: 'follow-ab', kind: 'circle', names: { ja: 'AB' }, followed: true });
});

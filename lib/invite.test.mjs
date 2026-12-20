import test from 'node:test';
import assert from 'node:assert/strict';
import { newInviteCode, snapshotOf, validateReply, matchOf, MAX_NAME_LENGTH, MAX_REASON_LENGTH, tastesOf } from './invite.mjs';

test('invite codes are URL-safe and do not repeat', () => {
  const codes = new Set(Array.from({ length: 100 }, newInviteCode));
  assert.equal(codes.size, 100);
  for (const code of codes) assert.match(code, /^[A-Za-z0-9_-]{22}$/);
});

test('snapshot keeps display fields only and fills missing ones with null', () => {
  const snap = snapshotOf({ id: 'a', title: 'T', startDate: '2026-10-20', score: 3, source: 'x', tags: ['深夜'] });
  assert.deepEqual(snap, {
    id: 'a', title: 'T', titleZh: null, place: null, time: null, price: null,
    startDate: '2026-10-20', endDate: null, sourceUrl: null, tags: ['深夜'], blurb: null,
    source: 'x', sourceFamily: null,
  });
  // The one-line description is frozen in too, so the link still explains itself later.
  assert.equal(snapshotOf({ id: 'a', title: 'T', startDate: '2026-10-20', summary: '深夜的旧书市集' }).blurb, '深夜的旧书市集');
});

test('validateReply trims the name and rejects bad input', () => {
  const ok = { responderId: 'abcdefgh12', name: '  小王 ', vote: 'want' };
  assert.deepEqual(validateReply(ok), { responderId: 'abcdefgh12', name: '小王', vote: 'want' });
  assert.throws(() => validateReply({ ...ok, responderId: 'short' }), /responderId/);
  assert.throws(() => validateReply({ ...ok, responderId: 'has space here' }), /responderId/);
  assert.throws(() => validateReply({ ...ok, name: '   ' }), /name is required/);
  assert.throws(() => validateReply({ ...ok, name: '字'.repeat(MAX_NAME_LENGTH + 1) }), /at most/);
  assert.throws(() => validateReply({ ...ok, vote: 'maybe' }), /vote must be/);
  assert.throws(() => validateReply(), /responderId/);
});

test('name length counts characters, not UTF-16 units', () => {
  assert.doesNotThrow(() => validateReply({ responderId: 'abcdefgh12', name: '🎌'.repeat(MAX_NAME_LENGTH), vote: 'ok' }));
});

test('matchOf follows the §7.3 grades and any no vetoes', () => {
  assert.equal(matchOf('want', 'want'), 'both_want');
  assert.equal(matchOf('want', 'ok'), 'can_go');
  assert.equal(matchOf('ok', 'want'), 'can_go');
  assert.equal(matchOf('ok', 'ok'), 'both_ok');
  assert.equal(matchOf('want', 'no'), 'no_match');
  assert.equal(matchOf('no', 'want'), 'no_match');
  assert.equal(matchOf(undefined, 'want'), null);
  assert.equal(matchOf('want', null), null);
});

test('validateReply takes an optional reason: absent leaves it alone, empty clears it', () => {
  const ok = { responderId: 'abcdefgh12', name: '小王', vote: 'want' };
  assert.equal('reason' in validateReply(ok), false);
  assert.equal(validateReply({ ...ok, reason: '  喜欢\n爬虫 ' }).reason, '喜欢 爬虫');
  assert.equal(validateReply({ ...ok, reason: '   ' }).reason, null);
  assert.throws(() => validateReply({ ...ok, reason: 42 }), /reason must be a string/);
  assert.throws(() => validateReply({ ...ok, reason: '字'.repeat(MAX_REASON_LENGTH + 1) }), /at most/);
  assert.doesNotThrow(() => validateReply({ ...ok, reason: '🎌'.repeat(MAX_REASON_LENGTH) }));
});

test('tastesOf groups replies by friend and counts the tags they said yes and no to', () => {
  const tastes = tastesOf([
    { name: '小王', vote: 'want', tags: ['市集', '怪奇'], title: 'A', reason: '喜欢逛' },
    { name: '小王', vote: 'want', tags: ['市集'], title: 'B', reason: null },
    { name: '小王', vote: 'no', tags: ['演剧'], title: 'C', reason: '太长' },
    { name: '小李', vote: 'ok', tags: ['市集'], title: 'A' },
  ]);
  assert.deepEqual(tastes, [
    {
      name: '小王', count: 3, wantTags: [['市集', 2], ['怪奇', 1]], noTags: [['演剧', 1]],
      reasons: [{ title: 'A', vote: 'want', text: '喜欢逛' }, { title: 'C', vote: 'no', text: '太长' }],
    },
    { name: '小李', count: 1, wantTags: [], noTags: [], reasons: [] },
  ]);
  assert.deepEqual(tastesOf(), []);
});

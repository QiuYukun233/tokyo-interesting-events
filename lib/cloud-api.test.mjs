import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@libsql/client';
import { ensureCloudSchema, upsertCloudCandidates, deleteCloudCandidates, setSubscriptions } from './cloud-db.mjs';
import {
  currentRound, castVote, wantList, logVisit, hobbyRoads, isAuthorized, getSubscriptions, saveSubscriptions,
  createInvite, inviteView, replyToInvite, friendTastes, follow, unfollow, followList,
  createMember, memberList, revokeMember, whoIs, clientFor, othersWanting, inviteClientFor,
  signInWith, signOut, restoreMember,
} from './cloud-api.mjs';
import { MAX_REPLIES_PER_INVITE } from './invite.mjs';

const NOW = '2026-09-01T00:00:00+09:00';

function memoryClient(t) {
  const client = createClient({ url: ':memory:' });
  t.after(() => client.close());
  return client;
}

function row(id, overrides = {}) {
  return {
    id, title: id, titleZh: null, place: null, time: null, price: null,
    startDate: '2026-09-10', endDate: null, ongoing: false, sourceUrl: 'https://x/' + id,
    source: 's' + id, sourceFamily: 'f' + id, changeType: null, popularity: null,
    description: null, tags: ['市集'], score: 0.1, ...overrides,
  };
}

async function seed(client, count = 20) {
  await ensureCloudSchema(client);
  await upsertCloudCandidates(client,
    Array.from({ length: count }, (_, i) => row(`c${String(i).padStart(2, '0')}`)), { now: NOW });
}

test('currentRound creates a round when none is open, then returns the same one', async (t) => {
  const client = memoryClient(t);
  await seed(client);
  const first = await currentRound(client, { now: NOW, size: 5 });
  assert.equal(first.items.length, 5);
  assert.ok(first.items.every((item) => item.title && item.pickedFor));
  assert.deepEqual(first.likedTags, [], 'no votes yet means no liked tags');
  const again = await currentRound(client, { now: NOW, size: 5 });
  assert.equal(again.roundId, first.roundId);
});

test('a fully-voted round closes and the next call opens a fresh one', async (t) => {
  const client = memoryClient(t);
  await seed(client);
  const round = await currentRound(client, { now: NOW, size: 5 });
  for (const item of round.items) {
    await castVote(client, { candidateId: item.id, vote: 'no', roundId: round.roundId, now: NOW });
  }
  const next = await currentRound(client, { now: NOW, size: 5 });
  assert.notEqual(next.roundId, round.roundId);
  const overlap = next.items.filter((item) => round.items.some((prev) => prev.id === item.id));
  assert.equal(overlap.length, 0, 'voted-no candidates must not reappear');
});

test('currentRound resumes a half-voted round showing only unvoted items', async (t) => {
  const client = memoryClient(t);
  await seed(client);
  const round = await currentRound(client, { now: NOW, size: 5 });
  await castVote(client, { candidateId: round.items[0].id, vote: 'want', roundId: round.roundId, now: NOW });
  const resumed = await currentRound(client, { now: NOW, size: 5 });
  assert.equal(resumed.roundId, round.roundId);
  assert.equal(resumed.items.length, 4);
});

test('a round resumed days later drops the cards that ended meanwhile', async (t) => {
  const client = memoryClient(t);
  await ensureCloudSchema(client);
  await upsertCloudCandidates(client, [
    ...['a', 'b'].map((id) => row(id, { startDate: '2026-09-02' })),
    ...['c', 'd', 'e', 'f'].map((id) => row(id, { startDate: '2026-09-20' })),
  ], { now: NOW });
  const round = await currentRound(client, { now: NOW, size: 4 });
  const early = round.items.filter((item) => item.startDate === '2026-09-02').map((item) => item.id);
  assert.ok(early.length, 'fixture: the round holds a card that is about to end');
  const later = await currentRound(client, { now: '2026-09-05T00:00:00+09:00', size: 4 });
  assert.equal(later.roundId, round.roundId, 'same round, minus the ended cards');
  assert.equal(later.items.length, round.items.length - early.length);
  assert.ok(later.items.every((item) => item.startDate === '2026-09-20'));
});

test('a round whose remaining cards all ended is closed and replaced', async (t) => {
  const client = memoryClient(t);
  await ensureCloudSchema(client);
  await upsertCloudCandidates(client, ['a', 'b'].map((id) => row(id, { startDate: '2026-09-02' })), { now: NOW });
  const round = await currentRound(client, { now: NOW, size: 2 });
  assert.equal(round.items.length, 2);
  await upsertCloudCandidates(client, ['c', 'd'].map((id) => row(id, { startDate: '2026-09-20' })), { now: NOW });
  const later = await currentRound(client, { now: '2026-09-05T00:00:00+09:00', size: 2 });
  assert.notEqual(later.roundId, round.roundId);
  assert.deepEqual(later.items.map((item) => item.id).sort(), ['c', 'd']);
});

test('a resumed round keeps at most three standing places, counting the ones already voted on', async (t) => {
  const client = memoryClient(t);
  await ensureCloudSchema(client);
  await upsertCloudCandidates(client, [
    ...['p1', 'p2', 'p3', 'p4', 'p5', 'p6'].map((id) => row(id, { ongoing: true, startDate: '2026-08-30' })),
    ...['d1', 'd2'].map((id) => row(id)),
  ], { now: NOW });
  // A round from before the limit: six standing places.
  const items = ['p1', 'p2', 'd1', 'p3', 'p4', 'p5', 'p6', 'd2'].map((id) => ({ id, pickedFor: 'score' }));
  await client.execute({ sql: 'INSERT INTO rounds (id, createdAt, tag, items) VALUES (?, ?, NULL, ?)', args: ['old', NOW, JSON.stringify(items)] });
  const resumed = await currentRound(client, { now: NOW });
  assert.equal(resumed.roundId, 'old');
  assert.deepEqual(resumed.items.map((item) => item.id), ['p1', 'p2', 'd1', 'p3', 'd2'], 'first three standing places, order kept');
  await castVote(client, { candidateId: 'p1', vote: 'no', roundId: 'old', now: NOW });
  const after = await currentRound(client, { now: NOW });
  assert.deepEqual(after.items.map((item) => item.id), ['p2', 'd1', 'p3', 'd2'], 'a voted one still counts towards the three');
});

test('a tag round only contains candidates carrying that tag', async (t) => {
  const client = memoryClient(t);
  await ensureCloudSchema(client);
  await upsertCloudCandidates(client, [
    row('a', { tags: ['深夜'] }), row('b', { tags: ['市集'] }), row('c', { tags: ['深夜', '怪奇'] }),
  ], { now: NOW });
  const round = await currentRound(client, { now: NOW, size: 5, tag: '深夜' });
  assert.deepEqual(round.items.map((i) => i.id).sort(), ['a', 'c']);
  assert.equal(round.tag, '深夜');
});

test('currentRound on an empty mirror returns an empty round and persists nothing', async (t) => {
  const client = memoryClient(t);
  await ensureCloudSchema(client);
  const round = await currentRound(client, { now: NOW, size: 5 });
  assert.equal(round.roundId, null);
  assert.deepEqual(round.items, []);
  const count = await client.execute('SELECT COUNT(*) AS n FROM rounds');
  assert.equal(Number(count.rows[0].n), 0, 'an empty round must not write a rounds row');
});

test('a candidate deleted from the mirror drops out of a resumed round', async (t) => {
  const client = memoryClient(t);
  await seed(client);
  const round = await currentRound(client, { now: NOW, size: 5 });
  const gone = round.items[1].id;
  await deleteCloudCandidates(client, [gone]);
  const resumed = await currentRound(client, { now: NOW, size: 5 });
  assert.equal(resumed.roundId, round.roundId);
  assert.equal(resumed.items.length, 4);
  assert.ok(!resumed.items.some((item) => item.id === gone));
});

test('castVote validates its inputs', async (t) => {
  const client = memoryClient(t);
  await seed(client, 2);
  await assert.rejects(() => castVote(client, { candidateId: 'c00', vote: 'nope', roundId: 'r' }));
  await assert.rejects(() => castVote(client, { candidateId: '', vote: 'want', roundId: 'r' }));
});

test('wantList returns want-voted candidates ordered by soonest end', async (t) => {
  const client = memoryClient(t);
  await ensureCloudSchema(client);
  await upsertCloudCandidates(client, [
    row('late', { startDate: '2026-10-01' }),
    row('soon', { startDate: '2026-09-03' }),
    row('meh'),
  ], { now: NOW });
  await castVote(client, { candidateId: 'late', vote: 'want', roundId: 'r', now: NOW });
  await castVote(client, { candidateId: 'soon', vote: 'want', roundId: 'r', now: NOW });
  await castVote(client, { candidateId: 'meh', vote: 'no', roundId: 'r', now: NOW });
  const list = await wantList(client);
  assert.deepEqual(list.map((r) => r.id), ['soon', 'late']);
});

test('isAuthorized compares token from cookie or bearer header, and fails closed', () => {
  const secret = 'shhh';
  assert.ok(isAuthorized({ cookie: `queue_token=${secret}`, authorization: null }, secret));
  assert.ok(isAuthorized({ cookie: null, authorization: `Bearer ${secret}` }, secret));
  assert.ok(!isAuthorized({ cookie: 'queue_token=wrong', authorization: null }, secret));
  assert.ok(!isAuthorized({ cookie: null, authorization: null }, secret));
  assert.ok(!isAuthorized({ cookie: `queue_token=${secret}`, authorization: null }, undefined));
  assert.ok(!isAuthorized({ cookie: `queue_token=${secret}`, authorization: null }, ''));
});

test('isAuthorized survives a malformed cookie and round-trips a URL-encoded token', () => {
  assert.ok(!isAuthorized({ cookie: 'queue_token=%', authorization: null }, 'shhh'),
    'malformed percent-encoding must fail auth, not throw');
  const secret = 'sh h/h+分';
  assert.ok(isAuthorized({ cookie: `queue_token=${encodeURIComponent(secret)}`, authorization: null }, secret));
});

test('currentRound draws mostly from subscribed tags and reports them', async (t) => {
  const client = memoryClient(t);
  await ensureCloudSchema(client);
  await upsertCloudCandidates(client, [
    ...Array.from({ length: 20 }, (_, i) => row(`play-${i}`, { sourceFamily: `pf-${i}`, score: 2, tags: ['演剧'] })),
    ...Array.from({ length: 6 }, (_, i) => row(`night-${i}`, { sourceFamily: `nf-${i}`, score: 0.1, tags: ['深夜'] })),
  ], { now: NOW });
  await setSubscriptions(client, ['深夜'], { now: NOW });
  const round = await currentRound(client, { now: NOW, size: 9 });
  assert.deepEqual(round.subscribedTags, ['深夜']);
  const nights = round.items.filter((i) => i.tags.includes('深夜')).length;
  assert.ok(nights >= 5, `subscribed tag should dominate, got ${nights}/9`);
  assert.ok(round.items.some((i) => !i.tags.includes('深夜')), 'soft mix-in survives');
});

test('saveSubscriptions keeps only vocabulary tags and round-trips via getSubscriptions', async (t) => {
  const client = memoryClient(t);
  await ensureCloudSchema(client);
  await saveSubscriptions(client, ['深夜', '不存在的tag', '怪奇'], { now: NOW });
  assert.deepEqual((await getSubscriptions(client)).sort(), ['怪奇', '深夜'].sort());
  await assert.rejects(() => saveSubscriptions(client, 'notanarray', { now: NOW }));
});

test('asking for a tag round while a different round is open abandons the old one', async (t) => {
  const client = memoryClient(t);
  await ensureCloudSchema(client);
  await upsertCloudCandidates(client, [
    row('a', { tags: ['深夜'] }), row('b', { tags: ['市集'] }), row('c', { tags: ['市集'] }),
  ], { now: NOW });
  const general = await currentRound(client, { now: NOW, size: 5 });
  assert.equal(general.tag, null);
  const themed = await currentRound(client, { now: NOW, size: 5, tag: '深夜' });
  assert.notEqual(themed.roundId, general.roundId, 'a tag request must not silently resume the general round');
  assert.equal(themed.tag, '深夜');
  assert.deepEqual(themed.items.map((i) => i.id), ['a']);
  const closed = await client.execute({ sql: 'SELECT closedAt FROM rounds WHERE id = ?', args: [general.roundId] });
  assert.ok(closed.rows[0].closedAt, 'the abandoned round is closed, not left dangling');
  const same = await currentRound(client, { now: NOW, size: 5, tag: '深夜' });
  assert.equal(same.roundId, themed.roundId, 'asking for the same tag again resumes it');
});

test('a resumed round reports the votes already cast on it', async (t) => {
  const client = memoryClient(t);
  await seed(client);
  const round = await currentRound(client, { now: NOW, size: 5 });
  assert.deepEqual(round.votedInRound, {});
  await castVote(client, { candidateId: round.items[0].id, vote: 'want', roundId: round.roundId, now: NOW });
  await castVote(client, { candidateId: round.items[1].id, vote: 'no', roundId: round.roundId, now: NOW });
  const resumed = await currentRound(client, { now: NOW, size: 5 });
  assert.deepEqual(resumed.votedInRound, { [round.items[0].id]: 'want', [round.items[1].id]: 'no' });
});

test('createInvite returns one stable code per candidate and 404s an unknown one', async (t) => {
  const client = memoryClient(t);
  await seed(client, 3);
  const first = await createInvite(client, { candidateId: 'c00', now: NOW });
  const again = await createInvite(client, { candidateId: 'c00', now: NOW });
  assert.equal(again.code, first.code);
  assert.notEqual((await createInvite(client, { candidateId: 'c01', now: NOW })).code, first.code);
  await assert.rejects(createInvite(client, { candidateId: 'nope', now: NOW }), (e) => e.status === 404);
  await assert.rejects(createInvite(client, {}), /candidateId is required/);
});

test('a friend sees no votes until they vote, then sees everyone and the match', async (t) => {
  const client = memoryClient(t);
  await seed(client, 3);
  await castVote(client, { candidateId: 'c00', vote: 'want' });
  const { code } = await createInvite(client, { candidateId: 'c00', now: NOW });
  await replyToInvite(client, code, { responderId: 'friend-aaaa', name: '小王', vote: 'ok' }, { now: NOW });

  const before = await inviteView(client, code, { responderId: 'friend-bbbb' });
  assert.equal(before.item.id, 'c00');
  assert.equal(before.replyCount, 1);
  assert.equal(before.revealed, false);
  assert.equal(before.inviterVote, undefined);
  assert.equal(before.replies, undefined);

  const after = await replyToInvite(client, code, { responderId: 'friend-bbbb', name: '小李', vote: 'want' }, { now: NOW });
  assert.equal(after.revealed, true);
  assert.equal(after.inviterVote, 'want');
  assert.equal(after.match, 'both_want');
  assert.deepEqual(after.replies.map((r) => [r.name, r.vote, r.isMe, r.match]),
    [['小王', 'ok', false, 'can_go'], ['小李', 'want', true, 'both_want']]);
  for (const r of after.replies) assert.equal(r.responderId, undefined);
});

test('replying again changes the vote instead of adding a reply', async (t) => {
  const client = memoryClient(t);
  await seed(client, 1);
  const { code } = await createInvite(client, { candidateId: 'c00', now: NOW });
  await replyToInvite(client, code, { responderId: 'friend-aaaa', name: '小王', vote: 'no' }, { now: NOW });
  const view = await replyToInvite(client, code, { responderId: 'friend-aaaa', name: '小王', vote: 'want' }, { now: NOW });
  assert.equal(view.replyCount, 1);
  assert.equal(view.me.vote, 'want');
});

test('an invite outlives its candidate being deleted from the mirror', async (t) => {
  const client = memoryClient(t);
  await seed(client, 1);
  const { code } = await createInvite(client, { candidateId: 'c00', now: NOW });
  await deleteCloudCandidates(client, ['c00']);
  assert.equal((await inviteView(client, code)).item.title, 'c00');
});

test('replyToInvite rejects unknown codes, bad input and a full invite', async (t) => {
  const client = memoryClient(t);
  await seed(client, 1);
  const { code } = await createInvite(client, { candidateId: 'c00', now: NOW });
  await assert.rejects(replyToInvite(client, 'missing', { responderId: 'friend-aaaa', name: 'a', vote: 'ok' }), (e) => e.status === 404);
  await assert.rejects(inviteView(client, 'missing'), (e) => e.status === 404);
  await assert.rejects(replyToInvite(client, code, { responderId: 'friend-aaaa', name: '', vote: 'ok' }), /name/);
  for (let i = 0; i < MAX_REPLIES_PER_INVITE; i++) {
    await replyToInvite(client, code, { responderId: `friend-${String(i).padStart(4, '0')}`, name: `n${i}`, vote: 'ok' });
  }
  await assert.rejects(replyToInvite(client, code, { responderId: 'friend-late', name: 'late', vote: 'ok' }), (e) => e.status === 409);
  // An existing responder can still change their vote on a full invite.
  await replyToInvite(client, code, { responderId: 'friend-0000', name: 'n0', vote: 'want' });
});

test('wantList carries each item\'s invite and replies', async (t) => {
  const client = memoryClient(t);
  await seed(client, 2);
  await castVote(client, { candidateId: 'c00', vote: 'want' });
  await castVote(client, { candidateId: 'c01', vote: 'want' });
  const { code } = await createInvite(client, { candidateId: 'c00', now: NOW });
  await replyToInvite(client, code, { responderId: 'friend-aaaa', name: '小王', vote: 'want' }, { now: NOW });
  const list = await wantList(client);
  const byId = Object.fromEntries(list.map((i) => [i.id, i]));
  assert.equal(byId.c00.invite.code, code);
  assert.deepEqual(byId.c00.invite.replies.map((r) => [r.name, r.vote]), [['小王', 'want']]);
  assert.equal(byId.c01.invite, null);
});

test('wantList marks ended items and carries the follow-up answer once given', async (t) => {
  const client = memoryClient(t);
  await ensureCloudSchema(client);
  await upsertCloudCandidates(client, [
    row('past', { startDate: '2026-08-20' }),
    row('future', { startDate: '2026-10-01' }),
  ], { now: NOW });
  await castVote(client, { candidateId: 'past', vote: 'want', roundId: 'r', now: NOW });
  await castVote(client, { candidateId: 'future', vote: 'want', roundId: 'r', now: NOW });
  let list = await wantList(client, { now: NOW });
  assert.deepEqual(list.map((i) => [i.id, i.ended, i.visit]), [['past', true, null], ['future', false, null]]);
  await logVisit(client, { candidateId: 'past', outcome: 'missed', missedWhy: 'company', note: '没人陪', now: NOW });
  list = await wantList(client, { now: NOW });
  assert.deepEqual(list[0].visit, { outcome: 'missed', missedWhy: 'company', note: '没人陪' });
});

test('logVisit only accepts candidates on the want list, and an answer can be changed', async (t) => {
  const client = memoryClient(t);
  await ensureCloudSchema(client);
  await upsertCloudCandidates(client, [row('a', { startDate: '2026-08-20' }), row('b')], { now: NOW });
  await castVote(client, { candidateId: 'a', vote: 'want', roundId: 'r', now: NOW });
  await castVote(client, { candidateId: 'b', vote: 'no', roundId: 'r', now: NOW });
  await assert.rejects(() => logVisit(client, { candidateId: 'b', outcome: 'loved' }), /want list/);
  await assert.rejects(() => logVisit(client, { candidateId: 'a', outcome: 'great' }), /outcome/);
  await logVisit(client, { candidateId: 'a', outcome: 'fine', now: NOW });
  await logVisit(client, { candidateId: 'a', outcome: 'loved', now: NOW });
  assert.equal((await wantList(client, { now: NOW }))[0].visit.outcome, 'loved');
});

test('an answered item stays on the list from its snapshot after the candidate leaves the mirror', async (t) => {
  const client = memoryClient(t);
  await ensureCloudSchema(client);
  await upsertCloudCandidates(client, [row('a', { startDate: '2026-08-20', title: '鳥フェス' })], { now: NOW });
  await castVote(client, { candidateId: 'a', vote: 'want', roundId: 'r', now: NOW });
  await logVisit(client, { candidateId: 'a', outcome: 'loved', now: NOW });
  await deleteCloudCandidates(client, ['a']);
  const list = await wantList(client, { now: NOW });
  assert.equal(list.length, 1);
  assert.equal(list[0].title, '鳥フェス');
  assert.equal(list[0].visit.outcome, 'loved');
});

test('a vote on a counter card is flagged, so the weights can tell it apart', async (t) => {
  const client = memoryClient(t);
  await ensureCloudSchema(client);
  const rows = [
    ...Array.from({ length: 12 }, (_, i) => row(`s${i}`, { sourceFamily: 'stage', popularity: 20 + i })),
    ...Array.from({ length: 30 }, (_, i) => row(`o${i}`, { sourceFamily: `f${i % 6}` })),
  ];
  await upsertCloudCandidates(client, rows, { now: NOW });
  // Vote one family down far enough to earn a negative weight.
  for (let i = 0; i < 6; i += 1) await castVote(client, { candidateId: `s${i}`, vote: 'no', roundId: 'old', now: NOW });
  for (let i = 0; i < 3; i += 1) await castVote(client, { candidateId: `o${i}`, vote: 'want', roundId: 'old', now: NOW });
  const round = await currentRound(client, { now: NOW });
  const counter = round.items.at(-1);
  assert.equal(counter.pickedFor, 'counter');
  assert.equal(counter.id, 's11');
  assert.equal(counter.counterNote.popularity, 31);
  // Reloading the open round keeps the note.
  assert.equal((await currentRound(client, { now: NOW })).items.at(-1).counterNote.popularity, 31);
});

test('round items carry their reasons, on a fresh round and on a resumed one', async (t) => {
  const client = memoryClient(t);
  await ensureCloudSchema(client);
  await upsertCloudCandidates(client, [
    row('a', { title: '雨穴展', startDate: '2026-09-03' }),
    row('b', { startDate: '2026-12-20' }),
  ], { now: NOW });
  const watchlist = { entries: [{ id: 'uketsu', names: { ja: '雨穴' }, aliases: [] }] };
  const fresh = await currentRound(client, { now: NOW, watchlist });
  const why = Object.fromEntries(fresh.items.map((i) => [i.id, i.why.map((w) => w.code)]));
  assert.deepEqual(why.a.slice(0, 2), ['watchlist', 'soon']);
  assert.ok(!why.b.includes('soon'));
  const resumed = await currentRound(client, { now: NOW, watchlist });
  assert.equal(resumed.roundId, fresh.roundId);
  assert.deepEqual(resumed.items.find((i) => i.id === 'a').why, fresh.items.find((i) => i.id === 'a').why);
});

test('a friend\'s reason reaches the inviter and the friend, and nobody else', async (t) => {
  const client = memoryClient(t);
  await seed(client, 2);
  await castVote(client, { candidateId: 'c00', vote: 'want' });
  const { code } = await createInvite(client, { candidateId: 'c00', now: NOW });
  const mine = await replyToInvite(client, code, { responderId: 'friend-aaaa', name: '小王', vote: 'want', reason: '想看爬虫' }, { now: NOW });
  assert.equal(mine.me.reason, '想看爬虫');

  const other = await replyToInvite(client, code, { responderId: 'friend-bbbb', name: '小李', vote: 'ok' }, { now: NOW });
  assert.equal(other.me.reason, null);
  assert.ok(!JSON.stringify(other).includes('想看爬虫'), 'another friend never sees it');
  assert.ok(!JSON.stringify(await inviteView(client, code)).includes('想看爬虫'), 'nor does a stranger holding the link');

  const list = await wantList(client, { now: NOW });
  assert.deepEqual(list[0].invite.replies.map((r) => [r.name, r.reason]), [['小王', '想看爬虫'], ['小李', null]]);
  assert.equal(list[0].invite.snapshot, undefined);
  assert.equal(list[0].invite.replies[0].responderId, undefined);
});

test('changing a vote keeps the reason, an empty reason removes it', async (t) => {
  const client = memoryClient(t);
  await seed(client, 1);
  const { code } = await createInvite(client, { candidateId: 'c00', now: NOW });
  const friend = { responderId: 'friend-aaaa', name: '小王' };
  await replyToInvite(client, code, { ...friend, vote: 'want', reason: '好玩' }, { now: NOW });
  const changed = await replyToInvite(client, code, { ...friend, vote: 'no' }, { now: NOW });
  assert.equal(changed.me.reason, '好玩');
  assert.deepEqual((await friendTastes(client))[0].reasons, [{ title: 'c00', vote: 'no', text: '好玩' }]);
  const cleared = await replyToInvite(client, code, { ...friend, vote: 'no', reason: '' }, { now: NOW });
  assert.equal(cleared.me.reason, null);
  assert.deepEqual((await friendTastes(client))[0].reasons, []);
});

test('friendTastes sums a friend\'s replies across invites', async (t) => {
  const client = memoryClient(t);
  await ensureCloudSchema(client);
  await upsertCloudCandidates(client, [row('a', { tags: ['市集', '怪奇'] }), row('b', { tags: ['市集'] })], { now: NOW });
  for (const id of ['a', 'b']) {
    const { code } = await createInvite(client, { candidateId: id, now: NOW });
    await replyToInvite(client, code, { responderId: 'friend-aaaa', name: '小王', vote: 'want' }, { now: NOW });
  }
  const [friend] = await friendTastes(client);
  assert.equal(friend.count, 2);
  assert.deepEqual(friend.wantTags, [['市集', 2], ['怪奇', 1]]);
});

test('the reason paths work on a mirror that predates the reasons table', async (t) => {
  const client = memoryClient(t);
  await seed(client, 1);
  await client.execute('DROP TABLE reasons');
  await castVote(client, { candidateId: 'c00', vote: 'want' });
  const { code } = await createInvite(client, { candidateId: 'c00', now: NOW });
  await inviteView(client, code, { responderId: 'friend-aaaa' });
  await replyToInvite(client, code, { responderId: 'friend-aaaa', name: '小王', vote: 'want', reason: '好' }, { now: NOW });
  assert.equal((await wantList(client, { now: NOW }))[0].invite.replies[0].reason, '好');
});

test('a followed name exempts its title hits and shows as the reason', async (t) => {
  const client = memoryClient(t);
  await ensureCloudSchema(client);
  // Six same-family rows: the family cap would keep most of them out.
  await upsertCloudCandidates(client, [
    ...Array.from({ length: 6 }, (_, i) => row(`t${i}`, { title: `劇団X 公演${i}`, sourceFamily: 'stage', source: 'corich' })),
    ...Array.from({ length: 12 }, (_, i) => row(`o${i}`)),
  ], { now: NOW });
  const before = await currentRound(client, { now: NOW, size: 10 });
  const hitsBefore = before.items.filter((item) => item.id.startsWith('t')).length;
  for (const item of before.items) await castVote(client, { candidateId: item.id, vote: 'ok', roundId: before.roundId, now: NOW });

  await follow(client, { name: '劇団X', kind: 'troupe', now: NOW });
  const after = await currentRound(client, { now: NOW, size: 10 });
  const hits = after.items.filter((item) => item.id.startsWith('t'));
  assert.ok(hits.length >= 1);
  assert.ok(hits.every((item) => item.why.some((w) => w.code === 'watchlist' && w.name === '劇団X')));
  assert.ok(hitsBefore < 6, 'the cap held before the follow');
});

test('followList shows upcoming matches; unfollow removes the name', async (t) => {
  const client = memoryClient(t);
  await ensureCloudSchema(client);
  await upsertCloudCandidates(client, [row('a', { title: '劇団X 冬公演' }), row('b')], { now: NOW });
  assert.deepEqual(await followList(client), []);
  await follow(client, { name: '劇団X', kind: 'troupe', now: NOW });
  await follow(client, { name: '劇団 x', kind: 'troupe', now: NOW });
  const list = await followList(client, { now: NOW });
  assert.equal(list.length, 1, 'the same name twice is one follow');
  assert.deepEqual(list[0].upcoming.map((c) => c.id), ['a']);
  await assert.rejects(follow(client, { name: '実行委員会' }), /generic/);
  await unfollow(client, '劇団X');
  assert.deepEqual(await followList(client), []);
});

test('follows work on a mirror that has never seen the table', async (t) => {
  const client = memoryClient(t);
  await client.execute('CREATE TABLE candidates (id TEXT PRIMARY KEY)');
  assert.deepEqual(await followList(client), []);
});

test('a member has a queue, votes and a want list of their own', async (t) => {
  const client = memoryClient(t);
  await seed(client);
  const owner = await currentRound(client, { now: NOW, size: 5 });
  await castVote(client, { candidateId: owner.items[0].id, vote: 'want', roundId: owner.roundId, now: NOW });

  const { id, token } = await createMember(client, { name: ' 小明 ', now: NOW });
  const user = await whoIs(client, { cookie: `queue_token=${token}` }, 'secret');
  assert.deepEqual(user, { role: 'member', id, name: '小明' });
  const mine = clientFor(client, user);

  const round = await currentRound(mine, { now: NOW, size: 5 });
  assert.equal(round.items.length, 5);
  assert.notEqual(round.roundId, owner.roundId);
  assert.deepEqual(round.items.map((i) => i.id), owner.items.map((i) => i.id), 'no votes yet: the same pool, the same first round');
  await castVote(mine, { candidateId: round.items[1].id, vote: 'want', roundId: round.roundId, now: NOW });
  await castVote(mine, { candidateId: round.items[0].id, vote: 'no', roundId: round.roundId, now: NOW });

  assert.deepEqual((await wantList(mine, { now: NOW })).map((i) => i.id), [round.items[1].id]);
  assert.deepEqual((await wantList(client, { now: NOW })).map((i) => i.id), [owner.items[0].id], "the owner's list is untouched");
  const ownerAgain = await currentRound(client, { now: NOW, size: 5 });
  assert.equal(ownerAgain.roundId, owner.roundId);
  assert.equal(ownerAgain.items.length, 4, "the member's votes did not count as the owner's");
});

test('subscriptions, follows and visits are per person', async (t) => {
  const client = memoryClient(t);
  await ensureCloudSchema(client);
  await upsertCloudCandidates(client, [row('past', { startDate: '2026-08-01', endDate: '2026-08-02' })], { now: NOW });
  const { id } = await createMember(client, { name: 'A', now: NOW });
  const mine = clientFor(client, { role: 'member', id });
  await saveSubscriptions(mine, ['市集'], { now: NOW });
  await follow(mine, { name: '劇団X', kind: 'troupe', now: NOW });
  await castVote(mine, { candidateId: 'past', vote: 'want', now: NOW });
  await logVisit(mine, { candidateId: 'past', outcome: 'loved', now: NOW });
  assert.deepEqual(await getSubscriptions(mine), ['市集']);
  assert.deepEqual(await getSubscriptions(client), []);
  assert.equal((await followList(mine, { now: NOW })).length, 1);
  assert.deepEqual(await followList(client, { now: NOW }), []);
  assert.equal((await wantList(mine, { now: NOW }))[0].visit.outcome, 'loved');
  await assert.rejects(logVisit(client, { candidateId: 'past', outcome: 'loved', now: NOW }), /want list/);
});

test('whoIs tells owner, member and nobody apart, and fails closed', async (t) => {
  const client = memoryClient(t);
  await ensureCloudSchema(client);
  const { token } = await createMember(client, { name: 'A', now: NOW });
  assert.deepEqual(await whoIs(client, { cookie: 'queue_token=secret' }, 'secret'), { role: 'owner', id: null, name: '站长' });
  assert.equal((await whoIs(client, { authorization: 'Bearer secret' }, 'secret', { ownerName: 'Q' })).name, 'Q');
  assert.equal((await whoIs(client, { authorization: `Bearer ${token}` }, 'secret')).role, 'member');
  assert.equal(await whoIs(client, { cookie: 'queue_token=wrong' }, 'secret'), null);
  assert.equal(await whoIs(client, {}, 'secret'), null);
  assert.equal(await whoIs(client, { cookie: `queue_token=${token}` }, undefined), null, 'no secret: nobody, members included');
  assert.equal(await whoIs(client, { cookie: 'queue_token=%' }, 'secret'), null);
});

test('a revoked member is locked out but their data stays', async (t) => {
  const client = memoryClient(t);
  await seed(client, 3);
  const { id, token } = await createMember(client, { name: 'A', now: NOW });
  const mine = clientFor(client, { role: 'member', id });
  await castVote(mine, { candidateId: 'c00', vote: 'want', now: NOW });
  await revokeMember(client, id, { now: NOW });
  assert.equal(await whoIs(client, { cookie: `queue_token=${token}` }, 'secret'), null);
  const [member] = await memberList(client);
  assert.ok(member.revokedAt);
  assert.equal(member.tokenHash, undefined, 'the hash is never listed');
  assert.deepEqual((await wantList(mine, { now: NOW })).map((i) => i.id), ['c00']);
  await assert.rejects(revokeMember(client, 'ffffffff'), /not found/);
  await assert.rejects(revokeMember(client, 'votes'), /bad member id/);
});

test('othersWanting shows wants only, never the asker and never the revoked', async (t) => {
  const client = memoryClient(t);
  await seed(client, 4);
  const a = await createMember(client, { name: 'A', now: NOW });
  const b = await createMember(client, { name: 'B', now: NOW });
  const gone = await createMember(client, { name: 'Gone', now: NOW });
  const scope = (m) => clientFor(client, { role: 'member', id: m.id });
  await castVote(client, { candidateId: 'c00', vote: 'want', now: NOW });
  await castVote(client, { candidateId: 'c01', vote: 'no', now: NOW });
  await castVote(scope(a), { candidateId: 'c00', vote: 'want', now: NOW });
  await castVote(scope(b), { candidateId: 'c00', vote: 'want', now: NOW });
  await castVote(scope(b), { candidateId: 'c01', vote: 'no', now: NOW });
  await castVote(scope(gone), { candidateId: 'c00', vote: 'want', now: NOW });
  await revokeMember(client, gone.id, { now: NOW });

  const forOwner = await othersWanting(client, { role: 'owner', id: null });
  assert.deepEqual(forOwner.get('c00'), ['A', 'B']);
  assert.equal(forOwner.has('c01'), false, 'a "no" is nobody else\'s business');
  const forA = await othersWanting(client, { role: 'member', id: a.id }, { ownerName: 'Q' });
  assert.deepEqual(forA.get('c00'), ['Q', 'B']);
});

test("a member's invite link finds their tables; the owner's still works", async (t) => {
  const client = memoryClient(t);
  await seed(client, 3);
  const { id } = await createMember(client, { name: 'A', now: NOW });
  const mine = clientFor(client, { role: 'member', id });
  await castVote(mine, { candidateId: 'c00', vote: 'want', now: NOW });
  const { code } = await createInvite(mine, { candidateId: 'c00', memberId: id, now: NOW });
  assert.ok(code.startsWith(`${id}.`));
  assert.equal((await createInvite(mine, { candidateId: 'c00', memberId: id, now: NOW })).code, code);

  const viaLink = await inviteClientFor(client, code);
  const view = await replyToInvite(viaLink, code, { responderId: 'friend-r1r1', name: '朋友', vote: 'want', reason: '想看' }, { now: NOW });
  assert.equal(view.inviterVote, 'want');
  assert.equal(view.match, 'both_want');
  assert.equal((await wantList(mine, { now: NOW }))[0].invite.replies[0].reason, '想看');
  assert.deepEqual(await friendTastes(client), [], "the owner sees none of the member's friends");

  const ownerCode = (await createInvite(client, { candidateId: 'c01', now: NOW })).code;
  assert.equal(await inviteClientFor(client, ownerCode), client);
  await revokeMember(client, id, { now: NOW });
  await assert.rejects(inviteClientFor(client, code), /not found/);
  await assert.rejects(inviteClientFor(client, 'ffffffff.abc'), /not found/);
});

test('member names are validated and the head count is capped', async (t) => {
  const client = memoryClient(t);
  await ensureCloudSchema(client);
  await assert.rejects(createMember(client, { name: '  ' }), /required/);
  await assert.rejects(createMember(client, { name: 'x'.repeat(21) }), /long/);
  const first = await createMember(client, { name: 'A', now: NOW });
  const second = await createMember(client, { name: 'A', now: NOW });
  assert.notEqual(first.id, second.id, 'two friends may share a name');
  assert.notEqual(first.token, second.token);
});

test('members work on a mirror that has never seen the members table', async (t) => {
  const client = memoryClient(t);
  await client.execute('CREATE TABLE candidates (id TEXT PRIMARY KEY)');
  assert.deepEqual(await memberList(client), []);
  assert.equal(await whoIs(client, { cookie: 'queue_token=x' }, 'secret'), null);
  assert.equal((await othersWanting(client, { role: 'owner', id: null })).size, 0);
});

const HANA = { subject: '111', email: 'hana@example.com', name: 'Hana' };

test('signInWith makes a member once, and the same account comes back to it', async (t) => {
  const client = memoryClient(t);
  await seed(client, 2);
  const first = await signInWith(client, 'google', HANA, { now: NOW });
  assert.equal(first.created, true);
  const who = await whoIs(client, { cookie: `queue_token=${first.token}` }, 'secret');
  assert.deepEqual(who, { role: 'member', id: first.id, name: 'Hana' });
  await castVote(clientFor(client, who), { candidateId: 'c00', vote: 'want', now: NOW });

  // A second device: new token, same member, and the first device still works.
  const second = await signInWith(client, 'google', { ...HANA, name: 'Renamed' }, { now: NOW });
  assert.equal(second.created, false);
  assert.equal(second.id, first.id);
  assert.notEqual(second.token, first.token);
  assert.equal((await whoIs(client, { cookie: `queue_token=${first.token}` }, 'secret')).id, first.id);
  assert.equal((await whoIs(client, { authorization: `Bearer ${second.token}` }, 'secret')).name, 'Hana');
  assert.deepEqual((await wantList(clientFor(client, who), { now: NOW })).map((i) => i.id), ['c00']);

  const members = await memberList(client);
  assert.equal(members.length, 1);
  assert.equal(members[0].via, 'google');
  assert.equal(members[0].email, 'hana@example.com');
});

test('a different account is a different member, apart from a link member', async (t) => {
  const client = memoryClient(t);
  const link = await createMember(client, { name: 'aoi', now: NOW });
  const a = await signInWith(client, 'google', HANA, { now: NOW });
  const b = await signInWith(client, 'google', { subject: '222', email: 'b@example.com', name: 'B' }, { now: NOW });
  assert.equal(new Set([link.id, a.id, b.id]).size, 3);
  const members = await memberList(client);
  assert.deepEqual(members.map((m) => m.via), ['link', 'google', 'google']);
  assert.equal(members[0].email, null);
  assert.equal((await whoIs(client, { cookie: `queue_token=${link.token}` }, 'secret')).name, 'aoi');
});

test('signOut forgets one device only; a link or the secret is untouched', async (t) => {
  const client = memoryClient(t);
  const one = await signInWith(client, 'google', HANA, { now: NOW });
  const two = await signInWith(client, 'google', HANA, { now: NOW });
  await signOut(client, { cookie: `queue_token=${one.token}` });
  assert.equal(await whoIs(client, { cookie: `queue_token=${one.token}` }, 'secret'), null);
  assert.equal((await whoIs(client, { cookie: `queue_token=${two.token}` }, 'secret')).id, two.id);
  const link = await createMember(client, { name: 'aoi', now: NOW });
  await signOut(client, { cookie: `queue_token=${link.token}` });
  assert.equal((await whoIs(client, { cookie: `queue_token=${link.token}` }, 'secret')).name, 'aoi');
  await signOut(client, { cookie: 'queue_token=secret' });
  assert.equal((await whoIs(client, { cookie: 'queue_token=secret' }, 'secret')).role, 'owner');
  await signOut(client, {});
});

test('a revoked Google member is signed out everywhere and cannot sign back in', async (t) => {
  const client = memoryClient(t);
  const one = await signInWith(client, 'google', HANA, { now: NOW });
  await revokeMember(client, one.id, { now: NOW });
  assert.equal(await whoIs(client, { cookie: `queue_token=${one.token}` }, 'secret'), null);
  await assert.rejects(signInWith(client, 'google', HANA, { now: NOW }), (e) => e.status === 403);
});

test('signInWith respects the member cap and needs a usable name', async (t) => {
  const client = memoryClient(t);
  for (let i = 0; i < 30; i += 1) await createMember(client, { name: `m${i}`, now: NOW });
  await assert.rejects(signInWith(client, 'google', HANA, { now: NOW }), (e) => e.status === 409);
  assert.equal((await memberList(client)).length, 30);
  await assert.rejects(signInWith(memoryClient(t), 'google', { subject: '1', name: '' }), /name required/);
  await assert.rejects(signInWith(memoryClient(t), 'google', {}), /subject required/);
});

test('restoreMember lets a revoked member back in, link or Google, with their data', async (t) => {
  const client = memoryClient(t);
  await seed(client, 2);
  const link = await createMember(client, { name: 'aoi', now: NOW });
  await castVote(clientFor(client, { role: 'member', id: link.id }), { candidateId: 'c00', vote: 'want', now: NOW });
  await revokeMember(client, link.id, { now: NOW });
  await restoreMember(client, link.id);
  const back = await whoIs(client, { cookie: `queue_token=${link.token}` }, 'secret');
  assert.equal(back.id, link.id, 'the old link works again');
  assert.deepEqual((await wantList(clientFor(client, back), { now: NOW })).map((i) => i.id), ['c00']);

  const g = await signInWith(client, 'google', HANA, { now: NOW });
  await revokeMember(client, g.id, { now: NOW });
  await restoreMember(client, g.id);
  assert.equal(await whoIs(client, { cookie: `queue_token=${g.token}` }, 'secret'), null, 'old sessions stay gone');
  const again = await signInWith(client, 'google', HANA, { now: NOW });
  assert.equal(again.id, g.id);
  assert.equal(again.created, false);
  assert.equal((await memberList(client)).every((m) => !m.revokedAt), true);
});

test('restoreMember is a no-op on an active member, and refuses unknown ids and a full house', async (t) => {
  const client = memoryClient(t);
  const a = await createMember(client, { name: 'a', now: NOW });
  await restoreMember(client, a.id);
  await assert.rejects(restoreMember(client, 'ffffffff'), (e) => e.status === 404);
  await assert.rejects(restoreMember(client, 'votes'), /bad member id/);
  await revokeMember(client, a.id, { now: NOW });
  for (let i = 0; i < 30; i += 1) await createMember(client, { name: `m${i}`, now: NOW });
  await assert.rejects(restoreMember(client, a.id), (e) => e.status === 409);
});

// Each request has its own client to the same database, as in cloudClient().
// Force the competing operations to reach their first member write before
// either proceeds. This reproduces stale reads without sleeps or timing luck.
// On Windows the libsql file client keeps its transaction connection's handle
// until garbage collection, so a database file cannot always be deleted by the
// process that used it (EPERM). Cleanup is best effort, and each run sweeps
// what earlier runs had to leave behind.
const TEMP_PREFIX = 'tokyo-members-';
function removeQuietly(dir) {
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* still open; a later run sweeps it */ }
}
for (const name of readdirSync(tmpdir())) {
  if (!name.startsWith(TEMP_PREFIX)) continue;
  const dir = join(tmpdir(), name);
  // An hour old is no longer some other run's live database.
  try { if (Date.now() - statSync(dir).mtimeMs > 3_600_000) removeQuietly(dir); } catch { /* gone already */ }
}

function concurrentClients(t) {
  const dir = mkdtempSync(join(tmpdir(), TEMP_PREFIX));
  const url = `file:${join(dir, 'members.db')}`;
  const raw = createClient({ url });
  const peers = [createClient({ url }), createClient({ url })];
  t.after(() => {
    for (const client of [raw, ...peers]) client.close();
    removeQuietly(dir);
  });
  let arrived = 0;
  let release;
  const ready = new Promise((resolve) => { release = resolve; });
  const isMemberWrite = (stmt) => /^(INSERT INTO members\b|UPDATE members SET revokedAt = NULL)/i.test(
    (typeof stmt === 'string' ? stmt : stmt.sql).trim(),
  );
  const clients = peers.map((peer) => {
    let paused = false;
    async function beforeWrite(stmts) {
      if (paused || !stmts.some(isMemberWrite)) return;
      paused = true;
      if (++arrived === peers.length) release();
      await ready;
    }
    return {
      async execute(stmt) {
        await beforeWrite([stmt]);
        return peer.execute(stmt);
      },
      async batch(stmts, mode) {
        await beforeWrite(stmts);
        return peer.batch(stmts, mode);
      },
    };
  });
  return { raw, clients };
}

async function fillMembers(client, count) {
  for (let i = 0; i < count; i += 1) await createMember(client, { name: `m${i}`, now: NOW });
}

async function countRows(client, table) {
  return Number((await client.execute(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);
}

for (const existing of [0, 29]) {
  test(`concurrent first sign-ins of the same account share one member with ${existing} existing members`, { timeout: 5000 }, async (t) => {
    const { raw, clients } = concurrentClients(t);
    await seed(raw, 2);
    await fillMembers(raw, existing);
    const results = await Promise.allSettled(clients.map((client) => signInWith(client, 'google', HANA, { now: NOW })));

    assert.equal(await countRows(raw, 'members'), existing + 1, 'no orphan member');
    assert.equal(await countRows(raw, 'member_logins'), 1);
    const tables = await raw.execute("SELECT name FROM sqlite_schema WHERE type = 'table' AND name GLOB 'votes__*'");
    assert.equal(tables.rows.length, existing + 1, 'no orphan personal tables');
    assert.deepEqual(results.map((r) => r.status), ['fulfilled', 'fulfilled']);
    const [one, two] = results.map((r) => r.value);
    assert.equal(one.id, two.id);
    assert.equal(Number(one.created) + Number(two.created), 1);
    assert.notEqual(one.token, two.token);
    assert.equal(await countRows(raw, 'member_sessions'), 2);
    const who = (token) => whoIs(raw, { cookie: `queue_token=${token}` }, 'secret');
    const user = await who(one.token);
    assert.equal(user.id, one.id);
    assert.equal((await who(two.token)).id, one.id);
    await castVote(clientFor(raw, user), { candidateId: 'c00', vote: 'want', now: NOW });
    assert.deepEqual((await wantList(clientFor(raw, await who(two.token)), { now: NOW })).map((i) => i.id), ['c00']);
    assert.deepEqual(await wantList(raw, { now: NOW }), []);
    await signOut(raw, { cookie: `queue_token=${one.token}` });
    assert.equal(await who(one.token), null);
    assert.equal((await who(two.token)).id, one.id);
    // Repeated sign-in remains valid, including at full capacity.
    const again = await signInWith(raw, 'google', HANA, { now: NOW });
    assert.equal(again.created, false);
    assert.equal(again.id, one.id);
  });
}

test('concurrent registrations of different accounts compete for one remaining slot', { timeout: 5000 }, async (t) => {
  const { raw, clients } = concurrentClients(t);
  await fillMembers(raw, 29);
  const results = await Promise.allSettled([
    signInWith(clients[0], 'google', HANA, { now: NOW }),
    signInWith(clients[1], 'google', { subject: '222', name: 'Other' }, { now: NOW }),
  ]);
  assert.equal((await memberList(raw)).filter((m) => !m.revokedAt).length, 30);
  assert.equal(await countRows(raw, 'member_logins'), 1);
  assert.equal(await countRows(raw, 'member_sessions'), 1);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const rejected = results.find((r) => r.status === 'rejected');
  assert.equal(rejected.reason.status, 409);
  assert.equal(rejected.reason.message, 'too many members');
});

for (const entry of ['link', 'restore']) {
  test(`Google registration and ${entry} compete for one remaining slot`, { timeout: 5000 }, async (t) => {
    const { raw, clients } = concurrentClients(t);
    const friend = await createMember(raw, { name: 'friend', now: NOW });
    await revokeMember(raw, friend.id, { now: NOW });
    await fillMembers(raw, 29);
    const results = await Promise.allSettled([
      signInWith(clients[0], 'google', HANA, { now: NOW }),
      entry === 'link' ? createMember(clients[1], { name: 'new friend', now: NOW })
        : restoreMember(clients[1], friend.id),
    ]);
    assert.equal((await memberList(raw)).filter((m) => !m.revokedAt).length, 30);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(results.find((r) => r.status === 'rejected').reason.status, 409);
    const friendWho = await whoIs(raw, { cookie: `queue_token=${friend.token}` }, 'secret');
    assert.equal(friendWho?.id ?? null, entry === 'restore' && results[1].status === 'fulfilled' ? friend.id : null);
  });
}

test('failed login mapping rolls back the member and allows a clean retry', async (t) => {
  const client = memoryClient(t);
  await ensureCloudSchema(client);
  await client.execute(`CREATE TRIGGER reject_login BEFORE INSERT ON member_logins
    BEGIN SELECT RAISE(ABORT, 'forced login failure'); END`);
  await assert.rejects(signInWith(client, 'google', HANA, { now: NOW }), /forced login failure/);
  assert.equal(await countRows(client, 'members'), 0);
  assert.equal(await countRows(client, 'member_logins'), 0);
  assert.equal(await countRows(client, 'member_sessions'), 0);
  await client.execute('DROP TRIGGER reject_login');
  assert.equal((await signInWith(client, 'google', HANA, { now: NOW })).created, true);
});

test('a failure creating personal tables rolls back the registration batch', async (t) => {
  const raw = memoryClient(t);
  await ensureCloudSchema(raw);
  const failing = {
    execute: (stmt) => raw.execute(stmt),
    batch(stmts, mode) {
      // Fail after the first personal table has been created, using a real SQL
      // error inside libsql's transaction rather than rejecting a mocked call.
      return raw.batch(stmts.map((stmt) => /CREATE TABLE IF NOT EXISTS rounds__/.test(stmt.sql)
        ? { sql: 'INSERT INTO missing_table VALUES (1)', args: [] } : stmt), mode);
    },
  };
  await assert.rejects(signInWith(failing, 'google', HANA, { now: NOW }), /missing_table/);
  assert.equal(await countRows(raw, 'members'), 0);
  assert.equal(await countRows(raw, 'member_logins'), 0);
  assert.equal(await countRows(raw, 'member_sessions'), 0);
  const tables = await raw.execute("SELECT name FROM sqlite_schema WHERE type = 'table' AND name GLOB '*__[0-9a-f]*'");
  assert.equal(tables.rows.length, 0);
  assert.equal((await signInWith(raw, 'google', HANA, { now: NOW })).created, true);
});

test('a sign-in paused before session insertion cannot resurrect a revoked session', async (t) => {
  const raw = memoryClient(t);
  const first = await signInWith(raw, 'google', HANA, { now: NOW });
  const delayed = {
    batch: (stmts, mode) => raw.batch(stmts, mode),
    async execute(stmt) {
      if (/^INSERT INTO member_sessions/.test(stmt.sql)) {
        // Revoke after signInWith chose the member but before it issues a session.
        await revokeMember(raw, first.id, { now: NOW });
      }
      return raw.execute(stmt);
    },
  };
  await assert.rejects(signInWith(delayed, 'google', HANA, { now: NOW }), (e) => e.status === 403);
  assert.equal(await countRows(raw, 'member_sessions'), 0);
  await restoreMember(raw, first.id);
  assert.equal(await whoIs(raw, { cookie: `queue_token=${first.token}` }, 'secret'), null);
  assert.equal((await signInWith(raw, 'google', HANA, { now: NOW })).id, first.id);
});

const ROADS = {
  entries: [{
    id: 'reptiles', name: { zh: '爬虫' }, match: { titleTerms: ['爬虫'] },
    steps: [{ level: 1, label: '逛一次即卖会', hint: '看一圈就走' }, { level: 2, label: '听一场讲座' }],
  }],
};

async function seedRoad(client) {
  await seed(client, 20);
  await upsertCloudCandidates(client, [
    row('rep-past', { title: '爬虫フェア 夏', startDate: '2026-08-20', objectType: 'event' }),
    row('rep-next', { title: '爬虫フェア 冬', startDate: '2026-12-01', objectType: 'event', summary: '冬天那场爬虫即卖会' }),
    row('rep-talk', { title: '爬虫講座', startDate: '2026-12-20', objectType: 'event', tags: ['参与'] }),
  ], { now: NOW });
}

test('saying you liked it names the next step on that hobby road', async (t) => {
  const client = memoryClient(t);
  await seedRoad(client);
  await castVote(client, { candidateId: 'rep-past', vote: 'want', now: NOW });
  const meh = await logVisit(client, { candidateId: 'rep-past', outcome: 'meh', now: NOW, hobbies: ROADS });
  assert.equal(meh.next, undefined, 'nothing is suggested after a visit that went badly');
  const loved = await logVisit(client, { candidateId: 'rep-past', outcome: 'loved', now: NOW, hobbies: ROADS });
  assert.deepEqual([loved.next.hobbyId, loved.next.name, loved.next.level, loved.next.label, loved.next.candidate.id],
    ['reptiles', '爬虫', 2, '听一场讲座', 'rep-talk']);
  assert.equal((await logVisit(client, { candidateId: 'rep-past', outcome: 'loved', now: NOW })).next, undefined);
});

test('the next step then shows up in the following round and survives a reload', async (t) => {
  const client = memoryClient(t);
  await seedRoad(client);
  await castVote(client, { candidateId: 'rep-past', vote: 'want', now: NOW });
  await logVisit(client, { candidateId: 'rep-past', outcome: 'loved', now: NOW, hobbies: ROADS });
  const round = await currentRound(client, { now: NOW, hobbies: ROADS });
  const step = round.items.find((i) => i.pickedFor === 'next_step');
  assert.equal(step.id, 'rep-talk');
  assert.equal(step.why[0].code, 'next_step');
  const again = await currentRound(client, { now: NOW, hobbies: ROADS });
  const resumed = again.items.find((i) => i.id === 'rep-talk');
  assert.deepEqual([resumed.pickedFor, resumed.hobbyId, resumed.why[0].label], ['next_step', 'reptiles', '听一场讲座']);
});

test('hobbyRoads shows where the person stands and what each step offers', async (t) => {
  const client = memoryClient(t);
  await seedRoad(client);
  let [road] = await hobbyRoads(client, { now: NOW, hobbies: ROADS });
  assert.deepEqual([road.started, road.level, road.steps.map((s) => s.candidates.map((c) => c.id))],
    [false, 0, [['rep-next'], ['rep-talk']]], 'the ended one is not on offer');
  assert.equal(road.steps[0].candidates[0].blurb, '冬天那场爬虫即卖会');

  await castVote(client, { candidateId: 'rep-past', vote: 'want', now: NOW });
  await logVisit(client, { candidateId: 'rep-past', outcome: 'fine', now: NOW, hobbies: ROADS });
  await castVote(client, { candidateId: 'rep-next', vote: 'no', now: NOW });
  await castVote(client, { candidateId: 'rep-talk', vote: 'want', now: NOW });
  [road] = await hobbyRoads(client, { now: NOW, hobbies: ROADS });
  assert.deepEqual([road.started, road.went, road.level], [true, 1, 1]);
  assert.deepEqual(road.visited.map((v) => [v.id, v.outcome, v.level]), [['rep-past', 'fine', 1]]);
  assert.deepEqual(road.steps.map((s) => s.candidates.map((c) => [c.id, c.wanted])), [[], [['rep-talk', true]]],
    'a refused candidate is gone; a wanted one stays, marked');
});

test('hobby roads are separate per member', async (t) => {
  const client = memoryClient(t);
  await seedRoad(client);
  const friend = await createMember(client, { name: 'friend', now: NOW });
  const theirs = clientFor(client, { role: 'member', id: friend.id });
  await castVote(theirs, { candidateId: 'rep-past', vote: 'want', now: NOW });
  await logVisit(theirs, { candidateId: 'rep-past', outcome: 'loved', now: NOW, hobbies: ROADS });
  assert.equal((await hobbyRoads(theirs, { now: NOW, hobbies: ROADS }))[0].started, true);
  assert.equal((await hobbyRoads(client, { now: NOW, hobbies: ROADS }))[0].started, false);
});

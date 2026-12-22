import test from 'node:test';
import assert from 'node:assert/strict';
import { tagWeightsFromVotes, familyWeightsFromVotes, eligibleForRound, buildRound, counterPick, whyOf } from './queue.mjs';

const vote = (tags, kind) => ({ tags, vote: kind });
const NOW = new Date('2026-08-31T00:00:00+09:00');
const cand = (overrides = {}) => ({
  id: 'x', state: 'pending', startDate: '2026-09-10', endDate: null,
  ongoing: false, tags: [], objectType: 'place', ...overrides,
});

test('a tag mostly wanted gets a positive weight, mostly refused negative', () => {
  const votes = [
    ...Array.from({ length: 6 }, () => vote(['深夜'], 'want')),
    ...Array.from({ length: 2 }, () => vote(['深夜'], 'no')),
    ...Array.from({ length: 6 }, () => vote(['亲子'], 'no')),
    ...Array.from({ length: 2 }, () => vote(['亲子'], 'want')),
  ];
  const weights = tagWeightsFromVotes(votes);
  assert.ok(weights.get('深夜') > 0);
  assert.ok(weights.get('亲子') < 0);
});

test('a tag with too few votes carries no weight at all', () => {
  // Same rule as weightsFromEvidence: a first impression is not evidence.
  const weights = tagWeightsFromVotes([vote(['怪奇'], 'want')]);
  assert.equal(weights.get('怪奇'), undefined);
});

test('weights are bounded to ±0.5 so one tag cannot dominate the score', () => {
  const votes = Array.from({ length: 50 }, () => vote(['铁道'], 'want'));
  const weights = tagWeightsFromVotes(votes);
  assert.ok(Math.abs(weights.get('铁道')) <= 0.5);
});

test('rejected, ended, and beyond-horizon candidates never enter a round', () => {
  assert.equal(eligibleForRound(cand(), new Map(), { now: NOW }), true);
  assert.equal(eligibleForRound(cand({ state: 'rejected' }), new Map(), { now: NOW }), false);
  assert.equal(eligibleForRound(cand({ startDate: '2026-08-01', endDate: '2026-08-20' }), new Map(), { now: NOW }), false);
  assert.equal(eligibleForRound(cand({ startDate: '2027-06-01' }), new Map(), { now: NOW }), false);
  assert.equal(eligibleForRound(cand({ ongoing: true, source: 'おうめオープンファクトリー2025' }), new Map(), { now: NOW }), false, 'roster of a past edition');
  assert.equal(eligibleForRound(cand({ ongoing: true, source: 'モノマチ2026' }), new Map(), { now: NOW }), true, 'this year roster stays');
  assert.equal(eligibleForRound(cand({ startDate: '2026-08-01', ongoing: true }), new Map(), { now: NOW }), true);
});

test('a single-day event stays eligible through its own day, not just at midnight', () => {
  // No endDate means "ends the day it starts" — the whole day, not 00:00:00.
  const afternoon = new Date('2026-08-31T15:00:00+09:00');
  assert.equal(eligibleForRound(cand({ startDate: '2026-08-31' }), new Map(), { now: afternoon }), true);
  assert.equal(eligibleForRound(cand({ startDate: '2026-08-30' }), new Map(), { now: afternoon }), false);
});

test('want and no are final; ok cools down for 30 days then returns', () => {
  const at = (days) => ({ votedAt: new Date(NOW.getTime() - days * 86400000).toISOString() });
  assert.equal(eligibleForRound(cand(), new Map([['x', { vote: 'want', ...at(99) }]]), { now: NOW }), false);
  assert.equal(eligibleForRound(cand(), new Map([['x', { vote: 'no', ...at(99) }]]), { now: NOW }), false);
  assert.equal(eligibleForRound(cand(), new Map([['x', { vote: 'ok', ...at(10) }]]), { now: NOW }), false);
  assert.equal(eligibleForRound(cand(), new Map([['x', { vote: 'ok', ...at(31) }]]), { now: NOW }), true);
});

const pool20 = (families) => families.flatMap((family) =>
  Array.from({ length: 20 }, (_, i) => cand({
    id: `${family}-${i}`, sourceFamily: family, score: (20 - i) / 20,
    startDate: '2026-09-10', tags: [],
  })));

test('a round is the requested size with no duplicates', () => {
  const round = buildRound(pool20(['a', 'b', 'c']), { now: NOW, size: 15 });
  assert.equal(round.length, 15);
  assert.equal(new Set(round.map((c) => c.id)).size, 15);
});

test('no family may exceed a third of the round, even with the biggest pool and best scores', () => {
  // The real failure this pins: CoRich (stage plays) outnumbers every other
  // family and outscores them on evidence, so it swallowed the nowness AND
  // score buckets. The cap holds no matter how lopsided the pool is.
  const pool = [...pool20(['theater', 'craft', 'market']),
    ...Array.from({ length: 60 }, (_, i) => cand({ id: `t-extra-${i}`, sourceFamily: 'theater', score: 5 + i }))];
  const round = buildRound(pool, { now: NOW, size: 15 });
  const byFamily = {};
  for (const c of round) byFamily[c.sourceFamily] = (byFamily[c.sourceFamily] || 0) + 1;
  for (const n of Object.values(byFamily)) assert.ok(n <= Math.ceil(15 / 3), JSON.stringify(byFamily));
  assert.equal(round.length, 15, 'the cap redistributes, it does not shrink the round');
});

test('subscribed tags fill most of the round, round-robin across tags, with a soft other-third', () => {
  const pool = [
    // Big, high-scoring unsubscribed mass (the stage-play problem in miniature).
    ...Array.from({ length: 30 }, (_, i) => cand({ id: `play-${i}`, sourceFamily: `pf-${i}`, score: 2 + i, tags: ['演剧'] })),
    ...Array.from({ length: 8 }, (_, i) => cand({ id: `night-${i}`, sourceFamily: `nf-${i}`, score: 0.1, tags: ['深夜'] })),
    ...Array.from({ length: 8 }, (_, i) => cand({ id: `weird-${i}`, sourceFamily: `wf-${i}`, score: 0.1, tags: ['怪奇'] })),
  ];
  const round = buildRound(pool, { now: NOW, size: 15, subscribedTags: ['深夜', '怪奇'] });
  assert.equal(round.length, 15);
  const subscribed = round.filter((c) => c.tags.some((t) => ['深夜', '怪奇'].includes(t)));
  const others = round.filter((c) => !c.tags.some((t) => ['深夜', '怪奇'].includes(t)));
  assert.ok(subscribed.length >= 9, `subscribed should dominate, got ${subscribed.length}`);
  assert.ok(others.length >= 2, `soft mix-in must survive, got ${others.length}`);
  // Round-robin: neither subscribed tag drowns the other.
  const nights = round.filter((c) => c.tags.includes('深夜')).length;
  const weirds = round.filter((c) => c.tags.includes('怪奇')).length;
  assert.ok(Math.abs(nights - weirds) <= 2, `深夜 ${nights} vs 怪奇 ${weirds}`);
});

test('a broad default pool shares 15 items across at most five families', () => {
  const pool = Array.from({ length: 15 }, (_, i) => cand({
    id: `family-${i}`, sourceFamily: `family-${i % 5}`, score: 100 - i,
  }));
  const round = buildRound(pool, { now: NOW, size: 15 });
  assert.equal(round.length, 15);
  const counts = new Map();
  for (const item of round) counts.set(item.sourceFamily, (counts.get(item.sourceFamily) ?? 0) + 1);
  assert.ok(Math.max(...counts.values()) <= 3, JSON.stringify(Object.fromEntries(counts)));
});

test('an explicit familyCap overrides the adaptive default', () => {
  const pool = Array.from({ length: 15 }, (_, i) => cand({
    id: `family-${i}`, sourceFamily: `family-${i % 5}`, score: 100 - i,
  }));
  const round = buildRound(pool, { now: NOW, size: 15, familyCap: 1 });
  assert.equal(round.length, 5);
});

test('comprehensive rounds cap events and exhibitions but fill with places and activities', () => {
  const pool = [
    ...Array.from({ length: 10 }, (_, i) => cand({
      id: `event-${i}`, objectType: 'event', sourceFamily: `event-${i}`, score: 100 - i,
    })),
    ...Array.from({ length: 8 }, (_, i) => cand({
      id: `exhibition-${i}`, objectType: 'exhibition', sourceFamily: `exhibition-${i}`,
      startDate: '2026-09-10', endDate: '2026-09-20', score: 50 - i,
    })),
    ...Array.from({ length: 4 }, (_, i) => cand({
      id: `place-${i}`, objectType: 'place', sourceFamily: `place-${i}`, score: 1,
    })),
    ...Array.from({ length: 4 }, (_, i) => cand({
      id: `activity-${i}`, objectType: 'activity', sourceFamily: `activity-${i}`, score: 1,
    })),
  ];
  const round = buildRound(pool, { now: NOW, size: 15 });
  const counts = round.reduce((all, item) => ({ ...all, [item.objectType]: (all[item.objectType] ?? 0) + 1 }), {});
  assert.equal(round.length, 15);
  assert.equal(counts.event, 8, JSON.stringify(counts));
  assert.ok((counts.exhibition ?? 0) <= 3, JSON.stringify(counts));
  assert.equal((counts.place ?? 0) + (counts.activity ?? 0), 4, JSON.stringify(counts));
});

test('tag-focused rounds do not shorten when all picks share one type', () => {
  const pool = Array.from({ length: 15 }, (_, i) => cand({
    id: `exhibition-${i}`, objectType: 'exhibition', sourceFamily: `family-${i}`,
    startDate: '2026-09-10', endDate: '2026-09-20', tags: ['art'], score: 10 - i,
  }));
  const round = buildRound(pool, { now: NOW, size: 15, tag: 'art' });
  assert.equal(round.length, 15);
  assert.equal(new Set(round.map((item) => item.objectType)).size, 1);
});

test('with no subscriptions the round works as before', () => {
  const round = buildRound(pool20(['a', 'b', 'c']), { now: NOW, size: 15, subscribedTags: [] });
  assert.equal(round.length, 15);
});

test('subscribed picks are labeled, and a subscribed closing keeps its nowness label', () => {
  const pool = [
    ...Array.from({ length: 10 }, (_, i) => cand({ id: `night-${i}`, sourceFamily: `nf-${i}`, score: 0.1, tags: ['深夜'] })),
    cand({ id: 'closing-night', sourceFamily: 'cf', score: 0, changeType: 'closing', tags: ['深夜'] }),
    ...Array.from({ length: 10 }, (_, i) => cand({ id: `other-${i}`, sourceFamily: `of-${i}`, score: 1, tags: ['演剧'] })),
  ];
  const round = buildRound(pool, { now: NOW, size: 12, subscribedTags: ['深夜'] });
  assert.ok(round.some((c) => c.pickedFor === 'subscribed'));
  const closing = round.find((c) => c.id === 'closing-night');
  assert.ok(closing, 'a closing inside the subscription must make the round');
  assert.equal(closing.pickedFor, 'nowness');
});

test('a closing candidate outranks its equals into the round', () => {
  const pool = [...pool20(['a']), cand({ id: 'closing', sourceFamily: 'a', score: 0, changeType: 'closing' })];
  const round = buildRound(pool, { now: NOW, size: 15 });
  assert.ok(round.some((c) => c.id === 'closing'));
});

test('a tag filter narrows the round to that tag only', () => {
  const pool = [
    ...pool20(['a']),
    cand({ id: 'night-1', sourceFamily: 'b', score: 0.1, tags: ['深夜'] }),
    cand({ id: 'night-2', sourceFamily: 'b', score: 0.2, tags: ['深夜'] }),
  ];
  const round = buildRound(pool, { now: NOW, size: 15, tag: '深夜' });
  assert.deepEqual(round.map((c) => c.id).sort(), ['night-1', 'night-2']);
});

test('voted candidates are excluded and tag weights reorder the rest', () => {
  const votesById = new Map([['a-0', { vote: 'no', votedAt: NOW.toISOString() }]]);
  const weights = new Map([['怪奇', 0.5]]);
  // 'weird' sits in its own family: the family cap would (correctly) block a
  // 21st candidate of family a, and that is not what this test is about.
  const pool = [...pool20(['a']), cand({ id: 'weird', sourceFamily: 'b', score: 0.05, tags: ['怪奇'] })];
  const round = buildRound(pool, { now: NOW, size: 10, votesById, tagWeights: weights });
  assert.ok(!round.some((c) => c.id === 'a-0'));
  assert.ok(round.some((c) => c.id === 'weird'), 'the learned tag lifts a low-score candidate in');
});

test('each pick says why it was picked', () => {
  const round = buildRound(pool20(['a', 'b']), { now: NOW, size: 12 });
  for (const c of round) assert.ok(['nowness', 'score', 'diversity', 'exploration', 'subscribed'].includes(c.pickedFor), c.pickedFor);
});

test('title hits on the watchlist are exempt from the family and type caps', () => {
  const watchlist = { entries: [{ id: 'uketsu', names: { ja: '雨穴' }, aliases: [] }] };
  const row = (id, extra = {}) => ({
    id, title: id, startDate: '2026-12-01', endDate: '2026-12-31', tags: ['x'],
    sourceFamily: 'other', objectType: 'place', score: 0.1, ...extra,
  });
  const pool = [
    ...Array.from({ length: 7 }, (_, i) => row(`hit${i}`, { title: `雨穴 ${i}`, sourceFamily: 'press_release', objectType: 'event', score: 2 })),
    ...Array.from({ length: 6 }, (_, i) => row(`pr${i}`, { sourceFamily: 'press_release', score: 1 })),
    row('mention', { description: '関連：雨穴', sourceFamily: 'press_release', score: 1.5 }),
    ...['a', 'b', 'c', 'd'].flatMap((f) => Array.from({ length: 5 }, (_, i) => row(`${f}${i}`, { sourceFamily: f }))),
  ];
  const now = '2026-12-20T00:00:00+09:00';
  const capped = buildRound(pool, { now, size: 15 });
  assert.equal(capped.filter((c) => c.sourceFamily === 'press_release').length, 3);
  const round = buildRound(pool, { now, size: 15, watchlist });
  assert.equal(round.filter((c) => c.id.startsWith('hit')).length, 7, 'all seven title hits make the round');
  // They count towards the cap, so the rest of their family waits — including
  // the description-only mention, which gets no exemption.
  assert.equal(round.filter((c) => c.sourceFamily === 'press_release').length, 7);
  assert.equal(round.length, 15);
});

test('family weights lift a family wanted more often than average and sink one wanted less', () => {
  const votes = [
    ...Array.from({ length: 8 }, () => ({ family: 'stage', vote: 'no' })),
    ...Array.from({ length: 3 }, () => ({ family: 'hall', vote: 'want' })),
    ...Array.from({ length: 2 }, () => ({ family: 'hall', vote: 'no' })),
    { family: 'rare', vote: 'want' },   // under the minimum: no weight
    { family: null, vote: 'want' },     // candidate gone from the mirror: counts in the base only
  ];
  const weights = familyWeightsFromVotes(votes);
  assert.ok(weights.get('stage') < 0);
  assert.ok(weights.get('hall') > 0);
  assert.equal(weights.has('rare'), false);
  assert.equal(weights.size, 2);
  for (const w of weights.values()) assert.ok(w >= -0.5 && w <= 0.5);
});

test('a family rejected almost every time is sunk hard even when most votes are "no" anyway', () => {
  // The 2026-12-15 shape: 5 wants in 61 votes, one family holding 41 of the 52 "no".
  const votes = [
    { family: 'stage', vote: 'want' }, { family: 'stage', vote: 'ok' },
    ...Array.from({ length: 41 }, () => ({ family: 'stage', vote: 'no' })),
    { family: 'hall', vote: 'want' }, { family: 'hall', vote: 'ok' },
    ...Array.from({ length: 4 }, () => ({ family: 'hall', vote: 'no' })),
    ...Array.from({ length: 3 }, () => ({ family: null, vote: 'want' })),
    ...Array.from({ length: 9 }, () => ({ family: null, vote: 'no' })),
  ];
  const weights = familyWeightsFromVotes(votes);
  assert.ok(weights.get('stage') < -0.3, `got ${weights.get('stage')}`);
  assert.ok(weights.get('hall') > 0.1 && weights.get('hall') < 0.3, `got ${weights.get('hall')}`);
});

test('with no "want" at all there is no average to compare against, so no family is weighted', () => {
  const votes = Array.from({ length: 10 }, () => ({ family: 'stage', vote: 'no' }));
  assert.equal(familyWeightsFromVotes(votes).get('stage'), 0);
});

test('nowness reaches four weeks ahead, not two', () => {
  const row = (id, startDate, score) => ({ id, title: id, startDate, tags: ['x'], sourceFamily: id, objectType: 'place', score });
  const pool = [row('in-three-weeks', '2026-09-22', 0.1), ...Array.from({ length: 8 }, (_, i) => row(`far${i}`, '2026-12-01', 1))];
  const round = buildRound(pool, { now: NOW, size: 6 });
  assert.equal(round.find((c) => c.id === 'in-three-weeks')?.pickedFor, 'nowness');
  assert.equal(buildRound(pool, { now: NOW, size: 6, nownessDays: 14 }).find((c) => c.id === 'in-three-weeks')?.pickedFor !== 'nowness', true);
});

test('a family weight reorders candidates that otherwise tie', () => {
  const row = (id, sourceFamily) => ({
    id, title: id, startDate: '2027-03-01', tags: ['x'], sourceFamily, objectType: 'place', score: 0.3,
  });
  const pool = [row('a-stage', 'stage'), row('b-hall', 'hall')];
  const now = '2026-12-20T00:00:00+09:00';
  assert.deepEqual(buildRound(pool, { now, size: 2 }).map((c) => c.id), ['a-stage', 'b-hall']);
  const familyWeights = new Map([['stage', -0.1], ['hall', 0.1]]);
  assert.deepEqual(buildRound(pool, { now, size: 2, familyWeights }).map((c) => c.id), ['b-hall', 'a-stage']);
});

const counterPool = () => {
  const row = (id, extra = {}) => ({
    id, title: id, startDate: '2026-09-20', tags: ['x'], sourceFamily: 'other', objectType: 'place', score: 0.3, ...extra,
  });
  return [
    ...Array.from({ length: 20 }, (_, i) => row(`stage${i}`, { sourceFamily: 'stage', popularity: i + 1, score: 0 })),
    row('stage-hit', { sourceFamily: 'stage', popularity: 300, score: 0 }),
    ...['a', 'b', 'c', 'd', 'e'].flatMap((f) => Array.from({ length: 6 }, (_, i) => row(`${f}${i}`, { sourceFamily: f }))),
  ];
};

test('the counter-recommendation is the most-loved card of a family the person votes down', () => {
  const eligible = counterPool();
  const pick = counterPick(eligible, new Map([['stage', -0.3]]));
  assert.equal(pick.candidate.id, 'stage-hit');
  assert.deepEqual(pick.note, { popularity: 300, familySize: 21 });
  assert.equal(counterPick(eligible, new Map([['stage', 0.2]])), null, 'a liked family needs no counter');
  assert.equal(counterPick(eligible, new Map()), null);
  const quiet = eligible.filter((c) => c.id !== 'stage-hit').map((c) => ({ ...c, popularity: Math.min(c.popularity ?? 0, 9) || null }));
  assert.equal(counterPick(quiet, new Map([['stage', -0.3]])), null, 'nothing loved enough to be worth showing');
});

test('a round carries one counter card, last, in place of one exploration slot', () => {
  const familyWeights = new Map([['stage', -0.3]]);
  const round = buildRound(counterPool(), { now: NOW, size: 15, familyWeights });
  assert.equal(round.length, 15);
  assert.equal(round.at(-1).id, 'stage-hit');
  assert.equal(round.at(-1).pickedFor, 'counter');
  assert.deepEqual(round.at(-1).counterNote, { popularity: 300, familySize: 21 });
  assert.equal(round.filter((c) => c.pickedFor === 'counter').length, 1);
  assert.equal(buildRound(counterPool(), { now: NOW, size: 15 }).some((c) => c.pickedFor === 'counter'), false);
  assert.equal(buildRound(counterPool(), { now: NOW, size: 15, familyWeights, tag: 'x' }).some((c) => c.pickedFor === 'counter'), false,
    'a themed round is not the place for it');
});

test('a "no" on a counter card does not sink its family further; a "want" on one counts', () => {
  const history = [
    ...Array.from({ length: 6 }, () => ({ family: 'stage', vote: 'no' })),
    ...Array.from({ length: 2 }, () => ({ family: 'stage', vote: 'want' })),
    ...Array.from({ length: 4 }, () => ({ family: 'hall', vote: 'want' })),
    ...Array.from({ length: 4 }, () => ({ family: 'hall', vote: 'no' })),
  ];
  const before = familyWeightsFromVotes(history).get('stage');
  const refused = [...history, ...Array.from({ length: 10 }, () => ({ family: 'stage', vote: 'no', counter: true }))];
  assert.equal(familyWeightsFromVotes(refused).get('stage'), before);
  const converted = [...history, { family: 'stage', vote: 'want', counter: true }];
  assert.ok(familyWeightsFromVotes(converted).get('stage') > before);
});

test('uncapped watchlist picks stop at the exempt limit; the rest wait for the next round', () => {
  const watchlist = { entries: [{ id: 'uketsu', names: { ja: '雨穴' }, aliases: [] }] };
  const row = (id, extra = {}) => ({
    id, title: id, startDate: '2026-09-20', tags: ['x'], sourceFamily: 'other', objectType: 'place', score: 0.1, ...extra,
  });
  const pool = [
    ...Array.from({ length: 12 }, (_, i) => row(`hit${String(i).padStart(2, '0')}`, { title: `雨穴 ${i}`, sourceFamily: 'press_release', score: 2 })),
    ...['a', 'b', 'c', 'd'].flatMap((f) => Array.from({ length: 5 }, (_, i) => row(`${f}${i}`, { sourceFamily: f }))),
  ];
  const round = buildRound(pool, { now: NOW, size: 15, watchlist });
  // 8 exempt, then the family cap (3 of 15 across five families) is already spent.
  assert.equal(round.filter((c) => c.id.startsWith('hit')).length, 8);
  assert.equal(round.length, 15);
  assert.equal(buildRound(pool, { now: NOW, size: 15, watchlist, exemptLimit: 12 }).filter((c) => c.id.startsWith('hit')).length, 12);
});

test('whyOf names the reasons a card is in the round, as codes', () => {
  const watchlist = { entries: [{ id: 'uketsu', names: { ja: '雨穴', zh: '雨穴' }, aliases: [] }] };
  const item = cand({
    title: '雨穴展', startDate: '2026-09-03', sourceFamily: 'halls', tags: ['怪奇', '市集'], pickedFor: 'score',
  });
  assert.deepEqual(whyOf(item, {
    now: NOW, watchlist, tagWeights: new Map([['怪奇', 0.2], ['市集', -0.1]]), familyWeights: new Map([['halls', 0.15]]),
  }), [
    { code: 'watchlist', name: '雨穴' },
    { code: 'soon', days: 3, span: 1 },
    { code: 'family' },
    { code: 'tags', tags: ['怪奇'] },
  ]);
});

test('whyOf tells a passing mention, a closing, a run about to end and an exploration slot apart', () => {
  const watchlist = { entries: [{ id: 'gits', names: { ja: '攻殻機動隊' }, aliases: [] }] };
  const mention = cand({ title: '講演会', description: '関連：攻殻機動隊', startDate: '2026-12-01' });
  assert.deepEqual(whyOf(mention, { now: NOW, watchlist }), [{ code: 'mention', name: '攻殻機動隊' }]);

  const closing = cand({ startDate: '2026-09-05', changeType: 'closing', pickedFor: 'exploration' });
  assert.deepEqual(whyOf(closing, { now: NOW }), [{ code: 'closing', days: 5 }, { code: 'unexplored' }]);
  assert.deepEqual(whyOf(cand({ startDate: '2026-08-01', changeType: 'closing' }), { now: NOW }), [{ code: 'closing' }]);
  const running = cand({ startDate: '2026-08-01', endDate: '2026-09-05' });
  assert.deepEqual(whyOf(running, { now: NOW }), [{ code: 'ending', days: 5 }]);

  assert.deepEqual(whyOf(cand({ startDate: '2026-09-01', endDate: '2026-09-03' }), { now: NOW }), [{ code: 'soon', days: 1, span: 3 }]);
  assert.deepEqual(whyOf(cand({ ongoing: true, startDate: '2026-01-01' }), { now: NOW }), []);
  assert.deepEqual(whyOf(cand({ startDate: '2026-12-01' }), { now: NOW }), [], 'far off, nothing learned: no reason to invent');
});

test('a once-a-year event enters nowness 45 days out, ahead of ordinary soon items', () => {
  const annual = { entries: [{ id: 'boro', name: '世田谷ボロ市', match: ['ボロ市'] }] };
  const filler = Array.from({ length: 12 }, (_, i) => cand({
    id: `f${i}`, sourceFamily: `fam${i}`, startDate: '2026-09-05', score: 1,
  }));
  const boro = cand({ id: 'boro', title: '世田谷ボロ市', sourceFamily: 'city', startDate: '2026-10-10', score: 0 });
  const far = cand({ id: 'far', title: '世田谷ボロ市（来年）', sourceFamily: 'city2', startDate: '2026-11-30', score: 0 });
  const without = buildRound([...filler, boro, far], { now: NOW, size: 6 });
  assert.ok(!without.some((c) => c.id === 'boro'), 'six better-scored items fill the round');
  const round = buildRound([...filler, boro, far], { now: NOW, size: 6, annual });
  assert.deepEqual([round[0].id, round[0].pickedFor], ['boro', 'nowness']);
  assert.ok(!round.some((c) => c.id === 'far'), 'beyond the lead time it waits its turn');
  assert.deepEqual(whyOf(round[0], { now: NOW, annual }), [{ code: 'annual', name: '世田谷ボロ市' }, { code: 'soon', days: 40, span: 1 }]);
});

test('a counter card gets no reasons of its own', () => {
  const item = cand({ startDate: '2026-09-01', pickedFor: 'counter', changeType: 'closing' });
  assert.deepEqual(whyOf(item, { now: NOW }), []);
});

// Hobby roads (lib/hobby.mjs): two more kinds of pick.
const ROADS = {
  entries: [
    { id: 'reptiles', name: { zh: '爬虫' }, match: { titleTerms: ['爬虫'] },
      steps: [{ level: 1, label: '逛一次即卖会', hint: '看一圈就走' }, { level: 2, label: '听一场讲座' }] },
    { id: 'birds', name: { zh: '鸟' }, match: { titleTerms: ['鳥'] }, steps: [{ level: 1, label: '逛鳥フェス', hint: '很好逛' }] },
  ],
};
const roadPool = () => [
  ...pool20(['a', 'b', 'c', 'd', 'e']),
  cand({ id: 'rep1', title: '爬虫フェア', sourceFamily: 'h', objectType: 'event', startDate: '2026-12-01', score: -5 }),
  cand({ id: 'rep2', title: '爬虫講座', sourceFamily: 'h', objectType: 'event', tags: ['参与'], startDate: '2026-12-20', score: -5 }),
  cand({ id: 'bird1', title: '鳥フェス', sourceFamily: 'h', objectType: 'event', startDate: '2026-12-05', score: -5 }),
];
const wentTo = (title, outcome = 'loved') => [{ candidate: { id: 'old', title, objectType: 'event' }, outcome, answeredAt: '2026-08-01' }];

test('a started hobby puts its next step in the round, past the caps, with its reason', () => {
  const round = buildRound(roadPool(), { now: NOW, hobbies: ROADS, visits: wentTo('爬虫フェア 夏') });
  const step = round.find((c) => c.pickedFor === 'next_step');
  assert.equal(step.id, 'rep2', 'one step up beats the same step');
  assert.equal(step.hobbyId, 'reptiles');
  assert.equal(round.length, 15);
  assert.deepEqual(whyOf(step, { now: NOW, hobbies: ROADS })[0],
    { code: 'next_step', hobbyId: 'reptiles', name: '爬虫', level: 2, label: '听一场讲座' });
  // The other hobby is not started, so it is offered once, as an exploration slot.
  const tryOnce = round.filter((c) => c.pickedFor === 'try_once');
  assert.deepEqual(tryOnce.map((c) => [c.id, c.hobbyId]), [['bird1', 'birds']]);
  assert.deepEqual(whyOf(tryOnce[0], { now: NOW, hobbies: ROADS })[0],
    { code: 'try_once', hobbyId: 'birds', name: '鸟', level: 1, label: '逛鳥フェス', hint: '很好逛' });
});

test('without visits there is no next step, and one try-once at most', () => {
  const round = buildRound(roadPool(), { now: NOW, hobbies: ROADS });
  assert.equal(round.some((c) => c.pickedFor === 'next_step'), false);
  assert.deepEqual(round.filter((c) => c.pickedFor === 'try_once').map((c) => c.id), ['rep1']);
  const plain = buildRound(roadPool(), { now: NOW });
  assert.equal(plain.some((c) => ['next_step', 'try_once'].includes(c.pickedFor)), false);
});

test('a hobby that went badly twice stays quiet, and themed rounds carry no hobby picks', () => {
  const twice = [
    { candidate: { id: 'o1', title: '爬虫フェア' }, outcome: 'loved', answeredAt: '2026-06-01' },
    { candidate: { id: 'o2', title: '爬虫フェア' }, outcome: 'meh', answeredAt: '2026-07-01' },
    { candidate: { id: 'o3', title: '爬虫フェア' }, outcome: 'meh', answeredAt: '2026-08-01' },
  ];
  const quiet = buildRound(roadPool(), { now: NOW, hobbies: ROADS, visits: twice });
  assert.equal(quiet.some((c) => c.hobbyId === 'reptiles'), false);
  const themed = buildRound(roadPool().map((c) => ({ ...c, tags: ['市集'] })), { now: NOW, tag: '市集', hobbies: ROADS, visits: wentTo('爬虫フェア') });
  assert.equal(themed.some((c) => c.hobbyId), false);
});

test('a try-once the person refused is not offered again; the next hobby gets the slot', () => {
  const votesById = new Map([['rep1', { vote: 'no', votedAt: '2026-08-30T00:00:00Z' }]]);
  const round = buildRound(roadPool(), { now: NOW, hobbies: ROADS, votesById });
  assert.deepEqual(round.filter((c) => c.pickedFor === 'try_once').map((c) => c.id), ['bird1']);
});

test('standing places are held to three a round, and the round is not topped up with more', () => {
  const dated = Array.from({ length: 4 }, (_, i) => cand({ id: `d${i}`, objectType: 'event', sourceFamily: `fd${i}`, score: 0.1 }));
  const places = Array.from({ length: 20 }, (_, i) => cand({ id: `p${String(i).padStart(2, '0')}`, ongoing: true, startDate: '2026-08-30', sourceFamily: `fp${i}`, score: 0.9 }));
  const round = buildRound([...dated, ...places], { now: NOW, size: 15 });
  assert.equal(round.filter((c) => c.ongoing).length, 3);
  assert.equal(round.filter((c) => !c.ongoing).length, 4, 'every dated event still makes it');
  assert.equal(round.length, 7, 'short of dated events means a shorter round');
  assert.equal(buildRound(places, { now: NOW, size: 15, ongoingLimit: 5 }).length, 5);
});

test('show stalls stay out of the queue', () => {
  const stall = cand({ id: 'stall', ongoing: true, source: '東京ミネラルショー' });
  assert.equal(eligibleForRound(stall, new Map(), { now: NOW }), false);
});

test('with places capped, the rest of the round goes to dated events past the type limit', () => {
  const dated = Array.from({ length: 30 }, (_, i) => cand({ id: `d${String(i).padStart(2, '0')}`, objectType: 'event', sourceFamily: `fd${i % 10}`, score: 0.1 }));
  const places = Array.from({ length: 10 }, (_, i) => cand({ id: `p${i}`, ongoing: true, startDate: '2026-08-30', sourceFamily: `fp${i}`, score: 0.9 }));
  const round = buildRound([...dated, ...places], { now: NOW, size: 15 });
  assert.equal(round.length, 15);
  assert.equal(round.filter((c) => c.ongoing).length, 3);
});

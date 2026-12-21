import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  validateHobbies, hobbiesOf, levelOf, progressOf, nextStep, planHobbies, roadmapOf, MAX_NEXT_STEPS,
} from './hobby.mjs';

const REPTILES = {
  id: 'reptiles', name: { zh: '爬虫' }, match: { titleTerms: ['爬虫', 'BLACK OUT'] },
  steps: [{ level: 1, label: '逛一次' }, { level: 2, label: '听讲座' }, { level: 3, label: '专门店' }],
};
const GAMES = {
  id: 'games', name: { zh: '解谜' }, match: { sources: ['マダミスマニア'], titleTerms: ['謎解き'] },
  steps: [
    { level: 1, label: '街头解谜', match: { titleTerms: ['街歩き'] } },
    { level: 2, label: '限时脱出' },
    { level: 3, label: '常去的店', match: { sources: ['マダミスマニア'] } },
  ],
};
const TALK = { id: 'talk', name: { zh: 'talk' }, match: { families: ['talk_live'] }, steps: [{ level: 1, label: '听一场' }] };
const HOBBIES = { entries: [REPTILES, GAMES, TALK] };

const fair = (id, startDate, extra = {}) => ({ id, title: `爬虫フェア ${id}`, startDate, tags: ['市集'], objectType: 'event', ...extra });
const visit = (candidate, outcome, answeredAt) => ({ candidate, outcome, answeredAt });

test('the shipped hobby list is valid', () => {
  const data = JSON.parse(readFileSync(new URL('../data/hobbies.json', import.meta.url), 'utf8'));
  assert.doesNotThrow(() => validateHobbies(data));
  assert.ok(data.entries.length >= 5);
});

test('validateHobbies names the problem', () => {
  const entry = (patch) => ({ entries: [{ ...REPTILES, ...patch }] });
  assert.throws(() => validateHobbies(entry({ id: 'Bad Id' })), /kebab-case/);
  assert.throws(() => validateHobbies({ entries: [REPTILES, REPTILES] }), /duplicate/);
  assert.throws(() => validateHobbies(entry({ name: {} })), /name\.zh/);
  assert.throws(() => validateHobbies(entry({ match: { titleTerms: [] } })), /match needs/);
  assert.throws(() => validateHobbies(entry({ steps: [{ level: 2, label: 'x' }] })), /numbered/);
  assert.throws(() => validateHobbies(entry({ steps: [{ level: 1 }] })), /label/);
  assert.throws(() => validateHobbies(entry({ steps: [{ level: 1, label: 'x', match: {} }] })), /match is empty/);
});

test('a candidate belongs to a hobby by title term, source, family or tag', () => {
  const ids = (c) => hobbiesOf(c, HOBBIES).map((h) => h.id);
  assert.deepEqual(ids({ title: '≪ＢＬＡＣＫ　ＯＵＴ！≫' }), ['reptiles'], 'width and spacing are ignored');
  assert.deepEqual(ids({ title: 'ジョイマダ', source: 'マダミスマニア' }), ['games']);
  assert.deepEqual(ids({ title: 'なにか', sourceFamily: 'talk_live' }), ['talk']);
  assert.deepEqual(ids({ title: '爬虫と謎解き' }), ['reptiles', 'games']);
  assert.deepEqual(ids({ title: '普通の展覧会' }), []);
  assert.deepEqual(hobbiesOf({ title: 'x', tags: ['动手'] }, { entries: [{ ...TALK, match: { tags: ['动手'] } }] }).length, 1);
});

test('levelOf: a step that names its candidates wins, otherwise the rule of thumb', () => {
  assert.equal(levelOf({ title: '吉祥寺謎解き街歩き', tags: ['参与'] }, GAMES), 1);
  assert.equal(levelOf({ title: 'ジョイマダ', source: 'マダミスマニア', objectType: 'event' }, GAMES), 3);
  assert.equal(levelOf({ title: '謎解きイベント', tags: ['参与'] }, GAMES), 2);
  assert.equal(levelOf(fair('a', '2027-01-10'), REPTILES), 1);
  assert.equal(levelOf(fair('a', '2027-01-10', { tags: ['动手'] }), REPTILES), 2);
  assert.equal(levelOf(fair('a', '2027-01-10', { objectType: 'place' }), REPTILES), 3);
  assert.equal(levelOf(fair('a', '2027-01-10', { objectType: 'place' }), TALK), 1, 'never past the last step');
});

test('progressOf counts what was liked and goes quiet after two dislikes in a row', () => {
  const none = progressOf(REPTILES, []);
  assert.deepEqual([none.started, none.went, none.level, none.quiet], [false, 0, 0, false]);

  const one = progressOf(REPTILES, [
    visit(fair('a', '2026-10-01'), 'loved', '2026-10-02'),
    visit(fair('b', '2026-11-01'), 'missed', '2026-11-02'),
    visit({ id: 'z', title: '無関係' }, 'loved', '2026-11-03'),
  ]);
  assert.deepEqual([one.started, one.went, one.level, one.quiet], [true, 1, 1, false]);
  assert.deepEqual(one.visited.map((v) => v.candidate.id), ['a'], 'missed and unrelated visits are not on the road');

  const quiet = progressOf(REPTILES, [
    visit(fair('a', '2026-10-01'), 'loved', '2026-10-02'),
    visit(fair('b', '2026-11-01'), 'meh', '2026-11-02'),
    visit(fair('c', '2026-12-01'), 'meh', '2026-12-02'),
  ]);
  assert.equal(quiet.quiet, true);
  const back = progressOf(REPTILES, [...quiet.visited, visit(fair('d', '2026-12-10'), 'fine', '2026-12-11')]);
  assert.equal(back.quiet, false, 'a visit that went fine ends the silence');
  assert.equal(progressOf(REPTILES, [visit(fair('b', '2026-11-01'), 'meh', '2026-11-02')]).started, false);
});

test('nextStep prefers one step up, then the same step, soonest first', () => {
  const started = progressOf(REPTILES, [visit(fair('a', '2026-10-01'), 'loved', '2026-10-02')]);
  const same1 = fair('s1', '2027-02-01');
  const same2 = fair('s2', '2027-01-15');
  const up = fair('u', '2027-03-01', { tags: ['动手'] });
  const far = fair('f', '2027-01-01', { objectType: 'place' });
  assert.equal(nextStep(REPTILES, started, [same1, same2, up, far]).candidate.id, 'u');
  assert.deepEqual(nextStep(REPTILES, started, [same1, same2, far]), { candidate: same2, level: 1 });
  assert.equal(nextStep(REPTILES, started, [far]), null, 'two steps up is not the next step');
  assert.equal(nextStep(REPTILES, progressOf(REPTILES, []), [same1]), null, 'not started');
  assert.equal(nextStep(REPTILES, { ...started, quiet: true }, [same1]), null);
});

test('planHobbies: next steps for started hobbies, try-once for the rest', () => {
  const visits = [visit(fair('a', '2026-10-01'), 'loved', '2026-10-02')];
  const eligible = [
    fair('a', '2026-10-01'), // already been: never offered again
    fair('b', '2027-01-20'),
    { id: 'g1', title: '謎解き街歩き', startDate: '2027-01-05' },
    { id: 'g2', title: '謎解き脱出', startDate: '2027-01-02', tags: ['参与'] },
    { id: 't1', title: 'トーク', sourceFamily: 'talk_live', startDate: '2027-01-03' },
  ];
  const plan = planHobbies(eligible, { hobbies: HOBBIES, visits });
  assert.deepEqual(plan.nextSteps.map((s) => [s.hobbyId, s.candidate.id, s.level]), [['reptiles', 'b', 1]]);
  assert.deepEqual(plan.tryOnce.map((s) => [s.hobbyId, s.candidate.id]), [['games', 'g1'], ['talk', 't1']],
    'only first-step candidates, hobbies in file order when equally unseen');
});

test('planHobbies: a hobby already shown yields to one never shown', () => {
  const all = [
    { id: 'g0', title: '謎解き街歩き 前回', startDate: '2026-12-01' },
    { id: 'g1', title: '謎解き街歩き', startDate: '2027-01-05' },
    { id: 't1', title: 'トーク', sourceFamily: 'talk_live', startDate: '2027-01-03' },
  ];
  const plan = planHobbies(all.slice(1), { hobbies: HOBBIES, all, seenIds: new Set(['g0']) });
  assert.deepEqual(plan.tryOnce.map((s) => s.hobbyId), ['talk', 'games']);
});

test('planHobbies: at most two next steps, the hobby visited most recently first, no candidate twice', () => {
  const both = { id: 'x', title: '爬虫と謎解き街歩き', startDate: '2027-01-01' };
  const visits = [
    visit(fair('a', '2026-10-01'), 'loved', '2026-10-02'),
    visit({ id: 'g0', title: '謎解き街歩き' }, 'fine', '2026-11-02'),
    visit({ id: 't0', title: 'トーク', sourceFamily: 'talk_live' }, 'loved', '2026-09-02'),
  ];
  const eligible = [both, fair('b', '2027-02-01'), { id: 't1', title: 'トーク2', sourceFamily: 'talk_live', startDate: '2027-01-03' }];
  const plan = planHobbies(eligible, { hobbies: HOBBIES, visits });
  assert.equal(plan.nextSteps.length, MAX_NEXT_STEPS);
  assert.deepEqual(plan.nextSteps.map((s) => [s.hobbyId, s.candidate.id]), [['games', 'x'], ['reptiles', 'b']]);
  assert.deepEqual(plan.tryOnce, [], 'every hobby here is started');
  assert.deepEqual(planHobbies(eligible, {}), { nextSteps: [], tryOnce: [] });
});

test('roadmapOf lists each step with what is on offer and keeps empty steps', () => {
  const visits = [visit(fair('a', '2026-10-01'), 'loved', '2026-10-02')];
  const upcoming = [fair('a', '2026-10-01'), fair('c', '2027-03-01'), fair('b', '2027-01-20'), { id: 'z', title: '無関係', startDate: '2027-01-01' }];
  const map = roadmapOf(REPTILES, { visits, upcoming, perStep: 1 });
  assert.deepEqual([map.id, map.started, map.went, map.level], ['reptiles', true, 1, 1]);
  assert.deepEqual(map.steps.map((s) => [s.level, s.total, s.candidates.map((c) => c.id)]), [[1, 2, ['b']], [2, 0, []], [3, 0, []]]);
  assert.deepEqual(map.visited.map((v) => v.candidate.id), ['a']);
});

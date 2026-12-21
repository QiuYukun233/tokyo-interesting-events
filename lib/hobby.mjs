/**
 * Hobby roadmaps (docs/七个方向的实现设计.md §3).
 *
 * A hobby is a hand-written entry in data/hobbies.json: how to recognise its
 * candidates, and the few steps from "walk through once" to "have a regular
 * place". The queue offers one next step at a time to someone already on the
 * road, and one "try it once" for a road not started.
 *
 * Everything here is pure. Progress is not stored: it is the visits answered
 * loved/fine among a hobby's candidates, computed on demand.
 */
import { normalizeForMatch } from './watchlist.mjs';
import { objectTypeFor } from './object-type.mjs';

/** A round carries at most this many next steps, one per hobby. */
export const MAX_NEXT_STEPS = 2;
/** This many "didn't like it" answers in a row and the hobby goes quiet. */
export const QUIET_AFTER_MEH = 2;

const WENT = new Set(['loved', 'fine']);
const startOf = (c) => String(c.startDate ?? '9999-12-31');

/** Checks the shape of data/hobbies.json; throws on the first problem. */
export function validateHobbies(data = {}) {
  const seen = new Set();
  for (const entry of data.entries ?? []) {
    if (!/^[a-z0-9-]+$/.test(entry.id ?? '')) throw new Error(`hobby id must be kebab-case: ${entry.id}`);
    if (seen.has(entry.id)) throw new Error(`duplicate hobby id: ${entry.id}`);
    seen.add(entry.id);
    if (!entry.name?.zh) throw new Error(`${entry.id}: name.zh is required`);
    if (!hasRule(entry.match)) throw new Error(`${entry.id}: match needs sources, families, tags or titleTerms`);
    const levels = (entry.steps ?? []).map((step) => step.level);
    if (!levels.length || levels.some((level, i) => level !== i + 1)) {
      throw new Error(`${entry.id}: steps must be numbered 1, 2, 3… in order`);
    }
    for (const step of entry.steps) {
      if (!step.label) throw new Error(`${entry.id}: step ${step.level} needs a label`);
      if (step.match !== undefined && !hasRule(step.match)) throw new Error(`${entry.id}: step ${step.level} match is empty`);
    }
  }
  return data;
}

const RULE_KEYS = ['sources', 'families', 'tags', 'titleTerms'];
const hasRule = (match) => RULE_KEYS.some((key) => Array.isArray(match?.[key]) && match[key].length > 0);

/** Any one rule is enough: a source name, a source family, a tag, or a term in the title. */
function matches(candidate = {}, match = {}) {
  if (match.sources?.includes(candidate.source)) return true;
  if (match.families?.includes(candidate.sourceFamily)) return true;
  if (match.tags?.some((tag) => (candidate.tags ?? []).includes(tag))) return true;
  if (match.titleTerms?.length) {
    const title = normalizeForMatch(`${candidate.title ?? ''} ${candidate.titleZh ?? ''}`);
    if (title && match.titleTerms.some((term) => title.includes(normalizeForMatch(term)))) return true;
  }
  return false;
}

/** The hobbies this candidate belongs to, in file order. */
export function hobbiesOf(candidate, hobbies = {}) {
  return (hobbies.entries ?? []).filter((entry) => matches(candidate, entry.match));
}

/**
 * Which step of `hobby` a candidate is.
 *
 * A step may say so itself (`step.match`); the highest such step wins, since
 * "a shop you keep going back to" is the more specific claim. Otherwise the
 * rule of thumb: a standing place is the last step, something you take part
 * in is the second, and anything you just walk through is the first. The
 * rule is coarse on purpose — 2 versus 3 cannot be told from tags alone —
 * and the cloud mirror carries no object type, so a hobby whose last step is
 * a set of shops should name their source in that step.
 */
export function levelOf(candidate = {}, hobby = {}) {
  const steps = hobby.steps ?? [];
  const top = steps.length || 1;
  for (const step of [...steps].reverse()) {
    if (step.match && matches(candidate, step.match)) return step.level;
  }
  const type = candidate.objectType ?? objectTypeFor(candidate);
  const tags = candidate.tags ?? [];
  if (type === 'place' || type === 'opening') return top;
  if (type === 'activity' || tags.includes('动手') || tags.includes('参与')) return Math.min(2, top);
  return 1;
}

/**
 * How far someone is along one hobby.
 *
 * @param {Array<{candidate: object, outcome: string, answeredAt: string}>} visits
 * @returns {{started: boolean, went: number, level: number, quiet: boolean,
 *            visited: Array<{candidate: object, outcome: string, level: number, answeredAt: string}>}}
 */
export function progressOf(hobby, visits = []) {
  const mine = visits
    .filter((visit) => visit.outcome !== 'missed' && matches(visit.candidate, hobby.match))
    .map((visit) => ({ ...visit, level: levelOf(visit.candidate, hobby) }))
    .sort((a, b) => String(a.answeredAt).localeCompare(String(b.answeredAt)));
  const went = mine.filter((visit) => WENT.has(visit.outcome));
  const latest = mine.slice(-QUIET_AFTER_MEH);
  return {
    started: went.length > 0,
    went: went.length,
    level: went.reduce((max, visit) => Math.max(max, visit.level), 0),
    quiet: latest.length === QUIET_AFTER_MEH && latest.every((visit) => visit.outcome === 'meh'),
    visited: mine,
  };
}

/**
 * The next thing to do in a hobby someone has started: the soonest candidate
 * one step above where they have been, else the soonest at the same step.
 * `candidates` must already exclude what they have voted on or been to.
 *
 * @returns {{candidate: object, level: number} | null}
 */
export function nextStep(hobby, progress, candidates = []) {
  if (!progress?.started || progress.quiet) return null;
  const pool = candidates.filter((c) => matches(c, hobby.match))
    .map((candidate) => ({ candidate, level: levelOf(candidate, hobby) }));
  const soonest = (level) => pool.filter((row) => row.level === level)
    .sort((a, b) => startOf(a.candidate).localeCompare(startOf(b.candidate))
      || String(a.candidate.id).localeCompare(String(b.candidate.id)))[0] ?? null;
  return soonest(progress.level + 1) ?? soonest(progress.level);
}

/**
 * What the hobbies ask of one round.
 *
 *  - `nextSteps`: one per started hobby, the hobby gone to most recently
 *    first, at most MAX_NEXT_STEPS.
 *  - `tryOnce`: first-step candidates of hobbies not started, the least-seen
 *    hobby first (fewest of its candidates voted on), so a hobby refused once
 *    yields to one never shown. A list, because the round's caps may refuse
 *    the first.
 *
 * @param {object[]} eligible  candidates the round may still pick
 * @param {{hobbies?: object, visits?: object[], seenIds?: Set<string>, all?: object[]}} context
 *   `all` + `seenIds`: every candidate and the ids already voted on, to count how seen a hobby is
 */
export function planHobbies(eligible = [], { hobbies = {}, visits = [], seenIds = new Set(), all = [] } = {}) {
  const entries = hobbies.entries ?? [];
  if (!entries.length) return { nextSteps: [], tryOnce: [] };
  const visitedIds = new Set(visits.map((visit) => visit.candidate?.id));
  const open = eligible.filter((c) => !visitedIds.has(c.id));
  const progress = new Map(entries.map((entry) => [entry.id, progressOf(entry, visits)]));

  const nextSteps = [];
  const used = new Set();
  const started = entries.filter((entry) => progress.get(entry.id).started)
    .sort((a, b) => String(progress.get(b.id).visited.at(-1).answeredAt)
      .localeCompare(String(progress.get(a.id).visited.at(-1).answeredAt)));
  for (const entry of started) {
    if (nextSteps.length >= MAX_NEXT_STEPS) break;
    const step = nextStep(entry, progress.get(entry.id), open.filter((c) => !used.has(c.id)));
    if (!step) continue;
    used.add(step.candidate.id);
    nextSteps.push({ ...step, hobbyId: entry.id });
  }

  const seenCount = (entry) => all.filter((c) => seenIds.has(c.id) && matches(c, entry.match)).length;
  const fresh = entries
    .map((entry, order) => ({ entry, order, seen: seenCount(entry) }))
    .filter(({ entry }) => !progress.get(entry.id).started && !progress.get(entry.id).quiet)
    .sort((a, b) => a.seen - b.seen || a.order - b.order);
  const tryOnce = [];
  for (const { entry } of fresh) {
    const first = open.filter((c) => !used.has(c.id) && matches(c, entry.match) && levelOf(c, entry) === 1)
      .sort((a, b) => startOf(a).localeCompare(startOf(b)) || String(a.id).localeCompare(String(b.id)))[0];
    if (first) tryOnce.push({ candidate: first, level: 1, hobbyId: entry.id });
  }
  return { nextSteps, tryOnce };
}

/**
 * One hobby as its page shows it: each step with what is on offer now, and
 * where the person stands. An empty step is shown as empty — that gap is the
 * next source worth connecting.
 *
 * @param {object[]} upcoming  candidates still to come (ended ones removed)
 */
export function roadmapOf(hobby, { visits = [], upcoming = [], perStep = 6 } = {}) {
  const progress = progressOf(hobby, visits);
  const visitedIds = new Set(visits.map((visit) => visit.candidate?.id));
  const pool = upcoming.filter((c) => !visitedIds.has(c.id) && matches(c, hobby.match))
    .map((candidate) => ({ candidate, level: levelOf(candidate, hobby) }))
    .sort((a, b) => startOf(a.candidate).localeCompare(startOf(b.candidate))
      || String(a.candidate.id).localeCompare(String(b.candidate.id)));
  return {
    id: hobby.id,
    name: hobby.name,
    gap: hobby.gap ?? null,
    started: progress.started,
    went: progress.went,
    level: progress.level,
    quiet: progress.quiet,
    visited: progress.visited,
    steps: (hobby.steps ?? []).map((step) => {
      const rows = pool.filter((row) => row.level === step.level);
      return {
        level: step.level, label: step.label, hint: step.hint ?? null,
        total: rows.length, candidates: rows.slice(0, perStep).map((row) => row.candidate),
      };
    }),
  };
}

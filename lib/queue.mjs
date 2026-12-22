/**
 * Explore-queue engine. Pure functions only: no database, no network — the
 * cloud API (计划二) feeds it candidates and votes and gets a round back.
 * Mirrors lib/ranking.mjs's philosophy: weights come from observation, never
 * hand-tuning (0002), and are bounded so no single factor can dominate.
 */
import { objectTypeFor } from './object-type.mjs';
import { planHobbies, levelOf } from './hobby.mjs';
import { watchlistHit } from './ranking.mjs';
import { matchWatchlist } from './watchlist.mjs';
import { matchAnnual } from './annual.mjs';
import { isStaleRoster } from './visit.mjs';

const MIN_VOTES_PER_TAG = 5;
const DAY = 86400000;

/**
 * Per-tag taste weights from vote history.
 *
 * @param {Array<{tags: string[], vote: 'want'|'ok'|'no'}>} votes
 *   one entry per voted candidate, carrying that candidate's tags
 * @returns {Map<string, number>} tag → weight in [-0.5, +0.5]
 */
export function tagWeightsFromVotes(votes = [], { minVotes = MIN_VOTES_PER_TAG } = {}) {
  return weightsFromVotes(votes, ({ tags = [] }) => tags, { minVotes });
}

/**
 * Per-family taste weights from the same votes.
 *
 * Votes cluster by source family far more sharply than by tag — on
 * 2026-12-15, 41 of 52 "no" votes were one family — and a family reaches the
 * five-vote minimum long before its thirty tags do.
 *
 * The rule is a ratio, not the tags' difference: 0.25 × log2(want rate ÷
 * overall want rate), the family's rate first smoothed towards the overall one
 * by `minVotes` phantom votes. A difference cannot express a rejection when
 * the person rejects most things anyway — with an 8% overall want rate the
 * worst possible family scored −0.08, and 41 "no" out of 43 moved nothing.
 * As a ratio, a family wanted a third as often as average sits near −0.4.
 *
 * Tags keep the difference rule on purpose. The votes so far are mostly one
 * family, so a tag's weight is really that family's: replayed with the ratio
 * rule on tags, 怪奇 fell to −0.25 on the strength of rejected stage plays and
 * dragged down a reptile fair the same person would want.
 *
 * @param {Array<{family: string|null, vote: 'want'|'ok'|'no'}>} votes
 * @returns {Map<string, number>} family → weight in [-0.5, +0.5]
 */
export function familyWeightsFromVotes(votes = [], { minVotes = MIN_VOTES_PER_TAG } = {}) {
  return weightsFromVotes(votes, ({ family }) => (family ? [family] : []), { minVotes, rule: 'lift' });
}

/** The family a candidate is capped and weighted by. */
export const familyOf = (candidate = {}) => candidate.sourceFamily ?? candidate.source ?? '';

function weightsFromVotes(votes, keysOf, { minVotes, rule = 'difference' }) {
  const counts = new Map();
  let want = 0;
  let counted = 0;
  for (const entry of votes) {
    const { vote } = entry;
    // A "no" on a counter-recommendation was the expected answer to a card
    // served because it would be refused. Counting it would sink that family
    // a little further every round, until the counter slot proved itself.
    if (entry.counter && vote === 'no') continue;
    counted += 1;
    if (vote === 'want') want += 1;
    for (const key of new Set(keysOf(entry))) {
      const count = counts.get(key) ?? { want: 0, total: 0 };
      count.total += 1;
      if (vote === 'want') count.want += 1;
      counts.set(key, count);
    }
  }
  const base = counted ? want / counted : 0;
  const weights = new Map();
  for (const [tag, { want: w, total }] of counts) {
    if (total < minVotes) continue;
    let delta = w / total - base;
    if (rule === 'lift') {
      const smoothed = (w + minVotes * base) / (total + minVotes);
      delta = base > 0 && base < 1 ? 0.25 * Math.log2(smoothed / base) : 0;
    }
    weights.set(tag, Number(Math.max(-0.5, Math.min(0.5, delta)).toFixed(4)));
  }
  return weights;
}

/** Taste bonus for one candidate: the sum of its tags' learned weights. */
export function tagScore(candidate = {}, weights = new Map()) {
  let score = 0;
  for (const tag of new Set(candidate.tags ?? [])) score += weights.get(tag) ?? 0;
  return Number(score.toFixed(4));
}

/**
 * Hard filter for one candidate (docs/探索队列设计.md §3).
 * `votesById` maps candidateId → latest {vote, votedAt}.
 */
export function eligibleForRound(candidate, votesById = new Map(), { now, horizonDays = 180, cooldownDays = 30 } = {}) {
  if (candidate.state === 'rejected') return false;
  const today = new Date(now ?? Date.now());
  const start = new Date(`${candidate.startDate}T00:00:00+09:00`);
  // No endDate means "ends the day it starts" — through 23:59, not at 00:00,
  // or a single-day event would vanish from the queue on its own morning.
  const end = new Date(`${candidate.endDate ?? candidate.startDate}T23:59:59+09:00`);
  if (!candidate.ongoing && end < today) return false;
  if (isStaleRoster(candidate, today)) return false;
  if (start > new Date(today.getTime() + horizonDays * DAY)) return false;
  const voted = votesById.get(candidate.id);
  if (!voted) return true;
  if (voted.vote === 'want' || voted.vote === 'no') return false;
  return new Date(voted.votedAt) <= new Date(today.getTime() - cooldownDays * DAY);
}

/**
 * Build one round (docs/探索队列设计.md §3, subscriptions added 2026-09-01).
 *
 * With subscriptions: ~2/3 of the round comes from candidates carrying a
 * subscribed tag (nowness within them first, then round-robin ACROSS the
 * subscribed tags so no one tag drowns the others), the rest is the soft
 * mix-in — closings, top score, and exploration from outside the
 * subscription. Without subscriptions: ~S/3 nowness, ~S/3 total score,
 * the rest family round-robin plus 1-2 exploration slots, as before.
 *
 * Comprehensive rounds cap event/exhibition counts (`typeLimits`, 8 and 3 of
 * 15) so places and activities can fill the queue. The event cap was 5 until
 * 2026-12-15: events are 70% of the live pool, and at 5 the nowness bucket
 * spent the whole allowance on this week's screenings while the rest of the
 * round filled with months-old stall listings. Nowness likewise reaches
 * `nownessDays` (28) ahead, because a fair worth planning for is announced
 * more than two weeks out. Tag-focused and subscribed rounds lift those
 * type caps so a real topic is not shortened just because it has one type.
 * The family cap adapts to available breadth: at most five families share the
 * round, while an explicit familyCap still takes precedence.
 *
 * With a `watchlist`, a candidate whose TITLE names a watchlisted creator or
 * work is exempt from the family and type caps: the person asked for these by
 * name, and they tend to arrive through one family (press releases), where
 * the cap would otherwise ration them over several rounds. They still count
 * towards the caps, so they displace their own family first. A
 * description-only mention gets no exemption.
 *
 * With an `annual` calendar (lib/annual.mjs), a candidate whose title names a
 * once-a-year event enters the nowness pool `annualLeadDays` (45) ahead
 * instead of 28 and goes to its front, after closings: the site has no way
 * to send a reminder, so "tell me a month before" can only mean "show it
 * early". It is capped like anything else.
 *
 * With `hobbies` (lib/hobby.mjs) and the person's `visits`, two more kinds
 * of pick. A hobby they have started gives one `next_step` — the soonest
 * candidate one step further along, at most two per round, exempt from the
 * family and type caps like a watchlist hit (and under the same ceiling): it
 * is a road they walked themselves. A hobby they have not started gives one
 * `try_once`, a first-step candidate that takes an exploration slot, counts
 * towards the caps, and is shown near the end; only comprehensive rounds of
 * full size carry it.
 * Tag-focused rounds carry neither.
 *
 * Standing places (`ongoing`) are held to `ongoingLimit` per round, for every
 * kind of pick. The round is not topped up with more of them: when dated
 * events run short it has fewer than `size` cards.
 *
 * Deterministic — no randomness, so it is fully testable; variety comes
 * from votes changing between rounds. Candidates must arrive with a `score`
 * (计划二 computes it with lib/ranking.mjs's scoreFor) and their `tags`.
 */
/** Standing places per round; see buildRound. */
export const ONGOING_LIMIT = 3;

export function buildRound(candidates = [], {
  now, size = 15, tag = null, votesById = new Map(), tagWeights = new Map(),
  subscribedTags = [], horizonDays, cooldownDays, familyCap, watchlist, familyWeights = new Map(),
  nownessDays = 28, typeLimits = { event: 8, exhibition: 3 }, exemptLimit, annual, annualLeadDays = 45,
  hobbies, visits = [], ongoingLimit = ONGOING_LIMIT,
} = {}) {
  const today = new Date(now ?? Date.now());
  let eligible = candidates.filter((c) => eligibleForRound(c, votesById, { now: today, horizonDays, cooldownDays }));
  if (tag) eligible = eligible.filter((c) => (c.tags ?? []).includes(tag));

  const total = (c) => (c.score ?? 0) + tagScore(c, tagWeights) + (familyWeights.get(familyOf(c)) ?? 0);
  const byTotal = [...eligible].sort((a, b) => total(b) - total(a) || String(a.id).localeCompare(String(b.id)));

  const typeOf = (c) => c.objectType ?? objectTypeFor(c);
  const subs = new Set(subscribedTags);
  const familyCount = new Set(eligible.map(familyOf)).size;
  // Share the round across at most five available families. For a 15-item
  // round this yields 3 each with 5+ families, 5 each with 3 families.
  const cap = familyCap ?? Math.ceil(size / Math.min(5, Math.max(1, familyCount)));
  const typeCaps = !tag && !subs.size ? typeLimits : null;
  // Uncapped picks get a ceiling of their own (8 of 15): a watchlist that keeps
  // growing would otherwise fill whole rounds and narrow the queue to what the
  // person already knows. Hits beyond it are capped like anything else, which
  // in practice sends them to the next round.
  const maxExempt = exemptLimit ?? Math.ceil((size * 8) / 15);
  let exemptPicked = 0;
  // Standing places never expire, so once the dated events are voted through
  // they would fill every round. They get a hard ceiling that nothing is
  // exempt from; a round short of dated events simply comes out shorter.
  let ongoingPicked = 0;
  const familyPicked = new Map();
  const typePicked = new Map();
  const picked = [];
  const taken = new Set();
  const take = (candidate, reason, { ownRoad = false, anyType = false } = {}) => {
    if (!candidate || taken.has(candidate.id) || picked.length >= size) return false;
    if (candidate.ongoing && ongoingPicked >= ongoingLimit) return false;
    const family = familyOf(candidate);
    const type = typeOf(candidate);
    const exempt = (ownRoad || watchlistHit(candidate, watchlist) >= 1) && exemptPicked < maxExempt;
    if (exempt) exemptPicked += 1;
    else {
      if ((familyPicked.get(family) ?? 0) >= cap) return false;
      if (!anyType && typeCaps?.[type] !== undefined && (typePicked.get(type) ?? 0) >= typeCaps[type]) return false;
    }
    familyPicked.set(family, (familyPicked.get(family) ?? 0) + 1);
    typePicked.set(type, (typePicked.get(type) ?? 0) + 1);
    if (candidate.ongoing) ongoingPicked += 1;
    taken.add(candidate.id);
    picked.push({ ...candidate, pickedFor: reason });
    return true;
  };

  // Closings first within a pool — a deadline is the one thing that cannot
  // wait (same rule as scoreFor).
  const soon = new Date(today.getTime() + nownessDays * DAY);
  const annualSoon = new Date(today.getTime() + annualLeadDays * DAY);
  const startOf = (c) => new Date(`${c.startDate}T00:00:00+09:00`);
  const yearly = new Set(annual?.entries?.length
    ? eligible.filter((c) => !c.ongoing && startOf(c) <= annualSoon && matchAnnual(c.title, annual)).map((c) => c.id)
    : []);
  const urgency = (c) => (c.changeType === 'closing' ? 2 : yearly.has(c.id) ? 1 : 0);
  const nownessOf = (pool) => pool.filter((c) => c.changeType === 'closing' || yearly.has(c.id)
    || (startOf(c) <= soon && !c.ongoing))
    .sort((a, b) => urgency(b) - urgency(a));

  // Counter-recommendation: one card the person would likely refuse, from a
  // family they have voted down, chosen because other people plainly love it.
  // It is reserved before anything else so the caps cannot crowd it out, shown
  // last, and takes one of the two exploration slots. Only comprehensive
  // rounds of full size carry one, and only when there is evidence worth
  // showing — an empty "others like this" is worse than no card.
  const counter = !tag && !subs.size && size >= 10 ? counterPick(eligible, familyWeights) : null;
  if (counter) take({ ...counter.candidate, counterNote: counter.note }, 'counter');
  const counterTaken = picked.length;

  // Hobby roads: next steps are reserved up front for the same reason.
  const hobbyPlan = !tag && hobbies?.entries?.length
    ? planHobbies(eligible, { hobbies, visits, seenIds: new Set(votesById.keys()), all: candidates })
    : { nextSteps: [], tryOnce: [] };
  for (const step of hobbyPlan.nextSteps) take({ ...step.candidate, hobbyId: step.hobbyId }, 'next_step', { ownRoad: true });
  // "Try it once" is reserved here too, or its family's cap is long spent by
  // the time the exploration slots come up. It still counts towards the caps.
  let triedOnce = 0;
  if (!subs.size && size >= 10 && counterTaken < 2) {
    for (const step of hobbyPlan.tryOnce) {
      if (take({ ...step.candidate, hobbyId: step.hobbyId }, 'try_once')) { triedOnce = 1; break; }
    }
  }

  const explorationSlots = (size >= 10 ? 2 : 1) - counterTaken - triedOnce;
  const hasSub = (c) => (c.tags ?? []).some((t) => subs.has(t));

  if (subs.size) {
    const subPool = byTotal.filter(hasSub);
    const target = size - Math.ceil(size / 3); // the soft other-third stays open

    // Round-robin across the subscribed tags so a big subscribed tag cannot
    // drown a small one. Within each tag: closings first (a deadline is the
    // one thing that cannot wait — it keeps its 'nowness' label), then best
    // total score. Nowness is folded into the rotation rather than taken as
    // a separate bucket, or near-term candidates of one tag would eat the
    // whole subscription share by score order.
    const byTag = new Map([...subs].map((t) => [t,
      subPool.filter((c) => (c.tags ?? []).includes(t))
        .sort((a, b) => (b.changeType === 'closing' ? 1 : 0) - (a.changeType === 'closing' ? 1 : 0)),
    ]));
    let advanced = true;
    while (picked.length < target && advanced) {
      advanced = false;
      for (const queue of byTag.values()) {
        if (picked.length >= target) break;
        let next = queue.shift();
        while (next && !take(next, next.changeType === 'closing' ? 'nowness' : 'subscribed')) next = queue.shift();
        if (next) advanced = true;
      }
    }

    // 3. The soft mix-in from outside the subscription: closings, then
    // exploration (see below), then top score via the shared backfill.
    const otherPool = byTotal.filter((c) => !hasSub(c));
    for (const c of nownessOf(otherPool).filter((c) => c.changeType === 'closing').slice(0, 1)) take(c, 'nowness');
  } else {
    // 1. Nowness: closing, or starting within `nownessDays`.
    for (const c of nownessOf(byTotal).slice(0, Math.ceil(size / 3))) take(c, 'nowness');

    // 2. Top total score.
    for (const c of byTotal) {
      if (picked.length >= Math.ceil((2 * size) / 3)) break;
      take(c, 'score');
    }

    // 3. Family round-robin over what is left, breadth before depth.
    const byFamily = new Map();
    for (const c of byTotal) {
      if (taken.has(c.id)) continue;
      const family = familyOf(c);
      if (!byFamily.has(family)) byFamily.set(family, []);
      byFamily.get(family).push(c);
    }
    let advanced = true;
    while (picked.length < size - explorationSlots && advanced) {
      advanced = false;
      for (const queue of byFamily.values()) {
        if (picked.length >= size - explorationSlots) break;
        let next = queue.shift();
        while (next && !take(next, 'diversity')) next = queue.shift();
        if (next) advanced = true;
      }
    }
  }

  // Exploration: tags with no vote history yet — the weights' only way in.
  const votedTags = new Set();
  for (const c of candidates) {
    if (votesById.has(c.id)) for (const t of c.tags ?? []) votedTags.add(t);
  }
  const unexplored = byTotal.filter((c) => !taken.has(c.id)
    && (c.tags ?? []).some((t) => !votedTags.has(t)));
  let explored = 0;
  for (const c of unexplored) {
    if (explored >= explorationSlots) break;
    if (take(c, 'exploration')) explored += 1;
  }

  // Backfill if any bucket ran short.
  for (const c of byTotal) { if (picked.length >= size) break; take(c, 'score'); }
  // The type limits were sized for a round that places could top up. With
  // places held to `ongoingLimit`, what is still empty goes to dated cards of
  // any type (family caps still apply) rather than staying empty.
  for (const c of byTotal) { if (picked.length >= size) break; take(c, 'score', { anyType: true }); }
  // The asides go last, the counter card at the very end: they are offers,
  // not the opening. Next steps stay in front.
  const aside = (c) => (c.pickedFor === 'counter' ? 2 : c.pickedFor === 'try_once' ? 1 : 0);
  return [...picked.filter((c) => !aside(c)), ...picked.filter((c) => aside(c) === 1), ...picked.filter((c) => aside(c) === 2)];
}

const jstDay = (value) => Math.floor((new Date(value).getTime() + 9 * 3600000) / DAY);
const displayName = (entry) => entry.names?.zh ?? entry.names?.ja ?? entry.names?.en ?? entry.id;

/**
 * Why one picked item is in the round — codes, not sentences, so the page
 * owns the wording. Everything here is information buildRound already used;
 * showing it makes "why is this here" answerable at a glance, which is also
 * how a wrong rule gets noticed.
 *
 *   watchlist  {name}        the title names a watchlisted creator or work
 *   mention    {name}        only the description does
 *   closing    {days?}       it is about to disappear, in `days` when the date is known
 *   soon       {days, span}  starts within `nownessDays`; span 1 = one day only
 *   ending     {days}        already running, over within two weeks
 *   family                   its source family carries a positive weight
 *   tags       {tags}        its tags with a positive weight
 *   unexplored               a tag the person has never voted on
 *   annual     {name}        the title names an entry of the once-a-year calendar
 *   next_step  {hobbyId, name, level, label}        the next step on a hobby road they started
 *   try_once   {hobbyId, name, level, label, hint}  a first step on a road they have not
 *
 * A counter card explains itself (counterNote) and gets none of these.
 *
 * @returns {Array<{code: string}>}
 */
export function whyOf(item = {}, {
  now, watchlist, tagWeights = new Map(), familyWeights = new Map(), nownessDays = 28, annual, annualLeadDays = 45,
  hobbies,
} = {}) {
  if (item.pickedFor === 'counter') return [];
  const why = [];
  if (item.pickedFor === 'next_step' || item.pickedFor === 'try_once') {
    const hobby = (hobbies?.entries ?? []).find((entry) => entry.id === item.hobbyId);
    if (hobby) {
      const level = levelOf(item, hobby);
      const step = hobby.steps.find((s) => s.level === level) ?? hobby.steps[0];
      why.push({
        code: item.pickedFor, hobbyId: hobby.id, name: hobby.name.zh, level, label: step.label,
        ...(item.pickedFor === 'try_once' && step.hint ? { hint: step.hint } : {}),
      });
    }
  }
  const inTitle = matchWatchlist(item.title, watchlist);
  const inText = inTitle ? null : matchWatchlist(item.description, watchlist);
  if (inTitle) why.push({ code: 'watchlist', name: displayName(inTitle.entry) });
  else if (inText) why.push({ code: 'mention', name: displayName(inText.entry) });
  const today = jstDay(now ?? Date.now());
  const start = item.startDate ? jstDay(`${item.startDate}T00:00:00+09:00`) : null;
  const yearly = matchAnnual(item.title, annual);
  if (yearly) why.push({ code: 'annual', name: yearly.name });
  const lead = yearly ? Math.max(nownessDays, annualLeadDays) : nownessDays;
  if (item.changeType === 'closing') {
    // A closing's date IS the last day, so "starts in 24 days, one day only" would misread it.
    why.push(start !== null && start >= today ? { code: 'closing', days: start - today } : { code: 'closing' });
  } else if (!item.ongoing && start !== null) {
    const end = jstDay(`${item.endDate ?? item.startDate}T00:00:00+09:00`);
    if (start >= today && start - today <= lead) {
      why.push({ code: 'soon', days: start - today, span: end - start + 1 });
    } else if (start < today && end >= today && end - today <= 14) {
      why.push({ code: 'ending', days: end - today });
    }
  }
  if ((familyWeights.get(familyOf(item)) ?? 0) > 0) why.push({ code: 'family' });
  const liked = [...new Set(item.tags ?? [])].filter((t) => (tagWeights.get(t) ?? 0) > 0);
  if (liked.length) why.push({ code: 'tags', tags: liked });
  if (item.pickedFor === 'exploration') why.push({ code: 'unexplored' });
  return why;
}

/**
 * The counter-recommendation for a round, or null.
 *
 * "Likely refused" = its family carries a negative weight. "Others love it" =
 * its source-reported popularity is in the top tenth of that family (and at
 * least 10). Popularity was dropped from the score because other people's
 * hits say little about this person's taste; here that is exactly the point.
 * Among those, the most popular wins, soonest first on a tie.
 *
 * @returns {{candidate: object, note: {popularity: number, familySize: number}} | null}
 */
export function counterPick(eligible = [], familyWeights = new Map()) {
  let best = null;
  const byFamily = new Map();
  for (const c of eligible) {
    if (!((familyWeights.get(familyOf(c)) ?? 0) < 0) || !(c.popularity > 0)) continue;
    if (!byFamily.has(familyOf(c))) byFamily.set(familyOf(c), []);
    byFamily.get(familyOf(c)).push(c);
  }
  for (const rows of byFamily.values()) {
    rows.sort((a, b) => b.popularity - a.popularity
      || String(a.startDate).localeCompare(String(b.startDate)) || String(a.id).localeCompare(String(b.id)));
    const top = rows[0];
    const cutoff = rows[Math.max(0, Math.ceil(rows.length / 10) - 1)].popularity;
    if (top.popularity < Math.max(10, cutoff)) continue;
    if (!best || top.popularity > best.candidate.popularity) {
      best = { candidate: top, note: { popularity: top.popularity, familySize: rows.length } };
    }
  }
  return best;
}

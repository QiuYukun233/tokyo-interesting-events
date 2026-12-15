/**
 * Ordering and tagging — the third thing a rule can do.
 *
 * `lib/gate.mjs` rules decide, and their bar is deliberately high: an
 * organiser's declared fact, never taste (决策记录/0002). Running the evidence
 * on 2026-08-29 showed why that bar leaves almost everything unruled — of the
 * seven codes with enough decided samples, **not one publishes at a rate near
 * 0 or 1**:
 *
 *   signal:theater      63%      signal:tech         55%
 *   signal:in_building  48%      signal:hands_on     42%
 *   no_public_signal    35%      signal:art          25%
 *   signal:off_street   21%
 *
 * A code at 25% is not a rule — rejecting on it would throw away one good
 * candidate in four. But it is real information, and a backlog of 2,600
 * pending candidates shown in date order wastes it entirely.
 *
 * So this module does what a gate cannot: it **orders and labels** without
 * deciding anything. Nothing here writes to `decisions`, and nothing here can
 * publish or reject. It only changes what a person sees first.
 *
 * Pure functions; no I/O, no clock of its own.
 */
import { matchWatchlist } from './watchlist.mjs';

/**
 * How much a code moves a candidate up or down the queue.
 *
 * Derived from the observed publish rate rather than hand-tuned: a code that
 * humans published 63% of the time should outrank one they published 25% of
 * the time. `lib/gate-evidence.mjs` computes those rates from real decisions,
 * so this stays honest as the sample grows.
 */
export function weightsFromEvidence(agreements = [], { minimumSamples = 10 } = {}) {
  const weights = new Map();
  for (const { code, publishRate, decided } of agreements) {
    if (decided < minimumSamples) continue;
    // Centre on 0: above the midpoint lifts, below it sinks.
    weights.set(code, Number((publishRate - 0.5).toFixed(4)));
  }
  return weights;
}

/**
 * The unit a person actually decides about.
 *
 * 708 stalls at one craft fair, or 220 comedy bills at one theatre, are not 708
 * and 220 separate questions — see 方案 §4.3. Grouping by source and venue lets
 * the queue show one of each cluster before showing the second of any, so a
 * reviewer sees the whole breadth of the pool first instead of one fair.
 */
export function clusterKey(candidate = {}) {
  const venue = String(candidate.place ?? '')
    .split('·')[0]                                        // 「会場 · ブースA-05」
    .replace(/\s*(地下)?[０-９0-9]+\s*(F|階).*$/, '')       // 「…ビル 3F」
    .trim();
  return `${candidate.source ?? ''}@${venue}`;
}

/**
 * Descriptive tags for a card. These are labels, not judgements: each one is
 * either a fact the source stated or a shape of the address.
 */
export function tagsFor(candidate = {}) {
  const tags = [];
  const signals = candidate.signals ?? [];
  if (signals.includes('signal:residential_room')) tags.push('住宅楼一室');
  else if (signals.includes('signal:off_street')) tags.push('不在街面');
  if (candidate.ongoing) tags.push('常驻');
  if (candidate.changeType === 'closing') tags.push('即将消失');
  if (candidate.changeType === 'opening') tags.push('新开');
  if (candidate.audience && candidate.audience !== '公開') tags.push(candidate.audience);
  return tags;
}

const dayNumber = (value) => {
  const time = Date.parse(`${String(value ?? '').slice(0, 10)}T00:00:00+09:00`);
  return Number.isNaN(time) ? null : Math.floor(time / 86400000);
};

/**
 * Watchlist hit (docs/有趣度研究与打分设计.md, P2): 1 when the title names a
 * watchlisted creator or work, 0.5 when only the description does, else 0.
 *
 * The title is what the organiser chose to lead with; a description-only hit
 * is usually a passing mention ("関連：…"), so it counts half.
 */
export function watchlistHit(candidate = {}, watchlist) {
  if (!watchlist?.entries?.length) return 0;
  if (matchWatchlist(candidate.title, watchlist)) return 1;
  return matchWatchlist(candidate.description, watchlist) ? 0.5 : 0;
}

/**
 * Tag frequencies over the candidates still worth showing — the population
 * rarity is measured against. Ended candidates are left out so last summer's
 * pool does not decide what is rare this week.
 *
 * @returns {{counts: Map<string, number>, total: number}}
 */
export function tagStatsOf(candidates = [], { now } = {}) {
  const today = dayNumber(new Date(now ?? Date.now()).toISOString());
  const counts = new Map();
  let total = 0;
  for (const candidate of candidates) {
    const end = dayNumber(candidate.endDate ?? candidate.startDate);
    if (!candidate.ongoing && end !== null && end < today) continue;
    total += 1;
    for (const tag of new Set(candidate.tags ?? [])) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return { counts, total };
}

/**
 * Rarity in 0..1 (O1): the self-information of the candidate's rarest tag,
 * -log(share), scaled by its maximum log(total). The rarest tag, not the
 * mean — one unusual facet is what makes a thing unusual.
 *
 * Rare is not the same as interesting (a tag can be rare only because no
 * source for it is wired up yet), which is why scoreFor never adds this on
 * its own — see noveltyOf.
 */
export function rarityOf(candidate = {}, { counts = new Map(), total = 0 } = {}) {
  if (total < 2) return 0;
  let rarest = 0;
  for (const tag of new Set(candidate.tags ?? [])) {
    const count = counts.get(tag);
    if (!count) continue; // a tag the population has never seen says nothing
    rarest = Math.max(rarest, -Math.log(count / total) / Math.log(total));
  }
  return Number(Math.min(1, rarest).toFixed(4));
}

/**
 * Scarcity in 0..1 (O2): how short the window is. One day is 1, a quarter or
 * longer is 0, log-scaled between; anything ongoing is 0. A closing is the
 * strongest scarcity there is, and scoreFor already pays it +1 separately.
 */
export function scarcityOf(candidate = {}) {
  if (candidate.ongoing) return 0;
  const start = dayNumber(candidate.startDate);
  if (start === null) return 0;
  const end = dayNumber(candidate.endDate) ?? start;
  const days = Math.max(1, end - start + 1);
  return Number(Math.max(0, 1 - Math.log(days) / Math.log(90)).toFixed(4));
}

/**
 * Novelty in 0..1: the geometric mean of rarity and scarcity, so a candidate
 * needs BOTH to score. Half the pool is single-day (every screening, every
 * marathon), so scarcity alone separates nothing; rarity alone rewards
 * whatever we happen to have few of.
 */
export function noveltyOf(candidate = {}, tagStats) {
  return Number(Math.sqrt(rarityOf(candidate, tagStats) * scarcityOf(candidate)).toFixed(4));
}

/** Upper bound of the novelty term when a caller opts in — below one evidence code, above recency. */
export const NOVELTY_WEIGHT = 0.3;

/**
 * Score one candidate. Higher sorts first.
 *
 * Three standing inputs, and their ranges are chosen so the order of importance holds
 * however the numbers move:
 *
 *   closing        +1        a deadline is the one thing that cannot wait
 *   evidence       ±0.5      per code, from its observed publish rate
 *   soon           ≤0.25     this month over next spring — a tiebreaker only
 *
 * Popularity (the source-reported interest count) used to add up to 0.5 and
 * was removed on 2026-12-15: other people's hits say little about this
 * person's taste. Only two families report it at all (CoRich and
 * スポーツエントリー), which made the bonus a family bonus in disguise — those
 * two held 79 of the top 100 and were also the families voted down most.
 * The field stays on the candidate; the home page still sorts by it.
 *
 * Two more apply only when the caller supplies their context:
 *
 *   watchlist      +1 / +0.5  the person named this creator or work — as
 *                            strong as a closing, and for the same reason:
 *                            it is the one thing we know they would not want
 *                            to miss. Half for a description-only mention.
 *                            push-cloud passes it; the review backstage does
 *                            not, so its order is unchanged.
 *   novelty        ≤0.3      rare tag AND short window (noveltyOf).
 *                            **No caller passes `tagStats` yet.** Replayed
 *                            on the 2026-12-15 pool it lifted every
 *                            single-day family alike (marathons 0.56, talk
 *                            nights 0.60, trade-hall fairs 0.61 on average)
 *                            and changed which marathon made the round, not
 *                            whether one did. Wire it in only after it has
 *                            been checked against votes.
 *
 * Recency is deliberately the smallest. A candidate whose codes humans have
 * published 90% of the time should outrank a signal-less one starting tomorrow;
 * if imminence could outweigh evidence, the queue would just be a calendar.
 */
export function scoreFor(candidate = {}, weights = new Map(), { now, watchlist, tagStats, noveltyWeight = NOVELTY_WEIGHT } = {}) {
  let score = 0;
  for (const code of new Set([...(candidate.reasons ?? []), ...(candidate.signals ?? [])])) {
    score += weights.get(code) ?? 0;
  }
  if (candidate.changeType === 'closing') score += 1;
  score += watchlistHit(candidate, watchlist);
  if (tagStats) score += noveltyWeight * noveltyOf(candidate, tagStats);

  const start = dayNumber(candidate.startDate);
  const today = dayNumber(now ? new Date(now).toISOString() : new Date().toISOString());
  if (start !== null && today !== null) {
    const daysAway = start - today;
    // Already running counts as imminent; further out decays to nothing over
    // the pool's 180-day horizon.
    score += daysAway <= 0 ? 0.15 : Math.max(0, 0.25 - daysAway / 720);
  }
  return Number(score.toFixed(4));
}

/**
 * Order candidates for review: best first, but **round-robin over sources and
 * venues** so no single one can fill the screen.
 *
 * One axis is not enough, and both failures were seen on the real pool:
 *
 *   - By date alone, 708 stalls of one craft fair run consecutively.
 *   - Round-robin over venue only, and CoRich takes over instead: each of its
 *     363 shows is at a different theatre, so every one is its own cluster and
 *     they all tie at rank 1.
 *
 * So a candidate's place in the queue is its rank **within its source** first,
 * then within its venue. Round one is the best candidate from each source,
 * round two the second from each, and so on — a reviewer sees the breadth of
 * the pool before the depth of any part of it.
 *
 * `clusterRank`/`clusterSize` are kept on each row so a caller can collapse a
 * cluster's tail ("and 707 more stalls at this fair").
 */
export function rankCandidates(candidates = [], { weights = new Map(), now } = {}) {
  const scored = candidates.map((candidate) => ({
    ...candidate,
    // `displayTags`, not `tags`: the candidate may already carry the explore
    // queue's vocabulary tags (pool-db's tags table), and spreading these card
    // labels over that field would silently break lib/queue.mjs's tag scoring.
    displayTags: tagsFor(candidate),
    cluster: clusterKey(candidate),
    score: scoreFor(candidate, weights, { now }),
  })).sort((a, b) => b.score - a.score || String(a.id).localeCompare(String(b.id)));

  const clusterSeen = new Map();
  const sourceSeen = new Map();
  for (const candidate of scored) {
    const source = candidate.source ?? '';
    candidate.clusterRank = (clusterSeen.get(candidate.cluster) ?? 0) + 1;
    clusterSeen.set(candidate.cluster, candidate.clusterRank);
    candidate.sourceRank = (sourceSeen.get(source) ?? 0) + 1;
    sourceSeen.set(source, candidate.sourceRank);
  }
  for (const candidate of scored) candidate.clusterSize = clusterSeen.get(candidate.cluster);

  return [...scored].sort((a, b) => a.sourceRank - b.sourceRank
    || a.clusterRank - b.clusterRank
    || b.score - a.score
    || String(a.id).localeCompare(String(b.id)));
}

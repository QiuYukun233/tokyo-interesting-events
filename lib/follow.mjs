/**
 * Followed people: troupes, organisers, curators, circles (设计 §6).
 *
 * A follow is a watchlist entry the person adds from the site instead of the
 * repo. It lives only in the cloud and only shapes the queue: merged into the
 * watchlist at request time, never written back to the pool, so the mirror
 * stays one-way.
 *
 * Follows name the organisers of public events — a troupe, a fair's host, a
 * circle's exhibitor name — never private individuals who merely attend.
 *
 * Pure functions; lib/cloud-db.mjs does the storage.
 */
import { matchWatchlist, normalizeForMatch } from './watchlist.mjs';

export const FOLLOW_KINDS = ['troupe', 'organizer', 'curator', 'circle', 'creator'];

export const MIN_NAME_LENGTH = 2;
export const MAX_NAME_LENGTH = 40;

// Names that match half the pool. Containment matching on these would exempt
// everything from the caps, so they are refused outright.
const GENERIC = ['実行委員会', '事務局', '運営事務局', '製作委員会', '東京', '東京都', '株式会社', '有限会社', '一般社団法人', '委員会', '協会', '主催'];

/** A follow's id is its normalised name: following the same name twice is one row. */
export const followId = (name) => normalizeForMatch(name);

export function validateFollow({ name, kind = 'organizer', candidateId = null } = {}) {
  if (typeof name !== 'string') throw new Error('name required');
  const cleaned = name.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  const id = followId(cleaned);
  if (id.length < MIN_NAME_LENGTH) throw new Error('name too short');
  if (cleaned.length > MAX_NAME_LENGTH) throw new Error('name too long');
  if (GENERIC.some((word) => followId(word) === id)) throw new Error('name too generic');
  if (!FOLLOW_KINDS.includes(kind)) throw new Error('unknown kind');
  if (candidateId !== null && typeof candidateId !== 'string') throw new Error('bad candidateId');
  return { id, name: cleaned, kind, candidateId };
}

/** A follow as a watchlist entry. `followed` tells the two origins apart. */
export const followEntry = (follow) => ({
  id: `follow-${follow.id}`, kind: follow.kind, names: { ja: follow.name }, followed: true,
});

/**
 * The repo watchlist plus the cloud follows, as one watchlist. A follow whose
 * name the repo list already matches adds nothing.
 */
export function mergeFollows(watchlist, follows = []) {
  const base = watchlist ?? { entries: [] };
  if (!follows.length) return base;
  const extra = follows.filter((follow) => !matchWatchlist(follow.name, base)).map(followEntry);
  return { ...base, entries: [...(base.entries ?? []), ...extra] };
}

/**
 * What each follow has coming up: candidates not yet over whose title or
 * description names them, soonest first. Title hits come before mentions.
 *
 * @returns {Array<{...follow, upcoming: Array<{id, title, titleZh, startDate, endDate, place, sourceUrl, inTitle}>}>}
 */
export function upcomingFor(follows = [], candidates = [], { now, limit = 5 } = {}) {
  const today = new Date(new Date(now ?? Date.now()).getTime() + 9 * 3600000).toISOString().slice(0, 10);
  const live = candidates.filter((c) => String(c.endDate ?? c.startDate ?? '') >= today);
  return follows.map((follow) => {
    const list = { entries: [followEntry(follow)] };
    const upcoming = [];
    for (const c of live) {
      const inTitle = Boolean(matchWatchlist(c.title, list) ?? matchWatchlist(c.titleZh, list));
      if (!inTitle && !matchWatchlist(c.description, list)) continue;
      upcoming.push({
        id: c.id, title: c.title, titleZh: c.titleZh ?? null, startDate: c.startDate, endDate: c.endDate ?? null,
        place: c.place ?? null, sourceUrl: c.sourceUrl ?? null, inTitle,
      });
    }
    upcoming.sort((a, b) => Number(b.inTitle) - Number(a.inTitle) || String(a.startDate).localeCompare(String(b.startDate)));
    return { ...follow, total: upcoming.length, upcoming: upcoming.slice(0, limit) };
  });
}

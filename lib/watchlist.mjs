/**
 * Watchlist matching (data/watchlist.json, contract in docs/数据契约.md).
 *
 * The watchlist names creators and works whose offline events are worth
 * hunting for. High-volume sources (press-release wires, collab listings) are
 * only useful when filtered through it — unfiltered they are one more bulk
 * directory.
 *
 * Three strengths, and only the first two can match on their own:
 *   names / aliases   unambiguous — a hit is a hit
 *   weakAliases       ambiguous short words (ZZZ, 富江, 攻殻) — never enough
 *                     alone; usable only as a search term whose results are
 *                     then confirmed by a strong match
 *   related           companies and characters — context only
 *
 * Pure functions; the caller loads the JSON.
 */

/** NFKC + lowercase + no whitespace: 「Edgerunners２」 and "edgerunners 2" compare equal. */
export function normalizeForMatch(value = '') {
  return String(value).normalize('NFKC').toLowerCase().replace(/[\s　]+/g, '');
}

const strongTermsOf = (entry) => [...Object.values(entry.names ?? {}), ...(entry.aliases ?? [])].filter(Boolean);

/**
 * Every term worth searching a source for, deduplicated.
 * `strong: false` marks weak aliases — search with them, but confirm the hit.
 *
 * @returns {Array<{entryId: string, term: string, strong: boolean}>}
 */
export function searchTerms(watchlist = {}, { languages = ['ja'], includeWeak = true } = {}) {
  const seen = new Set();
  const terms = [];
  const add = (entryId, term, strong) => {
    const key = normalizeForMatch(term);
    if (!key || seen.has(key)) return;
    seen.add(key);
    terms.push({ entryId, term, strong });
  };
  for (const entry of watchlist.entries ?? []) {
    for (const language of languages) add(entry.id, entry.names?.[language], true);
    for (const alias of entry.aliases ?? []) add(entry.id, alias, true);
    if (includeWeak) for (const alias of entry.weakAliases ?? []) add(entry.id, alias, false);
  }
  return terms;
}

/**
 * The first watchlist entry whose name or strong alias occurs in `text`.
 * Weak aliases and related words never match here.
 *
 * @returns {{entry: object, term: string} | null}
 */
export function matchWatchlist(text = '', watchlist = {}) {
  const haystack = normalizeForMatch(text);
  if (!haystack) return null;
  for (const entry of watchlist.entries ?? []) {
    for (const term of strongTermsOf(entry)) {
      if (haystack.includes(normalizeForMatch(term))) return { entry, term };
    }
  }
  return null;
}

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { classifyActivity } from '../lib/activity-filter.mjs';
import { getCandidate, listCandidates, openPool, upsertCandidate } from '../lib/pool-db.mjs';
import { matchWatchlist, searchTerms } from '../lib/watchlist.mjs';
import { stableEventId } from './lib/event-utils.mjs';
import { assertRobotsAllowed } from './lib/run-ingestion.mjs';
import {
  PRTIMES_ORIGIN, PRTIMES_SOURCE_NAME, isEventLike, parsePrtimesKeywordPage, parsePrtimesRelease, parsePrtimesSearchPage,
  prtimesKeywordUrl, prtimesSearchUrl, sameEventKey,
} from './sources/prtimes.mjs';

/**
 * Collect watchlisted offline events from PR TIMES press releases.
 * See scripts/sources/prtimes.mjs for what is read and why.
 *
 *   node scripts/collect-prtimes.mjs             # collect into the pool
 *   node scripts/collect-prtimes.mjs --dry-run   # report only, touch nothing
 *   node scripts/collect-prtimes.mjs --refresh   # re-read releases already pooled
 *   node scripts/collect-prtimes.mjs --verbose   # also list what was skipped and why
 *
 * One keyword page per watchlist term and one search page per strong term,
 * then one release page per headline that reads like an event and is not
 * already pooled — about a hundred requests on the first run, half that
 * afterwards — spaced a second apart.
 * Writes only through upsertCandidate() (决策记录 0004).
 */
const USER_AGENT = 'TokyoInterestingEvents/0.6 (+contact via repository)';
const POOL = new URL('../data/pool.db', import.meta.url);
const WATCHLIST = new URL('../data/watchlist.json', import.meta.url);
const MAX_AGE_DAYS = 180;
const DELAY_MS = 1000;

const dryRun = process.argv.includes('--dry-run');
const refresh = process.argv.includes('--refresh');
const verbose = process.argv.includes('--verbose');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// assertRobotsAllowed fetches robots.txt on every call; one copy serves the run.
let robotsBody = null;
const fetchWithRobotsCache = async (url, options) => {
  if (!String(url).endsWith('/robots.txt')) return fetch(url, options);
  if (robotsBody === null) {
    const response = await fetch(url, options);
    if (!response.ok) return response;
    robotsBody = await response.text();
  }
  return new Response(robotsBody, { status: 200 });
};

async function get(url) {
  await assertRobotsAllowed({ name: PRTIMES_SOURCE_NAME, origin: PRTIMES_ORIGIN, url }, fetchWithRobotsCache);
  await sleep(DELAY_MS);
  return fetch(url, { headers: { 'user-agent': USER_AGENT } });
}

const watchlist = JSON.parse(await readFile(WATCHLIST, 'utf8'));
const entryById = new Map(watchlist.entries.map((entry) => [entry.id, entry]));
const now = new Date();
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(now);
const oldest = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(new Date(now.getTime() - MAX_AGE_DAYS * 86400000));

// 1. Keyword pages → headlines, each tied to the watchlist entry it is about.
const headlines = new Map();
let listed = 0;
for (const { entryId, term, strong } of searchTerms(watchlist)) {
  const response = await get(prtimesKeywordUrl(term));
  if (response.status === 404) continue; // nobody has tagged a release with this term
  if (!response.ok) throw new Error(`${PRTIMES_SOURCE_NAME} returned ${response.status} for keyword ${term}`);
  for (const listing of parsePrtimesKeywordPage(await response.text())) {
    listed += 1;
    // A strong term's page is about its entry. A weak term's page is only a
    // lead: the headline itself has to name the entry.
    const entry = strong ? entryById.get(entryId) : matchWatchlist(listing.title, watchlist)?.entry;
    if (!entry || headlines.has(listing.url)) continue;
    headlines.set(listing.url, { listing, entry });
  }
  if (!strong) continue;
  // Search brings back older announcements the keyword page has dropped; it
  // matches body text, so the headline has to name the entry here too.
  const search = await get(prtimesSearchUrl(term));
  if (!search.ok) throw new Error(`${PRTIMES_SOURCE_NAME} returned ${search.status} searching ${term}`);
  for (const listing of parsePrtimesSearchPage(await search.text())) {
    listed += 1;
    const entry = matchWatchlist(listing.title, watchlist)?.entry;
    if (!entry || headlines.has(listing.url)) continue;
    headlines.set(listing.url, { listing, entry });
  }
}
if (!listed) {
  console.error('Fetched the keyword pages but parsed no releases. The list markup may have changed.');
  process.exit(1);
}

// 2. Release pages for the headlines worth opening.
const pool = openPool(fileURLToPath(POOL));
const skipped = new Map();
const skip = (reason, listing) => {
  skipped.set(reason, (skipped.get(reason) ?? 0) + 1);
  if (verbose) console.log(`  skip ${reason} | ${listing.releasedOn ?? '?'} | ${listing.title.slice(0, 80)}`);
};
// One show, one candidate: several releases cover the same run, and a later
// release must not add a second candidate for a show pooled on an earlier day.
const pooledEvents = new Set(listCandidates(pool, { source: PRTIMES_SOURCE_NAME }).map(sameEventKey));
const byEvent = new Map();
// Oldest release first, so the original announcement is the one that is kept.
const queue = [...headlines.values()].sort((a, b) => String(a.listing.releasedOn).localeCompare(String(b.listing.releasedOn)));
for (const { listing, entry } of queue) {
  if (!isEventLike(listing.title)) { skip('not_event_like', listing); continue; }
  if (listing.releasedOn && listing.releasedOn < oldest) { skip('old_release', listing); continue; }
  if (!refresh && getCandidate(pool, stableEventId(PRTIMES_SOURCE_NAME, listing.url, listing.title))) { skip('already_pooled', listing); continue; }
  const response = await get(listing.url);
  if (!response.ok) { skip(`http_${response.status}`, listing); continue; }
  const result = parsePrtimesRelease(await response.text(), { listing, entry, today, visualIndex: byEvent.size });
  if (result.skip) { skip(result.skip, listing); continue; }
  const key = sameEventKey(result.candidate);
  if (byEvent.has(key) || (!refresh && pooledEvents.has(key))) { skip('same_event', listing); continue; }
  byEvent.set(key, { ...result.candidate, sourceFamily: 'press_release' });
}
const found = [...byEvent.values()];

if (!dryRun) for (const candidate of found) upsertCandidate(pool, candidate, { now, ...classifyActivity(candidate) });
pool.close();

console.log(`${headlines.size} watchlisted headlines → ${found.length} candidates${dryRun ? ' (dry run, nothing written)' : ' pooled'}.`);
for (const candidate of found) {
  console.log(`  ${candidate.startDate}${candidate.endDate ? `–${candidate.endDate}` : ''} | ${candidate.description} | ${candidate.place} | ${candidate.title.slice(0, 70)}`);
}
console.log(`Skipped: ${[...skipped].map(([reason, count]) => `${reason} ${count}`).join(', ') || 'none'}`);
if (!dryRun && found.length) console.log('Run `npm run export-site` to refresh what the site shows.');

/**
 * The once-a-year calendar (data/annual.json, docs/探索队列设计.md "年度日历").
 *
 * The pool only remembers back to 2026-08, so it cannot yet tell which events
 * come round every year; until it can, the list is written by hand, like the
 * watchlist. An entry is either dated by a standing rule ("always 15–16
 * December") or year by year from the organiser's announcement — and an entry
 * with neither for the coming year is shown on the calendar as undated and
 * goes nowhere near the queue: recommending a fair that is not happening is
 * the one mistake a hand-written list makes easily.
 *
 * Pure functions; the caller loads the JSON and supplies the clock.
 */
import { normalizeForMatch } from './watchlist.mjs';

const DAY = 86400000;
const pad = (n) => String(n).padStart(2, '0');
/** The calendar date in Tokyo, as YYYY-MM-DD. */
export const tokyoDate = (now) => new Date(new Date(now ?? Date.now()).getTime() + 9 * 3600000).toISOString().slice(0, 10);
const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/**
 * Every dated occurrence of one entry that overlaps [from, to], soonest first.
 * An announced date replaces the rule's date for the same month of the same
 * year — the organiser moved it, and the announcement is the newer fact.
 *
 * @returns {Array<{start: string, end: string, source: string|null, byRule: boolean}>}
 */
export function occurrencesOf(entry = {}, { from, to } = {}) {
  const found = (entry.dates ?? []).map(({ start, end, source }) => ({
    start, end: end ?? start, source: source ?? null, byRule: false,
  }));
  const announced = new Set(found.map((o) => o.start.slice(0, 7)));
  const firstYear = Number(String(from).slice(0, 4));
  const lastYear = Number(String(to).slice(0, 4));
  for (let year = firstYear; year <= lastYear; year += 1) {
    for (const { month, days = [] } of entry.rule ?? []) {
      if (!days.length || announced.has(`${year}-${pad(month)}`)) continue;
      found.push({
        start: `${year}-${pad(month)}-${pad(Math.min(...days))}`,
        end: `${year}-${pad(month)}-${pad(Math.max(...days))}`,
        source: null, byRule: true,
      });
    }
  }
  return found.filter((o) => o.end >= from && o.start <= to).sort((a, b) => a.start.localeCompare(b.start));
}

/** The next occurrence still to come (or under way) within a year, or null. */
export function nextOccurrence(entry, now) {
  const today = tokyoDate(now);
  return occurrencesOf(entry, { from: today, to: addDays(today, 366) })[0] ?? null;
}

/** The first calendar entry one of whose `match` terms occurs in `text`, or null. */
export function matchAnnual(text = '', annual = {}) {
  const haystack = normalizeForMatch(text);
  if (!haystack) return null;
  for (const entry of annual.entries ?? []) {
    for (const term of entry.match ?? []) {
      const needle = normalizeForMatch(term);
      if (needle && haystack.includes(needle)) return entry;
    }
  }
  return null;
}

/**
 * The calendar laid out month by month for the next `months` months.
 * A dated occurrence sits in the month it starts; an entry with no date in
 * one of its usual months is listed there as undated, so the page still says
 * "this is normally in May" without pretending to know when.
 *
 * @returns {Array<{month: string, dated: Array<object>, undated: Array<object>}>}
 */
export function calendarMonths(annual = {}, { now, months = 12 } = {}) {
  const today = tokyoDate(now);
  const [year, month] = today.split('-').map(Number);
  const out = [];
  for (let i = 0; i < months; i += 1) {
    const y = year + Math.floor((month - 1 + i) / 12);
    const m = ((month - 1 + i) % 12) + 1;
    const key = `${y}-${pad(m)}`;
    const from = i === 0 ? today : `${key}-01`;
    const to = `${key}-31`;
    const dated = [];
    const undated = [];
    for (const entry of annual.entries ?? []) {
      const hits = occurrencesOf(entry, { from, to }).filter((o) => o.start.startsWith(key) || (i === 0 && o.start < today));
      for (const occurrence of hits) dated.push({ entry, ...occurrence });
      // Not for the current month: by now an unannounced date is more likely missed than pending.
      if (!hits.length && i > 0 && (entry.months ?? []).includes(m)
        && !occurrencesOf(entry, { from: `${key}-01`, to }).length) undated.push({ entry });
    }
    dated.sort((a, b) => a.start.localeCompare(b.start) || a.entry.id.localeCompare(b.entry.id));
    out.push({ month: key, dated, undated });
  }
  return out;
}

/** The pool candidate for one occurrence — what collect-annual hands to upsertCandidate(). */
export function annualCandidate(entry, occurrence) {
  return {
    id: `annual-${entry.id}-${occurrence.start}`,
    title: entry.name,
    place: entry.venue ?? null,
    startDate: occurrence.start,
    endDate: occurrence.end !== occurrence.start ? occurrence.end : null,
    sourceUrl: entry.url,
    source: '年中行事',
    sourceFamily: 'annual',
    description: entry.note ?? null,
    attribution: '手写年度日历；日期以主办方页面为准',
  };
}

/**
 * What collect-annual should do today.
 *
 * `write`: occurrences starting within `leadDays` that no other source in the
 * pool is already reporting. `covered`: the same, but some candidate's title
 * already matches — writing a second card would duplicate it. `undated`:
 * entries whose usual month is within the lead window with no date on file —
 * a prompt to look the date up, never a candidate.
 *
 * @param {Array<{title: string, source?: string, startDate?: string, endDate?: string|null}>} poolCandidates
 */
export function planAnnual(annual = {}, poolCandidates = [], { now, leadDays = 45 } = {}) {
  const today = tokyoDate(now);
  const horizon = addDays(today, leadDays);
  const live = poolCandidates.filter((c) => c.source !== '年中行事' && (c.endDate ?? c.startDate ?? '') >= today);
  const plan = { write: [], covered: [], undated: [] };
  for (const entry of annual.entries ?? []) {
    const due = occurrencesOf(entry, { from: today, to: horizon });
    if (!due.length) {
      const soonMonths = new Set([today, horizon].map((d) => Number(d.slice(5, 7))));
      if ((entry.months ?? []).some((m) => soonMonths.has(m))) plan.undated.push(entry);
      continue;
    }
    for (const occurrence of due) {
      const existing = live.find((c) => matchAnnual(c.title, { entries: [entry] }));
      if (existing) plan.covered.push({ entry, occurrence, title: existing.title });
      else if (entry.url) plan.write.push(annualCandidate(entry, occurrence));
    }
  }
  return plan;
}

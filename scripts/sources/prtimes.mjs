import * as cheerio from 'cheerio';
import { createEventCandidate } from '../lib/event-utils.mjs';

/**
 * PR TIMES (prtimes.jp) — Japan's main press-release wire, read through the
 * watchlist (data/watchlist.json, lib/watchlist.mjs).
 *
 * Why: creator- and IP-driven shows (雨穴の変な世界展。, a Cyberpunk pop-up, a
 * ゼンレスゾーンゼロ×GiGO campaign) rent a hall and announce by press release;
 * no venue calendar we crawl ever sees them. The wire carries ~1,500 releases
 * a day, so it is only read per watchlist term, never wholesale.
 *
 * Three page kinds:
 *   1. `/topics/keywords/<term>` — the ten newest releases the issuer tagged
 *      with that keyword, newest first, server-rendered with stable class
 *      names. An unknown keyword answers 404. There is no second page, so a
 *      months-old announcement of a show that is still running falls off
 *      (雨穴の変な世界展。 did, behind ten book-sales releases).
 *   2. the full-text search page — ten results by relevance, which is what
 *      brings those older announcements back. It is a client app with hashed
 *      class names and truncated headlines, so it is read by structure only
 *      (article → release link, h3, time, company link) and a result counts
 *      only if its headline names the watchlist entry.
 *   3. the release itself — `#press-release-body` holds the text; the period
 *      and venue are usually labelled lines (「開催期間：…」「会場」).
 *
 * The site-wide feeds were measured and rejected (2026-12-14): `index.rdf`
 * holds only the latest 200 releases (about two hours) and
 * `sitemap-news.xml` only the current day.
 *
 * robots.txt (checked 2026-12-14) allows everything but three API/image
 * paths. Terms (`/main/html/kiyaku`, read 2026-12-14): no clause on automated
 * access; guests may use releases for 情報取得 and within 引用, and anyone
 * relaying them on their own medium is a 報道関係者 who may do so free of
 * charge. So: facts only (title, period, venue, issuer) and a link back to
 * the release — no body text, no images.
 *
 * A release becomes a candidate only when ALL hold:
 *   - its title reads like an offline happening (`isEventLike`);
 *   - a period can be read from the body or title, and has not ended;
 *   - it names somewhere to go: a venue in Tokyo or its near suburbs, or a
 *     nationwide chain (docs/数据契约.md: 全国连锁联名也收).
 * Product tie-ins, in-game collabs and figure pre-orders fail the last test,
 * which is what keeps the noise down.
 */
export const PRTIMES_ORIGIN = 'https://prtimes.jp';
export const PRTIMES_SOURCE_NAME = 'PR TIMES';

export const prtimesKeywordUrl = (term) => `${PRTIMES_ORIGIN}/topics/keywords/${encodeURIComponent(term)}`;

export const prtimesSearchUrl = (term) => `${PRTIMES_ORIGIN}/main/action.php?run=html&page=searchkey&search_word=${encodeURIComponent(term)}`;

const compact = (value = '') => String(value).replace(/[\s　]+/g, ' ').trim();
const nfkc = (value = '') => String(value).normalize('NFKC');

/** The releases listed on one keyword page: `{ url, title, releasedOn, company }`. */
export function parsePrtimesKeywordPage(html) {
  const $ = cheerio.load(html);
  const seen = new Set();
  const listings = [];
  // The page renders the same list three times (thumbnail / list / text
  // views); dedupe by URL rather than trusting one container to stay.
  $('article').each((_, node) => {
    const item = $(node);
    const link = item.find('a.link-title-item[href]').first();
    const href = link.attr('href');
    const title = compact(link.text());
    if (!href || !title || !/\/main\/html\/rd\/p\/[\d.]+\.html$/.test(href)) return;
    const url = new URL(href, PRTIMES_ORIGIN).href;
    if (seen.has(url)) return;
    seen.add(url);
    listings.push({
      url,
      title,
      releasedOn: (item.find('time[datetime]').first().attr('datetime') ?? '').slice(0, 10) || null,
      company: compact(item.find('a.link-name-company').first().text()) || null,
    });
  });
  return listings;
}

/**
 * The releases on one search-results page, same shape as the keyword page's.
 * Headlines here are cut short with 「…」; the release page has the full one.
 */
export function parsePrtimesSearchPage(html) {
  const $ = cheerio.load(html);
  const seen = new Set();
  const listings = [];
  $('article').each((_, node) => {
    const item = $(node);
    const href = item.find('a[href*="/main/html/rd/p/"]').first().attr('href');
    const title = compact(item.find('h3').first().text());
    if (!href || !title || !/\/main\/html\/rd\/p\/[\d.]+\.html$/.test(href)) return;
    const url = new URL(href, PRTIMES_ORIGIN).href;
    if (seen.has(url)) return;
    seen.add(url);
    const when = /(20\d{2})年(\d{1,2})月(\d{1,2})日/.exec(nfkc(item.find('time').first().text()));
    listings.push({
      url,
      title,
      releasedOn: when ? `${when[1]}-${when[2].padStart(2, '0')}-${when[3].padStart(2, '0')}` : null,
      company: compact(item.find('a[href*="/company_id/"]').first().text()) || null,
    });
  });
  return listings;
}

const EVENT_WORDS = /展|pop[\s\-‐]?up|ポップアップ|コラボ|カフェ|フェス|イベント|期間限定|体験|没入|ストア|ショップ|開催|上映|謎解き|ライブ|原画|キャンペーン/i;

/** Does the headline read like something happening somewhere, rather than a product notice? */
export function isEventLike(title = '') {
  return EVENT_WORDS.test(nfkc(title));
}

const pad = (n) => String(n).padStart(2, '0');
const DATE = /(?:(20\d{2})\s*[年/.]\s*)?(\d{1,2})\s*[月/.]\s*(\d{1,2})\s*日?/g;

/**
 * Read "2026年12月11日（金）～2027年1月4日（月）", "12月5日(土)より" or
 * "1月10日・11日" into ISO dates. A date without a year takes the year of the
 * date before it, or of the release — rolled forward when that would put it
 * months before the release (a December release announcing 「1月10日」).
 *
 * @returns {{startDate: string, endDate?: string} | null}
 */
export function parsePeriod(value = '', { releasedOn } = {}) {
  const text = nfkc(value);
  const released = releasedOn ? new Date(`${releasedOn}T00:00:00Z`) : null;
  const dates = [];
  for (const match of text.matchAll(DATE)) {
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) continue;
    let year = match[1] ? Number(match[1]) : null;
    if (!year) {
      const previous = dates.at(-1);
      if (previous) year = month < previous.month ? previous.year + 1 : previous.year;
      else if (released) year = month < released.getUTCMonth() + 1 - 2 ? released.getUTCFullYear() + 1 : released.getUTCFullYear();
      else continue;
    }
    dates.push({ year, month, day, index: match.index, end: match.index + match[0].length });
    if (dates.length === 2) break;
  }
  if (!dates.length) return null;
  const iso = (d) => `${d.year}-${pad(d.month)}-${pad(d.day)}`;
  const [start, second] = dates;
  // 「1月10日・11日」: a bare second day directly after the first date. Checked
  // before the two-date case, since a later unrelated date (「11月19日より
  // 受付開始」) would otherwise hide it.
  const tail = /^\s*(?:\([^)]*\))?\s*[・,、~〜～\-]\s*(\d{1,2})\s*日(?!\s*間)/.exec(text.slice(start.end));
  if (tail && Number(tail[1]) > start.day && Number(tail[1]) <= 31 && (!second || second.index > start.end + tail[0].length - 1)) {
    return { startDate: iso(start), endDate: iso({ ...start, day: Number(tail[1]) }) };
  }
  if (!second) return { startDate: iso(start) };
  const between = text.slice(start.end, second.index);
  if (!/[~〜～\-–—]|から|より/.test(between) || between.length > 20) return { startDate: iso(start) };
  return iso(second) >= iso(start) ? { startDate: iso(start), endDate: iso(second) } : { startDate: iso(start) };
}

const PERIOD_LABELS = ['会期', '開催期間', '実施期間', '開催日程', '開催日時', '開催日', '日程', '日時', '期間'];
const VENUE_LABELS = ['会場', '開催場所', '開催会場', '開催店舗', '実施店舗', '対象店舗', '場所'];
const ADDRESS_LABELS = ['所在地', '住所'];

/**
 * The value of the first labelled line: 「■開催期間：…」 on one line, or a
 * table whose label and value sit on consecutive lines. The label must START
 * the line, so 「配布期間」「販売期間」 do not pass for 「期間」, and must be
 * followed by a colon, a closing bracket, a space or the end of the line, so
 * a sentence like 「会期中は会場でしか…」 is not mistaken for a 「会期」 row.
 */
export function labelledValue(lines, labels) {
  for (const label of labels) {
    const pattern = new RegExp(`^[\\s■□◆◇●○・▼▶*＊/／【\\[<＜]*${label}(?:[】\\]>＞]+\\s*[:：]?|\\s*[:：]|\\s+|$)\\s*(.*)$`);
    for (let index = 0; index < lines.length; index += 1) {
      const match = pattern.exec(lines[index]);
      if (!match) continue;
      const value = compact(match[1]) || compact(lines[index + 1] ?? '');
      if (value) return value;
    }
  }
  return null;
}

const TOKYO = /東京|新宿|渋谷|池袋|秋葉原|原宿|表参道|銀座|有楽町|丸の内|日本橋|上野|浅草|六本木|虎ノ門|お台場|台場|有明|豊洲|天王洲|品川|中野|吉祥寺|立川|町田|八王子|下北沢|高円寺|押上|錦糸町|後楽園|水道橋|神保町|恵比寿|代官山|二子玉川|サンシャインシティ/;
const NEAR_TOKYO = /幕張|横浜|川崎|千葉|埼玉|さいたま|神奈川|所沢|舞浜/;
const NATIONWIDE = /全国|各店舗|全店/;

/** `tokyo` | `near` | `nationwide` | null — where, if anywhere near Tokyo, this happens. */
export function areaOf(text = '') {
  const value = nfkc(text);
  if (TOKYO.test(value)) return 'tokyo';
  if (NEAR_TOKYO.test(value)) return 'near';
  if (NATIONWIDE.test(value)) return 'nationwide';
  return null;
}

/** Body text as lines, one per block element, so labelled rows can be read. */
function bodyLines($) {
  const body = $('#press-release-body').first();
  if (!body.length) return [];
  body.find('script, style').remove();
  body.find('br').replaceWith('\n');
  body.find('p, div, li, tr, td, th, h1, h2, h3, h4, h5, dt, dd').each((_, node) => { $(node).append('\n'); });
  return body.text().split('\n').map(compact).filter(Boolean);
}

/**
 * One release page → a candidate, or `{ skip: reason }` saying why not.
 *
 * @param {string} html
 * @param {{listing: {url: string, title: string, releasedOn?: string, company?: string},
 *          entry: {id: string, names: {ja: string}}, today: string, visualIndex?: number}} context
 */
export function parsePrtimesRelease(html, { listing, entry, today, visualIndex = 0 }) {
  const $ = cheerio.load(html);
  const title = compact($('h1').first().text()) || listing.title;
  const keywords = $('a[href*="/topics/keywords/"]').toArray().map((a) => compact($(a).text())).filter(Boolean);
  const lines = bodyLines($);
  if (!lines.length) return { skip: 'no_body' };

  const labelled = parsePeriod(labelledValue(lines, PERIOD_LABELS) ?? '', listing);
  const headline = parsePeriod(title, listing);
  // A body row like 「DAY1 2027年1月10日」 gives only the first day; when the
  // headline starts the same day and also says when it ends, believe it.
  const period = labelled && !labelled.endDate && headline?.endDate && headline.startDate === labelled.startDate
    ? headline
    : labelled ?? headline;
  if (!period) return { skip: 'no_period' };
  if ((period.endDate ?? period.startDate) < today) return { skip: 'ended' };

  const venue = labelledValue(lines, VENUE_LABELS);
  // Title and venue say where; issuer keywords (「東京」) are a weaker hint,
  // used only when the release names a venue at all.
  const address = labelledValue(lines, ADDRESS_LABELS);
  const area = areaOf(`${title} ${venue ?? ''} ${address ?? ''}`) ?? (venue ? areaOf(keywords.join(' ')) : null);
  if (!area) return { skip: venue ? 'not_tokyo_area' : 'no_venue' };

  const place = area === 'nationwide' && !venue
    ? '全国连锁门店 · 详见新闻稿'
    : (venue ?? '详见新闻稿').slice(0, 80);
  const candidate = createEventCandidate({
    sourceName: PRTIMES_SOURCE_NAME,
    sourceUrl: listing.url,
    title,
    ...period,
    place,
    text: `${title} ${keywords.join(' ')}`,
    visualIndex,
  });
  if (!candidate) return { skip: 'incomplete' };
  return {
    candidate: {
      ...candidate,
      category: area === 'nationwide' ? 'プレスリリース・全国チェーン' : 'プレスリリース',
      description: `関連：${entry.names.ja}`,
      ...(listing.company ? { attribution: listing.company } : {}),
    },
  };
}

/**
 * Several releases announce one show (the announcement, the goods line-up,
 * "opens today"). Same period at the same place is the same thing to go to.
 */
export function sameEventKey(candidate = {}) {
  const place = nfkc(candidate.place ?? '').replace(/[\s　]+/g, '').replace(/[(（].*$/, '');
  return `${candidate.startDate}|${candidate.endDate ?? ''}|${place}`;
}

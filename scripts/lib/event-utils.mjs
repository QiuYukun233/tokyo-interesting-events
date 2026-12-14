import { createHash } from 'node:crypto';

export const EVENT_KEYWORDS = ['イベント', '開催', '展', '祭', '公演', 'ライブ', '上映', '体験', '観察会', 'マーケット', 'フェス'];
export const COLORS = ['#3d66f5', '#ef5b3f', '#d6a72d', '#6c59c8'];
export const SYMBOLS = ['◒', '✦', '●', '♪'];

export function dateFrom(text = '') {
  const match = text.match(/(20\d{2})年\s*(\d{1,2})月\s*(\d{1,2})日/);
  return match ? `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}` : null;
}

export function vibeFor(text = '') {
  if (/美術|芸術|舞台|展示|映画|上映/.test(text)) return '艺术现场';
  if (/音楽|ライブ|公演|フェス/.test(text)) return '小众音乐';
  if (/交流|勉強会|トーク|講座/.test(text)) return '好好聊天';
  return '奇妙体验';
}

export function stableEventId(sourceName, sourceUrl, title) {
  return createHash('sha1').update(`${sourceName}:${sourceUrl || title}`).digest('hex').slice(0, 12);
}

export function createEventCandidate({ sourceName, sourceUrl, title, startDate, endDate, place = '东京都内 · 详见主办方', time = '详见活动页', price = '详见活动页', text = '', visualIndex = 0 }) {
  if (!sourceName || !title || !startDate) return null;
  return { id: stableEventId(sourceName, sourceUrl, title), startDate, ...(endDate ? { endDate } : {}), title, titleZh: title, place, time, price, vibe: vibeFor(`${title} ${text}`), color: COLORS[visualIndex % COLORS.length], symbol: SYMBOLS[visualIndex % SYMBOLS.length], mates: 0, sourceUrl, source: sourceName };
}

/**
 * Rows that share a candidate id, in first-appearance order.
 *
 * An id is hashed from the source URL, so rows that link to the same page are
 * the same candidate as far as the pool is concerned: upserted one after the
 * other, the last silently overwrites the rest (産業貿易センター lost 373 of
 * 387 bookings this way, see docs/来源清单.md). A source whose rows can share
 * a link has to say what those rows are — one outing (fold them) or several
 * (give each its own id) — and this is the grouping both answers start from.
 */
export function groupById(events = []) {
  const groups = new Map();
  for (const event of events) {
    if (!groups.has(event.id)) groups.set(event.id, []);
    groups.get(event.id).push(event);
  }
  return [...groups.values()];
}

const lastDay = (event) => event.endDate || event.startDate;

/**
 * Fold rows that share an id into one candidate spanning all of them: several
 * dated sessions of one programme, or a run and its special performances,
 * listed as separate rows that link to the same page.
 *
 * The earliest row is the base (ties: listing order), the span runs from the
 * earliest start to the latest end, and `ongoing` survives if any row had it.
 * Distinct `time` texts are kept side by side while there are few of them,
 * because for dated sessions the time text is where the actual days are.
 * Usable directly as a registry `aggregate`.
 */
export function mergeSameId(events = []) {
  return groupById(events).map((group) => {
    if (group.length === 1) return group[0];
    const base = group.reduce((first, event) => (event.startDate < first.startDate ? event : first));
    const end = group.map(lastDay).reduce((latest, day) => (day > latest ? day : latest));
    const times = [...new Set(group.map((event) => event.time).filter(Boolean))];
    const rest = { ...base };
    delete rest.endDate;
    return {
      ...rest,
      ...(end !== base.startDate ? { endDate: end } : {}),
      ...(times.length > 1 && times.length <= 4 ? { time: times.join('、') } : {}),
      ...(group.some((event) => event.ongoing) ? { ongoing: true } : {}),
    };
  });
}

export function hasEventKeyword(text = '') {
  return EVENT_KEYWORDS.some((word) => text.includes(word));
}

export function mergeAndSelectEvents({ manual, fetched, existing, now, limit = 30, horizonDays = 180 }) {
  const cutoff = new Date(now.getTime() + horizonDays * 86400000);
  return [...new Map([...manual, ...fetched, ...existing].map((event) => [`${event.sourceUrl}:${event.title}`, event])).values()]
    .filter((event) => {
      const date = new Date(`${event.endDate || event.startDate}T23:59:59+09:00`);
      return date >= now && date <= cutoff;
    })
    .sort((a, b) => a.startDate.localeCompare(b.startDate))
    .slice(0, limit);
}

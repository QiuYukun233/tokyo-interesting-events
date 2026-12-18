// Cards on the home page get a colour and a symbol from the pipeline. Queue
// and want-list items come from the cloud mirror without either, so the same
// look is derived here: stable per item, and the same tag always lands on the
// same colour so a category becomes recognisable at a glance.

export const ART_COLORS = Object.freeze(['#6c59c8', '#ef5b3f', '#3d66f5', '#d6a72d', '#1f9d73', '#151515']);
export const ART_SYMBOLS = Object.freeze(['●', '▲', '◒', '✦', '■', '♪', '◆', '✚']);

// FNV-1a: small, deterministic, good enough to spread a few dozen tags.
function hash(text) {
  let h = 0x811c9dc5;
  for (const ch of String(text)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/**
 * @param {{ id?: string, tags?: string[] }} item
 * @returns {{ color: string, symbol: string }}
 */
export function artFor({ id = '', tags = [] } = {}) {
  const first = Array.isArray(tags) && tags.length ? tags[0] : null;
  const color = ART_COLORS[hash(first ?? id) % ART_COLORS.length];
  const symbol = ART_SYMBOLS[hash(`${id}|${first ?? ''}`) % ART_SYMBOLS.length];
  return { color, symbol };
}

/** `2027-01-09` → `{ date: '1.09', dow: 'SAT' }`, in Tokyo's calendar. Null for anything else. */
export function dateBlock(isoDate) {
  if (typeof isoDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const value = new Date(`${isoDate}T12:00:00+09:00`);
  if (Number.isNaN(value.getTime())) return null;
  const dow = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][new Date(`${isoDate}T12:00:00Z`).getUTCDay()];
  return { date: `${Number(isoDate.slice(5, 7))}.${isoDate.slice(8, 10)}`, dow };
}

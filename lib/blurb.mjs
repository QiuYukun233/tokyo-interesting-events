// The one line on a card that says what the thing is. A written summary
// (scripts/summarize-candidates.mjs) wins; without one, the opening of the
// organiser's own description stands in, so a card is never left with only a
// title. Pure, and imported by pages as well as the export.

export const BLURB_MAX = 72;

// Lead-ins the adapters prepend to a description that say nothing about what
// the event is: a director credit, a sign-up window.
const LEAD_INS = [/^監督[:：][^｜|]*[｜|]\s*/, /^报名期[^｜|]*[｜|]\s*/];
// Whole descriptions that are the adapter's bookkeeping, not a description.
const NOT_A_DESCRIPTION = [/^日期精度[:：]/, /^関連[:：]/];

const tidy = (text) => String(text ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();

function clip(text) {
  const chars = [...text];
  return chars.length <= BLURB_MAX ? text : `${chars.slice(0, BLURB_MAX - 1).join('')}…`;
}

/**
 * @param {{ summary?: string|null, description?: string|null }} item
 * @returns {string|null} one line, or null when there is nothing worth showing
 */
export function blurbOf({ summary, description } = {}) {
  const written = tidy(summary);
  if (written) return clip(written);
  let text = tidy(description);
  if (NOT_A_DESCRIPTION.some((pattern) => pattern.test(text))) return null;
  for (const lead of LEAD_INS) text = text.replace(lead, '');
  if ([...text].length < 8) return null;
  // The first sentence, when it ends early enough to stand alone.
  const stop = text.search(/[。！？!?]/);
  if (stop >= 7 && stop < BLURB_MAX) return text.slice(0, stop + 1);
  return clip(text);
}

/**
 * Pure rules for the follow-up question (docs/探索队列设计.md, "去过").
 *
 * A vote records intent before the fact; a visit records what happened after.
 * It is the only signal that can say whether a recommendation was right, so it
 * is kept apart from votes: same candidate, different moment, both kept.
 */

/** loved 去了且喜欢 / fine 去了一般 / meh 去了不喜欢 / missed 没去成 */
export const VISIT_OUTCOMES = ['loved', 'fine', 'meh', 'missed'];

/** Why a "want" did not become a visit — only meaningful with outcome 'missed'. */
export const MISSED_REASONS = ['time', 'company', 'money', 'forgot', 'lost_interest'];

export const MAX_NOTE_LENGTH = 80;

/** Normalizes one answer or throws with a message fit for a 400. */
export function validateVisit({ candidateId, outcome, missedWhy = null, note = null } = {}) {
  if (!candidateId || typeof candidateId !== 'string') throw new Error('candidateId is required');
  if (!VISIT_OUTCOMES.includes(outcome)) throw new Error(`outcome must be one of ${VISIT_OUTCOMES.join('/')}`);
  const why = outcome === 'missed' ? (missedWhy || null) : null;
  if (why !== null && !MISSED_REASONS.includes(why)) {
    throw new Error(`missedWhy must be one of ${MISSED_REASONS.join('/')}`);
  }
  // Strip control characters; the note is shown back as plain text.
  const text = typeof note === 'string' ? note.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() : '';
  if ([...text].length > MAX_NOTE_LENGTH) throw new Error(`note must be at most ${MAX_NOTE_LENGTH} characters`);
  return { candidateId, outcome, missedWhy: why, note: text || null };
}

/**
 * Is this candidate over, so that asking "did you go?" makes sense?
 * Ongoing places never end, so they are never asked about here.
 */
export function hasEnded(candidate = {}, now) {
  if (candidate.ongoing) return false;
  const last = candidate.endDate ?? candidate.startDate;
  if (!last) return false;
  return new Date(`${last}T23:59:59+09:00`) < new Date(now ?? Date.now());
}

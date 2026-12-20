/**
 * Pure rules for friend invites (docs/朋友投票设计.md). No I/O: the cloud
 * layer stores and loads, this module decides what is valid and what a
 * pair of votes means.
 */
import { randomBytes } from 'node:crypto';
import { blurbOf } from './blurb.mjs';

export const INVITE_VOTES = new Set(['want', 'ok', 'no']);
export const MAX_REPLIES_PER_INVITE = 30;
export const MAX_NAME_LENGTH = 20;
export const MAX_REASON_LENGTH = 80;

/** 128 random bits, URL-safe. The code is the link's only credential. */
export function newInviteCode() {
  return randomBytes(16).toString('base64url');
}

/** The display fields frozen into an invite, so the link outlives the mirror row. */
export function snapshotOf(candidate) {
  const { id, title, titleZh, place, time, price, startDate, endDate, sourceUrl, tags } = candidate;
  return {
    id, title, titleZh: titleZh ?? null, place: place ?? null, time: time ?? null, price: price ?? null,
    startDate, endDate: endDate ?? null, sourceUrl: sourceUrl ?? null, tags: tags ?? [],
    blurb: blurbOf(candidate),
    // What a hobby road needs to recognise this once the candidate is gone.
    source: candidate.source ?? null, sourceFamily: candidate.sourceFamily ?? null,
  };
}

/** Normalizes a reply or throws with a message fit for a 400. */
export function validateReply({ responderId, name, vote, reason } = {}) {
  if (typeof responderId !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(responderId)) {
    throw new Error('responderId is required');
  }
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (!trimmed) throw new Error('name is required');
  if ([...trimmed].length > MAX_NAME_LENGTH) throw new Error(`name must be at most ${MAX_NAME_LENGTH} characters`);
  if (!INVITE_VOTES.has(vote)) throw new Error(`vote must be one of ${[...INVITE_VOTES].join('/')}`);
  if (reason === undefined || reason === null) return { responderId, name: trimmed, vote };
  // An optional line of "why". undefined = leave whatever is stored alone;
  // an empty string = remove it. Shown back as plain text, so control
  // characters go.
  if (typeof reason !== 'string') throw new Error('reason must be a string');
  const text = reason.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  if ([...text].length > MAX_REASON_LENGTH) throw new Error(`reason must be at most ${MAX_REASON_LENGTH} characters`);
  return { responderId, name: trimmed, vote, reason: text || null };
}

/**
 * What each friend tends to say yes and no to, from the replies alone — no
 * text parsing. A reply already carries (who, vote, the event's tags), which
 * is enough to say "小王 mostly wants 市集" after three or four replies.
 * Friends are told apart by the name they typed, since one person answers
 * from several devices; two friends sharing a name merge, which is the
 * inviter's to notice.
 *
 * @param {Array<{name: string, vote: 'want'|'ok'|'no', tags: string[], title?: string, reason?: string|null}>} replies
 * @returns {Array<{name: string, count: number, wantTags: Array<[string, number]>,
 *   noTags: Array<[string, number]>, reasons: Array<{title: string, vote: string, text: string}>}>}
 */
export function tastesOf(replies = []) {
  const byName = new Map();
  for (const reply of replies) {
    const entry = byName.get(reply.name) ?? { name: reply.name, count: 0, want: new Map(), no: new Map(), reasons: [] };
    entry.count += 1;
    const bucket = reply.vote === 'want' ? entry.want : reply.vote === 'no' ? entry.no : null;
    if (bucket) for (const tag of new Set(reply.tags ?? [])) bucket.set(tag, (bucket.get(tag) ?? 0) + 1);
    if (reply.reason) entry.reasons.push({ title: reply.title ?? '', vote: reply.vote, text: reply.reason });
    byName.set(reply.name, entry);
  }
  const ranked = (counts) => [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5);
  return [...byName.values()]
    .map(({ name, count, want, no, reasons }) => ({ name, count, wantTags: ranked(want), noTags: ranked(no), reasons }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/**
 * The pairwise match between the inviter and one friend (方案 §7.3).
 * null when either side has not voted — nothing to reveal yet.
 */
export function matchOf(a, b) {
  if (!INVITE_VOTES.has(a) || !INVITE_VOTES.has(b)) return null;
  if (a === 'no' || b === 'no') return 'no_match';
  if (a === 'want' && b === 'want') return 'both_want';
  if (a === 'ok' && b === 'ok') return 'both_ok';
  return 'can_go';
}

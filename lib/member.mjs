/**
 * Members: friends with a queue of their own (docs/多人设计.md).
 *
 * The site was built for one person, and every personal table is keyed
 * without a user (votes by candidateId, subscriptions by tag, ...). Rather
 * than rebuild live tables to add a user column to each primary key, a member
 * gets their own copy of each personal table, named `<table>__<memberId>`,
 * and a client that rewrites table names on the way through. The owner keeps
 * the original tables untouched.
 *
 * What that buys: nothing in lib/cloud-db.mjs or lib/cloud-api.mjs needs to
 * know about users, and a member's request cannot reach the owner's rows —
 * the isolation is in the client, not in a WHERE clause someone might forget.
 *
 * Pure helpers plus the client wrapper; storage is in lib/cloud-db.mjs.
 */
import { createHash, randomBytes } from 'node:crypto';

/** The personal tables. `candidates` and `members` are shared and never rewritten. */
export const USER_TABLES = ['votes', 'rounds', 'subscriptions', 'invites', 'invite_replies', 'visits', 'reasons', 'follows'];

const MEMBER_ID = /^[0-9a-f]{8}$/;
const TABLE_WORD = new RegExp(`\\b(${[...USER_TABLES].sort((a, b) => b.length - a.length).join('|')})\\b`, 'g');

export const MAX_MEMBER_NAME_LENGTH = 20;
export const MAX_MEMBERS = 30;

export const isMemberId = (value) => typeof value === 'string' && MEMBER_ID.test(value);

/** 32 random bits as hex: also a safe SQL identifier suffix, which is the point. */
export const newMemberId = () => randomBytes(4).toString('hex');

/** 128 random bits. The token is the member's only credential; only its hash is stored. */
export const newMemberToken = () => randomBytes(16).toString('base64url');

export const hashToken = (token) => createHash('sha256').update(String(token)).digest('hex');

export function validateMemberName(name) {
  if (typeof name !== 'string') throw new Error('name required');
  const cleaned = name.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) throw new Error('name required');
  if (cleaned.length > MAX_MEMBER_NAME_LENGTH) throw new Error('name too long');
  return cleaned;
}

/** Every personal table name in `sql` gets the member's suffix. */
export function rewriteSql(sql, memberId) {
  if (!isMemberId(memberId)) throw new Error('bad member id');
  return String(sql).replace(TABLE_WORD, (table) => `${table}__${memberId}`);
}

const rewriteStatement = (statement, memberId) => (typeof statement === 'string'
  ? rewriteSql(statement, memberId)
  : { ...statement, sql: rewriteSql(statement.sql, memberId) });

/**
 * A client that sees the member's tables where the owner's would be.
 * Only `execute`, `batch` and `close` exist on it — the three the access
 * layer uses — so an unwrapped path cannot be reached by accident.
 */
export function scopedClient(client, memberId) {
  if (!isMemberId(memberId)) throw new Error('bad member id');
  return {
    execute: (statement) => client.execute(rewriteStatement(statement, memberId)),
    batch: (statements, mode) => client.batch(statements.map((s) => rewriteStatement(s, memberId)), mode),
    close: () => client.close(),
  };
}

/**
 * The token a request carries: the Authorization bearer or the queue_token
 * cookie. A malformed percent-encoding yields null rather than throwing — this
 * runs before auth, on attacker-controlled input.
 */
export function tokenFrom({ cookie, authorization } = {}) {
  const bearer = /^Bearer (.+)$/.exec(authorization ?? '');
  if (bearer) return bearer[1];
  const match = /(?:^|;\s*)queue_token=([^;]+)/.exec(cookie ?? '');
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

/**
 * A member's invite codes carry their id, `<memberId>.<code>`, so the public
 * invite page can find the right tables from the link alone. base64url never
 * contains a dot, so an owner code cannot be mistaken for one.
 */
export const memberInviteCode = (memberId, code) => `${memberId}.${code}`;

/** The member id an invite code belongs to, or null for the owner's. */
export function inviteOwnerOf(code) {
  const match = /^([0-9a-f]{8})\.[A-Za-z0-9_-]+$/.exec(String(code ?? ''));
  return match ? match[1] : null;
}

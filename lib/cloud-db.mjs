/**
 * Thin access layer for the Turso mirror (docs/探索队列设计.md §2).
 * Every function takes a libsql client so tests can inject a local file:
 * database; production callers pass a client built from the Turso env credentials.
 *
 * The mirror is an EXPORT TARGET, never a source of record for candidates —
 * push-cloud overwrites it freely. votes and rounds are the opposite: they
 * exist only here and never flow back into pool.db.
 */

import { MAX_MEMBERS, rewriteSql } from './member.mjs';

// What happened after a "want" (lib/visit.mjs). Cloud-only, like votes. The
// snapshot keeps the card readable once the candidate leaves the mirror.
const VISITS_TABLE = `CREATE TABLE IF NOT EXISTS visits (
    candidateId   TEXT PRIMARY KEY,
    outcome       TEXT NOT NULL CHECK (outcome IN ('loved','fine','meh','missed')),
    missedWhy     TEXT CHECK (missedWhy IN ('time','company','money','forgot','lost_interest')),
    note          TEXT,
    snapshot      TEXT NOT NULL,
    answeredAt    TEXT NOT NULL
  )`;

// One line of "why" in a person's own words (docs/探索队列设计.md, "理由").
// Cloud-only. Tags and family are frozen at writing time because the
// candidate leaves the mirror once it ends, and a reason without them could
// no longer say what kind of thing it was about. Only the inviter reads these.
// Followed people (设计 §6). Cloud-only like votes: added from the site, merged
// into the watchlist at request time, never written back to the pool.
const FOLLOWS_TABLE = `CREATE TABLE IF NOT EXISTS follows (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL,
  candidateId TEXT,
  createdAt   TEXT NOT NULL
)`;

const REASONS_TABLE = `CREATE TABLE IF NOT EXISTS reasons (
    id            TEXT PRIMARY KEY,
    candidateId   TEXT NOT NULL,
    author        TEXT NOT NULL,
    authorName    TEXT,
    vote          TEXT NOT NULL CHECK (vote IN ('want','ok','no')),
    text          TEXT NOT NULL,
    tags          TEXT NOT NULL DEFAULT '[]',
    family        TEXT,
    createdAt     TEXT NOT NULL
  )`;

// Friends with a queue of their own (lib/member.mjs). Shared, never scoped:
// it is how a token is turned into a scope in the first place. Only the hash
// of a token is kept. Revoking keeps the row and the member's tables.
const MEMBERS_TABLE = `CREATE TABLE IF NOT EXISTS members (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  tokenHash   TEXT NOT NULL UNIQUE,
  createdAt   TEXT NOT NULL,
  revokedAt   TEXT
)`;

// A member who signs in with an outside account (Google). The provider's own
// id for the person is the key; the email is kept only so the owner can tell
// who is who on /people.
const MEMBER_LOGINS_TABLE = `CREATE TABLE IF NOT EXISTS member_logins (
  provider    TEXT NOT NULL,
  subject     TEXT NOT NULL,
  memberId    TEXT NOT NULL,
  email       TEXT,
  createdAt   TEXT NOT NULL,
  PRIMARY KEY (provider, subject)
)`;

// One row per signed-in device of such a member. Like members.tokenHash, only
// the hash of the session token is kept.
const MEMBER_SESSIONS_TABLE = `CREATE TABLE IF NOT EXISTS member_sessions (
  tokenHash   TEXT PRIMARY KEY,
  memberId    TEXT NOT NULL,
  createdAt   TEXT NOT NULL
)`;

// Enforce the shared active-member cap at the database write, not at a
// preceding read. These also protect link creation and restoring a member.
const MEMBER_CAP_INSERT = `CREATE TRIGGER IF NOT EXISTS member_cap_insert
  BEFORE INSERT ON members
  WHEN NEW.revokedAt IS NULL AND (SELECT count(*) FROM members WHERE revokedAt IS NULL) >= ${MAX_MEMBERS}
  BEGIN SELECT RAISE(ABORT, 'too many members'); END`;
const MEMBER_CAP_RESTORE = `CREATE TRIGGER IF NOT EXISTS member_cap_restore
  BEFORE UPDATE OF revokedAt ON members
  WHEN OLD.revokedAt IS NOT NULL AND NEW.revokedAt IS NULL
    AND (SELECT count(*) FROM members WHERE revokedAt IS NULL) >= ${MAX_MEMBERS}
  BEGIN SELECT RAISE(ABORT, 'too many members'); END`;

const MEMBER_TABLES = [MEMBERS_TABLE, MEMBER_LOGINS_TABLE, MEMBER_SESSIONS_TABLE, MEMBER_CAP_INSERT, MEMBER_CAP_RESTORE];

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS candidates (
    id            TEXT PRIMARY KEY,
    title         TEXT NOT NULL,
    titleZh       TEXT,
    place         TEXT,
    time          TEXT,
    price         TEXT,
    startDate     TEXT NOT NULL,
    endDate       TEXT,
    ongoing       INTEGER NOT NULL DEFAULT 0,
    sourceUrl     TEXT,
    source        TEXT,
    sourceFamily  TEXT,
    changeType    TEXT,
    popularity    INTEGER,
    description   TEXT,
    summary       TEXT,
    tags          TEXT NOT NULL DEFAULT '[]',
    score         REAL NOT NULL DEFAULT 0,
    pushedAt      TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS votes (
    candidateId   TEXT PRIMARY KEY,
    vote          TEXT NOT NULL CHECK (vote IN ('want','ok','no')),
    votedAt       TEXT NOT NULL,
    roundId       TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS rounds (
    id            TEXT PRIMARY KEY,
    createdAt     TEXT NOT NULL,
    tag           TEXT,
    items         TEXT NOT NULL,
    closedAt      TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS subscriptions (
    tag           TEXT PRIMARY KEY,
    addedAt       TEXT NOT NULL
  )`,
  // Friend invites (docs/朋友投票设计.md). Like votes, these exist only here.
  `CREATE TABLE IF NOT EXISTS invites (
    code          TEXT PRIMARY KEY,
    candidateId   TEXT NOT NULL UNIQUE,
    snapshot      TEXT NOT NULL,
    createdAt     TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS invite_replies (
    inviteCode    TEXT NOT NULL,
    responderId   TEXT NOT NULL,
    name          TEXT NOT NULL,
    vote          TEXT NOT NULL CHECK (vote IN ('want','ok','no')),
    respondedAt   TEXT NOT NULL,
    PRIMARY KEY (inviteCode, responderId)
  )`,
  VISITS_TABLE,
  REASONS_TABLE,
  FOLLOWS_TABLE,
];

export async function ensureCloudSchema(client) {
  for (const sql of SCHEMA) await client.execute(sql);
  for (const sql of MEMBER_TABLES) await client.execute(sql);
  await addMissingColumns(client);
}

// CREATE TABLE IF NOT EXISTS never changes a table that already exists, so a
// column added to the mirror after its first push needs an explicit ALTER.
// Only push-cloud runs this; requests read with SELECT * and cope either way.
const ADDED_CANDIDATE_COLUMNS = [['summary', 'TEXT']];

async function addMissingColumns(client) {
  const info = await client.execute('PRAGMA table_info(candidates)');
  const have = new Set(info.rows.map((row) => row.name));
  for (const [name, type] of ADDED_CANDIDATE_COLUMNS) {
    if (!have.has(name)) await client.execute(`ALTER TABLE candidates ADD COLUMN ${name} ${type}`);
  }
}

// Everything personal: all of SCHEMA but the candidates mirror.
const USER_SCHEMA = SCHEMA.slice(1);

/**
 * The personal tables alone. Run through a member's scoped client
 * (lib/member.mjs) this creates that member's copies.
 */
export async function ensureUserTables(client) {
  await client.batch(USER_SCHEMA.map((sql) => ({ sql, args: [] })), 'write');
}

/** The shared member tables and capacity guards, in one round trip. */
export async function ensureMembersTable(client) {
  await client.batch(MEMBER_TABLES.map((sql) => ({ sql, args: [] })), 'write');
}

/** Publish a member, optional login mapping, and their tables atomically. */
export async function insertMember(client, { id, name, tokenHash, login, now } = {}) {
  const createdAt = new Date(now ?? Date.now()).toISOString();
  const statements = [{
    sql: 'INSERT INTO members (id, name, tokenHash, createdAt, revokedAt) VALUES (?, ?, ?, ?, NULL)',
    args: [id, name, tokenHash, createdAt],
  }];
  if (login) statements.push({
    sql: 'INSERT INTO member_logins (provider, subject, memberId, email, createdAt) VALUES (?, ?, ?, ?, ?)',
    args: [login.provider, login.subject, id, login.email ?? null, createdAt],
  });
  // DDL is part of the same write transaction: a visible member always has
  // their personal tables, and a failed registration leaves none behind.
  statements.push(...USER_SCHEMA.map((sql) => ({ sql: rewriteSql(sql, id), args: [] })));
  await client.batch(statements, 'write');
}

const memberFromRow = (row) => ({ id: row.id, name: row.name, createdAt: row.createdAt, revokedAt: row.revokedAt ?? null });

/**
 * Oldest first. The token hash never leaves this module. `via` says how the
 * person gets in: their own link, or a Google account (then `email` is set).
 */
export async function listMembers(client) {
  const result = await client.execute(`
    SELECT m.id, m.name, m.createdAt, m.revokedAt, l.provider, l.email
    FROM members m LEFT JOIN member_logins l ON l.memberId = m.id
    ORDER BY m.createdAt, m.rowid`);
  return result.rows.map((row) => ({ ...memberFromRow(row), via: row.provider ?? 'link', email: row.email ?? null }));
}

/** The member behind an outside account, revoked or not, or null. */
export async function findMemberByLogin(client, provider, subject) {
  const result = await client.execute({
    sql: `SELECT m.id, m.name, m.createdAt, m.revokedAt FROM member_logins l
          JOIN members m ON m.id = l.memberId WHERE l.provider = ? AND l.subject = ?`,
    args: [provider, subject],
  });
  return result.rows[0] ? memberFromRow(result.rows[0]) : null;
}

export async function insertMemberSession(client, { tokenHash, memberId, now } = {}) {
  const result = await client.execute({
    sql: `INSERT INTO member_sessions (tokenHash, memberId, createdAt)
          SELECT ?, id, ? FROM members WHERE id = ? AND revokedAt IS NULL`,
    args: [tokenHash, new Date(now ?? Date.now()).toISOString(), memberId],
  });
  return result.rowsAffected === 1;
}

/** The active member signed in with this session token hash, or null. */
export async function findMemberBySessionHash(client, tokenHash) {
  const result = await client.execute({
    sql: `SELECT m.id, m.name, m.createdAt, m.revokedAt FROM member_sessions s
          JOIN members m ON m.id = s.memberId WHERE s.tokenHash = ? AND m.revokedAt IS NULL`,
    args: [tokenHash],
  });
  return result.rows[0] ? memberFromRow(result.rows[0]) : null;
}

export async function deleteMemberSession(client, tokenHash) {
  await client.execute({ sql: 'DELETE FROM member_sessions WHERE tokenHash = ?', args: [tokenHash] });
}

/** The active member holding this token hash, or null. */
export async function findMemberByTokenHash(client, tokenHash) {
  const result = await client.execute({
    sql: 'SELECT id, name, createdAt, revokedAt FROM members WHERE tokenHash = ? AND revokedAt IS NULL', args: [tokenHash],
  });
  return result.rows[0] ? memberFromRow(result.rows[0]) : null;
}

export async function getMember(client, id) {
  const result = await client.execute({ sql: 'SELECT id, name, createdAt, revokedAt FROM members WHERE id = ?', args: [id] });
  return result.rows[0] ? memberFromRow(result.rows[0]) : null;
}

/** Revoking is not deleting: the row and the member's tables stay. */
export async function markMemberRevoked(client, id, { now } = {}) {
  await client.batch([
    {
      sql: 'UPDATE members SET revokedAt = ? WHERE id = ? AND revokedAt IS NULL',
      args: [new Date(now ?? Date.now()).toISOString(), id],
    },
    { sql: 'DELETE FROM member_sessions WHERE memberId = ?', args: [id] },
  ], 'write');
}

/** Undo a revoke. The member's link hash and tables were never removed, so nothing else is needed. */
export async function markMemberRestored(client, id) {
  await client.execute({ sql: 'UPDATE members SET revokedAt = NULL WHERE id = ?', args: [id] });
}

/** candidateIds this client's person voted "want" on. */
export async function wantedIds(client) {
  const result = await client.execute("SELECT candidateId FROM votes WHERE vote = 'want'");
  return result.rows.map((row) => row.candidateId);
}

/**
 * The visits table alone. The schema is otherwise only ensured by push-cloud,
 * so the first request after a deploy that adds this table would fail until
 * the next push; the two visit paths call this instead of waiting for it.
 */
export async function ensureVisitsTable(client) {
  await client.execute(VISITS_TABLE);
}

export async function recordVisit(client, { candidateId, outcome, missedWhy = null, note = null, snapshot, now } = {}) {
  await client.execute({
    sql: `INSERT INTO visits (candidateId, outcome, missedWhy, note, snapshot, answeredAt) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(candidateId) DO UPDATE SET outcome = excluded.outcome, missedWhy = excluded.missedWhy,
        note = excluded.note, answeredAt = excluded.answeredAt`,
    args: [candidateId, outcome, missedWhy, note, JSON.stringify(snapshot ?? {}), new Date(now ?? Date.now()).toISOString()],
  });
}

/** candidateId → {outcome, missedWhy, note, snapshot, answeredAt}. */
export async function listVisits(client) {
  const result = await client.execute('SELECT * FROM visits');
  return new Map(result.rows.map((row) => [row.candidateId, {
    outcome: row.outcome, missedWhy: row.missedWhy ?? null, note: row.note ?? null,
    snapshot: JSON.parse(row.snapshot ?? '{}'), answeredAt: row.answeredAt,
  }]));
}

/** The reasons table alone, for the same reason as ensureVisitsTable. */
export async function ensureReasonsTable(client) {
  await client.execute(REASONS_TABLE);
}

/** A friend's reason is keyed by invite and responder: one line per reply, replaced on edit. */
export const friendReasonId = (inviteCode, responderId) => `${inviteCode}:${responderId}`;

export async function saveReason(client, { id, candidateId, author, authorName = null, vote, text, tags = [], family = null, now } = {}) {
  await client.execute({
    sql: `INSERT INTO reasons (id, candidateId, author, authorName, vote, text, tags, family, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET authorName = excluded.authorName, vote = excluded.vote, text = excluded.text`,
    args: [id, candidateId, author, authorName, vote, text, JSON.stringify(tags), family, new Date(now ?? Date.now()).toISOString()],
  });
}

/** Keep a stored reason in step with a reply whose vote or name changed. */
export async function restampReason(client, id, { authorName = null, vote } = {}) {
  await client.execute({ sql: 'UPDATE reasons SET authorName = ?, vote = ? WHERE id = ?', args: [authorName, vote, id] });
}

export async function deleteReason(client, id) {
  await client.execute({ sql: 'DELETE FROM reasons WHERE id = ?', args: [id] });
}

export async function getReasonText(client, id) {
  const result = await client.execute({ sql: 'SELECT text FROM reasons WHERE id = ?', args: [id] });
  return result.rows[0]?.text ?? null;
}

/** The follows table alone, for the same reason as ensureVisitsTable. */
export async function ensureFollowsTable(client) {
  await client.execute(FOLLOWS_TABLE);
}

/** Following the same name again keeps the first row. */
export async function addFollow(client, { id, name, kind, candidateId = null, now } = {}) {
  await client.execute({
    sql: 'INSERT INTO follows (id, name, kind, candidateId, createdAt) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING',
    args: [id, name, kind, candidateId, new Date(now ?? Date.now()).toISOString()],
  });
}

export async function removeFollow(client, id) {
  await client.execute({ sql: 'DELETE FROM follows WHERE id = ?', args: [id] });
}

/** Oldest first, so the list reads in the order it was built. */
export async function listFollows(client) {
  const result = await client.execute('SELECT id, name, kind, candidateId, createdAt FROM follows ORDER BY createdAt, id');
  return result.rows.map((row) => ({ id: row.id, name: row.name, kind: row.kind, candidateId: row.candidateId ?? null, createdAt: row.createdAt }));
}

// Chunked batches keep pushes to one round-trip per chunk instead of per row,
// while staying under HTTP request-size limits on real Turso.
const BATCH_CHUNK = 50;

async function batchInChunks(client, statements) {
  for (let i = 0; i < statements.length; i += BATCH_CHUNK) {
    await client.batch(statements.slice(i, i + BATCH_CHUNK), 'write');
  }
}

export const CANDIDATE_COLUMNS = ['id', 'title', 'titleZh', 'place', 'time', 'price', 'startDate', 'endDate',
  'ongoing', 'sourceUrl', 'source', 'sourceFamily', 'changeType', 'popularity', 'description', 'summary',
  'tags', 'score', 'pushedAt'];

export async function upsertCloudCandidates(client, rows, { now } = {}) {
  const pushedAt = new Date(now ?? Date.now()).toISOString();
  const placeholders = CANDIDATE_COLUMNS.map(() => '?').join(', ');
  const updates = CANDIDATE_COLUMNS.filter((c) => c !== 'id').map((c) => `${c} = excluded.${c}`).join(', ');
  const sql = `INSERT INTO candidates (${CANDIDATE_COLUMNS.join(', ')}) VALUES (${placeholders})
    ON CONFLICT(id) DO UPDATE SET ${updates}`;
  const statements = rows.map((row) => ({
    sql,
    args: CANDIDATE_COLUMNS.map((column) => {
      if (column === 'pushedAt') return pushedAt;
      if (column === 'ongoing') return row.ongoing ? 1 : 0;
      if (column === 'tags') return JSON.stringify(row.tags ?? []);
      if (column === 'score') return row.score ?? 0;
      return row[column] ?? null;
    }),
  }));
  await batchInChunks(client, statements);
}

export async function deleteCloudCandidates(client, ids = []) {
  if (!ids.length) return;
  const statements = ids.map((id) => ({ sql: 'DELETE FROM candidates WHERE id = ?', args: [id] }));
  await batchInChunks(client, statements);
}

/** Rows come back queue-ready: tags parsed, ongoing a boolean, state pinned to 'pending' (the mirror never holds rejected rows). */
export async function listCloudCandidates(client) {
  const result = await client.execute('SELECT * FROM candidates');
  return result.rows.map((row) => ({
    ...row,
    ongoing: Boolean(row.ongoing),
    tags: JSON.parse(row.tags ?? '[]'),
    state: 'pending',
  }));
}

export async function recordVote(client, { candidateId, vote, roundId = null, now } = {}) {
  const votedAt = new Date(now ?? Date.now()).toISOString();
  await client.execute({
    sql: `INSERT INTO votes (candidateId, vote, votedAt, roundId) VALUES (?, ?, ?, ?)
      ON CONFLICT(candidateId) DO UPDATE SET vote = excluded.vote, votedAt = excluded.votedAt, roundId = excluded.roundId`,
    args: [candidateId, vote, votedAt, roundId],
  });
}

/** candidateId → {vote, votedAt} — the shape eligibleForRound() consumes. */
export async function latestVotes(client) {
  const result = await client.execute('SELECT candidateId, vote, votedAt FROM votes');
  return new Map(result.rows.map((row) => [row.candidateId, { vote: row.vote, votedAt: row.votedAt }]));
}

/**
 * One {vote, tags, family, counter} entry per voted candidate — the shape the
 * weight functions consume. `counter` marks a vote cast on a card the round
 * served as a counter-recommendation, which the weights treat differently.
 */
export async function votesWithTags(client) {
  const result = await client.execute(
    `SELECT v.candidateId AS candidateId, v.vote AS vote, v.roundId AS roundId,
            c.tags AS tags, COALESCE(c.sourceFamily, c.source) AS family
       FROM votes v LEFT JOIN candidates c ON c.id = v.candidateId`);
  const rounds = await client.execute(`SELECT id, items FROM rounds WHERE items LIKE '%"counter"%'`);
  const counterIn = new Map(rounds.rows.map((row) => [row.id,
    new Set(JSON.parse(row.items).filter((item) => item.pickedFor === 'counter').map((item) => item.id))]));
  // NULL tags = candidate gone from the mirror; the vote still counts, weightless.
  return result.rows.map((row) => ({
    vote: row.vote, tags: JSON.parse(row.tags ?? '[]'), family: row.family ?? null,
    counter: counterIn.get(row.roundId)?.has(row.candidateId) ?? false,
  }));
}

export async function saveRound(client, { id, tag = null, items, now } = {}) {
  await client.execute({
    sql: 'INSERT INTO rounds (id, createdAt, tag, items, closedAt) VALUES (?, ?, ?, ?, NULL)',
    args: [id, new Date(now ?? Date.now()).toISOString(), tag, JSON.stringify(items)],
  });
}

/** The one round with closedAt NULL, items parsed; null when every round is closed.
 * Newest wins if the one-open-round invariant is ever broken. */
export async function openRound(client) {
  const result = await client.execute('SELECT * FROM rounds WHERE closedAt IS NULL ORDER BY createdAt DESC LIMIT 1');
  const row = result.rows[0];
  return row ? { ...row, items: JSON.parse(row.items) } : null;
}

export async function closeRound(client, id, { now } = {}) {
  await client.execute({
    sql: 'UPDATE rounds SET closedAt = ? WHERE id = ?',
    args: [new Date(now ?? Date.now()).toISOString(), id],
  });
}

/** The user's subscribed tags — the queue's primary source when non-empty. */
export async function listSubscriptions(client) {
  const result = await client.execute('SELECT tag FROM subscriptions');
  return result.rows.map((row) => row.tag);
}

/** Replace-all semantics: the UI always sends the full set, so a partial
 * write cannot strand a stale subscription. */
export async function setSubscriptions(client, tags = [], { now } = {}) {
  const addedAt = new Date(now ?? Date.now()).toISOString();
  await client.batch([
    { sql: 'DELETE FROM subscriptions', args: [] },
    ...[...new Set(tags)].map((tag) => ({
      sql: 'INSERT INTO subscriptions (tag, addedAt) VALUES (?, ?)', args: [tag, addedAt],
    })),
  ], 'write');
}

/** The mirror row for one candidate, queue-ready like listCloudCandidates; null when absent. */
export async function getCloudCandidate(client, id) {
  const result = await client.execute({ sql: 'SELECT * FROM candidates WHERE id = ?', args: [id] });
  const row = result.rows[0];
  return row ? { ...row, ongoing: Boolean(row.ongoing), tags: JSON.parse(row.tags ?? '[]'), state: 'pending' } : null;
}

/** The inviter's own current vote on one candidate, or null. */
export async function voteFor(client, candidateId) {
  const result = await client.execute({ sql: 'SELECT vote FROM votes WHERE candidateId = ?', args: [candidateId] });
  return result.rows[0]?.vote ?? null;
}

function inviteFromRow(row) {
  return row ? { code: row.code, candidateId: row.candidateId, snapshot: JSON.parse(row.snapshot), createdAt: row.createdAt } : null;
}

export async function getInvite(client, code) {
  const result = await client.execute({ sql: 'SELECT * FROM invites WHERE code = ?', args: [code] });
  return inviteFromRow(result.rows[0]);
}

export async function getInviteByCandidate(client, candidateId) {
  const result = await client.execute({ sql: 'SELECT * FROM invites WHERE candidateId = ?', args: [candidateId] });
  return inviteFromRow(result.rows[0]);
}

/** Insert-or-keep: on a concurrent second insert for the same candidate the first code wins. */
export async function insertInvite(client, { code, candidateId, snapshot, now } = {}) {
  await client.execute({
    sql: `INSERT INTO invites (code, candidateId, snapshot, createdAt) VALUES (?, ?, ?, ?)
      ON CONFLICT(candidateId) DO NOTHING`,
    args: [code, candidateId, JSON.stringify(snapshot), new Date(now ?? Date.now()).toISOString()],
  });
}

/** Replies for one invite, oldest first. */
export async function listReplies(client, code) {
  const result = await client.execute({
    sql: 'SELECT responderId, name, vote, respondedAt FROM invite_replies WHERE inviteCode = ? ORDER BY respondedAt',
    args: [code],
  });
  return result.rows.map((row) => ({ ...row }));
}

export async function upsertReply(client, code, { responderId, name, vote, now } = {}) {
  await client.execute({
    sql: `INSERT INTO invite_replies (inviteCode, responderId, name, vote, respondedAt) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(inviteCode, responderId) DO UPDATE SET name = excluded.name, vote = excluded.vote, respondedAt = excluded.respondedAt`,
    args: [code, responderId, name, vote, new Date(now ?? Date.now()).toISOString()],
  });
}

/**
 * candidateId → {code, snapshot, replies[]} for every invite — what the want
 * list decorates itself with. Each reply carries the friend's reason when
 * they left one; this is the inviter's view, so responder ids stay out.
 * Needs the reasons table (ensureReasonsTable).
 */
export async function invitesWithReplies(client) {
  const invites = await client.execute('SELECT code, candidateId, snapshot FROM invites');
  const replies = await client.execute(
    `SELECT r.inviteCode AS inviteCode, r.name AS name, r.vote AS vote, r.respondedAt AS respondedAt, s.text AS reason
       FROM invite_replies r LEFT JOIN reasons s ON s.id = r.inviteCode || ':' || r.responderId
      ORDER BY r.respondedAt`);
  const byCode = new Map();
  for (const row of replies.rows) {
    if (!byCode.has(row.inviteCode)) byCode.set(row.inviteCode, []);
    byCode.get(row.inviteCode).push({ name: row.name, vote: row.vote, respondedAt: row.respondedAt, reason: row.reason ?? null });
  }
  return new Map(invites.rows.map((row) => [row.candidateId,
    { code: row.code, snapshot: JSON.parse(row.snapshot), replies: byCode.get(row.code) ?? [] }]));
}

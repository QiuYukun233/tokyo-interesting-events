/**
 * Queue orchestration between the cloud tables and the pure engine
 * (lib/queue.mjs). Route handlers stay dumb: parse request → call one
 * function here → serialize. All round state lives in the rounds table
 * (设计 §2.6); this module holds none.
 */
import { randomUUID } from 'node:crypto';
import { buildRound, tagWeightsFromVotes, familyWeightsFromVotes, whyOf, ONGOING_LIMIT } from './queue.mjs';
import { blurbOf } from './blurb.mjs';
import { hobbiesOf, nextStep, progressOf, roadmapOf } from './hobby.mjs';
import {
  listCloudCandidates, latestVotes, votesWithTags,
  recordVote, saveRound, openRound, closeRound,
  listSubscriptions, setSubscriptions,
  getCloudCandidate, voteFor, getInvite, getInviteByCandidate, insertInvite,
  listReplies, upsertReply, invitesWithReplies,
  ensureVisitsTable, recordVisit, listVisits,
  ensureReasonsTable, friendReasonId, saveReason, restampReason, deleteReason, getReasonText,
  ensureFollowsTable, addFollow, removeFollow, listFollows,
  ensureMembersTable, insertMember, listMembers, findMemberByTokenHash, getMember, markMemberRevoked, markMemberRestored, wantedIds,
  findMemberByLogin, insertMemberSession, findMemberBySessionHash, deleteMemberSession,
} from './cloud-db.mjs';
import {
  newMemberId, newMemberToken, hashToken, validateMemberName, scopedClient, tokenFrom, isMemberId,
  memberInviteCode, inviteOwnerOf,
} from './member.mjs';
import { validateFollow, followId, mergeFollows, upcomingFor } from './follow.mjs';
import { validateVisit, hasEnded, isOver } from './visit.mjs';
import { TAG_VOCABULARY } from './tag-vocabulary.mjs';
import { newInviteCode, snapshotOf, validateReply, matchOf, tastesOf, MAX_REPLIES_PER_INVITE } from './invite.mjs';

const VOTES = new Set(['want', 'ok', 'no']);

/** User-facing "why recommended" tags (设计 §4): the positive weights only. */
function likedTagsFrom(tagWeights) {
  return [...tagWeights].filter(([, w]) => w > 0).map(([t]) => t);
}

/**
 * The Steam rule: one open round at a time. Returns the open round's unvoted
 * remainder, or builds and persists a new round when none is open. A round
 * whose every item is voted is closed on the fly.
 *
 * An explicit tag request is a request for a *different* round: if the open
 * round carries another tag (or none), it is abandoned — closed with its
 * unvoted items simply returning to the pool — rather than silently resumed,
 * which on the phone looked like a dead button. A null tag never abandons
 * anything: "next round" after a themed round just continues it.
 *
 * Concurrency note: two overlapping calls can both find no open round and
 * both save one. That race is benign — they build from identical vote state
 * and buildRound is deterministic, so the two rounds are identical; openRound
 * picks the newest, and the orphan's remainder empties under the same votes
 * and gets closed on the next call. This relies on buildRound staying
 * deterministic (no randomness).
 */
export async function currentRound(client, { now, size = 15, tag = null, watchlist: repoWatchlist, annual, hobbies } = {}) {
  // Followed people count as watchlist entries for this request only.
  await ensureFollowsTable(client);
  const watchlist = mergeFollows(repoWatchlist, await listFollows(client));
  const votes = await latestVotes(client);
  const open = await openRound(client);
  if (open) {
    // A round can sit open for days. Cards that ended (or left the mirror) in
    // the meantime drop out; if nothing is left the round closes and a fresh one is built.
    const live = new Map((await listCloudCandidates(client)).map((c) => [c.id, c]));
    // A round built before the standing-place limit can hold more of them than
    // a new one would. Those already voted on count; the rest keep their order
    // and the surplus drops out unvoted, free to come back in a later round.
    const standing = (item) => Boolean(live.get(item.id)?.ongoing);
    let standingLeft = Math.max(0, ONGOING_LIMIT - open.items.filter((item) => votes.has(item.id) && standing(item)).length);
    const remaining = open.items
      .filter((item) => !votes.has(item.id) && live.has(item.id) && !isOver(live.get(item.id), now))
      .filter((item) => !standing(item) || standingLeft-- > 0);
    const switching = tag !== null && (open.tag ?? null) !== tag;
    if (remaining.length && !switching) return await hydrateRound(client, open, remaining, votes, { now, watchlist, annual, hobbies, candidates: [...live.values()] });
    await closeRound(client, open.id, { now });
  }
  const candidates = await listCloudCandidates(client);
  const voteHistory = await votesWithTags(client);
  const tagWeights = tagWeightsFromVotes(voteHistory);
  const familyWeights = familyWeightsFromVotes(voteHistory);
  const subscribedTags = await listSubscriptions(client);
  const visits = hobbies?.entries?.length ? await visitHistory(client, candidates) : [];
  const picked = buildRound(candidates, { now, size, tag, votesById: votes, tagWeights, familyWeights, subscribedTags, watchlist, annual, hobbies, visits });
  const round = {
    id: randomUUID(), tag,
    items: picked.map(({ id, pickedFor, counterNote, hobbyId }) => ({ id, pickedFor, ...(counterNote ? { counterNote } : {}), ...(hobbyId ? { hobbyId } : {}) })),
  };
  if (picked.length) await saveRound(client, { ...round, now });
  return {
    roundId: picked.length ? round.id : null,
    tag,
    items: picked.map((item) => ({ ...item, why: whyOf(item, { now, watchlist, tagWeights, familyWeights, annual, hobbies }) })),
    likedTags: likedTagsFrom(tagWeights),
    subscribedTags,
    votedInRound: {},
  };
}

/** {candidateId: vote} for the round's already-voted items — lets a reloaded page tally the whole round. */
function votedInRound(open, votes) {
  return Object.fromEntries(open.items.filter((item) => votes.has(item.id)).map((item) => [item.id, votes.get(item.id).vote]));
}

async function hydrateRound(client, open, remainingItems, votes, { now, watchlist, annual, hobbies, candidates } = {}) {
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const voteHistory = await votesWithTags(client);
  const tagWeights = tagWeightsFromVotes(voteHistory);
  const familyWeights = familyWeightsFromVotes(voteHistory);
  return {
    roundId: open.id,
    tag: open.tag,
    // A candidate deleted from the mirror since the round was built just drops out.
    // The reasons are recomputed against today's weights rather than stored:
    // a round resumed days later should say "tomorrow", not "in four days".
    items: remainingItems.map((item) => byId.has(item.id) ? { ...byId.get(item.id), pickedFor: item.pickedFor, ...(item.counterNote ? { counterNote: item.counterNote } : {}), ...(item.hobbyId ? { hobbyId: item.hobbyId } : {}) } : null).filter(Boolean)
      .map((item) => ({ ...item, why: whyOf(item, { now, watchlist, tagWeights, familyWeights, annual, hobbies }) })),
    likedTags: likedTagsFrom(tagWeights),
    subscribedTags: await listSubscriptions(client),
    votedInRound: votedInRound(open, votes),
  };
}

/**
 * Every answered visit with the candidate it was about: the live row when the
 * mirror still has it, else the snapshot taken when the answer was given.
 */
async function visitHistory(client, candidates) {
  await ensureVisitsTable(client);
  const byId = new Map(candidates.map((c) => [c.id, c]));
  return [...await listVisits(client)].map(([id, visit]) => ({
    candidate: { ...visit.snapshot, ...(byId.get(id) ?? {}), id }, outcome: visit.outcome, answeredAt: visit.answeredAt,
  }));
}

/**
 * Every hobby road for one person: where they stand and what each step has on
 * offer. Things they refused or already put on the want list are not offered
 * again; things they skipped still are.
 */
export async function hobbyRoads(client, { now, hobbies } = {}) {
  const candidates = await listCloudCandidates(client);
  const votes = await latestVotes(client);
  const visits = await visitHistory(client, candidates);
  const upcoming = candidates.filter((c) => !isOver(c, now) && votes.get(c.id)?.vote !== 'no');
  return (hobbies?.entries ?? []).map((entry) => {
    const road = roadmapOf(entry, { visits, upcoming });
    return {
      ...road,
      visited: road.visited.map(({ candidate, outcome, level }) => ({ ...brief(candidate), outcome, level })),
      steps: road.steps.map((step) => ({
        ...step, candidates: step.candidates.map((c) => ({ ...brief(c), wanted: votes.get(c.id)?.vote === 'want' })),
      })),
    };
  });
}

const brief = ({ id, title, titleZh, place, startDate, endDate, ongoing, sourceUrl, summary, description }) => ({
  id, title, titleZh: titleZh ?? null, place: place ?? null, startDate, endDate: endDate ?? null,
  ongoing: Boolean(ongoing), sourceUrl: sourceUrl ?? null, blurb: blurbOf({ summary, description }),
});

export async function castVote(client, { candidateId, vote, roundId = null, now } = {}) {
  if (!candidateId || typeof candidateId !== 'string') throw new Error('candidateId is required');
  if (!VOTES.has(vote)) throw new Error(`vote must be one of ${[...VOTES].join('/')}`);
  await recordVote(client, { candidateId, vote, roundId, now });
}

/**
 * want-voted candidates, soonest deadline first (设计 §5: 临期高亮), each with
 * its friend invite if any, whether it is over (`ended`) and the follow-up
 * answer once given (`visit`). An ended item without a visit is the page's
 * cue to ask "did you go?".
 */
export async function wantList(client, { now } = {}) {
  await ensureVisitsTable(client);
  await ensureReasonsTable(client);
  const votes = await latestVotes(client);
  const candidates = await listCloudCandidates(client);
  const invites = await invitesWithReplies(client);
  const visits = await listVisits(client);
  const seen = new Set();
  const live = candidates
    .filter((c) => votes.get(c.id)?.vote === 'want')
    .map((c) => {
      seen.add(c.id);
      const visit = visits.get(c.id);
      return {
        ...c, votedAt: votes.get(c.id).votedAt, invite: inviteFor(invites, c.id),
        ended: hasEnded(c, now), visit: visit ? { outcome: visit.outcome, missedWhy: visit.missedWhy, note: visit.note } : null,
      };
    });
  // Answered items whose candidate has since left the mirror: shown from the snapshot.
  const gone = [...visits].filter(([id]) => !seen.has(id)).map(([id, visit]) => ({
    ...visit.snapshot, id, votedAt: votes.get(id)?.votedAt ?? null, invite: null, ended: true,
    visit: { outcome: visit.outcome, missedWhy: visit.missedWhy, note: visit.note },
  }));
  return [...live, ...gone]
    .sort((a, b) => String(a.endDate ?? a.startDate).localeCompare(String(b.endDate ?? b.startDate)));
}

const inviteFor = (invites, id) => {
  const invite = invites.get(id);
  return invite ? { code: invite.code, replies: invite.replies } : null;
};

/**
 * What the friends who answered tend to want, for the inviter only: every
 * reply across every invite, grouped by the name the friend typed.
 */
export async function friendTastes(client) {
  await ensureReasonsTable(client);
  const replies = [];
  for (const { snapshot, replies: list } of (await invitesWithReplies(client)).values()) {
    for (const reply of list) {
      replies.push({ ...reply, tags: snapshot.tags ?? [], title: snapshot.titleZh ?? snapshot.title });
    }
  }
  return tastesOf(replies);
}

/**
 * Record what happened to a "want". Only candidates the person voted "want"
 * on can be answered — the question is "did that intent come true?".
 */
export async function logVisit(client, { now, hobbies, ...input } = {}) {
  const visit = validateVisit(input);
  await ensureVisitsTable(client);
  if (await voteFor(client, visit.candidateId) !== 'want') throw new Error('not on the want list');
  const candidate = await getCloudCandidate(client, visit.candidateId);
  const previous = (await listVisits(client)).get(visit.candidateId);
  if (!candidate && !previous) throw new Error('candidate not found');
  await recordVisit(client, { ...visit, snapshot: candidate ? snapshotOf(candidate) : previous.snapshot, now });
  if (!hobbies?.entries?.length || !['loved', 'fine'].includes(visit.outcome)) return visit;
  // The moment someone says they liked it is the moment to name what comes
  // next: a habit forms when the next time is already arranged.
  const about = candidate ?? { ...previous.snapshot, id: visit.candidateId };
  const candidates = await listCloudCandidates(client);
  const votes = await latestVotes(client);
  const visits = await visitHistory(client, candidates);
  const open = candidates.filter((c) => !isOver(c, now) && !votes.has(c.id) && c.id !== visit.candidateId);
  for (const hobby of hobbiesOf(about, hobbies)) {
    const step = nextStep(hobby, progressOf(hobby, visits), open);
    if (step) {
      const label = hobby.steps.find((s) => s.level === step.level)?.label ?? null;
      return { ...visit, next: { hobbyId: hobby.id, name: hobby.name.zh, level: step.level, label, candidate: brief(step.candidate) } };
    }
    return { ...visit, next: { hobbyId: hobby.id, name: hobby.name.zh, level: null, label: null, candidate: null } };
  }
  return visit;
}

/**
 * The follow list with what each name has coming up in the mirror. A name
 * with nothing upcoming still shows — that is the honest state of a follow
 * whose next event no connected source has reported yet.
 */
export async function followList(client, { now } = {}) {
  await ensureFollowsTable(client);
  const follows = await listFollows(client);
  if (!follows.length) return [];
  return upcomingFor(follows, await listCloudCandidates(client), { now });
}

export async function follow(client, { now, ...input } = {}) {
  const entry = validateFollow(input);
  await ensureFollowsTable(client);
  await addFollow(client, { ...entry, now });
  return entry;
}

export async function unfollow(client, name) {
  if (typeof name !== 'string' || !followId(name)) throw new Error('name required');
  await ensureFollowsTable(client);
  await removeFollow(client, followId(name));
}

/**
 * Single-token auth (设计 §5). Fails closed: no configured secret means no
 * access, never open access. `headers` is a plain object so this stays a pure
 * function — route handlers extract from the real Request.
 */
export function isAuthorized({ cookie, authorization } = {}, secret) {
  if (!secret) return false;
  if (authorization === `Bearer ${secret}`) return true;
  const match = /(?:^|;\s*)queue_token=([^;]+)/.exec(cookie ?? '');
  if (!match) return false;
  // A malformed percent-encoding (queue_token=%) must fail auth, not throw
  // a pre-auth 500 on attacker-controlled input.
  try {
    return decodeURIComponent(match[1]) === secret;
  } catch {
    return false;
  }
}

export const DEFAULT_OWNER_NAME = '站长';

/**
 * Who a request is: the owner (the configured secret), a member (a token whose
 * hash is on file and not revoked), or nobody. Fails closed like
 * isAuthorized: no configured secret means nobody gets in, members included.
 *
 * @returns {Promise<{role: 'owner'|'member', id: string|null, name: string} | null>}
 */
export async function whoIs(client, headers = {}, secret, { ownerName = DEFAULT_OWNER_NAME } = {}) {
  if (!secret) return null;
  const token = tokenFrom(headers);
  if (!token) return null;
  if (token === secret) return { role: 'owner', id: null, name: ownerName };
  await ensureMembersTable(client);
  const hash = hashToken(token);
  // A friend's own link first, then a device signed in with Google.
  const member = await findMemberByTokenHash(client, hash) ?? await findMemberBySessionHash(client, hash);
  return member ? { role: 'member', id: member.id, name: member.name } : null;
}

/** The client a person's requests run on: the member's scope, or the owner's own tables. */
export const clientFor = (client, user) => (user?.role === 'member' ? scopedClient(client, user.id) : client);

/**
 * Add a friend. Returns the token once — only its hash is stored, so a lost
 * link means revoking and adding again. The member's tables are created here
 * so their first request needs no schema work.
 */
export async function createMember(client, { name, now } = {}) {
  const cleaned = validateMemberName(name);
  await ensureMembersTable(client);
  const id = newMemberId();
  const token = newMemberToken();
  try {
    await insertMember(client, { id, name: cleaned, tokenHash: hashToken(token), now });
  } catch (error) {
    throw memberWriteError(error);
  }
  return { id, name: cleaned, token };
}

/**
 * Sign in with an outside account that has already been verified
 * (lib/google-auth.mjs). The first time, the person becomes a member with
 * their own tables; after that the same account always lands on the same
 * member. Every sign-in gets its own session token, so signing in on a second
 * device does not sign the first one out. A revoked member stays out.
 *
 * @param {{ subject: string, email: string, name: string }} who
 * @returns {Promise<{ id: string, name: string, token: string, created: boolean }>}
 */
export async function signInWith(client, provider, who, { now } = {}) {
  if (!who?.subject) throw new Error('subject required');
  await ensureMembersTable(client);
  let member = await findMemberByLogin(client, provider, who.subject);
  let created = false;
  if (!member) {
    const name = validateMemberName(who.name);
    const id = newMemberId();
    // members.tokenHash is NOT NULL UNIQUE; this member has no personal link,
    // so the column gets the hash of a token nobody ever sees.
    try {
      await insertMember(client, {
        id, name, tokenHash: hashToken(newMemberToken()),
        login: { provider, subject: who.subject, email: who.email }, now,
      });
      member = { id, name };
      created = true;
    } catch (error) {
      // A concurrent first sign-in may have committed this exact identity,
      // including when it took the last slot. The losing batch rolled back.
      // Do not turn unrelated database errors into a successful sign-in.
      if (!error.code?.startsWith('SQLITE_CONSTRAINT')) throw error;
      member = await findMemberByLogin(client, provider, who.subject);
      if (!member) throw memberWriteError(error);
    }
  }
  if (member.revokedAt) throw httpError(403, 'member revoked');
  const token = newMemberToken();
  if (!await insertMemberSession(client, { tokenHash: hashToken(token), memberId: member.id, now })) {
    throw httpError(403, 'member revoked');
  }
  return { id: member.id, name: member.name, token, created };
}

/** Forget this device. A friend's link or the owner's secret is not a session and is left alone. */
export async function signOut(client, headers = {}) {
  const token = tokenFrom(headers);
  if (!token) return;
  await ensureMembersTable(client);
  await deleteMemberSession(client, hashToken(token));
}

export async function memberList(client) {
  await ensureMembersTable(client);
  return await listMembers(client);
}

/** Stop a member's link from working. Their votes and tables are kept. */
export async function revokeMember(client, id, { now } = {}) {
  if (!isMemberId(id)) throw new Error('bad member id');
  await ensureMembersTable(client);
  if (!await getMember(client, id)) throw httpError(404, 'member not found');
  await markMemberRevoked(client, id, { now });
}

/**
 * Let a revoked member back in. A friend's old link works again as it was; a
 * Google member can sign in again (their sessions were deleted on revoke, so
 * each device signs in once more). Counts against the cap like a new member.
 */
export async function restoreMember(client, id) {
  if (!isMemberId(id)) throw new Error('bad member id');
  await ensureMembersTable(client);
  const member = await getMember(client, id);
  if (!member) throw httpError(404, 'member not found');
  if (!member.revokedAt) return;
  try {
    await markMemberRestored(client, id);
  } catch (error) {
    throw memberWriteError(error);
  }
}

/**
 * Who else wants what: candidateId → names, over everyone but `user`.
 * This is the one place people see each other, and it shows only "want" —
 * never "no", never reasons. `client` is the unscoped one.
 */
export async function othersWanting(client, user, { ownerName = DEFAULT_OWNER_NAME } = {}) {
  await ensureMembersTable(client);
  const people = [];
  if (user?.role === 'member') people.push({ name: ownerName, client });
  for (const member of await listMembers(client)) {
    if (member.revokedAt || member.id === user?.id) continue;
    people.push({ name: member.name, client: scopedClient(client, member.id) });
  }
  const byCandidate = new Map();
  for (const person of people) {
    for (const id of await wantedIds(person.client)) {
      if (!byCandidate.has(id)) byCandidate.set(id, []);
      byCandidate.get(id).push(person.name);
    }
  }
  return byCandidate;
}

/**
 * The client an invite link's requests run on. A member's code names them;
 * a revoked or unknown member's link is simply not found.
 */
export async function inviteClientFor(client, code) {
  const memberId = inviteOwnerOf(code);
  if (!memberId) return client;
  await ensureMembersTable(client);
  const member = await getMember(client, memberId);
  if (!member || member.revokedAt) throw httpError(404, 'invite not found');
  return scopedClient(client, memberId);
}

/** Subscribed tags for the settings UI. */
export async function getSubscriptions(client) {
  return await listSubscriptions(client);
}

/**
 * Replace the subscription set. Unknown tags are dropped, not errors — the
 * vocabulary is the only source of truth for what a tag is.
 */
export async function saveSubscriptions(client, tags, { now } = {}) {
  if (!Array.isArray(tags)) throw new Error('tags must be an array');
  const known = new Set(TAG_VOCABULARY);
  await setSubscriptions(client, tags.filter((t) => known.has(t)), { now });
}

// The database trigger is the authoritative capacity check.
function memberWriteError(error) {
  return error.code?.startsWith('SQLITE_CONSTRAINT') && error.message.includes('too many members')
    ? httpError(409, 'too many members')
    : error;
}

/** An Error the route layer turns into this HTTP status instead of 400. */
function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

/**
 * The share link for one candidate (朋友投票设计 §1). One invite per
 * candidate: asking again returns the existing code, so a link already
 * pasted into a chat never goes stale.
 */
export async function createInvite(client, { candidateId, now, memberId = null } = {}) {
  if (!candidateId || typeof candidateId !== 'string') throw new Error('candidateId is required');
  const existing = await getInviteByCandidate(client, candidateId);
  if (existing) return { code: existing.code };
  const candidate = await getCloudCandidate(client, candidateId);
  if (!candidate) throw httpError(404, 'candidate not found');
  // A member's code names the member, so the public page can find their tables.
  const code = memberId ? memberInviteCode(memberId, newInviteCode()) : newInviteCode();
  await insertInvite(client, { code, candidateId, snapshot: snapshotOf(candidate), now });
  // Re-read: a concurrent create may have won the UNIQUE(candidateId) race.
  return { code: (await getInviteByCandidate(client, candidateId)).code };
}

/**
 * What a friend holding the link may see (朋友投票设计 §3). Until this
 * responder has voted, nobody's vote is returned — hiding is enforced here,
 * not in the page. Other responders' ids are never returned: a responderId
 * is the credential for changing that person's vote.
 */
export async function inviteView(client, code, { responderId = null } = {}) {
  const invite = await getInvite(client, code);
  if (!invite) throw httpError(404, 'invite not found');
  const replies = await listReplies(client, code);
  const mine = responderId ? replies.find((r) => r.responderId === responderId) ?? null : null;
  // A friend gets their own reason back so they can edit it — never anyone
  // else's: reasons are for the inviter (decided 2026-12-16).
  let reason = null;
  if (mine) {
    await ensureReasonsTable(client);
    reason = await getReasonText(client, friendReasonId(code, responderId));
  }
  const view = {
    item: invite.snapshot,
    replyCount: replies.length,
    me: mine ? { name: mine.name, vote: mine.vote, reason } : null,
    revealed: Boolean(mine),
  };
  if (!mine) return view;
  const inviterVote = await voteFor(client, invite.candidateId);
  return {
    ...view,
    inviterVote,
    match: matchOf(inviterVote, mine.vote),
    replies: replies.map((r) => ({
      name: r.name, vote: r.vote, isMe: r.responderId === responderId, match: matchOf(inviterVote, r.vote),
    })),
  };
}

/** Record (or change) one friend's vote, then return the revealed view. */
export async function replyToInvite(client, code, body = {}, { now } = {}) {
  const reply = validateReply(body);
  const invite = await getInvite(client, code);
  if (!invite) throw httpError(404, 'invite not found');
  const replies = await listReplies(client, code);
  const isNew = !replies.some((r) => r.responderId === reply.responderId);
  if (isNew && replies.length >= MAX_REPLIES_PER_INVITE) throw httpError(409, 'this invite is full');
  await upsertReply(client, code, { ...reply, now });
  await ensureReasonsTable(client);
  const reasonId = friendReasonId(code, reply.responderId);
  if (reply.reason) {
    const candidate = await getCloudCandidate(client, invite.candidateId);
    await saveReason(client, {
      id: reasonId, candidateId: invite.candidateId, author: reply.responderId, authorName: reply.name,
      vote: reply.vote, text: reply.reason, tags: invite.snapshot.tags ?? [],
      family: candidate ? (candidate.sourceFamily ?? candidate.source ?? null) : null, now,
    });
  } else if (reply.reason === null) await deleteReason(client, reasonId);
  else await restampReason(client, reasonId, { authorName: reply.name, vote: reply.vote });
  return await inviteView(client, code, { responderId: reply.responderId });
}

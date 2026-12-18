import { sessionFor, ownerOnly, errorResponse } from '../_client.js';
import { createMember, memberList, revokeMember, restoreMember } from '../../../lib/cloud-api.mjs';

// Owner only. Members are added, revoked and restored here; nothing is ever deleted.

export async function GET(request) {
  const session = await sessionFor(request);
  if (session.denied) return session.denied;
  const { raw } = session;
  try {
    return ownerOnly(session) ?? Response.json({ members: await memberList(raw) });
  } finally {
    raw.close();
  }
}

/** Returns the new member's token once; it cannot be read again. */
export async function POST(request) {
  const session = await sessionFor(request);
  if (session.denied) return session.denied;
  const body = await request.json().catch(() => ({}));
  const { raw } = session;
  try {
    const refused = ownerOnly(session);
    if (refused) return refused;
    const created = await createMember(raw, { name: body.name });
    return Response.json({ created, members: await memberList(raw) });
  } catch (error) {
    return errorResponse(error);
  } finally {
    raw.close();
  }
}

/** Undo a revoke. */
export async function PATCH(request) {
  const session = await sessionFor(request);
  if (session.denied) return session.denied;
  const body = await request.json().catch(() => ({}));
  const { raw } = session;
  try {
    const refused = ownerOnly(session);
    if (refused) return refused;
    await restoreMember(raw, body.id);
    return Response.json({ members: await memberList(raw) });
  } catch (error) {
    return errorResponse(error);
  } finally {
    raw.close();
  }
}

export async function DELETE(request) {
  const session = await sessionFor(request);
  if (session.denied) return session.denied;
  const body = await request.json().catch(() => ({}));
  const { raw } = session;
  try {
    const refused = ownerOnly(session);
    if (refused) return refused;
    await revokeMember(raw, body.id);
    return Response.json({ members: await memberList(raw) });
  } catch (error) {
    return errorResponse(error);
  } finally {
    raw.close();
  }
}

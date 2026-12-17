import { sessionFor, errorResponse } from '../_client.js';
import { createInvite } from '../../../lib/cloud-api.mjs';

/** Inviter only: get (or create) the share code for a want-list item. */
export async function POST(request) {
  const session = await sessionFor(request);
  if (session.denied) return session.denied;
  const body = await request.json().catch(() => ({}));
  const { client } = session;
  try {
    return Response.json(await createInvite(client, { candidateId: body.candidateId, memberId: session.user.id }));
  } catch (error) {
    return errorResponse(error);
  } finally {
    client.close();
  }
}

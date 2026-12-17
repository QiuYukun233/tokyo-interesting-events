import { sessionFor } from '../_client.js';
import { castVote } from '../../../lib/cloud-api.mjs';

export async function POST(request) {
  const session = await sessionFor(request);
  if (session.denied) return session.denied;
  const body = await request.json().catch(() => ({}));
  const { client } = session;
  try {
    await castVote(client, { candidateId: body.candidateId, vote: body.vote, roundId: body.roundId ?? null });
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 400 });
  } finally {
    client.close();
  }
}

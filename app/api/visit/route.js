import { sessionFor } from '../_client.js';
import { logVisit } from '../../../lib/cloud-api.mjs';
import hobbies from '../../../data/hobbies.json';

export async function POST(request) {
  const session = await sessionFor(request);
  if (session.denied) return session.denied;
  const body = await request.json().catch(() => ({}));
  const { client } = session;
  try {
    const visit = await logVisit(client, {
      candidateId: body.candidateId, outcome: body.outcome, missedWhy: body.missedWhy ?? null, note: body.note ?? null, hobbies,
    });
    return Response.json({ ok: true, visit });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 400 });
  } finally {
    client.close();
  }
}

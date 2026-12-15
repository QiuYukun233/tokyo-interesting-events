import { cloudClient, requireToken } from '../_client.js';
import { logVisit } from '../../../lib/cloud-api.mjs';

export async function POST(request) {
  const denied = requireToken(request);
  if (denied) return denied;
  const body = await request.json().catch(() => ({}));
  const client = cloudClient();
  try {
    const visit = await logVisit(client, {
      candidateId: body.candidateId, outcome: body.outcome, missedWhy: body.missedWhy ?? null, note: body.note ?? null,
    });
    return Response.json({ ok: true, visit });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 400 });
  } finally {
    client.close();
  }
}

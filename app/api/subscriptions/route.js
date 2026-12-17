import { sessionFor } from '../_client.js';
import { getSubscriptions, saveSubscriptions } from '../../../lib/cloud-api.mjs';

export async function GET(request) {
  const session = await sessionFor(request);
  if (session.denied) return session.denied;
  const { client } = session;
  try {
    return Response.json({ tags: await getSubscriptions(client) });
  } finally {
    client.close();
  }
}

export async function PUT(request) {
  const session = await sessionFor(request);
  if (session.denied) return session.denied;
  const body = await request.json().catch(() => ({}));
  const { client } = session;
  try {
    await saveSubscriptions(client, body.tags);
    return Response.json({ tags: await getSubscriptions(client) });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 400 });
  } finally {
    client.close();
  }
}

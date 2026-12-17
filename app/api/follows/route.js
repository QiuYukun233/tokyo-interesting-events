import { sessionFor, errorResponse } from '../_client.js';
import { followList, follow, unfollow } from '../../../lib/cloud-api.mjs';

export async function GET(request) {
  const session = await sessionFor(request);
  if (session.denied) return session.denied;
  const { client } = session;
  try {
    return Response.json({ follows: await followList(client) });
  } finally {
    client.close();
  }
}

export async function POST(request) {
  const session = await sessionFor(request);
  if (session.denied) return session.denied;
  const body = await request.json().catch(() => ({}));
  const { client } = session;
  try {
    await follow(client, { name: body.name, kind: body.kind ?? 'organizer', candidateId: body.candidateId ?? null });
    return Response.json({ follows: await followList(client) });
  } catch (error) {
    return errorResponse(error);
  } finally {
    client.close();
  }
}

export async function DELETE(request) {
  const session = await sessionFor(request);
  if (session.denied) return session.denied;
  const body = await request.json().catch(() => ({}));
  const { client } = session;
  try {
    await unfollow(client, body.name);
    return Response.json({ follows: await followList(client) });
  } catch (error) {
    return errorResponse(error);
  } finally {
    client.close();
  }
}

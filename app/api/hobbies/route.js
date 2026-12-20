import { sessionFor } from '../_client.js';
import { hobbyRoads } from '../../../lib/cloud-api.mjs';
import hobbies from '../../../data/hobbies.json';

export async function GET(request) {
  const session = await sessionFor(request);
  if (session.denied) return session.denied;
  const { client } = session;
  try {
    return Response.json({ hobbies: await hobbyRoads(client, { hobbies }), me: { role: session.user.role, name: session.user.name } });
  } finally {
    client.close();
  }
}

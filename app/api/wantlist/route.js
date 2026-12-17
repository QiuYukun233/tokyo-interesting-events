import { sessionFor } from '../_client.js';
import { wantList, friendTastes, othersWanting } from '../../../lib/cloud-api.mjs';

export async function GET(request) {
  const session = await sessionFor(request);
  if (session.denied) return session.denied;
  const { client } = session;
  try {
    // "Who else wants this" is the one thing read across people.
    const others = await othersWanting(session.raw, session.user, { ownerName: session.ownerName });
    const items = (await wantList(client)).map((item) => ({ ...item, alsoWant: others.get(item.id) ?? [] }));
    return Response.json({ items, friends: await friendTastes(client), me: { role: session.user.role, name: session.user.name } });
  } finally {
    client.close();
  }
}

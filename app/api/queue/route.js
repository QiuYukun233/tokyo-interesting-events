import { sessionFor } from '../_client.js';
import { currentRound } from '../../../lib/cloud-api.mjs';
import watchlist from '../../../data/watchlist.json';
import annual from '../../../data/annual.json';
import hobbies from '../../../data/hobbies.json';

export async function GET(request) {
  const session = await sessionFor(request);
  if (session.denied) return session.denied;
  const tag = new URL(request.url).searchParams.get('tag') || null;
  const { client } = session;
  try {
    // The repo watchlist is the owner's own taste; a member starts from none
    // and builds theirs on /follows. The annual calendar is everyone's.
    const list = session.user.role === 'owner' ? watchlist : { entries: [] };
    return Response.json({ ...await currentRound(client, { tag, watchlist: list, annual, hobbies }), me: { role: session.user.role, name: session.user.name } });
  } finally {
    client.close();
  }
}

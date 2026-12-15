import { cloudClient, requireToken } from '../_client.js';
import { currentRound } from '../../../lib/cloud-api.mjs';
import watchlist from '../../../data/watchlist.json';

export async function GET(request) {
  const denied = requireToken(request);
  if (denied) return denied;
  const tag = new URL(request.url).searchParams.get('tag') || null;
  const client = cloudClient();
  try {
    return Response.json(await currentRound(client, { tag, watchlist }));
  } finally {
    client.close();
  }
}

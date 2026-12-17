import { inviteClient, errorResponse } from '../../_client.js';
import { inviteView, replyToInvite } from '../../../../lib/cloud-api.mjs';

// No QUEUE_TOKEN here on purpose (朋友投票设计 §4): the code in the URL is
// the credential, and it unlocks this one invite and nothing else. A member's
// code also says whose tables the invite lives in (lib/member.mjs).

export async function GET(request, { params }) {
  const { code } = await params;
  const responderId = new URL(request.url).searchParams.get('responder') || null;
  let client;
  try {
    client = await inviteClient(code);
    return Response.json(await inviteView(client, code, { responderId }));
  } catch (error) {
    return errorResponse(error);
  } finally {
    client?.close();
  }
}

export async function POST(request, { params }) {
  const { code } = await params;
  const body = await request.json().catch(() => ({}));
  let client;
  try {
    client = await inviteClient(code);
    return Response.json(await replyToInvite(client, code, {
      responderId: body.responderId, name: body.name, vote: body.vote, reason: body.reason,
    }));
  } catch (error) {
    return errorResponse(error);
  } finally {
    client?.close();
  }
}

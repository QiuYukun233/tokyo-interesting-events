import { cloudClient, errorResponse, sessionCookie } from '../../_client.js';
import { verifyGoogleIdToken } from '../../../../lib/google-auth.mjs';
import { signInWith } from '../../../../lib/cloud-api.mjs';

/**
 * Sign in with Google. The browser sends the ID token Google's button gave
 * it; Google confirms it, and the person gets a session cookie for their own
 * member — a new member the first time. Public by nature: it is how someone
 * without a token gets one. Closed entirely until GOOGLE_CLIENT_ID and
 * QUEUE_TOKEN are both configured.
 */
export async function POST(request) {
  if (!process.env.QUEUE_TOKEN) return Response.json({ error: 'unauthorized' }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  let who;
  try {
    who = await verifyGoogleIdToken(body.credential, { clientId: process.env.GOOGLE_CLIENT_ID });
  } catch (error) {
    return errorResponse(error);
  }
  const client = cloudClient();
  try {
    const session = await signInWith(client, 'google', who);
    return Response.json(
      { name: session.name, created: session.created },
      { headers: { 'Set-Cookie': sessionCookie(session.token) } },
    );
  } catch (error) {
    return errorResponse(error);
  } finally {
    client.close();
  }
}

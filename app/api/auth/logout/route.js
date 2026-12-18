import { cloudClient, sessionCookie } from '../../_client.js';
import { signOut } from '../../../../lib/cloud-api.mjs';

/** Forget this device: drop its session if it has one, and clear the cookie either way. */
export async function POST(request) {
  const cleared = { headers: { 'Set-Cookie': sessionCookie('', { maxAge: 0 }) } };
  let client;
  try {
    client = cloudClient();
    await signOut(client, { cookie: request.headers.get('cookie') });
  } catch {
    // The cookie is cleared regardless; a stale session row is harmless.
  } finally {
    client?.close();
  }
  return Response.json({ ok: true }, cleared);
}

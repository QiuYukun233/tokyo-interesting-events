import { createClient } from '@libsql/client/web';
import { whoIs, clientFor, inviteClientFor } from '../../lib/cloud-api.mjs';

/** Fetch-only libsql client — works in Workers and local dev alike. */
export function cloudClient() {
  const url = process.env.TURSO_DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN;
  if (!url || !authToken) throw new Error('TURSO_DATABASE_URL / TURSO_AUTH_TOKEN not configured');
  return createClient({ url, authToken });
}

const ownerName = () => process.env.OWNER_NAME || undefined;

/**
 * Who is asking, and the client their data lives behind: the owner's own
 * tables, or a member's (lib/member.mjs). `raw` is the unscoped client, for
 * the few things that look across people. The caller closes `client`.
 *
 * @returns {Promise<{denied: Response} | {user: object, client: object, raw: object, ownerName: string|undefined}>}
 */
export async function sessionFor(request) {
  const raw = cloudClient();
  let user;
  try {
    user = await whoIs(raw, {
      cookie: request.headers.get('cookie'),
      authorization: request.headers.get('authorization'),
    }, process.env.QUEUE_TOKEN, { ownerName: ownerName() });
  } catch (error) {
    raw.close();
    throw error;
  }
  if (!user) {
    raw.close();
    return { denied: Response.json({ error: 'unauthorized' }, { status: 401 }) };
  }
  return { user, raw, client: clientFor(raw, user), ownerName: ownerName() };
}

/** Owner-only routes: a member gets 403, not a look. */
export const ownerOnly = (session) => (session.user.role === 'owner' ? null : Response.json({ error: 'forbidden' }, { status: 403 }));

/** The client for a public invite link: the code says whose tables. Closes on failure. */
export async function inviteClient(code) {
  const raw = cloudClient();
  try {
    return await inviteClientFor(raw, code);
  } catch (error) {
    raw.close();
    throw error;
  }
}

/** Errors carrying a `status` (404/409 from cloud-api) keep it; anything else is a bad request. */
export function errorResponse(error) {
  return Response.json({ error: error.message }, { status: error.status ?? 400 });
}

/**
 * The cookie every way of signing in ends in. Same name the passphrase form
 * and a friend's link set from the browser, so one lookup covers all three.
 */
export function sessionCookie(token, { maxAge = 31536000 } = {}) {
  return `queue_token=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAge}; SameSite=Lax; HttpOnly; Secure`;
}

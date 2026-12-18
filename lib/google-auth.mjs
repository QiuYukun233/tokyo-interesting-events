// Sign in with Google, the small way: the browser gets an ID token from
// Google's own button, and the server asks Google whether it is real. No
// client secret, no OAuth redirect, no library. The answer is then checked
// here, because "Google says this token is valid" is not yet "this token was
// issued for our site".

import { MAX_MEMBER_NAME_LENGTH } from './member.mjs';

export const TOKENINFO_URL = 'https://oauth2.googleapis.com/tokeninfo';
const ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);

const fail = (message, status = 401) => Object.assign(new Error(message), { status });

/**
 * The claims of a verified ID token, reduced to what the site keeps.
 * Throws unless the token was issued by Google, for this client id, is not
 * expired, and carries a verified email.
 *
 * @returns {{ subject: string, email: string, name: string }}
 */
export function checkGoogleClaims(claims, { clientId, now } = {}) {
  if (!clientId) throw fail('google sign-in not configured', 503);
  if (!claims || typeof claims !== 'object') throw fail('bad google token');
  if (!ISSUERS.has(claims.iss)) throw fail('bad google token');
  if (claims.aud !== clientId) throw fail('bad google token');
  const expires = Number(claims.exp);
  if (!Number.isFinite(expires) || expires * 1000 <= new Date(now ?? Date.now()).getTime()) throw fail('google token expired');
  if (typeof claims.sub !== 'string' || !/^\d{1,255}$/.test(claims.sub)) throw fail('bad google token');
  // tokeninfo answers with strings; a decoded JWT has a boolean.
  if (claims.email_verified !== true && claims.email_verified !== 'true') throw fail('google email not verified');
  if (typeof claims.email !== 'string' || !claims.email.includes('@') || claims.email.length > 254) throw fail('bad google token');
  return { subject: claims.sub, email: claims.email.toLowerCase(), name: displayNameFrom(claims) };
}

/** A short name to show friends: what Google calls the person, else the mailbox name. */
export function displayNameFrom(claims) {
  const raw = [claims?.given_name, claims?.name, String(claims?.email ?? '').split('@')[0]]
    .find((value) => typeof value === 'string' && value.trim());
  const cleaned = String(raw ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return [...cleaned].slice(0, MAX_MEMBER_NAME_LENGTH).join('') || '朋友';
}

/**
 * Ask Google about an ID token, then check the answer is for us.
 * `fetchImpl` is injected so tests never touch the network.
 */
export async function verifyGoogleIdToken(idToken, { clientId, now, fetchImpl = fetch } = {}) {
  if (!clientId) throw fail('google sign-in not configured', 503);
  if (typeof idToken !== 'string' || idToken.length < 20 || idToken.length > 4096) throw fail('bad google token');
  let response;
  try {
    response = await fetchImpl(`${TOKENINFO_URL}?id_token=${encodeURIComponent(idToken)}`);
  } catch {
    throw fail('google unreachable', 502);
  }
  if (!response.ok) throw fail('bad google token');
  return checkGoogleClaims(await response.json(), { clientId, now });
}

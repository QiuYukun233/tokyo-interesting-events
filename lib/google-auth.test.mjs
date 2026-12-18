import test from 'node:test';
import assert from 'node:assert/strict';
import { checkGoogleClaims, displayNameFrom, verifyGoogleIdToken, TOKENINFO_URL } from './google-auth.mjs';

const NOW = '2026-12-18T00:00:00Z';
const CLIENT = 'abc.apps.googleusercontent.com';
const good = (overrides = {}) => ({
  iss: 'https://accounts.google.com', aud: CLIENT, sub: '1234567890',
  exp: String(Date.parse(NOW) / 1000 + 600), email: 'Hana@Example.com', email_verified: 'true',
  given_name: 'Hana', name: 'Hana Sato', ...overrides,
});
const opts = { clientId: CLIENT, now: NOW };

test('good claims reduce to subject, lowercased email and a name', () => {
  assert.deepEqual(checkGoogleClaims(good(), opts), { subject: '1234567890', email: 'hana@example.com', name: 'Hana' });
  assert.equal(checkGoogleClaims(good({ email_verified: true, iss: 'accounts.google.com' }), opts).subject, '1234567890');
});

test('a token for another site, issuer, or time is refused', () => {
  assert.throws(() => checkGoogleClaims(good({ aud: 'other' }), opts), /bad google token/);
  assert.throws(() => checkGoogleClaims(good({ iss: 'https://evil.example' }), opts), /bad google token/);
  assert.throws(() => checkGoogleClaims(good({ exp: String(Date.parse(NOW) / 1000 - 1) }), opts), /expired/);
  assert.throws(() => checkGoogleClaims(good({ exp: 'soon' }), opts), /expired/);
  assert.throws(() => checkGoogleClaims(good({ sub: "1' OR 1" }), opts), /bad google token/);
  assert.throws(() => checkGoogleClaims(good({ email_verified: 'false' }), opts), /not verified/);
  assert.throws(() => checkGoogleClaims(good({ email: undefined }), opts), /bad google token/);
  assert.throws(() => checkGoogleClaims(null, opts), /bad google token/);
});

test('without a configured client id nothing is accepted', () => {
  assert.throws(() => checkGoogleClaims(good(), { now: NOW }), (e) => e.status === 503);
});

test('displayNameFrom prefers the given name, falls back, and stays short', () => {
  assert.equal(displayNameFrom({ given_name: ' 花 ', name: 'x' }), '花');
  assert.equal(displayNameFrom({ name: 'Hana Sato' }), 'Hana Sato');
  assert.equal(displayNameFrom({ email: 'hana@example.com' }), 'hana');
  assert.equal(displayNameFrom({}), '朋友');
  assert.equal([...displayNameFrom({ name: '字'.repeat(50) })].length, 20);
  assert.equal(displayNameFrom({ name: 'a\u0000b\nc' }), 'a b c');
});

test('verifyGoogleIdToken asks Google and checks the answer', async () => {
  const token = 'x'.repeat(40);
  const calls = [];
  const fetchImpl = async (url) => { calls.push(url); return { ok: true, json: async () => good() }; };
  const who = await verifyGoogleIdToken(token, { ...opts, fetchImpl });
  assert.equal(who.email, 'hana@example.com');
  assert.equal(calls[0], `${TOKENINFO_URL}?id_token=${token}`);
});

test('verifyGoogleIdToken refuses what Google refuses, and junk before asking', async () => {
  const token = 'x'.repeat(40);
  await assert.rejects(verifyGoogleIdToken(token, { ...opts, fetchImpl: async () => ({ ok: false }) }), /bad google token/);
  await assert.rejects(verifyGoogleIdToken(token, { ...opts, fetchImpl: async () => { throw new Error('down'); } }), (e) => e.status === 502);
  await assert.rejects(verifyGoogleIdToken(token, { ...opts, fetchImpl: async () => ({ ok: true, json: async () => good({ aud: 'other' }) }) }), /bad google token/);
  let asked = false;
  await assert.rejects(verifyGoogleIdToken('short', { ...opts, fetchImpl: async () => { asked = true; } }), /bad google token/);
  await assert.rejects(verifyGoogleIdToken(token, { now: NOW, fetchImpl: async () => { asked = true; } }), (e) => e.status === 503);
  assert.equal(asked, false);
});

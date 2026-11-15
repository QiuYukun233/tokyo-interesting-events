import test from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeToken, withToken } from './set-turso-token.mjs';

test('only a three-part JWT counts as a token', () => {
  assert.equal(looksLikeToken('eyJhbGciOi.eyJpYXQiOjE.c2lnbmF0dXJl'), true);
  assert.equal(looksLikeToken('powershell -NoProfile -Command \'$t=...\''), false);
  assert.equal(looksLikeToken('eyJa.eyJb'), false);
  assert.equal(looksLikeToken('eyJa.eyJb.sig extra'), false);
  assert.equal(looksLikeToken(''), false);
});

test('withToken replaces the token line and leaves the others alone', () => {
  const env = 'TURSO_DATABASE_URL=libsql://x\nTURSO_AUTH_TOKEN=old\nQUEUE_TOKEN=q\n';
  assert.equal(withToken(env, 'new'), 'TURSO_DATABASE_URL=libsql://x\nTURSO_AUTH_TOKEN=new\nQUEUE_TOKEN=q\n');
});

test('withToken appends when the line is missing, before the trailing newline', () => {
  assert.equal(withToken('A=1\n', 'new'), 'A=1\nTURSO_AUTH_TOKEN=new\n');
  assert.equal(withToken('A=1', 'new'), 'A=1\nTURSO_AUTH_TOKEN=new');
});

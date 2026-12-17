import assert from 'node:assert/strict';
import test from 'node:test';
import {
  USER_TABLES, hashToken, inviteOwnerOf, isMemberId, memberInviteCode, newMemberId, newMemberToken,
  rewriteSql, scopedClient, tokenFrom, validateMemberName,
} from './member.mjs';

test('ids are eight hex characters and tokens are long and distinct', () => {
  assert.ok(isMemberId(newMemberId()));
  assert.ok(!isMemberId('zzzzzzzz'));
  assert.ok(!isMemberId('abc'));
  assert.ok(!isMemberId("ab12cd34; DROP TABLE votes"));
  assert.ok(newMemberToken().length >= 22);
  assert.notEqual(newMemberToken(), newMemberToken());
});

test('only the hash of a token is comparable', () => {
  assert.equal(hashToken('abc'), hashToken('abc'));
  assert.notEqual(hashToken('abc'), hashToken('abd'));
  assert.equal(hashToken('abc').length, 64);
});

test('names are trimmed and bounded', () => {
  assert.equal(validateMemberName('  小 明\n'), '小 明');
  assert.throws(() => validateMemberName('   '), /required/);
  assert.throws(() => validateMemberName(undefined), /required/);
  assert.throws(() => validateMemberName('x'.repeat(21)), /long/);
});

test('every personal table is rewritten and nothing else is', () => {
  const id = 'ab12cd34';
  assert.equal(rewriteSql('SELECT vote FROM votes WHERE candidateId = ?', id), 'SELECT vote FROM votes__ab12cd34 WHERE candidateId = ?');
  assert.equal(
    rewriteSql('FROM invite_replies r LEFT JOIN reasons s ON s.id = r.inviteCode JOIN invites i', id),
    'FROM invite_replies__ab12cd34 r LEFT JOIN reasons__ab12cd34 s ON s.id = r.inviteCode JOIN invites__ab12cd34 i');
  assert.equal(rewriteSql('SELECT * FROM candidates c LEFT JOIN votes v ON v.candidateId = c.id', id),
    'SELECT * FROM candidates c LEFT JOIN votes__ab12cd34 v ON v.candidateId = c.id');
  assert.equal(rewriteSql('SELECT * FROM members', id), 'SELECT * FROM members');
  for (const table of USER_TABLES) assert.equal(rewriteSql(`DELETE FROM ${table}`, id), `DELETE FROM ${table}__${id}`);
});

test('a bad member id never reaches the SQL', () => {
  assert.throws(() => rewriteSql('SELECT 1 FROM votes', 'x; DROP'), /bad member id/);
  assert.throws(() => scopedClient({}, '../etc'), /bad member id/);
});

test('the scoped client rewrites strings, statements and batches, and leaves args alone', async () => {
  const seen = [];
  const client = {
    execute: async (s) => { seen.push(s); return { rows: [] }; },
    batch: async (list, mode) => { seen.push([list, mode]); },
    close: () => { seen.push('closed'); },
  };
  const scoped = scopedClient(client, 'ab12cd34');
  await scoped.execute('SELECT * FROM rounds');
  await scoped.execute({ sql: 'INSERT INTO follows (id) VALUES (?)', args: ['votes'] });
  await scoped.batch([{ sql: 'DELETE FROM subscriptions', args: [] }, 'DELETE FROM visits'], 'write');
  scoped.close();
  assert.deepEqual(seen, [
    'SELECT * FROM rounds__ab12cd34',
    { sql: 'INSERT INTO follows__ab12cd34 (id) VALUES (?)', args: ['votes'] },
    [[{ sql: 'DELETE FROM subscriptions__ab12cd34', args: [] }, 'DELETE FROM visits__ab12cd34'], 'write'],
    'closed',
  ]);
});

test('the token comes from the bearer header or the cookie', () => {
  assert.equal(tokenFrom({ authorization: 'Bearer abc' }), 'abc');
  assert.equal(tokenFrom({ cookie: 'a=1; queue_token=x%20y; b=2' }), 'x y');
  assert.equal(tokenFrom({ cookie: 'queue_token=%' }), null);
  assert.equal(tokenFrom({ cookie: 'other=1' }), null);
  assert.equal(tokenFrom(), null);
});

test('a member invite code names its member; an owner code does not', () => {
  assert.equal(inviteOwnerOf(memberInviteCode('ab12cd34', 'Zm9v-_bar')), 'ab12cd34');
  assert.equal(inviteOwnerOf('Zm9v-_barZm9v-_barZm9v'), null);
  assert.equal(inviteOwnerOf('ab12cd34.'), null);
  assert.equal(inviteOwnerOf('ab12cd34.a b'), null);
  assert.equal(inviteOwnerOf(null), null);
});

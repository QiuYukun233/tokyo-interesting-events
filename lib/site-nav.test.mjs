import test from 'node:test';
import assert from 'node:assert/strict';
import { NAV_ITEMS, navFor, whoLabel } from './site-nav.mjs';

test('a member sees every feature except the owner page', () => {
  const keys = navFor({ role: 'member' }).map((i) => i.key);
  assert.deepEqual(keys, ['home', 'queue', 'wantlist', 'hobbies', 'follows', 'calendar', 'pool']);
});

test('the owner also sees the people page', () => {
  assert.equal(navFor({ role: 'owner' }).at(-1).key, 'people');
});

test('a signed-out visitor gets the same entries as a member', () => {
  assert.deepEqual(navFor().map((i) => i.key), navFor({ role: 'member' }).map((i) => i.key));
});

test('exactly the current page is marked', () => {
  const marked = navFor({ role: 'owner', current: 'wantlist' }).filter((i) => i.current);
  assert.deepEqual(marked.map((i) => i.key), ['wantlist']);
  assert.equal(navFor({ current: 'nope' }).some((i) => i.current), false);
});

test('hrefs are unique site-relative paths', () => {
  const hrefs = NAV_ITEMS.map((i) => i.href);
  assert.equal(new Set(hrefs).size, hrefs.length);
  for (const href of hrefs) assert.match(href, /^\/[a-z]*$/);
});

test('whoLabel names the person, and says so when nobody is signed in', () => {
  assert.equal(whoLabel(null), '未登录');
  assert.equal(whoLabel({ role: 'member', name: 'aoi' }), 'aoi');
  assert.equal(whoLabel({ role: 'owner', name: '站长' }), '站长');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { matchWatchlist, normalizeForMatch, searchTerms } from './watchlist.mjs';

const watchlist = {
  entries: [
    {
      id: 'cyberpunk-2077',
      names: { ja: 'サイバーパンク2077', en: 'Cyberpunk 2077', zh: '赛博朋克2077' },
      aliases: ['Cyberpunk: Edgerunners'],
      weakAliases: ['エッジランナーズ'],
      related: ['CD PROJEKT RED'],
    },
    {
      id: 'junji-ito',
      names: { ja: '伊藤潤二', en: 'Junji Ito', zh: '伊藤润二' },
      aliases: ['伊藤潤二展'],
      weakAliases: ['富江'],
      related: [],
    },
  ],
};

test('normalisation folds width, case and spacing', () => {
  assert.equal(normalizeForMatch('Cyberpunk: Edgerunners２'), 'cyberpunk:edgerunners2');
  assert.equal(normalizeForMatch('サイバーパンク　2077'), 'サイバーパンク2077');
});

test('a name or strong alias anywhere in the text matches its entry', () => {
  assert.equal(matchWatchlist('『Cyberpunk: Edgerunners２』POP-UP SHOP開催！', watchlist)?.entry.id, 'cyberpunk-2077');
  assert.equal(matchWatchlist('「伊藤潤二 POP UP STORE」が開催決定', watchlist)?.entry.id, 'junji-ito');
  assert.equal(matchWatchlist('世界的人気ゲーム「サイバーパンク 2077」のPOP UP', watchlist)?.term, 'サイバーパンク2077');
});

test('weak aliases and related words never match on their own', () => {
  assert.equal(matchWatchlist('富江という名の和菓子店がオープン', watchlist), null);
  assert.equal(matchWatchlist('エッジランナーズたちの夜', watchlist), null);
  assert.equal(matchWatchlist('CD PROJEKT RED 決算発表', watchlist), null);
  assert.equal(matchWatchlist('', watchlist), null);
});

test('search terms cover names, aliases and weak aliases once each, marked by strength', () => {
  const terms = searchTerms(watchlist);
  assert.deepEqual(terms.filter((t) => t.entryId === 'junji-ito'), [
    { entryId: 'junji-ito', term: '伊藤潤二', strong: true },
    { entryId: 'junji-ito', term: '伊藤潤二展', strong: true },
    { entryId: 'junji-ito', term: '富江', strong: false },
  ]);
  assert.equal(searchTerms(watchlist, { includeWeak: false }).some((t) => !t.strong), false);
  const duplicated = { entries: [{ id: 'a', names: { ja: 'ＡＢＣ' }, aliases: ['abc'], weakAliases: [] }] };
  assert.equal(searchTerms(duplicated).length, 1);
});

test('the checked-in watchlist is well formed', async () => {
  const real = JSON.parse(await readFile(new URL('../data/watchlist.json', import.meta.url), 'utf8'));
  const ids = real.entries.map((entry) => entry.id);
  assert.equal(new Set(ids).size, ids.length, 'ids are unique');
  for (const entry of real.entries) {
    assert.match(entry.id, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.ok(['creator', 'game', 'franchise'].includes(entry.kind), `${entry.id} kind`);
    assert.ok(entry.names?.ja, `${entry.id} has a Japanese name`);
    for (const field of ['aliases', 'weakAliases', 'related']) assert.ok(Array.isArray(entry[field]), `${entry.id}.${field}`);
    // A weak alias that is also strong would defeat the point of the split.
    const strong = new Set([...Object.values(entry.names), ...entry.aliases].map(normalizeForMatch));
    for (const weak of entry.weakAliases) assert.equal(strong.has(normalizeForMatch(weak)), false, `${entry.id}: ${weak} is both weak and strong`);
  }
});

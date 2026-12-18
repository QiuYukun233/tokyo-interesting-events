import test from 'node:test';
import assert from 'node:assert/strict';
import { artFor, dateBlock, ART_COLORS, ART_SYMBOLS } from './card-art.mjs';

test('art is stable for the same item', () => {
  assert.deepEqual(artFor({ id: 'a', tags: ['市集'] }), artFor({ id: 'a', tags: ['市集'] }));
});

test('the first tag decides the colour, whatever the item', () => {
  assert.equal(artFor({ id: 'a', tags: ['市集', 'x'] }).color, artFor({ id: 'b', tags: ['市集'] }).color);
});

test('untagged items still get a colour and a symbol from the palette', () => {
  for (const item of [{ id: 'x' }, { id: 'y', tags: [] }, {}, { id: 'z', tags: null }]) {
    const art = artFor(item);
    assert.ok(ART_COLORS.includes(art.color));
    assert.ok(ART_SYMBOLS.includes(art.symbol));
  }
});

test('many tags spread over more than one colour', () => {
  const colors = new Set(['市集', '音乐', '展览', '美食', '散步', '复古', '动漫', '戏剧'].map((t) => artFor({ tags: [t] }).color));
  assert.ok(colors.size >= 3);
});

test('dateBlock formats a date and its weekday, and refuses junk', () => {
  assert.deepEqual(dateBlock('2027-01-09'), { date: '1.09', dow: 'SAT' });
  assert.deepEqual(dateBlock('2026-12-19'), { date: '12.19', dow: 'SAT' });
  assert.equal(dateBlock('soon'), null);
  assert.equal(dateBlock(null), null);
  assert.equal(dateBlock('2026-13-40'), null);
});

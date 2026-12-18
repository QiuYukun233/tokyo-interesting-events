import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ART_SYMBOLS } from './card-art.mjs';

// Characters that have an emoji form. Phones render them as colour emoji —
// "↗" turns into a blue arrow tile — unless U+FE0E follows. The pages use
// them as plain typographic marks, so every use must carry the selector.
const EMOJI_CAPABLE = /[\u2194-\u2199\u21A9\u21AA\u25AA\u25AB\u25B6\u25C0\u25FB-\u25FE\u2600-\u2604\u260E\u2611\u2660\u2663\u2665\u2666\u2702\u2708\u2709\u2714\u2716\u2733\u2734\u2744\u2747\u2764\u27A1\u2934\u2935\u2B05-\u2B07\u2B50\u2B55]/gu;
const APP = fileURLToPath(new URL('../app', import.meta.url));

function sources(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(tsx|ts|js|css)$/.test(name) ? [path] : [];
  });
}

test('emoji-capable marks in app/ always ask for text presentation', () => {
  const bare = [];
  for (const file of sources(APP)) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(EMOJI_CAPABLE)) {
      if (text[match.index + match[0].length] !== '\uFE0E') bare.push(`${file}: ${match[0]}`);
    }
  }
  assert.deepEqual(bare, []);
});

test('card symbols are never emoji-capable', () => {
  for (const symbol of ART_SYMBOLS) assert.equal(symbol.match(EMOJI_CAPABLE), null, symbol);
});

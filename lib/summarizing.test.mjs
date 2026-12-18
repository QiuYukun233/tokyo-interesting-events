import test from 'node:test';
import assert from 'node:assert/strict';
import { summaryPrompt, parseSummaryResponse, SUMMARY_MAX } from './summarizing.mjs';

const candidates = [
  { id: 'a1', title: '古本市', category: '市', place: '神保町', tags: ['市集', '书'], description: 'x'.repeat(2000) },
  { id: 'b2', title: '謎の催し' },
];

test('the prompt carries each candidate, the limit, and a bounded description', () => {
  const prompt = summaryPrompt(candidates);
  assert.ok(prompt.includes('- id: a1') && prompt.includes('- id: b2'));
  assert.ok(prompt.includes('标签: 市集、书'));
  assert.ok(prompt.includes(`不超过 ${SUMMARY_MAX} 个字`));
  assert.ok(!prompt.includes('x'.repeat(601)), 'descriptions are capped');
  assert.ok(!prompt.includes('地点: undefined'));
});

test('parse keeps known ids, tidies whitespace, and allows an empty answer', () => {
  const reply = '好的：{"a1": " 神保町的旧书市集，\\n能淘到绝版书 ", "b2": "", "zz": "不认识的 id", "c": 5}';
  const result = parseSummaryResponse(reply, ['a1', 'b2', 'c']);
  assert.deepEqual([...result], [['a1', '神保町的旧书市集， 能淘到绝版书'], ['b2', '']]);
});

test('a runaway answer becomes no summary instead of a cut sentence', () => {
  const result = parseSummaryResponse(JSON.stringify({ a1: '字'.repeat(SUMMARY_MAX * 2 + 1) }), ['a1']);
  assert.equal(result.get('a1'), '');
});

test('a reply without JSON throws, so the batch is skipped and retried', () => {
  assert.throws(() => parseSummaryResponse('对不起，我做不到', ['a1']), /no JSON object/);
});

/**
 * Prompt/response plumbing for the one-line Chinese summaries, kept pure so
 * it is testable without the API (same shape as lib/tagging.mjs). The model
 * is asked to describe, not to sell: what it is and what you would do there,
 * from the given facts only. An empty string is a legitimate answer for a
 * candidate whose facts say too little.
 */

export const SUMMARY_MAX = 40;

export function summaryPrompt(candidates) {
  const list = candidates.map((c) => [
    `- id: ${c.id}`,
    `  标题: ${c.title}`,
    c.category ? `  类别: ${c.category}` : null,
    c.place ? `  地点: ${c.place}` : null,
    c.tags?.length ? `  标签: ${c.tags.join('、')}` : null,
    c.description ? `  描述: ${String(c.description).slice(0, 600)}` : null,
  ].filter(Boolean).join('\n')).join('\n');
  return [
    '你在为一个东京活动发现站写卡片上的一句话简介。读者是住在东京、读中文的人，看到标题不知道这是什么。',
    `每条写一句简体中文，不超过 ${SUMMARY_MAX} 个字，说清楚「这是什么、去了能干什么」。规则：`,
    '- 只用给出的信息，不要编造日期、价格、人数、评价。',
    '- 不要重复标题，不要写「欢迎参加」「不容错过」之类的宣传话，不要以「这是」开头。',
    '- 专有名词（店名、剧团名、作品名）保留原文，不要硬翻，也不要猜它是什么意思。',
    '- 信息太少、写不出实在内容的，值给空字符串 ""。',
    '',
    '候选：',
    list,
    '',
    '只输出一个 JSON 对象，键是候选 id，值是那一句话。不要输出其他任何文字。',
  ].join('\n');
}

const tidy = (text) => String(text).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * Extract the JSON object from a possibly prose-wrapped reply and sanitise it.
 * Unknown ids and non-strings are dropped; an over-long sentence is dropped
 * too (kept as "no summary") rather than cut mid-thought.
 *
 * @returns {Map<string, string>} id → summary ('' when the model declined)
 */
export function parseSummaryResponse(text, ids) {
  const match = String(text).match(/\{[\s\S]*\}/);
  if (!match) throw new Error(`no JSON object in model reply: ${String(text).slice(0, 120)}`);
  const parsed = JSON.parse(match[0]);
  const known = new Set(ids);
  const result = new Map();
  for (const [id, value] of Object.entries(parsed)) {
    if (!known.has(id) || typeof value !== 'string') continue;
    const clean = tidy(value);
    result.set(id, [...clean].length <= SUMMARY_MAX * 2 ? clean : '');
  }
  return result;
}

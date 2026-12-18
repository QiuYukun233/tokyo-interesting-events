import { fileURLToPath } from 'node:url';
import { readFileSync, existsSync } from 'node:fs';
import { openPool, listCandidates, setSummary, clearSummariesBy } from '../lib/pool-db.mjs';
import { summaryPrompt, parseSummaryResponse } from '../lib/summarizing.mjs';
import { tokyoDate } from '../lib/tagging.mjs';
import Anthropic from '@anthropic-ai/sdk';

/**
 * Write the one-line Chinese summary cards show under the title. Same channel
 * and same rules as tag-candidates.mjs: the cheap model, in batches, writing
 * ONLY the summaries table via setSummary(); never candidates, never
 * decisions, never tags.
 *
 *   node scripts/summarize-candidates.mjs               # whatever has no summary yet
 *   node scripts/summarize-candidates.mjs --dry-run     # show the first prompt, no API call
 *   node scripts/summarize-candidates.mjs --limit 40    # stop after 40 candidates (soonest first)
 *   node scripts/summarize-candidates.mjs --rewrite     # clear ai:* summaries first, then redo all
 *
 * Only tagged, not-rejected, not-yet-ended candidates are sent: those are the
 * ones that can reach a card. Soonest first, so a partial run covers what
 * people will see first. Endpoint and key come from .env.local, as for tagging.
 */
const MODEL = 'deepseek-chat';
const WRITTEN_BY = 'ai:deepseek-chat';
const MODEL_ENV_KEYS = ['ANTHROPIC_BASE_URL', 'ANTHROPIC_API_KEY'];
const BATCH = 20;

function loadModelEnv() {
  const envFile = fileURLToPath(new URL('../.env.local', import.meta.url));
  if (!existsSync(envFile)) return;
  for (const raw of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    if (MODEL_ENV_KEYS.includes(key)) process.env[key] = line.slice(eq + 1).trim();
  }
}
loadModelEnv();

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const rewrite = args.includes('--rewrite');
const limitAt = args.indexOf('--limit');
const limit = limitAt >= 0 ? Number(args[limitAt + 1]) : Infinity;
if (limitAt >= 0 && !(Number.isInteger(limit) && limit > 0)) {
  console.error('--limit needs a positive whole number');
  process.exit(2);
}

const pool = openPool(fileURLToPath(new URL('../data/pool.db', import.meta.url)));
if (rewrite && !dryRun) clearSummariesBy(pool, WRITTEN_BY);

const today = tokyoDate();
const waiting = listCandidates(pool)
  .filter((c) => c.state !== 'rejected' && c.taggedBy !== null && (rewrite || c.summarizedBy === null)
    && (c.ongoing || (c.endDate ?? c.startDate) >= today))
  .sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)));
const todo = waiting.slice(0, limit);
console.log(`${waiting.length} candidates without a summary; doing ${todo.length} (batch of ${BATCH}, model ${MODEL})`);
if (dryRun) {
  console.log(summaryPrompt(todo.slice(0, BATCH)));
  process.exit(0);
}

if (!process.env.ANTHROPIC_BASE_URL || !process.env.ANTHROPIC_API_KEY) {
  console.error('Missing ANTHROPIC_BASE_URL / ANTHROPIC_API_KEY — add both to .env.local (DeepSeek endpoint), see tag-candidates.mjs.');
  process.exit(2);
}
const client = new Anthropic();
let done = 0;
let empty = 0;
let skippedBatches = 0;
for (let i = 0; i < todo.length; i += BATCH) {
  const chunk = todo.slice(i, i + BATCH);
  // One bad batch must not kill the run; rows without a summary re-enter
  // `todo` on the next invocation, so skipping is safe.
  try {
    const response = await client.messages.create({
      model: MODEL,
      max_tokens: 3000,
      messages: [{ role: 'user', content: summaryPrompt(chunk) }],
    });
    if (response.stop_reason === 'max_tokens') console.warn(`batch at ${i}: reply truncated at max_tokens`);
    const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    const byId = parseSummaryResponse(text, chunk.map((c) => c.id));
    for (const c of chunk) {
      // An id the model omitted still gets an empty row, or it is re-sent
      // (and re-billed) on every future run.
      const summary = byId.get(c.id) ?? '';
      setSummary(pool, c.id, { summary, writtenBy: WRITTEN_BY });
      done += 1;
      if (!summary) empty += 1;
    }
  } catch (error) {
    skippedBatches += 1;
    console.warn(`batch at ${i} skipped: ${error.message}`);
  }
  console.log(`${Math.min(i + BATCH, todo.length)}/${todo.length}`);
}
console.log(`summarised ${done} candidates as ${WRITTEN_BY} (${empty} left empty)${skippedBatches ? `, ${skippedBatches} batches skipped (re-run to retry)` : ''}`);

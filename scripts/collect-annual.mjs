import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { classifyActivity } from '../lib/activity-filter.mjs';
import { openPool, listCandidates, upsertCandidate } from '../lib/pool-db.mjs';
import { planAnnual } from '../lib/annual.mjs';

/**
 * Put the once-a-year calendar (data/annual.json) into the pool, 45 days
 * ahead: one candidate per dated occurrence that no other source is already
 * reporting. See lib/annual.mjs.
 *
 *   node scripts/collect-annual.mjs             # write
 *   node scripts/collect-annual.mjs --dry-run   # report only
 *
 * No network: the list is hand-written and each entry links to the
 * organiser's own page. Entries with no date on file for the coming
 * occurrence are reported, never written. Writes only through
 * upsertCandidate() (决策记录 0004).
 */
const dryRun = process.argv.includes('--dry-run');
const annual = JSON.parse(await readFile(new URL('../data/annual.json', import.meta.url), 'utf8'));
const pool = openPool(fileURLToPath(new URL('../data/pool.db', import.meta.url)));
const plan = planAnnual(annual, listCandidates(pool));

for (const { entry, occurrence, title } of plan.covered) {
  console.log(`already in the pool: ${entry.name} ${occurrence.start} ← ${title}`);
}
for (const entry of plan.undated) console.log(`no date on file, look it up: ${entry.name} ${entry.url ?? ''}`);
for (const candidate of plan.write) {
  console.log(`${dryRun ? 'would pool' : 'pooled'}: ${candidate.title} ${candidate.startDate}`);
  if (!dryRun) upsertCandidate(pool, candidate, { now: new Date(), ...classifyActivity(candidate) });
}
pool.close();
console.log(`${plan.write.length} to write, ${plan.covered.length} already covered, ${plan.undated.length} undated.`);

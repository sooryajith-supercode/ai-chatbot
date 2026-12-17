/**
 * Verifies the Supabase connection and that both migrations have run.
 *   npm run check:db -w apps/api
 */
import { db, DOCUMENTS_BUCKET } from '../lib/supabase.js';

const checks: [string, () => PromiseLike<{ error: { message: string } | null }>, string][] = [
  ['Connect + 0001 tables', () => db.from('bots').select('id').limit(1), 'Run supabase/migrations/0001_init.sql in the SQL Editor.'],
  ['0002 bots.site_type', () => db.from('bots').select('site_type').limit(1), 'Run supabase/migrations/0002_web_sources.sql.'],
  ['0002 knowledge source columns', () => db.from('knowledge_items').select('source_url, source_secret_enc, last_synced_at').limit(1), 'Run supabase/migrations/0002_web_sources.sql.'],
  ['Vector search function', () => db.rpc('match_knowledge_chunks', { p_bot_id: '00000000-0000-0000-0000-000000000000', p_embedding: JSON.stringify(Array(1536).fill(0)), p_match_count: 1, p_min_similarity: 0 }), 'Run supabase/migrations/0001_init.sql.'],
];

let failed = 0;
for (const [name, run, fix] of checks) {
  const { error } = await run();
  if (error) {
    failed++;
    const hint = /invalid api key|jwt|apikey/i.test(error.message)
      ? 'Check SUPABASE_SERVICE_ROLE_KEY (use the service_role key, not anon).'
      : /fetch failed|ENOTFOUND|getaddrinfo/i.test(error.message) ? 'Check SUPABASE_URL.' : fix;
    console.log(`✗ ${name}: ${error.message}\n    → ${hint}`);
    if (name.startsWith('Connect')) break;
  } else console.log(`✓ ${name}`);
}

if (!failed) {
  const { data, error } = await db.storage.getBucket(DOCUMENTS_BUCKET);
  if (error || !data) { failed++; console.log(`✗ Storage bucket "${DOCUMENTS_BUCKET}": ${error?.message ?? 'missing'}\n    → Run the last statement of 0001_init.sql.`); }
  else console.log(`✓ Storage bucket "${DOCUMENTS_BUCKET}"`);
}

console.log(failed ? `\n${failed} check(s) failed.` : '\nDatabase is connected and up to date.');
process.exit(failed ? 1 : 0);

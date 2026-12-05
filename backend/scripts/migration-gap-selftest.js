/**
 * Proves the migration fingerprints (scripts/migrationFingerprints.js) by
 * replaying EVERY migration, in file-name order, into a throwaway LOCAL
 * database.
 *
 *   docker run -d --name eventsli_gapcheck_tmp -p 127.0.0.1:54399:5432 \
 *     -e POSTGRES_PASSWORD=postgres public.ecr.aws/supabase/postgres:17.11.0.006
 *   # optional, to prove the Storage fingerprint too: a stand-in storage.buckets
 *   # with the columns migrations write (a bare image has no Storage tables)
 *   docker exec eventsli_gapcheck_tmp psql -U supabase_admin -d postgres -h 127.0.0.1 -c \
 *     "CREATE TABLE storage.buckets (id text PRIMARY KEY, name text NOT NULL, owner uuid,
 *      public boolean DEFAULT false, file_size_limit bigint, allowed_mime_types text[],
 *      created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
 *      GRANT ALL ON storage.buckets TO postgres; GRANT USAGE ON SCHEMA storage TO postgres;"
 *   cd backend && node scripts/migration-gap-selftest.js --url=postgresql://postgres:postgres@127.0.0.1:54399/postgres
 *   docker rm -f eventsli_gapcheck_tmp
 *
 * Run it both ways (without and with the stand-in table): both must pass.
 *
 * For every fingerprinted migration it asserts:
 *   1. ABSENT before the migration runs (otherwise the fingerprint cannot tell
 *      whether it ran) — except catch-up migrations, which re-add what an
 *      earlier file already creates;
 *   2. PRESENT right after it runs;
 *   3. STILL PRESENT after every later migration (a later file that rewrites a
 *      function must not make an earlier fingerprint read "missing").
 * Then it runs migration-gap.js against the same database twice: before the
 * first fingerprinted migration (must exit 2, MISSING) and at the end (must
 * exit 0).
 *
 * WRITES to the database it is given, so it refuses:
 *   · any host that is not this machine;
 *   · a database that already has tables in `public` (not fresh).
 * Never point it at the local development stack (54322) — it wants an empty one.
 */
const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');
const { MIGRATIONS, FIRST } = require('./migrationFingerprints');
const gap = require('./migration-gap');

const DIR = path.join(__dirname, '..', '..', 'supabase', 'migrations');
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

async function main() {
  const urlArg = process.argv.find((a) => a.startsWith('--url='));
  if (!urlArg) throw new Error('usage: node scripts/migration-gap-selftest.js --url=postgresql://…@127.0.0.1:<port>/postgres');
  const url = urlArg.slice('--url='.length);
  const host = new URL(url).hostname;
  if (!LOOPBACK.has(host)) throw new Error(`refusing: ${host} is not this machine`);

  const client = new Client({ connectionString: url });
  await client.connect();
  const failures = [];
  const fail = (msg) => { failures.push(msg); console.log(`  ✗ ${msg}`); };
  try {
    const { rows: [{ n }] } = await client.query(
      "SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'");
    if (n > 0) throw new Error(`refusing: public already has ${n} tables — this needs an EMPTY database`);

    const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
    const byFile = new Map(MIGRATIONS.map((m) => [m.file, m]));
    const probe = async (sql) => (await client.query(sql)).rowCount > 0;
    const hasStorage = await probe("SELECT 1 WHERE to_regclass('storage.buckets') IS NOT NULL");
    const notProven = [];
    const passed = [];   // fingerprints proven so far; re-checked after every later file
    let baselineChecked = false;

    for (const file of files) {
      if (!baselineChecked && file >= FIRST) {
        baselineChecked = true;
        const code = await quiet(() => gap.main([`--url=${url}`]));
        if (code !== 2) fail(`migration-gap.js exited ${code} before ${FIRST} was applied (expected 2, MISSING)`);
        else console.log(`baseline: migration-gap.js reports MISSING before ${FIRST} (exit 2) ✓`);
      }
      const fp = byFile.get(file);
      const vacuous = Boolean(fp?.needsStorage && !hasStorage);
      if (vacuous) notProven.push(`${file} (needs Supabase Storage; this database has none)`);
      if (fp && !fp.catchUp && !vacuous && await probe(fp.check.sql)) {
        fail(`${file}: fingerprint "${fp.check.label}" is already present BEFORE the migration runs — not specific`);
      }

      const sql = fs.readFileSync(path.join(DIR, file), 'utf8').replace(/^﻿/, '');
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw new Error(`${file} failed to apply on a fresh database: ${e.message}`);
      }

      if (fp) {
        if (await probe(fp.check.sql)) { passed.push(fp); console.log(`✓ ${file}  (${fp.check.label})`); }
        else fail(`${file}: fingerprint "${fp.check.label}" is NOT present right after the migration ran`);
      }
      for (const earlier of passed) {
        if (earlier !== fp && !(await probe(earlier.check.sql))) {
          fail(`${earlier.file}: fingerprint "${earlier.check.label}" disappeared after ${file} ran`);
          passed.splice(passed.indexOf(earlier), 1);
        }
      }
    }

    const final = await quiet(() => gap.main([`--url=${url}`]));
    if (final !== 0) fail(`migration-gap.js exited ${final} on a fully migrated database (expected 0)`);
    else console.log('final: migration-gap.js reports every migration present (exit 0) ✓');

    const proven = passed.length - notProven.length;
    console.log(`\n${files.length} migration files applied; ${MIGRATIONS.length} fingerprints; ${proven} proven`
      + (notProven.length ? `, ${notProven.length} not provable here:\n${notProven.map((x) => `  · ${x}`).join('\n')}` : '.'));
    if (failures.length) {
      console.log(`\nFAILED (${failures.length}):\n${failures.map((f) => `  ${f}`).join('\n')}`);
      return 1;
    }
    console.log('\nPASS: every provable fingerprint is absent before, present after, and survives every later migration.');
    return 0;
  } finally {
    await client.end().catch(() => {});
  }
}

/** Runs fn with console.log silenced (migration-gap prints a full table). */
async function quiet(fn) {
  const log = console.log;
  console.log = () => {};
  try { return await fn(); } finally { console.log = log; }
}

main().then((code) => { process.exitCode = code; }).catch((e) => {
  console.error('selftest failed:', e.message);
  process.exit(1);
});

/**
 * READ-ONLY: which recent migrations does this database actually have?
 *
 *   cd backend && node scripts/migration-gap.js                 # the project in backend/.env
 *   cd backend && node scripts/migration-gap.js --url=postgresql://postgres:postgres@127.0.0.1:54322/postgres
 *                                                                # a LOCAL database (loopback only)
 *
 * Connects with the same settings as apply-migration.js (SUPABASE_URL +
 * SUPABASE_DB_PASSWORD in backend/.env) and changes NOTHING: every statement
 * is a SELECT inside a READ ONLY transaction that is rolled back. `--url`
 * accepts only 127.0.0.1 / localhost / ::1, so it can never be pointed at a
 * hosted project by mistake.
 *
 * Two answers per migration, because they can disagree:
 *   recorded     its file name is in `schema_migrations` (what apply-migration.js wrote)
 *   present      what that migration leaves behind exists (a column, table,
 *                constraint or a snippet of a function it redefined) —
 *                scripts/migrationFingerprints.js
 *
 * "present but not recorded" usually means it was pasted into the SQL editor.
 * "recorded but not present" means something was undone by hand — investigate.
 * Anything NOT present is missing, and the code needs it.
 * A migration file with no fingerprint is UNCHECKED: this script cannot say
 * anything about it, so it says so instead of staying quiet.
 *
 * Exit codes: 0 every migration present and every file checked;
 *             2 something missing, unchecked, or recorded-but-not-present;
 *             1 the script itself failed (connection, SQL).
 *
 * The fingerprints are proven by scripts/migration-gap-selftest.js, which
 * replays every migration into a throwaway local database.
 */
require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const { MIGRATIONS, EXTRA, FIRST, unchecked } = require('./migrationFingerprints');

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

/** A pg client for --url, refused unless the host is this machine. */
async function connectLocal(url) {
  let host;
  try { host = new URL(url).hostname; } catch { throw new Error('--url is not a valid postgres URL'); }
  if (!LOOPBACK.has(host)) throw new Error(`--url must point at this machine (127.0.0.1/localhost), not "${host}"`);
  const { Client } = require('pg');
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 8000 });
  await client.connect();
  return client;
}

async function main(argv = process.argv.slice(2)) {
  const urlArg = argv.find((a) => a.startsWith('--url='));
  const onDisk = fs.readdirSync(path.join(__dirname, '..', '..', 'supabase', 'migrations')).filter((f) => f.endsWith('.sql')).sort();
  const client = urlArg ? await connectLocal(urlArg.slice('--url='.length)) : await require('./db').connect();
  try {
    await client.query('BEGIN READ ONLY');
    // Inside a savepoint (2026-11-30): with no schema_migrations table (every
    // migration pasted into the SQL editor), the failed read used to abort the
    // whole transaction, and every check after it failed with it.
    await client.query('SAVEPOINT recorded');
    const recorded = new Set((await client.query('SELECT name FROM schema_migrations')
      .catch(async () => { await client.query('ROLLBACK TO SAVEPOINT recorded'); return { rows: [] }; })).rows.map((r) => r.name));
    const probe = async (sql) => (await client.query(sql)).rowCount > 0;

    console.log('migration'.padEnd(52), 'recorded  present   fingerprint');
    const missing = [];
    const undone = [];
    for (const { file, check } of MIGRATIONS) {
      const isRecorded = recorded.has(file);
      const isPresent = await probe(check.sql);
      if (!isPresent) missing.push(file);
      if (isRecorded && !isPresent) undone.push(file);
      console.log(file.padEnd(52), String(isRecorded).padEnd(9), String(isPresent).padEnd(9), check.label);
    }
    console.log('\n── settings ──');
    for (const s of EXTRA) console.log(String(await probe(s.sql)).padEnd(6), s.label);

    const older = onDisk.filter((f) => f < FIRST && !recorded.has(f));
    if (older.length) {
      console.log(`\n${older.length} older migration file(s) are not recorded (they may have been applied by hand; verify-schema.js checks their objects):`);
      for (const f of older) console.log('  ', f);
    }
    const noCheck = unchecked(onDisk);
    if (noCheck.length) {
      console.log(`\nUNCHECKED (${noCheck.length}): no fingerprint in scripts/migrationFingerprints.js, so this report says nothing about them:`);
      for (const f of noCheck) console.log('  ', f);
    }
    const listed = new Set(MIGRATIONS.map((m) => m.file));
    const gone = [...listed].filter((f) => !onDisk.includes(f));
    if (gone.length) console.log(`\nFINGERPRINTED BUT NOT ON DISK (${gone.length}): ${gone.join(', ')}`);
    if (undone.length) {
      console.log(`\nRECORDED BUT NOT PRESENT (${undone.length}) — applied once, then changed by hand? Investigate:`);
      for (const f of undone) console.log('  ', f);
    }
    console.log(missing.length
      ? `\nMISSING (${missing.length}), in apply order:\n${missing.map((f) => `  ${f}`).join('\n')}`
      : '\nEvery fingerprinted migration is present.');
    await client.query('ROLLBACK');
    return (missing.length || noCheck.length || undone.length || gone.length) ? 2 : 0;
  } finally {
    await client.end().catch(() => {});
  }
}

if (require.main === module) {
  main().then((code) => { process.exitCode = code; }).catch((e) => {
    console.error('migration-gap failed:', e.message);
    process.exit(1);
  });
}

module.exports = { main, connectLocal };

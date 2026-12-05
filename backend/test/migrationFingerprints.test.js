/**
 * scripts/migrationFingerprints.js is what tells us, before a deploy, which
 * migrations production has. It once silently missed seven (2026-12-05): a
 * migration with no fingerprint simply did not appear in the report. These
 * checks run on every `npm test`, with no database.
 *
 * The database-level proof (absent before, present after, survives later
 * files) is scripts/migration-gap-selftest.js, run against a throwaway
 * Postgres.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { MIGRATIONS, FIRST, unchecked } = require('../scripts/migrationFingerprints');
const { connectLocal } = require('../scripts/migration-gap');

const DIR = path.join(__dirname, '..', '..', 'supabase', 'migrations');
const onDisk = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
const read = (f) => fs.readFileSync(path.join(DIR, f), 'utf8');

test('every migration file from the first fingerprinted one on has a fingerprint', () => {
  assert.deepEqual(unchecked(onDisk), [],
    'add an entry to backend/scripts/migrationFingerprints.js for each file listed');
});

test('every fingerprinted file exists, once, in file-name order', () => {
  const files = MIGRATIONS.map((m) => m.file);
  for (const f of files) assert.ok(onDisk.includes(f), `${f} is fingerprinted but not in supabase/migrations`);
  assert.equal(new Set(files).size, files.length, 'a file is fingerprinted twice');
  assert.deepEqual(files, [...files].sort(), 'keep entries in file-name order (the order migrations are applied)');
  assert.equal(files[0], FIRST);
});

/** The names a check depends on, each of which its own migration file must mention. */
function needles(check) {
  switch (check.kind) {
    case 'col': case 'nullable': return [check.column];
    case 'tab': case 'con': case 'fn': return [check.name];
    case 'conDef': case 'body': return [check.name, check.snippet];
    case 'all': return check.checks.flatMap(needles);
    default: return [];   // 'setting': a free-form query, proven by the self-test
  }
}

test('each fingerprint names something its own migration file actually writes', () => {
  for (const { file, check } of MIGRATIONS) {
    const sql = read(file).toLowerCase();
    for (const n of needles(check)) {
      assert.ok(sql.includes(String(n).toLowerCase()), `${file}: fingerprint "${check.label}" mentions "${n}", which the file never does`);
    }
  }
});

/** The text of every CREATE FUNCTION <name>(…) in `sql`, each up to the next CREATE FUNCTION. */
function functionDefinitions(sql, name) {
  const starts = [...sql.matchAll(/\bCREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:public\.)?("?)([a-z_][a-z0-9_]*)\1\s*\(/gi)];
  return starts
    .map((m, i) => ({ fn: m[2].toLowerCase(), text: sql.slice(m.index, starts[i + 1]?.index ?? sql.length) }))
    .filter((d) => d.fn === name.toLowerCase())
    .map((d) => d.text);
}

test('function-body snippets are not already in an EARLIER definition of that function', () => {
  // The failure this guards against: 20261111's old snippet was already in
  // 20260915's save_venue_map, so the check was true before 20261111 ever ran.
  // Scoped to the function's own definitions, as the database check is.
  for (const { file, check } of MIGRATIONS) {
    const parts = check.kind === 'all' ? check.checks : [check];
    for (const c of parts.filter((p) => p.kind === 'body')) {
      const earlier = onDisk.filter((f) => f < file
        && functionDefinitions(read(f), c.name).some((d) => d.includes(c.snippet)));
      assert.deepEqual(earlier, [], `${file}: snippet "${c.snippet}" already appears in ${earlier.join(', ')}`);
    }
  }
});

test('the earlier-definition detector catches the real 2026-12-05 case', () => {
  // The fingerprint 20261111 used until 2026-12-05. If this stops being found,
  // the detector above has gone blind, not the problem away.
  const old = 'of the tables in this save are not on this map';
  const defs = functionDefinitions(read('20260915120000_scope_ids_to_their_event.sql'), 'save_venue_map');
  assert.ok(defs.length > 0, 'save_venue_map definition not found in 20260915120000');
  assert.ok(defs.some((d) => d.includes(old)));
});

test('catch-up and storage options are only used where they are meant to be', () => {
  const catchUps = MIGRATIONS.filter((m) => m.catchUp).map((m) => m.file);
  for (const f of catchUps) assert.match(f, /catch_up/, `${f} is marked catch-up but is not a catch-up file`);
  for (const m of MIGRATIONS.filter((x) => x.needsStorage)) {
    assert.match(m.check.sql, /storage\.buckets/, `${m.file} is marked needsStorage but its check does not read Storage`);
  }
});

test('migration-gap.js --url refuses anything that is not this machine', async () => {
  for (const url of [
    'postgresql://postgres:x@db.abcdefghijklmnop.supabase.co:5432/postgres',
    'postgresql://postgres.abc:x@aws-0-us-east-1.pooler.supabase.com:5432/postgres',
    'postgresql://postgres:x@10.0.0.5:5432/postgres',
  ]) {
    await assert.rejects(connectLocal(url), /must point at this machine/);
  }
  await assert.rejects(connectLocal('not a url'), /not a valid postgres URL/);
});

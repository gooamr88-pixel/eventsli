/**
 * READ-ONLY: will the pending migrations apply cleanly to THIS database's data?
 *
 *   cd backend && node scripts/migration-precheck.js              # the project in backend/.env
 *   cd backend && node scripts/migration-precheck.js --url=postgresql://…@127.0.0.1:…/postgres
 *
 * Run it on the server before applying migrations, after migration-gap.js.
 * Every statement is a SELECT inside a READ ONLY transaction that is rolled
 * back; nothing is changed, no lock beyond a plain read is taken.
 *
 * Most new constraints in recent migrations only cover columns added in the
 * same file, with defaults that pass, or widen an existing rule. Audit of
 * 20261201…20270107 (2026-12-05) found two that can fail on EXISTING rows —
 * a migration that fails rolls back whole, but the release is then blocked:
 *
 *   20261216090000  unique index tickets_one_live_per_seat:
 *                   one non-void ticket per seat
 *   20261223090000  unique index seats_table_index_uidx: the migration fills
 *                   seats.seat_index from numeric seat numbers, then requires
 *                   (table_id, seat_index) unique
 *
 * It also reports the one visible data change (20270103 renames the
 * "Nightlife" category label to "Late night"), and the database and Storage
 * sizes, which the backup plan needs (docs/PRODUCTION-READINESS-PLAN.md §4.1).
 *
 * Exit codes: 0 nothing blocks; 2 a pending migration would fail on this data;
 * 1 the script itself failed.
 */
require('dotenv').config();
const { connectLocal } = require('./migration-gap');

const exists = (sql) => `SELECT EXISTS (${sql}) AS ok`;
const indexExists = (name) => exists(`SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = '${name}'`);
const columnExists = (t, c) => exists(`SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '${t}' AND column_name = '${c}'`);

const CHECKS = [
  {
    migration: '20261216090000_offline_proof_and_one_ticket_per_seat.sql',
    what: 'seats holding more than one non-void ticket',
    alreadyApplied: indexExists('tickets_one_live_per_seat'),
    sql: `SELECT seat_id::text AS key, count(*)::int AS n FROM tickets
          WHERE seat_id IS NOT NULL AND status <> 'void' GROUP BY seat_id HAVING count(*) > 1 ORDER BY n DESC LIMIT 20`,
    fix: 'void the extra ticket(s) deliberately (organizer + buyer contacted) before migrating',
  },
  {
    migration: '20261223090000_seat_numbering.sql',
    what: 'tables with two seats of the same numeric seat number',
    alreadyApplied: indexExists('seats_table_index_uidx'),
    // Mirrors the migration: seat_index = seat_number::INT where seat_index is
    // empty (column may not exist yet) and the number is 1–6 digits.
    sql: async (client) => {
      const hasIndexCol = (await client.query(columnExists('seats', 'seat_index'))).rows[0].ok;
      const idx = hasIndexCol
        ? "COALESCE(seat_index, CASE WHEN seat_number ~ '^[0-9]{1,6}$' THEN seat_number::INT END)"
        : "CASE WHEN seat_number ~ '^[0-9]{1,6}$' THEN seat_number::INT END";
      return `SELECT table_id::text || ' #' || ${idx} AS key, count(*)::int AS n FROM seats
              WHERE table_id IS NOT NULL AND ${idx} IS NOT NULL
              GROUP BY table_id, ${idx} HAVING count(*) > 1 ORDER BY n DESC LIMIT 20`;
    },
    fix: 'renumber the duplicate seats in the map editor (or by hand) before migrating',
  },
];

async function main(argv = process.argv.slice(2)) {
  const urlArg = argv.find((a) => a.startsWith('--url='));
  const client = urlArg ? await connectLocal(urlArg.slice('--url='.length)) : await require('./db').connect();
  let blocked = 0;
  try {
    await client.query('BEGIN READ ONLY');
    await client.query("SET LOCAL statement_timeout = '30s'");

    console.log('── data that would make a pending migration fail ──');
    for (const c of CHECKS) {
      if ((await client.query(c.alreadyApplied)).rows[0].ok) {
        console.log(`ok       ${c.migration}: already applied`);
        continue;
      }
      const sql = typeof c.sql === 'function' ? await c.sql(client) : c.sql;
      const { rows } = await client.query(sql);
      if (rows.length) {
        blocked += 1;
        console.log(`BLOCKED  ${c.migration}: ${rows.length}${rows.length === 20 ? '+' : ''} ${c.what}`);
        for (const r of rows) console.log(`           ${r.key}  ×${r.n}`);
        console.log(`         fix: ${c.fix}`);
      } else {
        console.log(`ok       ${c.migration}: no ${c.what}`);
      }
    }

    console.log('\n── visible data changes the pending migrations make ──');
    const cat = await client.query("SELECT label FROM event_categories WHERE slug = 'nightlife'").catch(() => ({ rows: [] }));
    const label = cat.rows[0]?.label;
    console.log(label === 'Nightlife'
      ? '20270103 content_rule will rename the category label "Nightlife" → "Late night"'
      : `20270103 content_rule: category "nightlife" label is ${label ? `"${label}"` : 'absent'} — no rename`);

    console.log('\n── sizes (for the backup plan) ──');
    const db = await client.query('SELECT pg_size_pretty(pg_database_size(current_database())) AS size');
    console.log(`database: ${db.rows[0].size}`);
    const top = await client.query(`SELECT relname AS t, pg_size_pretty(pg_total_relation_size(c.oid)) AS size
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY pg_total_relation_size(c.oid) DESC LIMIT 5`);
    console.log(`largest tables: ${top.rows.map((r) => `${r.t} ${r.size}`).join(', ')}`);
    const hasObjects = (await client.query("SELECT to_regclass('storage.objects') IS NOT NULL AS ok")).rows[0].ok;
    if (hasObjects) {
      const st = await client.query(`SELECT bucket_id, count(*)::int AS files,
          pg_size_pretty(COALESCE(sum((metadata ->> 'size')::bigint), 0)) AS size
        FROM storage.objects GROUP BY bucket_id ORDER BY bucket_id`);
      for (const r of st.rows) console.log(`storage ${r.bucket_id}: ${r.files} files, ${r.size}`);
      if (!st.rows.length) console.log('storage: no files');
    } else {
      console.log('storage: no Storage tables in this database');
    }

    await client.query('ROLLBACK');
    console.log(blocked ? `\n${blocked} pending migration(s) would FAIL on this data — fix first.` : '\nNothing in the data blocks the pending migrations.');
    return blocked ? 2 : 0;
  } finally {
    await client.end().catch(() => {});
  }
}

if (require.main === module) {
  main().then((code) => { process.exitCode = code; }).catch((e) => {
    console.error('migration-precheck failed:', e.message);
    process.exit(1);
  });
}

module.exports = { main };

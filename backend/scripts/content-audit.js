#!/usr/bin/env node
/**
 * ─────────────────────────────────────────────────────────────────────────────
 * WHICH EVENTS ALREADY ON EVENTSLI WOULD THE CONTENT RULE HOLD? — READ-ONLY.
 *
 * The content rule (owner decision, 2026-12-04): events and venues built
 * around alcohol, gambling, adult content or drugs are not allowed on Eventsli
 * at all. New events are checked when they are published
 * (services/contentReview.js). Events that were already live before the rule
 * were never checked; this script checks them, the same way, and prints what
 * it finds:
 *
 *   node scripts/content-audit.js              # live and coming-soon events
 *   node scripts/content-audit.js --all        # every status except cancelled/archived
 *   node scripts/content-audit.js --json       # machine-readable
 *
 * Words only (English and Arabic, services/contentRule.js) plus the
 * restricted-venue list when the migration has created it. No AI: this reads
 * many events at once and should not spend provider capacity.
 *
 * IT CHANGES NOTHING, AND CANNOT. It never deletes, suspends, rejects, hides
 * or edits an event, and never files a report. Three things hold that:
 *   1. every query runs inside BEGIN TRANSACTION READ ONLY, so PostgreSQL itself
 *      refuses any write with "cannot execute … in a read-only transaction";
 *   2. the transaction is ROLLED BACK at the end, never committed;
 *   3. test/contentAudit.test.js fails if this file ever contains a write
 *      statement or loads a service that changes events.
 * A finding is a lead for a person, not a verdict ("Gin Blossoms tribute" is
 * fine). Act on it in Admin › Content rule or the event's admin page
 * (/admin/events/<id>), where Reject or Suspend asks for a reason, emails the
 * organizer and is recorded in the audit trail.
 *
 * Connects like inspect-event.js: DATABASE_URL if set, else backend/.env.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const path = require('node:path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { Client } = require('pg');
const { screenEventText, venueKey, CATEGORIES } = require('../services/contentRule');

const argv = process.argv.slice(2);
const ALL = argv.includes('--all');
const JSON_OUT = argv.includes('--json');

async function connect() {
  if (process.env.DATABASE_URL) {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    return c;
  }
  const { connect: viaSupabase } = require('./db');
  return viaSupabase();
}

/**
 * Whether a table exists. Asked BEFORE querying it: inside the read-only
 * transaction a failed query (a missing table on an older database) would
 * abort every query after it.
 */
async function exists(db, table) {
  const { rows } = await db.query('SELECT to_regclass($1) IS NOT NULL AS ok', [`public.${table}`]);
  return rows[0].ok === true;
}

/** Rows of a side table grouped by event, or an empty map if the table is missing. */
async function grouped(db, table, sql, ids) {
  if (!(await exists(db, table))) return new Map();
  try {
    const { rows } = await db.query(sql, [ids]);
    const out = new Map();
    for (const r of rows) {
      if (!out.has(r.event_id)) out.set(r.event_id, []);
      out.get(r.event_id).push(...[r.a, r.b].filter(Boolean));
    }
    return out;
  } catch (err) {
    if (err.code === '42P01') return new Map(); // table not there on this database
    throw err;
  }
}

async function restrictedVenues(db) {
  if (!(await exists(db, 'restricted_venues'))) return null; // migration 20270103090000 not applied yet
  try {
    const { rows } = await db.query('SELECT id, name, name_key, city, google_place_id, reason FROM restricted_venues');
    return rows;
  } catch (err) {
    if (err.code === '42P01') return null; // migration 20270103090000 not applied yet
    throw err;
  }
}

function venueHit(event, venues) {
  if (!venues) return null;
  const key = venueKey(event.venue_name);
  const city = String(event.city || '').trim().toLowerCase();
  return venues.find((v) => (v.google_place_id && v.google_place_id === event.venue_place_id)
    || (key && v.name_key === key && (!v.city || String(v.city).trim().toLowerCase() === city))) || null;
}

async function main() {
  const db = await connect();
  // Read-only at the database level: a write here would be refused by
  // PostgreSQL, not merely avoided by this code.
  await db.query('BEGIN TRANSACTION READ ONLY');
  try {
    const statuses = ALL
      ? ['draft', 'pending_review', 'rejected', 'published', 'suspended']
      : ['published'];
    const { rows: events } = await db.query(
      `SELECT e.id, e.slug, e.title, e.description, e.highlights, e.venue_name, e.venue_place_id,
              e.city, e.status, e.starts_at, e.coming_soon, o.display_name AS organizer
         FROM events e LEFT JOIN organizers o ON o.id = e.organizer_id
        WHERE e.status = ANY($1)
        ORDER BY e.starts_at`,
      [statuses],
    );
    const ids = events.map((e) => e.id);
    // One after another on the one connection (pg queues them anyway).
    const tickets = await grouped(db, 'ticket_tiers', 'SELECT event_id, name AS a, description AS b FROM ticket_tiers WHERE event_id = ANY($1)', ids);
    const addons = await grouped(db, 'event_addons', 'SELECT event_id, name AS a, description AS b FROM event_addons WHERE event_id = ANY($1)', ids);
    const schedule = await grouped(db, 'event_schedule', 'SELECT event_id, title AS a, description AS b FROM event_schedule WHERE event_id = ANY($1)', ids);
    const policies = await grouped(db, 'event_policies', 'SELECT event_id, title AS a, body AS b FROM event_policies WHERE event_id = ANY($1)', ids);
    const sponsors = await grouped(db, 'event_sponsors', 'SELECT event_id, name AS a, NULL AS b FROM event_sponsors WHERE event_id = ANY($1)', ids);
    const venues = await restrictedVenues(db);

    const flagged = [];
    for (const e of events) {
      const words = screenEventText({
        title: e.title,
        description: e.description,
        highlights: Array.isArray(e.highlights) ? e.highlights : [],
        venue: e.venue_name,
        tickets: tickets.get(e.id) || [],
        addons: addons.get(e.id) || [],
        schedule: schedule.get(e.id) || [],
        policies: policies.get(e.id) || [],
        sponsors: sponsors.get(e.id) || [],
      });
      const venue = venueHit(e, venues);
      if (words.status === 'review' || venue) flagged.push({ e, hits: words.hits, venue });
    }

    if (JSON_OUT) {
      console.log(JSON.stringify(flagged.map(({ e, hits, venue }) => ({
        id: e.id, slug: e.slug, title: e.title, status: e.status, organizer: e.organizer,
        startsAt: e.starts_at, venue: e.venue_name, city: e.city,
        findings: hits.map((h) => ({ category: h.category, text: h.text, field: h.field })),
        restrictedVenue: venue ? { name: venue.name, reason: venue.reason } : null,
      })), null, 2));
      return;
    }

    console.log(`Content audit — ${events.length} event(s) checked (${statuses.join(', ')})`);
    if (venues === null) console.log('  ⚠ restricted_venues does not exist yet (migration 20270103090000 not applied): words only.');
    if (flagged.length === 0) {
      console.log('  ✔ Nothing found.');
      return;
    }
    console.log(`  ⚠ ${flagged.length} event(s) need a person to look:\n`);
    for (const { e, hits, venue } of flagged) {
      console.log(`• ${e.title}  [${e.status}${e.coming_soon ? ', coming soon' : ''}]`);
      console.log(`    ${e.organizer || 'organizer ?'} · ${e.venue_name || 'no venue'}${e.city ? `, ${e.city}` : ''} · ${e.starts_at ? new Date(e.starts_at).toISOString().slice(0, 10) : 'no date'}`);
      console.log(`    /admin/events/${e.id}   /e/${e.slug}`);
      for (const h of hits) console.log(`    - ${CATEGORIES[h.category] || h.category}: "${h.text}" in the ${h.field}`);
      if (venue) console.log(`    - Venue "${venue.name}" is on the restricted list (${venue.reason})`);
      console.log('');
    }
    console.log('Nothing was changed. Review each one in the admin console; reject or suspend with a reason if it breaks the rule.');
  } finally {
    // Rolled back, never committed: there is nothing to commit.
    await db.query('ROLLBACK').catch(() => {});
    await db.end();
  }
}

main().catch((err) => {
  console.error('content audit failed:', err.message);
  process.exit(1);
});

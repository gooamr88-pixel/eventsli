/**
 * READ-ONLY: which recent migrations does this database actually have?
 *
 *   cd backend && node scripts/migration-gap.js
 *
 * Connects with the same settings as apply-migration.js (SUPABASE_URL +
 * SUPABASE_DB_PASSWORD in backend/.env) and changes NOTHING: every statement
 * is a SELECT inside a READ ONLY transaction that is rolled back.
 *
 * Two answers per migration, because they can disagree:
 *   recorded     its file name is in `schema_migrations` (what apply-migration.js wrote)
 *   present      an object only that migration creates exists (a column,
 *                table, constraint or a snippet of a function it redefined)
 *
 * "present but not recorded" usually means it was pasted into the SQL editor.
 * "recorded but not present" means something was undone by hand — investigate.
 * Anything NOT present is missing, and the code from commit 40a630b on needs it.
 */
require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const { connect } = require('./db');

const col = (table, column) => ({
  label: `${table}.${column}`,
  sql: `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '${table}' AND column_name = '${column}'`,
});
const con = (name) => ({ label: `constraint ${name}`, sql: `SELECT 1 FROM pg_constraint WHERE conname = '${name}'` });
const tab = (name) => ({ label: `table ${name}`, sql: `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = '${name}'` });
const fn = (name) => ({ label: `function ${name}`, sql: `SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = '${name}'` });
const body = (name, snippet) => ({
  label: `function ${name} (new version)`,
  sql: `SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = '${name}' AND pg_get_functiondef(p.oid) LIKE '%${snippet.replace(/'/g, "''")}%'`,
});
const setting = (label, sql) => ({ label, sql });

// In apply order. Fingerprints checked against a database with each applied.
const MIGRATIONS = [
  ['20261108090000_checkin_v2.sql', col('tickets', 'qr_version')],
  ['20261108100000_checkin_app_api.sql', col('sessions', 'client')],
  ['20261109090000_door_list_search.sql', fn('door_fold')],
  ['20261110090000_offline_manifest.sql', fn('event_door_manifest')],
  ['20261111090000_venue_map_seat_integrity.sql', body('save_venue_map', 'of the tables in this save are not on this map')],
  ['20261112090000_seating_pricing_integrity.sql', col('tables', 'seat_price_cents')],
  ['20261113090000_ticket_type_details.sql', col('ticket_tiers', 'details')],
  ['20261114090000_invoice_delivery.sql', col('invoices', 'overdue_notified_at')],
  ['20261115090000_invoice_and_gate_control.sql', col('invoices', 'paid_cents')],
  ['20261116090000_sms_platform.sql', tab('sms_countries')],
  ['20261117090000_sms_consent_kinds_and_organizers.sql', con('sms_consent_kind')],
  ['20261118090000_scan_attribution_and_retention.sql', col('scans', 'uploaded_by_device_id')],
  ['20261119090000_vip_events.sql', col('events', 'vip_rank')],
  ['20261119100000_sponsor_logo_size.sql', col('sponsors', 'logo_size')],
  ['20261120090000_purchase_signatures.sql', tab('purchase_signatures')],
  ['20261121090000_global_markets.sql', tab('markets')],
  ['20261121100000_invoice_payment_idempotency.sql', col('invoice_payments', 'idempotency_key')],
  ['20261122090000_offline_checkout.sql', tab('offline_payments')],
  ['20261123090000_ticket_terms_v2.sql', setting('buyer terms version 2 is current', "SELECT 1 FROM terms_versions WHERE audience = 'buyer' AND version = 2 AND is_current")],
  ['20261123100000_invoice_document.sql', col('invoices', 'sales_count')],
  ['20261123110000_credit_notes_and_billing_details.sql', col('invoices', 'credited_cents')],
  ['20261124090000_coming_soon.sql', col('events', 'coming_soon')],
  // Without these two the price quote fails, so EVERY checkout fails, and so
  // do ticket pages and the door scan (2026-11-18 production 500s).
  ['20261125090000_ticket_addons.sql', tab('reservation_addons')],
  ['20261126090000_addon_images.sql', col('event_addons', 'image_path')],
  ['20261127090000_organizer_public_profile.sql', tab('organizer_messages')],
  ['20261128090000_organizer_map_looks.sql', col('organizers', 'map_looks')],
  ['20261129090000_event_templates.sql', tab('event_templates')],
  // The SMS columns were added to this file after it first ran (2026-11-24
  // production 500 on Admin › Demo bookings): check the last thing it adds.
  ['20261130090000_demo_bookings.sql', col('demo_bookings', 'sms_e164')],
  // Names on tickets: the checkout quote reads reservation_holders.
  ['20261201090000_ticket_holders.sql', tab('reservation_holders')],
  // Sponsorships (2026-11-20): every Sponsors screen and the sponsor portal read these.
  ['20261202090000_sponsorships.sql', tab('sponsorship_deals')],
  ['20261202120000_checkin_offline_hardening.sql', col('scan_devices', 'gate_lock_seen_at')],
  // Vendors: every Vendors screen, the public vendor page and the floor plan.
  ['20261203090000_vendors.sql', tab('vendor_floor_plans')],
  ['20261204090000_vendor_booking.sql', col('vendor_programs', 'booking_mode')],
  // Private events (2026-11-22): every public listing filters on is_private,
  // and the permission check reads the account grants.
  ['20261205090000_private_events.sql', col('events', 'is_private')],
  ['20261206090000_event_access_grants.sql', tab('event_access_grants')],
  ['20261207090000_free_orders_name_only.sql', con('purchase_signature_identifies_signer')],
  // 2026-11-22/23. The event API, ticket emails and checkout select these
  // columns, and the order list joins event_hosts: without them those fail.
  ['20261208090000_event_address_details.sql', col('events', 'venue_postal_code')],
  ['20261209090000_private_event_preview.sql', col('events', 'locked_preview')],
  ['20261210090000_guest_of_hosts.sql', tab('event_hosts')],
  ['20261211090000_organizer_sale_emails.sql', col('organizers', 'sale_email_mode')],
  ['20261213090000_attendee_app.sql', tab('user_notifications')],
  ['20261212090000_event_map_for_every_event.sql', body('save_venue_map', 'this event is general admission, so its map has no seats or tables')],
  ['20261214090000_venue_map_templates.sql', tab('venue_map_templates')],
  ['20261215090000_event_change_requests.sql', tab('event_change_requests')],
  ['20261216090000_offline_proof_and_one_ticket_per_seat.sql', col('offline_payments', 'proof_path')],
  ['20261217090000_holder_full_names.sql', con('events_holder_details_check')],
  ['20261218090000_offline_buyer_sent.sql', fn('offline_mark_sent')],
  ['20261219090000_commission_fixed_and_required_receipts.sql', col('events', 'commission_fixed_cents')],
  // These four were missing from this list until 2026-11-30.
  // Places at a table, event-wide (2026-11-25): the enum value, then the column + hold.
  ['20261220090000_table_places_mode.sql', setting("enum purchase_mode has 'table_places'",
    "SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = 'purchase_mode' AND e.enumlabel = 'table_places'")],
  ['20261220090100_table_places.sql', fn('hold_table_places')],
  // Stage screen (2026-11-25): only raises the event-media bucket to 40 MB with
  // audio/video. A database without Storage (local) has nothing to change: present.
  ['20261221090000_stage_screen_soundtrack.sql', setting('event-media bucket allows 40 MB + video',
    "SELECT 1 WHERE CASE WHEN to_regclass('storage.buckets') IS NULL THEN true ELSE "
    + "(xpath('/row/n/text()', query_to_xml('SELECT count(*) AS n FROM storage.buckets WHERE id = ''event-media'' "
    + "AND file_size_limit >= 41943040 AND ''video/mp4'' = ANY (allowed_mime_types)', false, true, '')))[1]::text::int > 0 END")],
  ['20261222090000_vip_services.sql', tab('vip_service_requests')],
  // Theatre numbering (2026-11-28): the editor and both seat maps select
  // seat_index and the numbering columns; without the new save_venue_map the
  // numbering would be ignored. Check the function, the last thing it writes.
  ['20261223090000_seat_numbering.sql', body('save_venue_map', 'seat numbers cannot change')],
  // Admin › Logs (2026-11-29): the page and the daily job read these.
  ['20261224090000_log_management.sql', fn('log_archive')],
  // Archive / delete offline reservations (2026-11-29): the lists select archived_at.
  ['20261225090000_offline_archive_delete.sql', col('offline_payments', 'archived_at')],
  // Zelle commission counted once in "net" (2026-11-29).
  ['20261226090000_offline_net_once.sql', body('event_sales_summary', "manual_source = 'door'")],
  // Open tables (2026-11-29): the seat map selects places_open, the hold calls hold_places.
  ['20261227090000_open_tables.sql', fn('hold_places')],
];

const EXTRA = [
  setting('currencies setting opens > 2 countries (global markets ran its UPDATE)',
    "SELECT 1 FROM platform_settings WHERE key = 'currencies' AND (SELECT count(*) FROM jsonb_object_keys(value -> 'by_country')) > 2"),
  // Reports the switch, not a target: production turned it ON for Zelle (seen 2026-11-30).
  setting('offline_checkout is ON',
    "SELECT 1 FROM platform_settings WHERE key = 'offline_checkout' AND COALESCE((value ->> 'enabled')::boolean, false)"),
];

(async () => {
  const onDisk = fs.readdirSync(path.join(__dirname, '..', '..', 'supabase', 'migrations')).filter((f) => f.endsWith('.sql')).sort();
  const client = await connect();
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
    for (const [file, check] of MIGRATIONS) {
      const isRecorded = recorded.has(file);
      const isPresent = await probe(check.sql);
      if (!isPresent) missing.push(file);
      console.log(file.padEnd(52), String(isRecorded).padEnd(9), String(isPresent).padEnd(9), check.label);
    }
    console.log('\n── settings ──');
    for (const s of EXTRA) console.log(String(await probe(s.sql)).padEnd(6), s.label);

    const older = onDisk.filter((f) => f < MIGRATIONS[0][0] && !recorded.has(f));
    if (older.length) {
      console.log(`\n${older.length} older migration file(s) are not recorded (they may have been applied by hand; verify-schema.js checks their objects):`);
      for (const f of older) console.log('  ', f);
    }
    console.log(missing.length
      ? `\nMISSING (${missing.length}), in apply order:\n${missing.map((f) => `  ${f}`).join('\n')}`
      : '\nEvery recent migration is present.');
    await client.query('ROLLBACK');
  } finally {
    await client.end().catch(() => {});
  }
})().catch((e) => {
  console.error('migration-gap failed:', e.message);
  process.exit(1);
});

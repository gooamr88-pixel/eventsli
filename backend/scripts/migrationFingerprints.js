/**
 * What each recent migration leaves behind, so a database can be asked whether
 * it has that migration — without trusting `schema_migrations`, which only
 * knows what apply-migration.js applied (files pasted into the SQL editor are
 * invisible to it).
 *
 * Used by scripts/migration-gap.js (read-only report against a database) and
 * scripts/migration-gap-selftest.js (replays every migration into a throwaway
 * local database and proves each fingerprint is absent before its migration,
 * present after it, and still present after every later one).
 *
 * Kept free of any database connection so the unit test
 * (test/migrationFingerprints.test.js) can check it on every `npm test`.
 *
 * ADDING A MIGRATION: add one entry here, in file-name order. The unit test
 * fails for any file under supabase/migrations newer than the first entry that
 * has no entry, and migration-gap.js reports it as UNCHECKED and exits 2.
 */

const q = (s) => String(s).replace(/'/g, "''");

const col = (table, column) => ({
  kind: 'col', table, column,
  label: `${table}.${column}`,
  sql: `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '${q(table)}' AND column_name = '${q(column)}'`,
});
/** The column exists AND accepts NULL (a migration that dropped NOT NULL). */
const nullable = (table, column) => ({
  kind: 'nullable', table, column,
  label: `${table}.${column} accepts NULL`,
  sql: `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '${q(table)}' AND column_name = '${q(column)}' AND is_nullable = 'YES'`,
});
const con = (name) => ({
  kind: 'con', name,
  label: `constraint ${name}`,
  sql: `SELECT 1 FROM pg_constraint WHERE conname = '${q(name)}'`,
});
/** A constraint whose CURRENT definition contains `snippet` (one re-created under the same name). */
const conDef = (name, snippet) => ({
  kind: 'conDef', name, snippet,
  label: `constraint ${name} (new definition)`,
  sql: `SELECT 1 FROM pg_constraint WHERE conname = '${q(name)}' AND strpos(pg_get_constraintdef(oid), '${q(snippet)}') > 0`,
});
const tab = (name) => ({
  kind: 'tab', name,
  label: `table ${name}`,
  sql: `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = '${q(name)}'`,
});
const fn = (name) => ({
  kind: 'fn', name,
  label: `function ${name}`,
  sql: `SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = '${q(name)}'`,
});
/**
 * A function whose CURRENT definition contains `snippet`. Uses strpos, not
 * LIKE: a snippet with `_` or `%` must match literally.
 */
const body = (name, snippet) => ({
  kind: 'body', name, snippet,
  label: `function ${name} (new version)`,
  sql: `SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = '${q(name)}' AND strpos(pg_get_functiondef(p.oid), '${q(snippet)}') > 0`,
});
const setting = (label, sql) => ({ kind: 'setting', label, sql });
/** Every check holds. For migrations that guarantee several things at once. */
const all = (label, ...checks) => ({
  kind: 'all', label, checks,
  sql: `SELECT 1 WHERE ${checks.map((c) => `EXISTS (${c.sql})`).join(' AND ')}`,
});

/**
 * In file-name order (the order `supabase db push` and a fresh stack apply
 * them). Each entry: [file, check] or [file, check, options].
 *
 * options.catchUp — a "catch-up" migration re-adds what an EARLIER migration
 * already creates on a fresh database (production got an older version of that
 * earlier file). On a fresh database its check is already true before it runs;
 * the self-test allows that. On production its check is what matters: it says
 * whether the database has everything the code needs.
 *
 * options.needsStorage — the check reads storage.buckets, and is true by
 * design on a database without Supabase Storage (local stacks run with it
 * off). The self-test can prove it only on a database that has Storage.
 */
const MIGRATIONS = [
  ['20261108090000_checkin_v2.sql', col('tickets', 'qr_version')],
  ['20261108100000_checkin_app_api.sql', col('sessions', 'client')],
  ['20261109090000_door_list_search.sql', fn('door_fold')],
  ['20261110090000_offline_manifest.sql', fn('event_door_manifest')],
  // The first version that refuses seats on a whole-table booking. (The old
  // fingerprint, "of the tables in this save are not on this map", is already
  // in 20260915120000, so it could not tell whether this one ran.)
  ['20261111090000_venue_map_seat_integrity.sql', body('save_venue_map', 'has been booked as a whole table, so seats cannot be added to it')],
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
  ['20261212090000_event_map_for_every_event.sql', body('save_venue_map', 'this event is general admission, so its map has no seats or tables')],
  ['20261213090000_attendee_app.sql', tab('user_notifications')],
  ['20261214090000_venue_map_templates.sql', tab('venue_map_templates')],
  ['20261215090000_event_change_requests.sql', tab('event_change_requests')],
  ['20261216090000_offline_proof_and_one_ticket_per_seat.sql', col('offline_payments', 'proof_path')],
  // Re-creates an EXISTING constraint (from 20261201) to allow 'full': check the
  // definition, not the name, or the check is true before this migration runs.
  ['20261217090000_holder_full_names.sql', conDef('events_holder_details_check', "'full'")],
  ['20261218090000_offline_buyer_sent.sql', fn('offline_mark_sent')],
  ['20261219090000_commission_fixed_and_required_receipts.sql', col('events', 'commission_fixed_cents')],
  // Places at a table, event-wide (2026-11-25): the enum value, then the column + hold.
  ['20261220090000_table_places_mode.sql', setting("enum purchase_mode has 'table_places'",
    "SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = 'purchase_mode' AND e.enumlabel = 'table_places'")],
  ['20261220090100_table_places.sql', fn('hold_table_places')],
  // Stage screen (2026-11-25): only raises the event-media bucket to 40 MB with
  // audio/video. A database without Storage (local) has nothing to change: present.
  ['20261221090000_stage_screen_soundtrack.sql', setting('event-media bucket allows 40 MB + video',
    "SELECT 1 WHERE CASE WHEN to_regclass('storage.buckets') IS NULL THEN true ELSE "
    + "(xpath('/row/n/text()', query_to_xml('SELECT count(*) AS n FROM storage.buckets WHERE id = ''event-media'' "
    + "AND file_size_limit >= 41943040 AND ''video/mp4'' = ANY (allowed_mime_types)', false, true, '')))[1]::text::int > 0 END"),
    { needsStorage: true }],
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
  // ── Added 2026-12-05: these seven had no fingerprint. ──
  // App notifications (2026-12-02): Admin/Organizer › App notifications and the
  // every-minute sender read app_broadcasts.
  ['20261228090000_app_broadcasts.sql', tab('app_broadcasts')],
  // The stuck-send recovery columns. 20261230 adds them too (catch-up).
  ['20261229090000_app_broadcasts_resume.sql', col('app_broadcasts', 'attempts')],
  // Catch-up for a database that ran an older 20261228: everything the sender
  // and the results screens select.
  ['20261230090000_app_broadcasts_catch_up.sql', all('app notifications: every column the sender and results read',
    col('app_broadcasts', 'kind'), col('app_broadcasts', 'action'), col('app_broadcasts', 'audience_size'),
    col('app_broadcasts', 'skipped'), col('app_broadcasts', 'claimed_at'), col('app_broadcasts', 'attempts'),
    col('user_notifications', 'broadcast_id'), col('user_notifications', 'opened_at'),
    col('profiles', 'offers_push_opt_in'), col('profiles', 'offers_push_opt_in_at')), { catchUp: true }],
  // Held notifications + push receipts (2026-12-03): the receipts job reads push_receipts.
  ['20261231090000_app_notifications_review.sql', all('push receipts table + push_failed',
    tab('push_receipts'), col('app_broadcasts', 'push_failed'))],
  // Catch-up for a database that ran an older 20261222: public /vip requests
  // have no organizer, so organizer_id must accept NULL.
  ['20261231100000_vip_requests_catch_up.sql', all('VIP requests: visitor columns, nullable organizer, owner rule',
    col('vip_service_requests', 'source'), col('vip_service_requests', 'company'), col('vip_service_requests', 'ip_hash'),
    nullable('vip_service_requests', 'organizer_id'), con('vip_request_owner')), { catchUp: true }],
  // Resend my tickets (2026-12-03): the event API and /public/tickets/resend read it.
  ['20270101090000_ticket_resend_setting.sql', col('events', 'allow_ticket_resend')],
  // Account deletion (2026-12-04): Settings › Delete account and the admin badge.
  ['20270102090000_account_deletion.sql', all('account deletion: deleted_at, codes table, new delete function',
    col('profiles', 'deleted_at'), tab('account_deletion_codes'), fn('verify_account_deletion_code'))],
  // The content rule (2026-12-04): submit reads content_declaration, the queue
  // reads content_screen, reports and the venue list are their own tables.
  ['20270103090000_content_rule.sql', tab('content_reports')],
  ['20270104090000_event_day_guide.sql', col('event_day_guides', 'hidden_at')],
  // Listings posted from the attendee app (2026-12-05): /me/listings and the
  // approval queue read created_via.
  ['20270105090000_app_listings.sql', col('events', 'created_via')],
  // Discovery quality (2026-12-05): ranking reads organizers.trust_score; submit
  // writes spam_screen; conversion reads converted_from / converted_to.
  ['20270106090000_discovery_quality.sql', col('events', 'converted_to')],
  ['20270107090000_discovery_engagement.sql', fn('discovery_report')],
  // Who pays the Eventsli booking fee (2026-12-05). utils/fees.js EVENT_FEE_COLUMNS
  // selects it on every checkout, so this must be ON before that backend runs.
  ['20270108090000_commission_bearer.sql', col('events', 'commission_bearer')],
].map(([file, check, options = {}]) => ({
  file, check, catchUp: Boolean(options.catchUp), needsStorage: Boolean(options.needsStorage),
}));

const EXTRA = [
  setting('currencies setting opens > 2 countries (global markets ran its UPDATE)',
    "SELECT 1 FROM platform_settings WHERE key = 'currencies' AND (SELECT count(*) FROM jsonb_object_keys(value -> 'by_country')) > 2"),
  // Reports the switch, not a target: production turned it ON for Zelle (seen 2026-11-30).
  setting('offline_checkout is ON',
    "SELECT 1 FROM platform_settings WHERE key = 'offline_checkout' AND COALESCE((value ->> 'enabled')::boolean, false)"),
];

const FIRST = MIGRATIONS[0].file;

/** Migration files at or after the first fingerprinted one that have no entry. */
function unchecked(onDisk) {
  const known = new Set(MIGRATIONS.map((m) => m.file));
  return onDisk.filter((f) => f >= FIRST && !known.has(f));
}

module.exports = { MIGRATIONS, EXTRA, FIRST, unchecked, helpers: { col, nullable, con, conDef, tab, fn, body, setting, all } };

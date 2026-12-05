-- ═══════════════════════════════════════════════════════════════════════════
-- LISTINGS POSTED FROM THE ATTENDEE APP (2026-12-05).
--
-- Somebody using the phone app can post an event to be SHOWN on Eventsli —
-- a display-only listing, no tickets — without opening the organizer
-- dashboard. Selling tickets still starts on the website.
--
-- `created_via` records where an event was made, so that:
--   • the app's own endpoints (/me/listings) touch only what the app made;
--   • the approval queue can say "Posted from the app";
--   • the app's limits (new per day, waiting at once, live at once) count
--     only app listings.
--
-- Every existing event was made on the dashboard, which is the default.
--
-- AN APP LISTING SELLS NOTHING, in the database as well as in the API. The
-- reservation functions already refuse a display-only event
-- (20260915131000); this keeps an app listing display-only for good, so a
-- listing that went through the app's review cannot later become a ticketed
-- event that never had one. To sell tickets, create the event on the website.
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE events
  ADD COLUMN IF NOT EXISTS created_via TEXT NOT NULL DEFAULT 'dashboard';

ALTER TABLE events DROP CONSTRAINT IF EXISTS events_created_via_known;
ALTER TABLE events
  ADD CONSTRAINT events_created_via_known CHECK (created_via IN ('dashboard', 'app'));

ALTER TABLE events DROP CONSTRAINT IF EXISTS events_app_listing_display_only;
ALTER TABLE events
  ADD CONSTRAINT events_app_listing_display_only
  CHECK (created_via <> 'app' OR listing_type = 'display_only');

-- The limits count one organizer's app listings by when they were made and
-- what state they are in; small, and only app rows.
CREATE INDEX IF NOT EXISTS events_app_listings_idx
  ON events (organizer_id, created_at DESC)
  WHERE created_via = 'app';

-- The content rule (owner decision, 2026-12-04).
--
-- Events and venues built around alcohol, gambling, sexual or adult content,
-- drugs, or other clearly prohibited activities are NOT ALLOWED ON EVENTSLI AT
-- ALL: not listed, not sold, not promoted, not sponsored. The plan is
-- docs/live-guide-plan.html §10; the public wording is the /guidelines page.
--
-- HOW IT IS ENFORCED — at creation, not after complaints:
--   1. The organizer DECLARES, before an event can go live, that none of the
--      four applies (events.content_declaration). A "yes" is refused by the
--      API and never stored: the CHECK below makes a stored "yes" impossible.
--   2. The API SCREENS what the event says about itself — words (English and
--      Arabic, services/contentRule.js) and, when AI is on, a model's reading
--      (services/contentReview.js) — and keeps the result here
--      (events.content_screen). A doubtful result never rejects by itself: it
--      sends the event to the admin approval queue (status pending_review).
--   3. Admins keep a list of RESTRICTED VENUES (bars, pubs, clubs, casinos).
--      An event at one is held for review the same way.
--   4. Anyone can REPORT an event (content_reports). Admins uphold (the event
--      is taken down) or dismiss.
--
-- The "Nightlife" category becomes "Late night": the category stays, every
-- event in it passes the same checks, and its name no longer suggests a bar.
--
-- Safe to run more than once. Everything here is reached only through the
-- API's service role.

-- ─── 1 + 2. The declaration and the screen, on the event ───────────────────
ALTER TABLE events
  ADD COLUMN IF NOT EXISTS content_declaration  JSONB,
  ADD COLUMN IF NOT EXISTS content_declared_at  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS content_declared_by  UUID REFERENCES profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS content_screen       JSONB,
  -- An admin who reviewed the flags and found the event fine. Kept so the same
  -- words do not send the same event back to the queue on its next edit; any
  -- edit that ADDS a new finding clears it (contentReview.js).
  ADD COLUMN IF NOT EXISTS content_cleared_at   TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS content_cleared_by   UUID REFERENCES profiles(id) ON DELETE SET NULL;

DO $$ BEGIN
  ALTER TABLE events ADD CONSTRAINT events_content_declaration_clean CHECK (
    content_declaration IS NULL OR (
      jsonb_typeof(content_declaration) = 'object'
      AND content_declaration->'alcohol'  = 'false'::jsonb
      AND content_declaration->'gambling' = 'false'::jsonb
      AND content_declaration->'adult'    = 'false'::jsonb
      AND content_declaration->'drugs'    = 'false'::jsonb
    )
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

COMMENT ON COLUMN events.content_declaration IS
  'The organizer''s answer that the event is not built around alcohol, gambling, adult content or drugs: {alcohol,gambling,adult,drugs: false, version}. A yes is refused by the API and cannot be stored.';
COMMENT ON COLUMN events.content_screen IS
  'The last content screen: {status: clear|review, hits: [...], ruleVersion, ai: {...}|null, venue: {...}|null, checkedAt}. Written by the API only.';

-- ─── 3. Restricted venues ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS restricted_venues (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name             TEXT NOT NULL,
  -- contentRule.venueKey(name): case, accents, punctuation and a leading
  -- "the" ignored, so "The Sol Beach-Bar" and "sol beach bar" are one venue.
  name_key         TEXT NOT NULL,
  city             TEXT,
  -- Google's id for the place, when the venue was picked from search. The
  -- strongest match: names repeat across cities, place ids do not.
  google_place_id  TEXT,
  reason           TEXT NOT NULL DEFAULT 'alcohol',
  note             TEXT,
  created_by       UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT restricted_venue_name_present CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  CONSTRAINT restricted_venue_key_present  CHECK (length(name_key) BETWEEN 1 AND 200),
  CONSTRAINT restricted_venue_reason CHECK (reason IN ('alcohol', 'gambling', 'adult', 'drugs', 'other')),
  CONSTRAINT restricted_venue_note_length CHECK (note IS NULL OR length(note) <= 500)
);

-- One row per venue per city; a place id is unique on its own.
CREATE UNIQUE INDEX IF NOT EXISTS restricted_venues_key_city
  ON restricted_venues (name_key, coalesce(lower(btrim(city)), ''));
CREATE UNIQUE INDEX IF NOT EXISTS restricted_venues_place
  ON restricted_venues (google_place_id) WHERE google_place_id IS NOT NULL;

ALTER TABLE restricted_venues ENABLE ROW LEVEL SECURITY;

-- ─── 4. Reports ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS content_reports (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id       UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  reporter_id    UUID REFERENCES profiles(id) ON DELETE SET NULL,
  -- Who reported, as a one-way hash (account id when signed in, otherwise the
  -- address): enough to stop one person filing the same report twenty times,
  -- and nothing that identifies them.
  reporter_key   TEXT NOT NULL,
  reason         TEXT NOT NULL,
  details        TEXT,
  status         TEXT NOT NULL DEFAULT 'open',
  resolved_by    UUID REFERENCES profiles(id) ON DELETE SET NULL,
  resolved_at    TIMESTAMPTZ,
  resolution     TEXT,
  -- How an upheld report was acted on: the event rejected or suspended through
  -- its own admin endpoint, or already off sale. NULL while open or dismissed.
  resolution_action TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT content_report_reason CHECK (reason IN ('alcohol', 'gambling', 'adult', 'drugs', 'other')),
  CONSTRAINT content_report_details_length CHECK (details IS NULL OR length(details) <= 1000),
  CONSTRAINT content_report_status CHECK (status IN ('open', 'upheld', 'dismissed')),
  CONSTRAINT content_report_resolution_length CHECK (resolution IS NULL OR length(resolution) <= 500),
  CONSTRAINT content_report_resolved_together CHECK ((status = 'open') = (resolved_at IS NULL)),
  CONSTRAINT content_report_action CHECK (
    (status = 'upheld' AND resolution_action IN ('rejected', 'suspended', 'already_down'))
    OR (status <> 'upheld' AND resolution_action IS NULL)
  )
);

-- One OPEN report per person per event: a second tap is the same report.
CREATE UNIQUE INDEX IF NOT EXISTS content_reports_one_open
  ON content_reports (event_id, reporter_key) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS content_reports_queue
  ON content_reports (status, created_at DESC);

ALTER TABLE content_reports ENABLE ROW LEVEL SECURITY;

-- The moderation queue shows each reported event's trail from admin_audit:
-- the reports filed, the decisions and the take-down. admin_audit was indexed
-- by actor only, so "everything done to this event" read the whole table.
CREATE INDEX IF NOT EXISTS admin_audit_target_idx
  ON admin_audit (target_type, target_id, created_at DESC);

-- The API reaches these tables with the service role only. The anon key and
-- signed-in Supabase sessions get nothing (supabase/checks/api_roles_leak_check.sql).
REVOKE ALL ON content_reports, restricted_venues FROM anon, authenticated;

-- ─── The audit trail cannot be rewritten (2026-12-04) ──────────────────────
-- admin_audit is written by INSERT only: nothing in the API or the database
-- ever UPDATEs an entry. Making that a rule means an entry, once written, says
-- the same thing forever — whoever holds the service key.
--
-- MODERATION entries (content.*: reports received, decisions with the admin,
-- note and how the event was dealt with, the restricted-venue list) also
-- cannot be DELETED for seven years — not by "Clear audit log", not by
-- Admin › Logs, not by a super admin, not by a script. They are the record of
-- why an organizer's event was taken down, and the answer to "who decided
-- that?" must outlive any one admin's tidy-up. Seven years matches the other
-- kept records (payment_audit, invoice_events in 20261224090000).
--
-- Other admin entries keep today's rules: a super admin may clear them, and
-- the clearing itself is recorded (audit.cleared, logs.*).
--
-- TRUNCATE is deliberately not blocked: scripts/reset-platform.js wipes a
-- whole platform (staging, before launch) with TRUNCATE … CASCADE, an act on
-- the database rather than an edit of the trail.
CREATE OR REPLACE FUNCTION admin_audit_guard() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'admin_audit is append-only: an entry cannot be changed'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'DELETE' AND OLD.action LIKE 'content.%'
     AND OLD.created_at > now() - interval '7 years' THEN
    RAISE EXCEPTION 'moderation entries in admin_audit are kept for 7 years and cannot be deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS admin_audit_no_update ON admin_audit;
CREATE TRIGGER admin_audit_no_update BEFORE UPDATE ON admin_audit
  FOR EACH ROW EXECUTE FUNCTION admin_audit_guard();
DROP TRIGGER IF EXISTS admin_audit_keep_moderation ON admin_audit;
CREATE TRIGGER admin_audit_keep_moderation BEFORE DELETE ON admin_audit
  FOR EACH ROW EXECUTE FUNCTION admin_audit_guard();

-- Admin › Logs must not offer what the trigger would refuse: its archive and
-- delete pass over moderation entries younger than seven years, instead of
-- failing the whole run on the first one. Same function as
-- 20261224090000_log_management.sql with ONE change, the admin_audit `keep`.
CREATE OR REPLACE FUNCTION log_spec(p_log TEXT)
RETURNS TABLE (tbl TEXT, ts TEXT, id TEXT, age TEXT, keep TEXT, min_days INT, protected BOOLEAN)
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT v.tbl, v.ts, v.id, v.age, v.keep, v.min_days, v.protected FROM (VALUES
    ('admin_audit', 'admin_audit', 't.created_at', 't.id::text', 't.created_at',
       $k$t.action <> 'audit.cleared' AND t.action NOT LIKE 'logs.%'
          AND (t.action NOT LIKE 'content.%' OR t.created_at < now() - interval '7 years')$k$, 0, false),
    ('payment_audit', 'payment_audit', 't.created_at', 't.id::text', 't.created_at', 'true', 2555, true),
    ('invoice_events', 'invoice_events', 't.created_at', 't.id::text', 't.created_at', 'true', 2555, true),
    ('sms_consent_log', 'sms_consent_log', 't.created_at', 't.id::text', 't.created_at', 'true', 1825, true),
    ('scans', 'scans', 't.scanned_at', 't.id::text',
       '(SELECT COALESCE(e.ends_at, e.starts_at) FROM events e WHERE e.id = t.event_id)',
       $k$NOT t.conflict
          AND NOT EXISTS (SELECT 1 FROM scan_retention_holds h WHERE h.event_id = t.event_id)
          AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.event_id = t.event_id
                AND o.dispute_status IS NOT NULL
                AND o.dispute_status NOT IN ('won', 'lost', 'warning_closed', 'prevented'))$k$, 30, false),
    ('sms_messages', 'sms_messages', 't.created_at', 't.id::text', 't.created_at',
       $k$t.status::text IN ('sent', 'delivered', 'undelivered', 'failed', 'unknown', 'blocked', 'cancelled')$k$, 30, false),
    ('sms_attempts', 'sms_attempts', 't.started_at', 't.id::text', 't.started_at', 'true', 30, false),
    ('webhook_events', 'webhook_events', 't.received_at', 't.stripe_event_id', 't.received_at', 'true', 30, false),
    ('sessions', 'sessions', 't.issued_at', 't.jti::text', 't.issued_at',
       '(t.revoked_at IS NOT NULL OR t.expires_at < now())', 0, false),
    ('scan_retention_runs', 'scan_retention_runs', 't.ran_at', 't.id::text', 't.ran_at', 'true', 0, false),
    ('vendor_application_events', 'vendor_application_events', 't.created_at', 't.id::text', 't.created_at', 'true', 365, false),
    ('sponsorship_deal_events', 'sponsorship_deal_events', 't.created_at', 't.id::text', 't.created_at', 'true', 365, false)
  ) AS v(k, tbl, ts, id, age, keep, min_days, protected)
  WHERE v.k = p_log;
$$;

-- ─── The category rename ───────────────────────────────────────────────────
-- Only if nobody has renamed it already in Admin › Content: an admin's own
-- choice of name wins over this migration's.
UPDATE event_categories SET label = 'Late night', updated_at = now()
  WHERE slug = 'nightlife' AND label = 'Nightlife';

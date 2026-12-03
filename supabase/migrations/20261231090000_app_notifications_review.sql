-- App notifications, third review (2026-12-03). Run AFTER
-- 20261230090000_app_broadcasts_catch_up.sql. Safe to run more than once.
--
-- 1. 'held': an organizer's new notification is saved as held, re-checked
--    against the daily limit, and only then becomes 'scheduled'. The sender
--    never picks up a held one, so a fourth of the day can no longer slip out
--    in the moment between saving and re-checking (services/appBroadcasts.js).
-- 2. push_failed: phones Apple or Google refused AFTER Expo accepted the
--    message. Read from Expo's push receipts about 15 minutes later; the
--    results show pushed - push_failed as "Phones".
-- 3. push_receipts: the receipts still to read (one row per message Expo
--    accepted). Deleted once read, or after a day (Expo keeps them 24 hours).

ALTER TABLE app_broadcasts DROP CONSTRAINT IF EXISTS app_broadcasts_status_check;
ALTER TABLE app_broadcasts ADD CONSTRAINT app_broadcasts_status_check
  CHECK (status IN ('held', 'scheduled', 'sending', 'sent', 'cancelled', 'failed'));

ALTER TABLE app_broadcasts ADD COLUMN IF NOT EXISTS push_failed INTEGER NOT NULL DEFAULT 0;

-- The daily limit is counted by when a notification goes out.
CREATE INDEX IF NOT EXISTS app_broadcasts_org_when_idx ON app_broadcasts (organizer_id, scheduled_at);
CREATE INDEX IF NOT EXISTS app_broadcasts_held_idx ON app_broadcasts (created_at) WHERE status = 'held';

CREATE TABLE IF NOT EXISTS push_receipts (
  ticket_id     TEXT PRIMARY KEY CHECK (char_length(ticket_id) BETWEEN 1 AND 100),
  token         TEXT NOT NULL,
  broadcast_id  UUID REFERENCES app_broadcasts(id) ON DELETE CASCADE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS push_receipts_created_idx ON push_receipts (created_at);

ALTER TABLE push_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON push_receipts FROM PUBLIC, anon, authenticated;
GRANT ALL ON push_receipts TO service_role;

COMMENT ON TABLE push_receipts IS 'Expo push tickets whose receipts are still to be read (services/attendeeNotifications.js checkReceipts).';
COMMENT ON COLUMN app_broadcasts.push_failed IS 'Pushes Expo accepted but Apple/Google then refused (from push receipts).';

NOTIFY pgrst, 'reload schema';

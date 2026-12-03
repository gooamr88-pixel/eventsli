-- App notifications: bring a FIRST-version app_broadcasts table up to date
-- (2026-12-03).
--
-- 20261228090000_app_broadcasts.sql was shipped twice under the same name:
-- first without kind / action / audience_size / skipped (22e3a2c), then with
-- them (a4fd314). Production ran the first version, so when the second ran,
-- its CREATE TABLE IF NOT EXISTS did nothing and the table kept the old
-- columns. The server then failed with "column app_broadcasts_1.action does
-- not exist" (the app's Notifications screen) and "Could not find the
-- 'action' column of 'app_broadcasts'" (sending).
--
-- Everything here is safe to run on any state, including a database that
-- already has the full table: each step only adds what is missing.

ALTER TABLE app_broadcasts
  ADD COLUMN IF NOT EXISTS kind          TEXT NOT NULL DEFAULT 'update',
  ADD COLUMN IF NOT EXISTS action        JSONB NOT NULL DEFAULT '{"type":"inbox"}'::jsonb,
  ADD COLUMN IF NOT EXISTS audience_size INTEGER,
  ADD COLUMN IF NOT EXISTS skipped       INTEGER,
  ADD COLUMN IF NOT EXISTS claimed_at    TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS attempts      INTEGER NOT NULL DEFAULT 0;

ALTER TABLE app_broadcasts DROP CONSTRAINT IF EXISTS app_broadcasts_kind_check;
ALTER TABLE app_broadcasts ADD CONSTRAINT app_broadcasts_kind_check CHECK (kind IN ('update', 'offer'));

CREATE INDEX IF NOT EXISTS app_broadcasts_stuck_idx ON app_broadcasts (claimed_at) WHERE status = 'sending';

-- The rest of the second version, in case it never ran either.
ALTER TABLE user_notifications
  ADD COLUMN IF NOT EXISTS broadcast_id UUID REFERENCES app_broadcasts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS opened_at    TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS user_notifications_broadcast_idx ON user_notifications (broadcast_id) WHERE broadcast_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS user_notifications_offer_idx ON user_notifications (user_id, created_at DESC) WHERE kind = 'offer';

ALTER TABLE user_notifications DROP CONSTRAINT IF EXISTS user_notifications_kind_known;
ALTER TABLE user_notifications ADD CONSTRAINT user_notifications_kind_known CHECK (kind IN (
  'tickets_issued', 'ticket_received', 'event_reminder',
  'event_cancelled', 'event_moved', 'welcome', 'broadcast', 'offer'
));

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS offers_push_opt_in    BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS offers_push_opt_in_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS profiles_offers_push_idx ON profiles (id) WHERE offers_push_opt_in;

NOTIFY pgrst, 'reload schema';

-- ═══════════════════════════════════════════════════════════════════════════
-- App notifications sent by hand (owner, 2026-12-02: "from where can I send
-- a notification manually to users?" → admin + organizer).
--
--   app_broadcasts      one row per message an admin or an organizer wrote:
--                       who it went to (audience), what a tap opens (event),
--                       when (now or scheduled), and how many it reached.
--
-- Each person gets it as an inbox row of kind 'broadcast' (user_notifications,
-- keyed `broadcast:<id>`, so a send that runs twice writes once) plus the push
-- to their phones (services/attendeeNotifications.deliver).
--
-- Read and written by the API's service role only.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS app_broadcasts (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- 'admin': Eventsli; 'organizer': one organizer, to their own buyers only.
  sender_type    TEXT NOT NULL CHECK (sender_type IN ('admin', 'organizer')),
  organizer_id   UUID REFERENCES organizers(id) ON DELETE CASCADE,
  created_by     UUID REFERENCES profiles(id) ON DELETE SET NULL,
  -- A lock screen shows about 50 characters of a title and 150 of a body.
  title          TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 65),
  body           TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 240),
  -- { type: 'all_app' | 'event_holders' | 'event_savers' | 'event_all'
  --         | 'my_buyers' | 'city', eventId?, city? } — services/appBroadcasts.js
  audience       JSONB NOT NULL,
  -- What a tap opens; none = the inbox. SET NULL keeps the history readable.
  event_id       UUID REFERENCES events(id) ON DELETE SET NULL,
  status         TEXT NOT NULL DEFAULT 'scheduled'
                 CHECK (status IN ('scheduled', 'sending', 'sent', 'cancelled', 'failed')),
  scheduled_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at        TIMESTAMPTZ,
  recipients     INTEGER,     -- inbox rows written
  pushed         INTEGER,     -- push messages Expo accepted (one per phone)
  error          TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT app_broadcasts_owner CHECK (
    (sender_type = 'admin' AND organizer_id IS NULL)
    OR (sender_type = 'organizer' AND organizer_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS app_broadcasts_due_idx ON app_broadcasts (scheduled_at) WHERE status = 'scheduled';
CREATE INDEX IF NOT EXISTS app_broadcasts_org_idx ON app_broadcasts (organizer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS app_broadcasts_recent_idx ON app_broadcasts (created_at DESC);

ALTER TABLE app_broadcasts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app_broadcasts FROM PUBLIC, anon, authenticated;

-- The inbox learns the new kind.
ALTER TABLE user_notifications DROP CONSTRAINT IF EXISTS user_notifications_kind_known;
ALTER TABLE user_notifications ADD CONSTRAINT user_notifications_kind_known CHECK (kind IN (
  'tickets_issued', 'ticket_received', 'event_reminder',
  'event_cancelled', 'event_moved', 'welcome', 'broadcast'
));

COMMENT ON TABLE app_broadcasts IS 'App notifications written by an admin or an organizer and sent to an audience. services/appBroadcasts.js.';

NOTIFY pgrst, 'reload schema';

-- ═══════════════════════════════════════════════════════════════════════════
-- App notifications sent by hand (owner, 2026-12-02: "from where can I send
-- a notification manually to users?" → admin + organizer; then "too basic" →
-- results, test send, offers opt-in, templates and tap actions, more
-- audiences — all in this one migration, which had not been applied yet).
--
--   app_broadcasts        one row per message an admin or an organizer wrote:
--                         its kind (event update or news & offers), who it
--                         went to, what a tap does, when, and what it reached.
--   user_notifications    + `broadcast_id` (which message a row came from, so
--                         results can be counted) and `opened_at` (the person
--                         tapped it, on the lock screen or in the inbox); two
--                         new kinds: 'broadcast' (an update) and 'offer'.
--   profiles              + `offers_push_opt_in`: Apple's rule (App Review
--                         Guideline 4.5.4) — push for promotion only to people
--                         who said yes in the app, and can say no again.
--
-- Read and written by the API's service role only.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS app_broadcasts (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- 'admin': Eventsli; 'organizer': one organizer, to their own people only.
  sender_type    TEXT NOT NULL CHECK (sender_type IN ('admin', 'organizer')),
  organizer_id   UUID REFERENCES organizers(id) ON DELETE CASCADE,
  created_by     UUID REFERENCES profiles(id) ON DELETE SET NULL,
  -- 'update': about an event the person holds tickets for or saved — sent to
  --           all of them. 'offer': news and offers — only to people who
  --           opted in, at most one a day each.
  kind           TEXT NOT NULL DEFAULT 'update' CHECK (kind IN ('update', 'offer')),
  -- A lock screen shows about 50 characters of a title and 150 of a body.
  title          TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 65),
  body           TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 240),
  -- { type, eventId?, city?, category? } — services/appBroadcasts.js AUDIENCES
  audience       JSONB NOT NULL,
  -- What a tap does: { type: 'inbox' | 'event' | 'tickets' | 'organizer' | 'url',
  --                    eventId?, organizerId?, url? }
  action         JSONB NOT NULL DEFAULT '{"type":"inbox"}'::jsonb,
  -- The event a tap opens (also inside `action`); SET NULL keeps history readable.
  event_id       UUID REFERENCES events(id) ON DELETE SET NULL,
  status         TEXT NOT NULL DEFAULT 'scheduled'
                 CHECK (status IN ('scheduled', 'sending', 'sent', 'cancelled', 'failed')),
  scheduled_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at        TIMESTAMPTZ,
  audience_size  INTEGER,     -- people the audience held when it was sent
  recipients     INTEGER,     -- inbox rows written
  skipped        INTEGER,     -- offers only: not opted in, or already had one today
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

-- ─── The inbox ─────────────────────────────────────────────────────────────
ALTER TABLE user_notifications
  ADD COLUMN IF NOT EXISTS broadcast_id UUID REFERENCES app_broadcasts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS opened_at    TIMESTAMPTZ;

-- Results per message, and "had an offer in the last day" per person.
CREATE INDEX IF NOT EXISTS user_notifications_broadcast_idx ON user_notifications (broadcast_id) WHERE broadcast_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS user_notifications_offer_idx ON user_notifications (user_id, created_at DESC) WHERE kind = 'offer';

ALTER TABLE user_notifications DROP CONSTRAINT IF EXISTS user_notifications_kind_known;
ALTER TABLE user_notifications ADD CONSTRAINT user_notifications_kind_known CHECK (kind IN (
  'tickets_issued', 'ticket_received', 'event_reminder',
  'event_cancelled', 'event_moved', 'welcome', 'broadcast', 'offer'
));

-- ─── News & offers: the person's own yes ───────────────────────────────────
ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS offers_push_opt_in    BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS offers_push_opt_in_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS profiles_offers_push_idx ON profiles (id) WHERE offers_push_opt_in;

COMMENT ON TABLE app_broadcasts IS 'App notifications written by an admin or an organizer and sent to an audience. services/appBroadcasts.js.';
COMMENT ON COLUMN profiles.offers_push_opt_in IS 'Said yes in the app to news & offers notifications (Apple 4.5.4). Updates about own tickets need no opt-in.';
COMMENT ON COLUMN user_notifications.opened_at IS 'The person tapped it (lock screen or inbox). Results in Admin/Organizer › App notifications.';

NOTIFY pgrst, 'reload schema';

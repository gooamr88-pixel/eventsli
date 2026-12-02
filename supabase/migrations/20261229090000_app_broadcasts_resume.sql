-- ═══════════════════════════════════════════════════════════════════════════
-- App notifications: resume a send that was cut off (review, 2026-12-02).
--
-- A send claims its row (scheduled → sending) before it starts. If the server
-- restarts mid-send (a deploy reloads pm2), the row used to stay "sending"
-- forever and the people not yet reached never got it. Now the claim is
-- timed (`claimed_at`) and counted (`attempts`): the scheduler re-claims a
-- send left "sending" for 30 minutes and finishes it — the inbox's dedupe key
-- means nobody already reached is written or pushed twice — and gives up as
-- "failed" after three attempts. services/appBroadcasts.js → sendDue().
--
-- Separate from 20261228090000_app_broadcasts.sql, which may already be
-- applied. Apply this one after it.
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE app_broadcasts
  ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS attempts   INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS app_broadcasts_stuck_idx ON app_broadcasts (claimed_at) WHERE status = 'sending';

NOTIFY pgrst, 'reload schema';

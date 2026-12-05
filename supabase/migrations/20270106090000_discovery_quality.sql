-- ═══════════════════════════════════════════════════════════════════════════
-- DISCOVERY QUALITY (2026-12-05): host trust, spam signals, and turning a
-- listing into a ticketed event.
--
-- TRUST. `organizers.trust_score` (0–100) is worked out from the host's own
-- record — events approved, rejected and suspended, content reports upheld
-- against them, real sales, payouts set up, how long the account has existed
-- (backend/utils/trustScore.js). It is a cache, recomputed when they submit and
-- once a day; nothing reads it as a permission except where an admin has
-- switched that on (app_listings.auto_publish_trusted). Discovery uses it as one
-- part of an event's quality.
--
-- SPAM. `events.spam_screen` holds what the spam check found when the event was
-- submitted (links, contact details or shouting in the title, copied text,
-- duplicates, a burst of posts — utils/spamSignals.js). Never public.
--
-- CONVERSION. A display-only listing becomes a ticketed event as a NEW event
-- copied from it (`converted_from`), set up and reviewed on the website. When
-- an admin approves the new one, the listing is archived and points at it
-- (`converted_to`), so its old link forwards and its saves move across.
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE organizers
  ADD COLUMN IF NOT EXISTS trust_score SMALLINT,
  ADD COLUMN IF NOT EXISTS trust_level TEXT,
  ADD COLUMN IF NOT EXISTS trust_factors JSONB,
  ADD COLUMN IF NOT EXISTS trust_computed_at TIMESTAMPTZ;

ALTER TABLE organizers DROP CONSTRAINT IF EXISTS organizers_trust_score_range;
ALTER TABLE organizers
  ADD CONSTRAINT organizers_trust_score_range CHECK (trust_score IS NULL OR trust_score BETWEEN 0 AND 100);
ALTER TABLE organizers DROP CONSTRAINT IF EXISTS organizers_trust_level_known;
ALTER TABLE organizers
  ADD CONSTRAINT organizers_trust_level_known
  CHECK (trust_level IS NULL OR trust_level IN ('risky', 'new', 'established', 'trusted'));

ALTER TABLE events
  ADD COLUMN IF NOT EXISTS spam_screen JSONB,
  ADD COLUMN IF NOT EXISTS converted_from UUID REFERENCES events(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS converted_to UUID REFERENCES events(id) ON DELETE SET NULL;

-- An event is not its own conversion.
ALTER TABLE events DROP CONSTRAINT IF EXISTS events_conversion_not_self;
ALTER TABLE events
  ADD CONSTRAINT events_conversion_not_self
  CHECK ((converted_from IS NULL OR converted_from <> id) AND (converted_to IS NULL OR converted_to <> id));

-- "Is there already a ticketed copy of this listing?" and the forwarding lookup.
CREATE INDEX IF NOT EXISTS events_converted_from_idx ON events (converted_from) WHERE converted_from IS NOT NULL;
CREATE INDEX IF NOT EXISTS events_converted_to_idx ON events (slug) WHERE converted_to IS NOT NULL;

-- ─────────────────────────────────────────────────────────────────────────────
-- The Event Day guide (2026-12-04, Live Guide plan §6 "Know before you go").
--
-- One row per event, written by its organizer: the facts a ticket holder needs
-- on the day, and the organizer's own tips. The attendee app's Event Day page
-- and the public event page read it.
--
-- STRUCTURED, NOT A WALL OF TEXT. Most of it is answers (doors open at, last
-- entry, family-friendly, prayer area, parking…) rather than prose, because an
-- answer can be shown with an icon and in any language: "Prayer area" reads as
-- «مصلى» to someone using the app in Arabic without the organizer writing it
-- twice. Only the words that are truly the organizer's — the entrance, the
-- dress code, the tips — are free text, each with an optional Arabic version.
--
-- `facts` is JSONB rather than a column per answer: the API whitelists its
-- keys and values (backend/utils/dayGuide.js), so the set can grow without a
-- migration while nothing unknown is ever stored.
--
-- NOT AN EVENT EDIT. Like the schedule and the policies, it changes no price
-- or term, so a live event's organizer edits it without the admin review that
-- live-event edits go through. The content rule still applies: the API screens
-- the words (services/contentRule.js) and refuses a tip that breaks it.
--
-- Safe to run more than once. Creates one new table and touches no existing
-- table, row or function: events, tickets and orders are only referenced.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.event_day_guides (
  event_id             UUID PRIMARY KEY REFERENCES public.events(id) ON DELETE CASCADE,
  doors_open_at        TIMESTAMPTZ,
  last_entry_at        TIMESTAMPTZ,
  -- "Arrive 30 minutes before it starts" — the organizer's advice, used for
  -- the Event Day page's "arrive by" time.
  arrive_early_minutes INT,
  entrance             TEXT,
  entrance_ar          TEXT,
  dress_code           TEXT,
  dress_code_ar        TEXT,
  facts                JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- [{ "text": "...", "textAr": "..." }], at most 8 (checked by the API too).
  tips                 JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by           UUID REFERENCES public.profiles(id) ON DELETE SET NULL,

  CONSTRAINT day_guide_arrive_early CHECK (arrive_early_minutes IS NULL OR arrive_early_minutes BETWEEN 0 AND 240),
  CONSTRAINT day_guide_entrance_len CHECK (entrance IS NULL OR length(entrance) <= 160),
  CONSTRAINT day_guide_entrance_ar_len CHECK (entrance_ar IS NULL OR length(entrance_ar) <= 160),
  CONSTRAINT day_guide_dress_len CHECK (dress_code IS NULL OR length(dress_code) <= 120),
  CONSTRAINT day_guide_dress_ar_len CHECK (dress_code_ar IS NULL OR length(dress_code_ar) <= 120),
  CONSTRAINT day_guide_facts_object CHECK (jsonb_typeof(facts) = 'object'),
  CONSTRAINT day_guide_tips_array CHECK (jsonb_typeof(tips) = 'array' AND jsonb_array_length(tips) <= 8),
  CONSTRAINT day_guide_last_entry_after_doors CHECK (
    doors_open_at IS NULL OR last_entry_at IS NULL OR last_entry_at >= doors_open_at
  )
);

-- Taken down by an admin (2026-12-04 review). A hidden guide is not shown to
-- the public or to ticket holders; its organizer sees it with the reason. Added
-- with ADD COLUMN IF NOT EXISTS so a re-run on a database that already has the
-- table gets them too.
ALTER TABLE public.event_day_guides ADD COLUMN IF NOT EXISTS hidden_at     TIMESTAMPTZ;
ALTER TABLE public.event_day_guides ADD COLUMN IF NOT EXISTS hidden_by     UUID REFERENCES public.profiles(id) ON DELETE SET NULL;
ALTER TABLE public.event_day_guides ADD COLUMN IF NOT EXISTS hidden_reason TEXT;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'day_guide_hidden_reason_len') THEN
    ALTER TABLE public.event_day_guides
      ADD CONSTRAINT day_guide_hidden_reason_len CHECK (hidden_reason IS NULL OR length(hidden_reason) <= 300);
  END IF;
END
$$;

COMMENT ON TABLE public.event_day_guides IS
  'Know before you go + organizer tips for one event (Event Day page). Facts/tips validated by backend/utils/dayGuide.js.';

-- The same lockdown every content table gets: the API (service_role) only.
REVOKE ALL ON public.event_day_guides FROM PUBLIC, anon, authenticated;
ALTER TABLE public.event_day_guides ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.event_day_guides TO service_role;

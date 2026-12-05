-- ═══════════════════════════════════════════════════════════════════════════
-- DISCOVERY ENGAGEMENT (2026-12-05): what people see, open and buy from the
-- event lists, so the recommended order's weights can be tuned on real data
-- and the free-listing cap can be watched.
--
-- discovery_events  one row per impression, click or purchase from a list.
--   · session_id is a random id the browser or app made (rotated every 30
--     days). No account id, no IP, no name: it groups a visit's own rows and
--     nothing else.
--   · An impression carries the event's score and its four parts as the
--     server worked them out at the time (`parts`), and the ranking version
--     (the weights in force), so a weight change can be compared on clicks
--     and purchases.
--   · Kept 180 days (scheduler job `discovery-retention`).
--
-- discovery_cap_stats  per day and scope ('list' = /public/events in
--   recommended order, 'tonight'): how many responses the free-listing cap
--   changed, and how many listings were in the first places before and after.
--
-- discovery_report(since)  everything Admin › Discovery shows, in one call.
--
-- Written by the service role only. RLS on with no policies: no client reads.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS discovery_events (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  session_id      TEXT NOT NULL CHECK (char_length(session_id) BETWEEN 8 AND 64),
  client          TEXT NOT NULL CHECK (client IN ('web', 'app')),
  surface         TEXT NOT NULL CHECK (surface IN ('home_recommended', 'home_feed', 'events', 'search', 'tonight', 'app_home', 'app_explore')),
  sort            TEXT NOT NULL CHECK (sort IN ('recommended', 'date')),
  kind            TEXT NOT NULL CHECK (kind IN ('impression', 'click', 'purchase')),
  event_id        UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  listing_type    TEXT CHECK (listing_type IN ('ticketed', 'display_only')),
  is_free         BOOLEAN,
  position        SMALLINT CHECK (position IS NULL OR position BETWEEN 0 AND 1000),
  score           NUMERIC(5, 3),
  parts           JSONB,
  reasons         TEXT[],
  ranking_version TEXT
);

CREATE INDEX IF NOT EXISTS discovery_events_at_idx ON discovery_events (at);
CREATE INDEX IF NOT EXISTS discovery_events_session_idx ON discovery_events (session_id, event_id);
CREATE INDEX IF NOT EXISTS discovery_events_event_idx ON discovery_events (event_id);

ALTER TABLE discovery_events ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS discovery_cap_stats (
  day              DATE NOT NULL,
  scope            TEXT NOT NULL CHECK (scope IN ('list', 'tonight')),
  responses        INTEGER NOT NULL DEFAULT 0,
  capped           INTEGER NOT NULL DEFAULT 0,
  listings_before  INTEGER NOT NULL DEFAULT 0,
  listings_after   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, scope)
);

ALTER TABLE discovery_cap_stats ENABLE ROW LEVEL SECURITY;

-- Adds one flush of counters to a day's row (services/discoveryMetrics.js).
CREATE OR REPLACE FUNCTION discovery_cap_add(
  p_day DATE, p_scope TEXT, p_responses INTEGER, p_capped INTEGER, p_before INTEGER, p_after INTEGER
) RETURNS VOID
LANGUAGE sql
SET search_path = public
AS $$
  INSERT INTO discovery_cap_stats AS s (day, scope, responses, capped, listings_before, listings_after)
  VALUES (p_day, p_scope, p_responses, p_capped, p_before, p_after)
  ON CONFLICT (day, scope) DO UPDATE SET
    responses       = s.responses + EXCLUDED.responses,
    capped          = s.capped + EXCLUDED.capped,
    listings_before = s.listings_before + EXCLUDED.listings_before,
    listings_after  = s.listings_after + EXCLUDED.listings_after;
$$;

CREATE OR REPLACE FUNCTION discovery_report(p_since TIMESTAMPTZ)
RETURNS JSONB
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH ev AS (
    SELECT * FROM discovery_events WHERE at >= p_since
  ),
  -- Visitors who showed an interest in free events: they opened a free
  -- listing or a free ticketed event at least once in the period.
  free_sessions AS (
    SELECT DISTINCT session_id FROM ev
    WHERE kind = 'click' AND (listing_type = 'display_only' OR is_free)
  ),
  tagged AS (
    SELECT ev.*,
      (fs.session_id IS NOT NULL) AS free_interested,
      CASE WHEN ev.listing_type = 'display_only' THEN 'listing'
           WHEN ev.is_free THEN 'free_ticketed'
           ELSE 'paid' END AS kind_of_event
    FROM ev LEFT JOIN free_sessions fs USING (session_id)
  ),
  surfaces AS (
    SELECT surface, sort,
      count(*) FILTER (WHERE kind = 'impression') AS impressions,
      count(*) FILTER (WHERE kind = 'click')      AS clicks,
      count(*) FILTER (WHERE kind = 'purchase')   AS purchases,
      count(DISTINCT session_id)                  AS sessions
    FROM ev GROUP BY surface, sort
  ),
  kinds AS (
    SELECT kind_of_event, sort, free_interested,
      count(*) FILTER (WHERE kind = 'impression') AS impressions,
      count(*) FILTER (WHERE kind = 'click')      AS clicks,
      round(avg(position) FILTER (WHERE kind = 'impression'), 1) AS avg_shown_position,
      round(avg(position) FILTER (WHERE kind = 'click'), 1)      AS avg_click_position
    FROM tagged WHERE kind IN ('impression', 'click')
    GROUP BY kind_of_event, sort, free_interested
  ),
  versions AS (
    SELECT coalesce(ranking_version, 'unversioned') AS version,
      min(at) AS first_seen, max(at) AS last_seen,
      count(*) FILTER (WHERE kind = 'impression') AS impressions,
      count(*) FILTER (WHERE kind = 'click')      AS clicks,
      count(*) FILTER (WHERE kind = 'purchase')   AS purchases
    FROM ev WHERE sort = 'recommended'
    GROUP BY 1
  ),
  -- Which parts of the score go with a click: the average of each part over
  -- every impression, and over the impressions that were then opened.
  imp AS (
    SELECT i.parts,
      EXISTS (
        SELECT 1 FROM ev c
        WHERE c.kind = 'click' AND c.session_id = i.session_id AND c.event_id = i.event_id AND c.surface = i.surface
      ) AS clicked
    FROM ev i
    WHERE i.kind = 'impression' AND i.parts IS NOT NULL
  ),
  lift AS (
    SELECT
      count(*) AS impressions,
      count(*) FILTER (WHERE clicked) AS clicked,
      round(avg((parts->>'quality')::numeric), 3)  AS quality_all,
      round(avg((parts->>'quality')::numeric) FILTER (WHERE clicked), 3)  AS quality_clicked,
      round(avg((parts->>'location')::numeric), 3) AS location_all,
      round(avg((parts->>'location')::numeric) FILTER (WHERE clicked), 3) AS location_clicked,
      round(avg((parts->>'timing')::numeric), 3)   AS timing_all,
      round(avg((parts->>'timing')::numeric) FILTER (WHERE clicked), 3)   AS timing_clicked,
      round(avg((parts->>'interest')::numeric), 3) AS interest_all,
      round(avg((parts->>'interest')::numeric) FILTER (WHERE clicked), 3) AS interest_clicked
    FROM imp
  ),
  cap AS (
    SELECT scope,
      sum(responses) AS responses, sum(capped) AS capped,
      sum(listings_before) AS listings_before, sum(listings_after) AS listings_after
    FROM discovery_cap_stats WHERE day >= p_since::date
    GROUP BY scope
  )
  SELECT jsonb_build_object(
    'since', p_since,
    'sessions', (SELECT count(DISTINCT session_id) FROM ev),
    'freeSessions', (SELECT count(*) FROM free_sessions),
    'surfaces', coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.surface, s.sort) FROM surfaces s), '[]'::jsonb),
    'kinds', coalesce((SELECT jsonb_agg(to_jsonb(k)) FROM kinds k), '[]'::jsonb),
    'versions', coalesce((SELECT jsonb_agg(to_jsonb(v) ORDER BY v.last_seen DESC) FROM versions v), '[]'::jsonb),
    'lift', (SELECT to_jsonb(l) FROM lift l),
    'cap', coalesce((SELECT jsonb_agg(to_jsonb(c)) FROM cap c), '[]'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION discovery_report(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION discovery_cap_add(DATE, TEXT, INTEGER, INTEGER, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION discovery_report(TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION discovery_cap_add(DATE, TEXT, INTEGER, INTEGER, INTEGER, INTEGER) TO service_role;

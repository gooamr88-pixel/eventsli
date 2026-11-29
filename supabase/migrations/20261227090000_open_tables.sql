-- ═══════════════════════════════════════════════════════════════════════════
-- OPEN TABLES — places at ONE table, no seat numbers (owner, 2026-11-29:
-- "make the table public without any number of seats, so any ticket buyer
-- can buy a place at the table without detection of his place or seats").
--
-- 20261220090100 made places-at-a-table an EVENT mode: every table or none.
-- This makes it a TABLE setting, on any reserved event: the organizer opens
-- table 9 ("Premium Table #9, min 2"), buyers book 2–N places at it with no
-- seat chosen or named, and every other table keeps selling as it did —
-- numbered seats, or whole tables.
--
-- Same design as the event mode, so the same guarantees:
--   · THE STOCK IS STILL SEATS. The hold picks free seats at the table
--     (SKIP LOCKED) and hands them to hold_seats, which runs every rule.
--   · THE TICKET HAS NO SEAT. table_place_ticket() moves the seat into
--     tickets.place_seat_id and issues the ticket for the table only; it
--     now does that for an open table at any event, not only a
--     table_places event. Voids still give the place back (unchanged trigger).
--   · MINIMUM PARTY. places_min (1–20): a booking at the table is at least
--     that many places — unless fewer are left, when the last ones may be
--     taken (otherwise they could never sell).
--
-- One hold can now mix numbered seats at ordinary tables with places at open
-- ones (hold_places). The API refuses a numbered seat, or the whole table,
-- at an open table (services/placeHold.js).
-- ═══════════════════════════════════════════════════════════════════════════

-- ─── 1. The settings ──────────────────────────────────────────────────────
ALTER TABLE tables ADD COLUMN IF NOT EXISTS places_open BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE tables ADD COLUMN IF NOT EXISTS places_min SMALLINT NOT NULL DEFAULT 1;
ALTER TABLE tables DROP CONSTRAINT IF EXISTS tables_places_min_range;
ALTER TABLE tables ADD CONSTRAINT tables_places_min_range CHECK (places_min BETWEEN 1 AND 20);

COMMENT ON COLUMN tables.places_open IS
  'Open table: buyers book places at it (how many, not which seat). Tickets name the table only.';
COMMENT ON COLUMN tables.places_min IS
  'Open table: the smallest booking (e.g. 2 for couples), unless fewer places are left.';


-- ─── 2. Does this table sell places? ──────────────────────────────────────
-- The event mode (every table) or the table's own switch. Never a seating row.
CREATE OR REPLACE FUNCTION table_sells_places(p_table_id UUID) RETURNS BOOLEAN
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT COALESCE((
    SELECT tb.section_name IS NULL AND (tb.places_open OR e.purchase_mode = 'table_places')
      FROM tables tb
      JOIN venue_maps vm ON vm.id = tb.venue_map_id
      JOIN events e ON e.id = vm.event_id
     WHERE tb.id = p_table_id), false);
$$;
REVOKE ALL ON FUNCTION table_sells_places(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION table_sells_places(UUID) TO service_role;


-- ─── 3. Issued with the table, not the seat — at an open table too ────────
CREATE OR REPLACE FUNCTION table_place_ticket() RETURNS TRIGGER AS $$
DECLARE
  v_table UUID;
BEGIN
  IF NEW.seat_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT s.table_id INTO v_table FROM seats s WHERE s.id = NEW.seat_id;
  IF v_table IS NOT NULL AND table_sells_places(v_table) THEN
    NEW.place_seat_id := NEW.seat_id;
    NEW.table_id := v_table;
    NEW.seat_id := NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public;

REVOKE ALL ON FUNCTION table_place_ticket() FROM PUBLIC, anon, authenticated;


-- ─── 4. The hold: places at open tables, plus any numbered seats ──────────
-- p_lines:    [{ "tableId": uuid, "quantity": int }, …] — one per table
-- p_seat_ids: numbered seats at ordinary tables, in the same hold (or NULL)
CREATE OR REPLACE FUNCTION hold_places(
  p_event_id    UUID,
  p_user_id     UUID,
  p_lines       JSONB,
  p_seat_ids    UUID[] DEFAULT NULL,
  p_ttl_minutes INT DEFAULT 35
) RETURNS JSONB AS $$
DECLARE
  v_line  JSONB;
  v_qty   INT;
  v_table RECORD;
  v_free  INT;
  v_seen  UUID[] := ARRAY[]::UUID[];
  v_ids   UUID[] := ARRAY[]::UUID[];
  v_pick  UUID[];
  v_got   INT;
  v_bad   TEXT;
BEGIN
  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'VALIDATION_ERROR',
      'message', 'Choose a table and how many places.');
  END IF;

  -- A numbered seat at an open table would name the buyer's place.
  IF p_seat_ids IS NOT NULL AND array_length(p_seat_ids, 1) > 0 THEN
    SELECT string_agg(DISTINCT tb.label, ', ') INTO v_bad
      FROM seats s JOIN tables tb ON tb.id = s.table_id
     WHERE s.id = ANY(p_seat_ids) AND table_sells_places(tb.id);
    IF v_bad IS NOT NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'VALIDATION_ERROR',
        'message', format('Table %s is open seating: choose how many places there, not seats.', v_bad));
    END IF;
  END IF;

  -- The tables first, in id order: the order hold_seats and hold_table take
  -- them in, so two buyers at the same tables queue rather than deadlock.
  PERFORM 1
     FROM tables t JOIN venue_maps vm ON vm.id = t.venue_map_id
    WHERE vm.event_id = p_event_id
      AND t.id IN (SELECT (l->>'tableId')::UUID FROM jsonb_array_elements(p_lines) l)
    ORDER BY t.id
      FOR UPDATE OF t;

  FOR v_line IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
    v_qty := NULLIF(v_line->>'quantity', '')::INT;
    IF v_qty IS NULL OR v_qty < 1 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'VALIDATION_ERROR',
        'message', 'Choose at least one place at each table.');
    END IF;

    SELECT t.id, t.label, t.places_min INTO v_table
      FROM tables t JOIN venue_maps vm ON vm.id = t.venue_map_id
     WHERE t.id = (v_line->>'tableId')::UUID AND vm.event_id = p_event_id;
    IF v_table.id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'NOT_FOUND',
        'message', 'That table is not part of this event.');
    END IF;
    IF NOT table_sells_places(v_table.id) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'VALIDATION_ERROR',
        'message', format('Table %s sells seats, not places. Choose seats on the map instead.', v_table.label));
    END IF;
    IF v_table.id = ANY(v_seen) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'VALIDATION_ERROR',
        'message', 'Each table can be chosen once. Change how many places instead.');
    END IF;
    v_seen := v_seen || v_table.id;

    -- The minimum party, unless fewer places than that are left.
    SELECT count(*) INTO v_free FROM seats s WHERE s.table_id = v_table.id AND s.status = 'available';
    IF v_qty < LEAST(v_table.places_min, GREATEST(v_free, 1)) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'VALIDATION_ERROR',
        'message', format('Table %s is booked for at least %s guests.', v_table.label, v_table.places_min),
        'requested', v_qty, 'minimum', v_table.places_min);
    END IF;

    SELECT array_agg(x.id) INTO v_pick
      FROM (
        SELECT s.id
          FROM seats s
         WHERE s.table_id = v_table.id AND s.status = 'available'
         ORDER BY s.seat_index NULLS LAST,
                  (s.seat_number ~ '^[0-9]+$') DESC,
                  CASE WHEN s.seat_number ~ '^[0-9]+$' THEN s.seat_number::INT END,
                  s.seat_number
         LIMIT v_qty
           FOR UPDATE OF s SKIP LOCKED
      ) x;
    v_got := COALESCE(array_length(v_pick, 1), 0);

    IF v_got < v_qty THEN
      RETURN jsonb_build_object('ok', false, 'error', 'SEAT_UNAVAILABLE',
        'message', CASE WHEN v_got = 0
          THEN format('Table %s has just filled up. Choose another table.', v_table.label)
          ELSE format('Only %s %s left at table %s. Choose fewer, or add another table.',
                      v_got, CASE WHEN v_got = 1 THEN 'place is' ELSE 'places are' END, v_table.label) END,
        'requested', v_qty, 'available', v_got, 'table_label', v_table.label);
    END IF;
    v_ids := v_ids || v_pick;
  END LOOP;

  -- Every rule a seat hold has: published, caps, sale windows, allocations,
  -- prices — and the reservation itself.
  RETURN hold_seats(p_event_id, p_user_id, v_ids || COALESCE(p_seat_ids, ARRAY[]::UUID[]), p_ttl_minutes);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION hold_places(UUID, UUID, JSONB, UUID[], INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION hold_places(UUID, UUID, JSONB, UUID[], INT) TO service_role;


-- ─── 5. The event-mode hold, now the same function ────────────────────────
-- Same signature and answers as 20261220090100. Picking order changes only
-- in using seat_index first, which is what the map draws (theatre numbering).
CREATE OR REPLACE FUNCTION hold_table_places(
  p_event_id    UUID,
  p_user_id     UUID,
  p_lines       JSONB,
  p_ttl_minutes INT DEFAULT 35
) RETURNS JSONB AS $$
  SELECT hold_places(p_event_id, p_user_id, p_lines, NULL, p_ttl_minutes);
$$ LANGUAGE sql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION hold_table_places(UUID, UUID, JSONB, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION hold_table_places(UUID, UUID, JSONB, INT) TO service_role;


-- ─── 6. The map editor saves both settings with the table ─────────────────
-- save_venue_map as of 20261223090000, changed only where marked "CHANGED
-- (open tables)": a change to either setting counts as a change to the
-- table, and both are written on insert and update. A table in a seating
-- ROW (it has a section name) is never open: a row's place IS its seat.
CREATE OR REPLACE FUNCTION save_venue_map(
  p_event_id uuid, p_layout jsonb, p_tables jsonb, p_expected_version int DEFAULT NULL,
  p_availability jsonb DEFAULT NULL, p_actor uuid DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_event      RECORD;
  v_map_id     UUID;
  v_version    INT;
  v_keep       UUID[];
  v_drop       UUID[];
  v_changed    UUID[];
  v_blocked    TEXT[];
  v_unpriced   TEXT[];
  t            JSONB;
  v_table_id   UUID;
  v_prior      RECORD;
  v_count      INT;
  v_label      TEXT;
  v_seats      INT;
  v_tier       UUID;
  v_seat_price BIGINT;
  v_sec        TEXT;
  v_row        TEXT;
  v_dupes      TEXT;
  v_ids        UUID[];
  v_blocked_n  INT := 0;
  v_released_n INT := 0;
  v_avail_tables UUID[];
  -- CHANGED (seat numbering)
  v_start      INT;
  v_step       INT;
  v_reverse    BOOLEAN;
  v_seat_tiers JSONB;
BEGIN
  PERFORM set_config('eventsli.actor_id', COALESCE(p_actor::TEXT, ''), true);

  PERFORM pg_advisory_xact_lock(hashtextextended('save_venue_map:' || p_event_id::TEXT, 0));

  SELECT status, listing_type, admission_type, purchase_mode
    INTO v_event FROM events WHERE id = p_event_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MAP_INVALID: that event does not exist';
  END IF;
  IF v_event.status IN ('cancelled', 'completed') THEN
    RAISE EXCEPTION 'MAP_CONFLICT: a % event cannot be changed', v_event.status;
  END IF;
  IF v_event.listing_type = 'display_only' THEN
    RAISE EXCEPTION 'MAP_INVALID: this event is listed for information only. Make it a ticketed event before drawing a seat map';
  END IF;
  IF v_event.admission_type = 'general'
     AND jsonb_array_length(COALESCE(p_tables, '[]'::jsonb)) > 0 THEN
    RAISE EXCEPTION 'MAP_INVALID: this event is general admission, so its map has no seats or tables to sell. Remove them, or switch to reserved seating in Event details';
  END IF;

  SELECT id, version INTO v_map_id, v_version FROM venue_maps WHERE event_id = p_event_id FOR UPDATE;
  IF p_expected_version IS NOT NULL AND COALESCE(v_version, 0) <> p_expected_version THEN
    RAISE EXCEPTION 'MAP_STALE: this map was changed somewhere else after you opened it';
  END IF;

  INSERT INTO venue_maps (event_id, layout_json)
  VALUES (p_event_id, COALESCE(p_layout, '{}'::JSONB))
  ON CONFLICT (event_id) DO UPDATE
    SET layout_json = EXCLUDED.layout_json, updated_at = now()
  RETURNING id, version INTO v_map_id, v_version;

  SELECT COALESCE(array_agg((e->>'id')::UUID), ARRAY[]::UUID[])
    INTO v_keep
    FROM jsonb_array_elements(p_tables) e
   WHERE e->>'id' IS NOT NULL;

  SELECT count(*) INTO v_count
    FROM unnest(v_keep) AS k(id)
   WHERE NOT EXISTS (
     SELECT 1 FROM tables tb WHERE tb.id = k.id AND tb.venue_map_id = v_map_id
   );
  IF v_count > 0 THEN
    RAISE EXCEPTION 'MAP_CONFLICT: % of the tables in this save are not on this map — reload the editor and try again',
      v_count;
  END IF;

  SELECT count(*) INTO v_count
    FROM jsonb_array_elements(p_tables) e
   WHERE NULLIF(e->>'tierId', '') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM ticket_tiers tt
        WHERE tt.id = (e->>'tierId')::UUID AND tt.event_id = p_event_id
     );
  IF v_count > 0 THEN
    RAISE EXCEPTION 'MAP_INVALID: a ticket type on this map belongs to a different event';
  END IF;

  -- CHANGED (seat numbering): a seat's own ticket type must be this event's too.
  SELECT count(*) INTO v_count
    FROM jsonb_array_elements(p_tables) e,
         jsonb_each_text(CASE WHEN jsonb_typeof(e->'seatTiers') = 'object' THEN e->'seatTiers' ELSE '{}'::JSONB END) st(k, v)
   WHERE st.v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     AND NOT EXISTS (
       SELECT 1 FROM ticket_tiers tt WHERE tt.id = st.v::UUID AND tt.event_id = p_event_id
     );
  IF v_count > 0 THEN
    RAISE EXCEPTION 'MAP_INVALID: a ticket type on this map belongs to a different event';
  END IF;

  -- CHANGED (seat numbering): the numbering is in range, named if not.
  SELECT string_agg(btrim(e->>'label'), ', ') INTO v_dupes
    FROM jsonb_array_elements(p_tables) e
   WHERE COALESCE(NULLIF(e->>'seatStart', '')::INT, 1) NOT BETWEEN 0 AND 9999
      OR COALESCE(NULLIF(e->>'seatStep', '')::INT, 1) NOT IN (1, 2);
  IF v_dupes IS NOT NULL THEN
    RAISE EXCEPTION 'MAP_INVALID: seat numbers must start between 0 and 9999 and count by 1 or 2: %', v_dupes;
  END IF;
  v_dupes := NULL;

  SELECT count(*) INTO v_count
    FROM jsonb_array_elements(p_tables) e
   WHERE NULLIF(e->>'categoryId', '') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM table_categories tc
        WHERE tc.id = (e->>'categoryId')::UUID AND tc.event_id = p_event_id
     );
  IF v_count > 0 THEN
    RAISE EXCEPTION 'MAP_INVALID: a table category on this map belongs to a different event';
  END IF;

  SELECT string_agg(format('%s (Section %s, Row %s)', d.labels, d.sec, d.rw), '; ')
    INTO v_dupes
    FROM (
      SELECT a.sec, a.rw, string_agg(a.label, ' and ' ORDER BY a.label) AS labels
        FROM (
          SELECT COALESCE(NULLIF(btrim(e->>'section'), ''), btrim(e->>'label')) AS sec,
                 CASE WHEN NULLIF(btrim(e->>'section'), '') IS NULL THEN 'A'
                      ELSE COALESCE(NULLIF(btrim(e->>'row'), ''), 'A') END AS rw,
                 btrim(e->>'label') AS label
            FROM jsonb_array_elements(p_tables) e
        ) a
       GROUP BY a.sec, a.rw
      HAVING count(*) > 1
    ) d;
  IF v_dupes IS NOT NULL THEN
    RAISE EXCEPTION 'MAP_INVALID: two rows would share the same seats: %. Give each row its own section or row name', v_dupes;
  END IF;

  SELECT COALESCE(array_agg(id ORDER BY id), ARRAY[]::UUID[])
    INTO v_drop
    FROM tables WHERE venue_map_id = v_map_id AND NOT (id = ANY(v_keep));

  SELECT COALESCE(array_agg(tb.id ORDER BY tb.id), ARRAY[]::UUID[])
    INTO v_changed
    FROM jsonb_array_elements(p_tables) e
    JOIN tables tb ON tb.id = (e->>'id')::UUID AND tb.venue_map_id = v_map_id
   WHERE tb.label IS DISTINCT FROM btrim(e->>'label')
      OR tb.seat_count IS DISTINCT FROM (e->>'seatCount')::INT
      OR tb.price_cents IS DISTINCT FROM NULLIF(e->>'priceCents', '')::BIGINT
      OR tb.is_private IS DISTINCT FROM COALESCE((e->>'isPrivate')::BOOLEAN, false)
      OR NULLIF(e->>'passwordHash', '') IS NOT NULL
      OR (COALESCE((e->>'clearPassword')::BOOLEAN, false) AND tb.password_hash IS NOT NULL)
      OR tb.position_x IS DISTINCT FROM round(COALESCE((e#>>'{position,x}')::NUMERIC, 0), 3)
      OR tb.position_y IS DISTINCT FROM round(COALESCE((e#>>'{position,y}')::NUMERIC, 0), 3)
      OR tb.rotation IS DISTINCT FROM round(COALESCE((e#>>'{position,rotation}')::NUMERIC, 0), 2)
      OR tb.shape IS DISTINCT FROM COALESCE(e->>'shape', 'round')
      OR tb.category_id IS DISTINCT FROM NULLIF(e->>'categoryId', '')::UUID
      OR tb.tier_id IS DISTINCT FROM NULLIF(e->>'tierId', '')::UUID
      OR tb.seat_price_cents IS DISTINCT FROM NULLIF(e->>'seatPriceCents', '')::BIGINT
      OR tb.section_name IS DISTINCT FROM NULLIF(btrim(e->>'section'), '')
      -- CHANGED (open tables, 2026-11-29)
      OR tb.places_open IS DISTINCT FROM (COALESCE((e->>'placesOpen')::BOOLEAN, false) AND NULLIF(btrim(e->>'section'), '') IS NULL)
      OR tb.places_min IS DISTINCT FROM LEAST(GREATEST(COALESCE(NULLIF(e->>'placesMin', '')::INT, 1), 1), 20)::SMALLINT
      OR tb.row_name IS DISTINCT FROM CASE WHEN NULLIF(btrim(e->>'section'), '') IS NULL THEN NULL
                                           ELSE NULLIF(btrim(e->>'row'), '') END
      -- CHANGED (seat numbering)
      OR tb.seat_start IS DISTINCT FROM COALESCE(NULLIF(e->>'seatStart', '')::INT, 1)
      OR tb.seat_step IS DISTINCT FROM COALESCE(NULLIF(e->>'seatStep', '')::INT, 1)::SMALLINT
      OR tb.seat_reverse IS DISTINCT FROM COALESCE((e->>'seatReverse')::BOOLEAN, false)
      OR COALESCE(tb.seat_tiers, '{}'::JSONB) IS DISTINCT FROM
         CASE WHEN jsonb_typeof(e->'seatTiers') = 'object' THEN e->'seatTiers' ELSE '{}'::JSONB END;

  IF p_availability IS NOT NULL AND jsonb_typeof(p_availability) = 'object' THEN
    SELECT COALESCE(array_agg(DISTINCT s.table_id), ARRAY[]::UUID[])
      INTO v_avail_tables
      FROM seats s
     WHERE s.venue_map_id = v_map_id AND s.table_id IS NOT NULL
       AND s.id::TEXT IN (
         SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(p_availability->'block') = 'array'
                                               THEN p_availability->'block' ELSE '[]'::JSONB END)
         UNION
         SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(p_availability->'release') = 'array'
                                               THEN p_availability->'release' ELSE '[]'::JSONB END));
  END IF;

  PERFORM 1 FROM tables
   WHERE id = ANY(v_drop || v_changed || COALESCE(v_avail_tables, ARRAY[]::UUID[]))
   ORDER BY id FOR UPDATE;

  SELECT COALESCE(array_agg(DISTINCT tb.label ORDER BY tb.label), ARRAY[]::TEXT[])
    INTO v_blocked
    FROM tables tb
   WHERE tb.id = ANY(v_drop)
     AND EXISTS (SELECT 1 FROM seats s WHERE s.table_id = tb.id AND s.status IN ('held', 'sold'));

  IF array_length(v_blocked, 1) > 0 THEN
    RAISE EXCEPTION 'MAP_CONFLICT: these tables have been booked and cannot be removed: %',
      array_to_string(v_blocked, ', ');
  END IF;

  DELETE FROM seats  WHERE table_id = ANY(v_drop);
  DELETE FROM tables WHERE id = ANY(v_drop);

  UPDATE seats s
     SET section_key = '~' || s.table_id::TEXT
    FROM jsonb_array_elements(p_tables) e
   WHERE e->>'id' IS NOT NULL
     AND s.table_id = (e->>'id')::UUID
     AND s.table_id = ANY(v_changed)
     AND (s.section_key, s.row_label) IS DISTINCT FROM (
       COALESCE(NULLIF(btrim(e->>'section'), ''), btrim(e->>'label')),
       CASE WHEN NULLIF(btrim(e->>'section'), '') IS NULL THEN 'A'
            ELSE COALESCE(NULLIF(btrim(e->>'row'), ''), 'A') END);

  FOR t IN SELECT * FROM jsonb_array_elements(p_tables)
  LOOP
    v_label      := btrim(t->>'label');
    v_seats      := (t->>'seatCount')::INT;
    v_tier       := NULLIF(t->>'tierId', '')::UUID;
    v_seat_price := NULLIF(t->>'seatPriceCents', '')::BIGINT;
    v_sec := COALESCE(NULLIF(btrim(t->>'section'), ''), v_label);
    v_row := CASE WHEN NULLIF(btrim(t->>'section'), '') IS NULL THEN 'A'
                  ELSE COALESCE(NULLIF(btrim(t->>'row'), ''), 'A') END;
    -- CHANGED (seat numbering): this table's numbering, and its seats' own
    -- ticket types — only real seat indexes and well-formed ids are kept.
    v_start   := COALESCE(NULLIF(t->>'seatStart', '')::INT, 1);
    v_step    := COALESCE(NULLIF(t->>'seatStep', '')::INT, 1);
    v_reverse := COALESCE((t->>'seatReverse')::BOOLEAN, false);
    SELECT jsonb_object_agg(st.k, st.v) INTO v_seat_tiers
      FROM jsonb_each_text(CASE WHEN jsonb_typeof(t->'seatTiers') = 'object' THEN t->'seatTiers' ELSE '{}'::JSONB END) st(k, v)
     WHERE st.k ~ '^[0-9]{1,2}$' AND st.k::INT BETWEEN 1 AND v_seats
       AND st.v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

    IF t->>'id' IS NULL THEN
      INSERT INTO tables (
        venue_map_id, label, seat_count, price_cents, is_private, password_hash,
        position_x, position_y, rotation, shape, category_id, tier_id, seat_price_cents,
        section_name, row_name, seat_start, seat_step, seat_reverse, seat_tiers,
        places_open, places_min
      ) VALUES (
        v_map_id, v_label, v_seats,
        NULLIF(t->>'priceCents', '')::BIGINT,
        COALESCE((t->>'isPrivate')::BOOLEAN, false),
        NULLIF(t->>'passwordHash', ''),
        COALESCE((t#>>'{position,x}')::NUMERIC, 0),
        COALESCE((t#>>'{position,y}')::NUMERIC, 0),
        COALESCE((t#>>'{position,rotation}')::NUMERIC, 0),
        COALESCE(t->>'shape', 'round'),
        NULLIF(t->>'categoryId', '')::UUID,
        v_tier, v_seat_price,
        NULLIF(btrim(t->>'section'), ''),
        CASE WHEN NULLIF(btrim(t->>'section'), '') IS NULL THEN NULL ELSE NULLIF(btrim(t->>'row'), '') END,
        v_start, v_step, v_reverse, v_seat_tiers,
        (COALESCE((t->>'placesOpen')::BOOLEAN, false) AND NULLIF(btrim(t->>'section'), '') IS NULL),
        LEAST(GREATEST(COALESCE(NULLIF(t->>'placesMin', '')::INT, 1), 1), 20)::SMALLINT
      ) RETURNING id INTO v_table_id;

      -- CHANGED (seat numbering): each seat's index, its number, and its type.
      INSERT INTO seats (venue_map_id, table_id, tier_id, section_key, row_label,
                         seat_number, seat_index, price_override_cents)
      SELECT v_map_id, v_table_id,
             COALESCE((v_seat_tiers->>g::TEXT)::UUID, v_tier),
             v_sec, v_row, seat_label(v_start, v_step, v_reverse, v_seats, g), g,
             CASE WHEN v_seat_tiers ? g::TEXT THEN NULL ELSE v_seat_price END
        FROM generate_series(1, v_seats) AS g;

    ELSE
      v_table_id := (t->>'id')::UUID;
      CONTINUE WHEN NOT (v_table_id = ANY(v_changed));

      SELECT seat_count INTO v_prior
        FROM tables WHERE id = v_table_id AND venue_map_id = v_map_id;

      IF v_prior IS NULL THEN
        RAISE EXCEPTION 'MAP_CONFLICT: table % is no longer on this map', v_label;
      END IF;

      IF v_prior.seat_count > v_seats THEN
        -- CHANGED (seat numbering): the seats past the new end by INDEX — the
        -- right-hand end of the row, whatever their numbers.
        SELECT count(*) INTO v_count
          FROM seats
         WHERE table_id = v_table_id
           AND seat_index > v_seats
           AND status IN ('held', 'sold');

        IF v_count > 0 THEN
          RAISE EXCEPTION 'MAP_CONFLICT: "%" cannot be made smaller: % of the seats being removed have been booked',
            v_label, v_count;
        END IF;

        DELETE FROM seats
         WHERE table_id = v_table_id AND seat_index > v_seats
           AND status IN ('available', 'blocked');

      ELSIF v_prior.seat_count < v_seats THEN
        IF EXISTS (
          SELECT 1 FROM reservation_items ri
            JOIN reservations r ON r.id = ri.reservation_id
           WHERE ri.table_id = v_table_id AND r.state IN ('active', 'converted')
        ) THEN
          RAISE EXCEPTION 'MAP_CONFLICT: "%" has been booked as a whole table, so seats cannot be added to it',
            v_label;
        END IF;

        -- CHANGED (seat numbering): new seats arrive with a placeholder number
        -- ('~' and their index, which no real number can be); the numbering
        -- pass below gives them theirs, after the others have moved.
        INSERT INTO seats (venue_map_id, table_id, tier_id, section_key, row_label,
                           seat_number, seat_index, price_override_cents)
        SELECT v_map_id, v_table_id, v_tier, v_sec, v_row, '~' || g::TEXT, g, v_seat_price
          FROM generate_series(v_prior.seat_count + 1, v_seats) AS g;
      END IF;

      UPDATE tables SET
        label = v_label,
        seat_count = v_seats,
        price_cents = NULLIF(t->>'priceCents', '')::BIGINT,
        is_private = COALESCE((t->>'isPrivate')::BOOLEAN, false),
        password_hash = CASE
          WHEN COALESCE((t->>'clearPassword')::BOOLEAN, false) THEN NULL
          WHEN NULLIF(t->>'passwordHash', '') IS NOT NULL THEN t->>'passwordHash'
          ELSE password_hash
        END,
        position_x = COALESCE((t#>>'{position,x}')::NUMERIC, 0),
        position_y = COALESCE((t#>>'{position,y}')::NUMERIC, 0),
        rotation = COALESCE((t#>>'{position,rotation}')::NUMERIC, 0),
        shape = COALESCE(t->>'shape', 'round'),
        category_id = NULLIF(t->>'categoryId', '')::UUID,
        tier_id = v_tier,
        seat_price_cents = v_seat_price,
        section_name = NULLIF(btrim(t->>'section'), ''),
        row_name = CASE WHEN NULLIF(btrim(t->>'section'), '') IS NULL THEN NULL ELSE NULLIF(btrim(t->>'row'), '') END,
        -- CHANGED (seat numbering)
        seat_start = v_start,
        seat_step = v_step,
        seat_reverse = v_reverse,
        seat_tiers = v_seat_tiers,
        -- CHANGED (open tables, 2026-11-29)
        places_open = (COALESCE((t->>'placesOpen')::BOOLEAN, false) AND NULLIF(btrim(t->>'section'), '') IS NULL),
        places_min = LEAST(GREATEST(COALESCE(NULLIF(t->>'placesMin', '')::INT, 1), 1), 20)::SMALLINT
      WHERE id = v_table_id AND venue_map_id = v_map_id;

      UPDATE seats SET section_key = v_sec, row_label = v_row
       WHERE table_id = v_table_id
         AND (section_key, row_label) IS DISTINCT FROM (v_sec, v_row);

      -- CHANGED (seat numbering): THE NUMBERS. A booked seat's number is on a
      -- ticket, so a save that would change one is refused, by name. The
      -- others move in two steps — to a placeholder, then to their number —
      -- so two seats trading numbers never collide halfway.
      SELECT count(*) INTO v_count
        FROM seats
       WHERE table_id = v_table_id AND status IN ('held', 'sold') AND seat_index IS NOT NULL
         AND seat_number IS DISTINCT FROM seat_label(v_start, v_step, v_reverse, v_seats, seat_index);
      IF v_count > 0 THEN
        RAISE EXCEPTION 'MAP_CONFLICT: "%" has booked seats, so its seat numbers cannot change. Keep its numbering, or add a new row',
          v_label;
      END IF;

      UPDATE seats SET seat_number = '~' || seat_index::TEXT
       WHERE table_id = v_table_id AND status IN ('available', 'blocked') AND seat_index IS NOT NULL
         AND seat_number IS DISTINCT FROM seat_label(v_start, v_step, v_reverse, v_seats, seat_index)
         AND seat_number IS DISTINCT FROM '~' || seat_index::TEXT;
      UPDATE seats SET seat_number = seat_label(v_start, v_step, v_reverse, v_seats, seat_index)
       WHERE table_id = v_table_id AND seat_index IS NOT NULL AND seat_number LIKE '~%';

      -- CHANGED (seat numbering): the table's type and seat price reach its
      -- seats that are not a buyer's — except a seat with a type of its own,
      -- which carries that type at that type's price.
      UPDATE seats
         SET tier_id = COALESCE((v_seat_tiers->>seat_index::TEXT)::UUID, v_tier),
             price_override_cents = CASE WHEN v_seat_tiers ? seat_index::TEXT THEN NULL ELSE v_seat_price END
       WHERE table_id = v_table_id
         AND status IN ('available', 'blocked')
         AND (tier_id IS DISTINCT FROM COALESCE((v_seat_tiers->>seat_index::TEXT)::UUID, v_tier)
              OR price_override_cents IS DISTINCT FROM
                 CASE WHEN v_seat_tiers ? seat_index::TEXT THEN NULL ELSE v_seat_price END);
    END IF;
  END LOOP;

  IF p_availability IS NOT NULL AND jsonb_typeof(p_availability) = 'object' THEN
    SELECT COALESCE(array_agg(x::UUID), ARRAY[]::UUID[]) INTO v_ids
      FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p_availability->'block') = 'array'
                                          THEN p_availability->'block' ELSE '[]'::JSONB END) x
     WHERE x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    UPDATE seats SET status = 'blocked'
     WHERE venue_map_id = v_map_id AND status = 'available' AND id = ANY(v_ids);
    GET DIAGNOSTICS v_blocked_n = ROW_COUNT;

    SELECT COALESCE(array_agg(x::UUID), ARRAY[]::UUID[]) INTO v_ids
      FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p_availability->'release') = 'array'
                                          THEN p_availability->'release' ELSE '[]'::JSONB END) x
     WHERE x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    UPDATE seats SET status = 'available'
     WHERE venue_map_id = v_map_id AND status = 'blocked' AND id = ANY(v_ids);
    GET DIAGNOSTICS v_released_n = ROW_COUNT;
  END IF;

  IF v_event.status = 'published' AND v_event.purchase_mode <> 'table_only' THEN
    SELECT COALESCE(array_agg(DISTINCT tb.label ORDER BY tb.label), ARRAY[]::TEXT[])
      INTO v_unpriced
      FROM seats s
      JOIN tables tb ON tb.id = s.table_id
     WHERE s.venue_map_id = v_map_id
       AND s.status IN ('available', 'blocked')
       AND s.price_override_cents IS NULL
       AND NOT EXISTS (SELECT 1 FROM ticket_tiers tt WHERE tt.id = s.tier_id);

    IF array_length(v_unpriced, 1) > 0 THEN
      RAISE EXCEPTION 'MAP_INVALID: this event is on sale, so every seat needs a price. Choose a ticket type for %',
        array_to_string(v_unpriced[1:10], ', ')
        || CASE WHEN array_length(v_unpriced, 1) > 10
             THEN format(' and %s more', array_length(v_unpriced, 1) - 10) ELSE '' END;
    END IF;
  END IF;

  UPDATE venue_maps
     SET version = v_version + 1, updated_at = now()
   WHERE id = v_map_id;

  SELECT count(*) INTO v_count FROM tables WHERE venue_map_id = v_map_id;

  RETURN jsonb_build_object('ok', true, 'map_id', v_map_id,
    'tables', v_count, 'version', v_version + 1,
    'availability', jsonb_build_object('blocked', v_blocked_n, 'released', v_released_n));
END;
$function$;

REVOKE ALL ON FUNCTION save_venue_map(uuid, jsonb, jsonb, int, jsonb, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION save_venue_map(uuid, jsonb, jsonb, int, jsonb, uuid) TO service_role;

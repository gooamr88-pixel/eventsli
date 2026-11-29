-- ═══════════════════════════════════════════════════════════════════════════
-- LOGS: DOWNLOAD, ARCHIVE AND DELETE, PLATFORM-WIDE (owner, 2026-11-29:
-- "add system to ability to download / delete / archive all logs in all
-- platform professionally").
--
-- Twelve tables are logs: they record what happened and nothing reads them to
-- decide anything. Each has ONE rule here, in log_spec(), and every function
-- below reads its rule from there — the API and the screen never name a table.
--
--   DOWNLOAD  any log, any date range (log_page, read-only).
--   ARCHIVE   moves entries into log_archives as one gzip file (JSON Lines),
--             with its SHA-256, in the SAME transaction that deletes them: if
--             the count deleted differs from the count written, nothing
--             happens (LOG_CHANGED). Archives can be downloaded later.
--   DELETE    removes entries for good. Refused for PROTECTED logs.
--
-- PROTECTED logs are records a business must keep: the payment log and the
-- invoice history (7 years — tax), and SMS consent (5 years — proof of
-- opt-in). They can be downloaded at any time, archived only once older than
-- that, and never deleted outright. Their append-only triggers now let one
-- thing through: a DELETE from log_archive() of an entry past its retention.
--
-- Each log also has a MINIMUM AGE nothing younger can be archived or deleted
-- at (the check-in log keeps its rule of 30 days after the event, with
-- conflicts, retention holds and open card disputes kept, as scan_retention()
-- does). Entries that record the clearing of a log ('audit.cleared',
-- 'logs.*') are never removed, so the audit log always says who removed what.
--
-- The ledger (ledger_entries) is NOT a log — it is the books — and is not here.
--
-- No data is changed by applying this file.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS log_archives (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  log_key     TEXT NOT NULL,
  cutoff      TIMESTAMPTZ NOT NULL,
  first_at    TIMESTAMPTZ,
  last_at     TIMESTAMPTZ,
  row_count   INT NOT NULL CHECK (row_count > 0),
  format      TEXT NOT NULL DEFAULT 'jsonl.gz',
  content     BYTEA NOT NULL,
  byte_size   INT NOT NULL,
  sha256      TEXT NOT NULL,
  reason      TEXT NOT NULL,
  automatic   BOOLEAN NOT NULL DEFAULT false,
  created_by  UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS log_archives_log_idx ON log_archives (log_key, created_at DESC);
COMMENT ON TABLE log_archives IS
  'Log entries moved out of their table by log_archive(): gzip JSON Lines, one file per row, with its SHA-256.';

-- Automatic archiving: a log with a rule is archived daily past its age.
CREATE TABLE IF NOT EXISTS log_retention_rules (
  log_key             TEXT PRIMARY KEY,
  archive_after_days  INT NOT NULL CHECK (archive_after_days BETWEEN 1 AND 36500),
  updated_by          UUID REFERENCES profiles(id) ON DELETE SET NULL,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE log_archives ENABLE ROW LEVEL SECURITY;
ALTER TABLE log_retention_rules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON log_archives, log_retention_rules FROM PUBLIC, anon, authenticated;
-- Archives are written only by log_archive(), so the file and the delete stay one act.
GRANT SELECT, DELETE ON log_archives TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON log_retention_rules TO service_role;

-- ─── The rules, one row per log ────────────────────────────────────────────
--   ts      the entry's time — date ranges, ordering, archive file names
--   age     what "older than" is measured on (the event's end, for scans)
--   keep    entries matching NONE of this are never archived or deleted
CREATE OR REPLACE FUNCTION log_spec(p_log TEXT)
RETURNS TABLE (tbl TEXT, ts TEXT, id TEXT, age TEXT, keep TEXT, min_days INT, protected BOOLEAN)
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT v.tbl, v.ts, v.id, v.age, v.keep, v.min_days, v.protected FROM (VALUES
    ('admin_audit', 'admin_audit', 't.created_at', 't.id::text', 't.created_at',
       $k$t.action <> 'audit.cleared' AND t.action NOT LIKE 'logs.%'$k$, 0, false),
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

CREATE OR REPLACE FUNCTION log_keys() RETURNS TEXT[]
LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['admin_audit', 'payment_audit', 'invoice_events', 'sms_consent_log', 'scans', 'sms_messages',
               'sms_attempts', 'webhook_events', 'sessions', 'scan_retention_runs',
               'vendor_application_events', 'sponsorship_deal_events'];
$$;

-- The WHERE clause for a selection. p_before: only entries archivable/deletable
-- at that cutoff. p_upto: entries before this time (an archive's chunk).
-- p_from / p_to: a download's date range.
CREATE OR REPLACE FUNCTION log_where(
  p_log TEXT, p_before TIMESTAMPTZ, p_upto TIMESTAMPTZ, p_from TIMESTAMPTZ, p_to TIMESTAMPTZ
) RETURNS TEXT
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
  s RECORD;
  w TEXT := 'true';
BEGIN
  SELECT * INTO s FROM log_spec(p_log);
  IF s.tbl IS NULL THEN RAISE EXCEPTION 'UNKNOWN_LOG: %', p_log USING ERRCODE = '22023'; END IF;
  IF p_before IS NOT NULL THEN w := w || format(' AND %s < %L::timestamptz AND (%s)', s.age, p_before, s.keep); END IF;
  IF p_upto   IS NOT NULL THEN w := w || format(' AND %s < %L::timestamptz', s.ts, p_upto); END IF;
  IF p_from   IS NOT NULL THEN w := w || format(' AND %s >= %L::timestamptz', s.ts, p_from); END IF;
  IF p_to     IS NOT NULL THEN w := w || format(' AND %s < %L::timestamptz', s.ts, p_to); END IF;
  RETURN w;
END;
$$;

-- ─── Read ──────────────────────────────────────────────────────────────────
-- Every log: entries, oldest, newest, disk used.
CREATE OR REPLACE FUNCTION log_overview()
RETURNS TABLE (log_key TEXT, entries BIGINT, oldest TIMESTAMPTZ, newest TIMESTAMPTZ, bytes BIGINT,
               min_days INT, protected BOOLEAN)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  k TEXT;
  s RECORD;
BEGIN
  FOREACH k IN ARRAY log_keys() LOOP
    SELECT * INTO s FROM log_spec(k);
    log_key := k; min_days := s.min_days; protected := s.protected;
    EXECUTE format('SELECT count(*), min(%s), max(%s) FROM %I t', s.ts, s.ts, s.tbl) INTO entries, oldest, newest;
    bytes := pg_total_relation_size(s.tbl::regclass);
    RETURN NEXT;
  END LOOP;
END;
$$;

-- How many entries a selection holds, and their time span.
CREATE OR REPLACE FUNCTION log_count(
  p_log TEXT, p_before TIMESTAMPTZ DEFAULT NULL, p_upto TIMESTAMPTZ DEFAULT NULL,
  p_from TIMESTAMPTZ DEFAULT NULL, p_to TIMESTAMPTZ DEFAULT NULL
) RETURNS TABLE (entries BIGINT, first_at TIMESTAMPTZ, last_at TIMESTAMPTZ)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s RECORD;
BEGIN
  SELECT * INTO s FROM log_spec(p_log);
  RETURN QUERY EXECUTE format('SELECT count(*), min(%s), max(%s) FROM %I t WHERE %s',
    s.ts, s.ts, s.tbl, log_where(p_log, p_before, p_upto, p_from, p_to));
END;
$$;

-- One page, in (time, id) order, after a cursor. At most 1,000 a page.
CREATE OR REPLACE FUNCTION log_page(
  p_log TEXT, p_before TIMESTAMPTZ DEFAULT NULL, p_upto TIMESTAMPTZ DEFAULT NULL,
  p_from TIMESTAMPTZ DEFAULT NULL, p_to TIMESTAMPTZ DEFAULT NULL,
  p_after_ts TIMESTAMPTZ DEFAULT NULL, p_after_id TEXT DEFAULT NULL, p_limit INT DEFAULT 1000
) RETURNS TABLE (ts TIMESTAMPTZ, id TEXT, entry JSONB)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  s RECORD;
  w TEXT;
BEGIN
  SELECT * INTO s FROM log_spec(p_log);
  w := log_where(p_log, p_before, p_upto, p_from, p_to);
  IF p_after_ts IS NOT NULL THEN
    w := w || format(' AND (%s, %s) > (%L::timestamptz, %L::text)', s.ts, s.id, p_after_ts, COALESCE(p_after_id, ''));
  END IF;
  RETURN QUERY EXECUTE format('SELECT %s, %s, to_jsonb(t) FROM %I t WHERE %s ORDER BY 1, 2 LIMIT %s',
    s.ts, s.id, s.tbl, w, LEAST(GREATEST(COALESCE(p_limit, 1000), 1), 1000));
END;
$$;

-- ─── Archive: write the file and remove its entries, as one act ────────────
CREATE OR REPLACE FUNCTION log_archive(
  p_log TEXT, p_before TIMESTAMPTZ, p_upto TIMESTAMPTZ, p_expected BIGINT,
  p_content_b64 TEXT, p_sha256 TEXT, p_first TIMESTAMPTZ, p_last TIMESTAMPTZ,
  p_reason TEXT, p_actor UUID, p_automatic BOOLEAN DEFAULT false
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  s RECORD;
  v_content BYTEA;
  v_n BIGINT;
  v_id UUID;
BEGIN
  SELECT * INTO s FROM log_spec(p_log);
  IF s.tbl IS NULL THEN RAISE EXCEPTION 'UNKNOWN_LOG: %', p_log USING ERRCODE = '22023'; END IF;
  IF p_before IS NULL OR p_before > now() - make_interval(days => s.min_days) THEN
    RAISE EXCEPTION 'TOO_RECENT: % keeps at least % days', p_log, s.min_days USING ERRCODE = '22023';
  END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 10 THEN
    RAISE EXCEPTION 'REASON_REQUIRED' USING ERRCODE = '22023';
  END IF;
  IF p_expected IS NULL OR p_expected < 1 THEN
    RAISE EXCEPTION 'NOTHING_TO_ARCHIVE' USING ERRCODE = '22023';
  END IF;

  v_content := decode(p_content_b64, 'base64');
  IF encode(sha256(v_content), 'hex') <> lower(p_sha256) THEN
    RAISE EXCEPTION 'CHECKSUM_MISMATCH' USING ERRCODE = '22023';
  END IF;

  -- Lets the append-only guards pass a delete of an entry past retention.
  PERFORM set_config('eventsli.log_retention', 'on', true);
  EXECUTE format('DELETE FROM %I t WHERE %s', s.tbl, log_where(p_log, p_before, p_upto, NULL, NULL));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM set_config('eventsli.log_retention', 'off', true);

  IF v_n <> p_expected THEN
    -- Rolls back the delete: the file must hold exactly what was removed.
    RAISE EXCEPTION 'LOG_CHANGED: expected %, found %', p_expected, v_n USING ERRCODE = '40001';
  END IF;

  INSERT INTO log_archives (log_key, cutoff, first_at, last_at, row_count, content, byte_size, sha256,
                            reason, automatic, created_by)
  VALUES (p_log, p_before, p_first, p_last, v_n, v_content, octet_length(v_content), lower(p_sha256),
          btrim(p_reason), COALESCE(p_automatic, false), p_actor)
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('archive_id', v_id, 'archived', v_n, 'bytes', octet_length(v_content));
END;
$$;

-- ─── Delete for good (never a protected log) ───────────────────────────────
CREATE OR REPLACE FUNCTION log_delete(p_log TEXT, p_before TIMESTAMPTZ, p_reason TEXT)
RETURNS BIGINT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  s RECORD;
  v_n BIGINT;
BEGIN
  SELECT * INTO s FROM log_spec(p_log);
  IF s.tbl IS NULL THEN RAISE EXCEPTION 'UNKNOWN_LOG: %', p_log USING ERRCODE = '22023'; END IF;
  IF s.protected THEN
    RAISE EXCEPTION 'PROTECTED: % can be archived, not deleted', p_log USING ERRCODE = '42501';
  END IF;
  IF p_before IS NULL OR p_before > now() - make_interval(days => s.min_days) THEN
    RAISE EXCEPTION 'TOO_RECENT: % keeps at least % days', p_log, s.min_days USING ERRCODE = '22023';
  END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 10 THEN
    RAISE EXCEPTION 'REASON_REQUIRED' USING ERRCODE = '22023';
  END IF;
  EXECUTE format('DELETE FROM %I t WHERE %s', s.tbl, log_where(p_log, p_before, NULL, NULL, NULL));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;

-- ─── The append-only guards: one exception, for archiving past retention ───
CREATE OR REPLACE FUNCTION payment_audit_is_append_only() RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE'
     AND current_setting('eventsli.log_retention', true) = 'on'
     AND OLD.created_at < now() - interval '2555 days' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'payment_audit is append-only' USING ERRCODE = '42501';
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION invoice_events_guard() RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
  IF TG_OP = 'DELETE'
     AND current_setting('eventsli.log_retention', true) = 'on'
     AND OLD.created_at < now() - interval '2555 days' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'invoice history is append-only';
END;
$$ LANGUAGE plpgsql;

-- ─── Access ────────────────────────────────────────────────────────────────
DO $$
DECLARE f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'log_spec(TEXT)',
    'log_keys()',
    'log_where(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ)',
    'log_overview()',
    'log_count(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ)',
    'log_page(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, INT)',
    'log_archive(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, BIGINT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, UUID, BOOLEAN)',
    'log_delete(TEXT, TIMESTAMPTZ, TEXT)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $$;

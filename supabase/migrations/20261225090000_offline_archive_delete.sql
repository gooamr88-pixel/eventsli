-- ═══════════════════════════════════════════════════════════════════════════
-- OFFLINE RESERVATIONS: ARCHIVE AND DELETE (owner, 2026-11-29: "I cannot
-- download / archive / delete").
--
-- The organizer's list kept every reservation forever — test ones, holds
-- released, "8 tickets approved not ten" — with no way to tidy it.
--
--   ARCHIVE   hides a CLOSED reservation (paid, expired, cancelled, voided,
--             refunded) from the working list. Nothing about it changes and
--             it can be brought back. One awaiting payment is still live, so
--             it cannot be archived.
--   DELETE    removes a reservation that never took money: CANCELLED or
--             EXPIRED, with no order. A paid, voided or refunded one is a
--             sale record and is never deleted — archive it instead.
--
-- Both write to payment_audit (append-only), so the payment log still says
-- what existed, who removed it and why — a deleted reservation's buyer,
-- reference and amount are copied into that entry.
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE offline_payments ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
ALTER TABLE offline_payments ADD COLUMN IF NOT EXISTS archived_by UUID REFERENCES profiles(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS offline_payments_archived_idx ON offline_payments (event_id) WHERE archived_at IS NOT NULL;

-- p_organizer NULL = an admin acting platform-wide. Returns how many changed
-- and which ids were refused (still awaiting payment, or not this organizer's).
CREATE OR REPLACE FUNCTION offline_set_archived(
  p_ids UUID[], p_archived BOOLEAN, p_organizer UUID, p_actor UUID, p_role TEXT
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v offline_payments;
  v_done INT := 0;
  v_refused UUID[] := ARRAY[]::UUID[];
BEGIN
  IF p_role NOT IN ('organizer', 'admin') THEN RAISE EXCEPTION 'bad role'; END IF;
  FOR v IN SELECT * FROM offline_payments WHERE id = ANY (p_ids) ORDER BY id FOR UPDATE LOOP
    IF (p_organizer IS NOT NULL AND v.organizer_id <> p_organizer) OR v.status = 'awaiting' THEN
      v_refused := v_refused || v.id;
      CONTINUE;
    END IF;
    IF p_archived AND v.archived_at IS NULL THEN
      UPDATE offline_payments SET archived_at = now(), archived_by = p_actor WHERE id = v.id;
    ELSIF NOT p_archived AND v.archived_at IS NOT NULL THEN
      UPDATE offline_payments SET archived_at = NULL, archived_by = NULL WHERE id = v.id;
    ELSE
      CONTINUE;
    END IF;
    v_done := v_done + 1;
    PERFORM payment_audit_write(CASE WHEN p_archived THEN 'offline.archived' ELSE 'offline.unarchived' END,
      v.event_id, v.organizer_id, v.order_id, v.id, v.amount_cents, v.currency, p_actor, p_role, NULL,
      jsonb_build_object('reference_code', v.reference_code, 'status', v.status));
  END LOOP;
  -- Ids that matched no row at all are refused too.
  v_refused := v_refused || ARRAY(SELECT x FROM unnest(p_ids) x WHERE NOT EXISTS (SELECT 1 FROM offline_payments o WHERE o.id = x));
  RETURN jsonb_build_object('ok', true, 'changed', v_done, 'refused', to_jsonb(v_refused));
END;
$$;

CREATE OR REPLACE FUNCTION offline_delete(
  p_ids UUID[], p_organizer UUID, p_actor UUID, p_role TEXT, p_reason TEXT
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v offline_payments;
  v_done INT := 0;
  v_refused UUID[] := ARRAY[]::UUID[];
  v_proofs TEXT[] := ARRAY[]::TEXT[];
BEGIN
  IF p_role NOT IN ('organizer', 'admin') THEN RAISE EXCEPTION 'bad role'; END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 5 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'VALIDATION_ERROR', 'message', 'Say why, in a few words.');
  END IF;
  FOR v IN SELECT * FROM offline_payments WHERE id = ANY (p_ids) ORDER BY id FOR UPDATE LOOP
    IF (p_organizer IS NOT NULL AND v.organizer_id <> p_organizer)
       OR v.status NOT IN ('cancelled', 'expired') OR v.order_id IS NOT NULL THEN
      v_refused := v_refused || v.id;
      CONTINUE;
    END IF;
    -- The record of it, before it goes: who it was, what, and why removed.
    PERFORM payment_audit_write('offline.deleted', v.event_id, v.organizer_id, NULL, v.id,
      v.amount_cents, v.currency, p_actor, p_role, btrim(p_reason),
      jsonb_build_object('reference_code', v.reference_code, 'status', v.status,
        'buyer', jsonb_build_object('name', v.buyer->>'name', 'email', v.buyer->>'email'),
        'method', v.method->>'label', 'created_at', v.created_at, 'closed_at', v.closed_at,
        'close_reason', v.close_reason));
    IF v.proof_path IS NOT NULL THEN v_proofs := v_proofs || v.proof_path; END IF;
    DELETE FROM offline_payments WHERE id = v.id;
    v_done := v_done + 1;
  END LOOP;
  v_refused := v_refused || ARRAY(SELECT x FROM unnest(p_ids) x WHERE NOT EXISTS (SELECT 1 FROM offline_payments o WHERE o.id = x)
                                   AND NOT EXISTS (SELECT 1 FROM payment_audit a WHERE a.offline_payment_id = x AND a.action = 'offline.deleted'));
  -- The receipts' files are removed by the API (storage is not reachable from SQL).
  RETURN jsonb_build_object('ok', true, 'deleted', v_done, 'refused', to_jsonb(v_refused), 'proofs', to_jsonb(v_proofs));
END;
$$;

REVOKE ALL ON FUNCTION offline_set_archived(UUID[], BOOLEAN, UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION offline_delete(UUID[], UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION offline_set_archived(UUID[], BOOLEAN, UUID, UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION offline_delete(UUID[], UUID, UUID, TEXT, TEXT) TO service_role;

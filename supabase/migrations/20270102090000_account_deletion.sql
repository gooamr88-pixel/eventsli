-- Account deletion, by the person themself (2026-12-04).
--
-- Apple App Review Guideline 5.1.1(v): an app that lets people create an
-- account must let them delete it from inside the app. The attendee app and
-- the website both call DELETE /api/v1/me, which calls delete_user_account().
--
-- WHY ANONYMISE IN PLACE, NOT DELETE THE ROW. A profiles row is referenced by
-- dozens of tables. Some cascade (organizers → events → everyone else's
-- tickets), some refuse (scans, invoices, the append-only money logs). So the
-- row stays, with nobody in it: the address becomes erased-<id>@erased.invalid
-- (the same shape scripts/erase-account.js uses), and the name, phone and
-- password go. The id is now an opaque number that names no one.
--
-- WHAT IS KEPT, and why:
--   · orders and tickets: the organizer's sale record and what tax law asks a
--     seller to keep. They are DETACHED from the account (user_id = NULL); the
--     name and email typed at checkout stay on the order, so the organizer can
--     still reach the buyer about an event they have tickets for. Tickets stay
--     valid: they were paid for.
--   · payment_audit, invoices, ledger: append-only, untouched (log-management).
--   · terms_acceptances, purchase_signatures, sms_consent_log: proof of what
--     was agreed. They point at the anonymised id.
--   · messages sent to an organizer or the VIP team: the organizer's records.
--
-- WHAT GOES: profile details and password, every session (revoked), push
-- devices, saved events, the notification inbox, private-event passes,
-- sign-in and reset codes, "notify me" signups, door-team access (revoked),
-- non-owner sponsor/vendor team memberships, and every SMS consent (withdrawn,
-- so the history records the withdrawal).
--
-- WHO CANNOT DO IT THEMSELF: admins, organizer owners and sponsor/vendor
-- company owners. Those accounts carry payouts, invoices or other people's
-- access; support handles them (scripts/erase-account.js).
--
-- OWNERSHIP IS PROVED AGAIN FIRST (2026-12-04, owner): a signed-in session is
-- not enough. The API asks for the password, or — for every account, and the
-- only way for a Google-only one — a 6-digit code emailed to the account's
-- address (account_deletion_codes, checked by verify_account_deletion_code).
-- Either gives a 10-minute token tied to that one session.
--
-- SUPPORT can delete a suspended account (one that cannot sign in) from
-- Admin › Accounts after confirming the request came from the address on it;
-- p_actor and p_reason record who and why in admin_audit.
--
-- Every function is one transaction and callable only by the API's service
-- role. Safe to run more than once.

ALTER TABLE profiles ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

COMMENT ON COLUMN profiles.deleted_at IS
  'Set when the person deleted their account (delete_user_account). The row is kept, anonymised, so the records that point at it stay whole.';

-- ─── What deleting would do — the confirm screen reads this ────────────────
CREATE OR REPLACE FUNCTION account_deletion_check(p_user UUID)
RETURNS JSONB AS $$
DECLARE
  v_profile   profiles%ROWTYPE;
  v_blocker   TEXT := NULL;
  v_upcoming  INT := 0;
  v_events    INT := 0;
  v_orders    INT := 0;
BEGIN
  SELECT * INTO v_profile FROM profiles WHERE id = p_user;
  IF NOT FOUND OR v_profile.deleted_at IS NOT NULL THEN
    RETURN jsonb_build_object('exists', false);
  END IF;

  IF v_profile.role IN ('admin', 'super_admin') THEN
    v_blocker := 'STAFF_ACCOUNT';
  ELSIF EXISTS (SELECT 1 FROM organizers WHERE owner_user_id = p_user) THEN
    v_blocker := 'ORGANIZER_ACCOUNT';
  ELSIF EXISTS (SELECT 1 FROM partner_members WHERE user_id = p_user AND role = 'owner') THEN
    v_blocker := 'PARTNER_OWNER';
  END IF;

  -- Tickets that still get someone in: valid, on a paid order this person
  -- bought (by account or by the same address) or one given to them, for an
  -- event that has not ended and was not cancelled.
  SELECT count(DISTINCT t.id), count(DISTINCT t.event_id)
    INTO v_upcoming, v_events
    FROM tickets t
    JOIN orders o ON o.id = t.order_id
    JOIN events e ON e.id = t.event_id
   WHERE t.status = 'valid'
     AND o.status = 'paid'
     AND (o.user_id = p_user OR o.guest_email = v_profile.email OR t.attendee_email = v_profile.email)
     AND e.status NOT IN ('cancelled', 'completed')
     AND COALESCE(e.ends_at, e.starts_at) > now();

  SELECT count(*) INTO v_orders FROM orders
   WHERE status = 'paid' AND (user_id = p_user OR guest_email = v_profile.email);

  RETURN jsonb_build_object(
    'exists', true,
    'blocker', v_blocker,
    'upcomingTickets', v_upcoming,
    'upcomingEvents', v_events,
    'paidOrders', v_orders
  );
END;
$$ LANGUAGE plpgsql STABLE SET search_path = public;

REVOKE ALL ON FUNCTION account_deletion_check(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION account_deletion_check(UUID) TO service_role;

-- ─── Proving it is you: the emailed code ───────────────────────────────────
-- One live code per account (a new one spends the old), 10 minutes, 5 tries.
-- Only an HMAC of the code is stored (services/accountDeletionVerify.js).
CREATE TABLE IF NOT EXISTS account_deletion_codes (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  code_hash    TEXT NOT NULL CHECK (char_length(code_hash) BETWEEN 32 AND 128),
  expires_at   TIMESTAMPTZ NOT NULL,
  attempts     INT NOT NULL DEFAULT 0,
  consumed_at  TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS account_deletion_codes_user_idx ON account_deletion_codes (user_id, created_at DESC);

ALTER TABLE account_deletion_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON account_deletion_codes FROM PUBLIC, anon, authenticated;
GRANT ALL ON account_deletion_codes TO service_role;

COMMENT ON TABLE account_deletion_codes IS
  'Emailed codes that prove ownership before an account is deleted (DELETE /me). HMAC only; 10 minutes; 5 tries.';

-- { ok } or { ok: false, error: CODE_EXPIRED | INVALID_CODE, remaining }.
CREATE OR REPLACE FUNCTION verify_account_deletion_code(
  p_user         UUID,
  p_code_hash    TEXT,
  p_max_attempts INT DEFAULT 5
) RETURNS JSONB AS $$
DECLARE
  v account_deletion_codes%ROWTYPE;
BEGIN
  SELECT * INTO v FROM account_deletion_codes
   WHERE user_id = p_user AND consumed_at IS NULL
   ORDER BY created_at DESC
   LIMIT 1
   FOR UPDATE;

  IF NOT FOUND OR v.expires_at <= now() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'CODE_EXPIRED');
  END IF;

  IF v.code_hash <> p_code_hash THEN
    UPDATE account_deletion_codes
       SET attempts = attempts + 1,
           consumed_at = CASE WHEN attempts + 1 >= p_max_attempts THEN now() ELSE NULL END
     WHERE id = v.id;
    RETURN jsonb_build_object(
      'ok', false,
      'error', CASE WHEN v.attempts + 1 >= p_max_attempts THEN 'CODE_EXPIRED' ELSE 'INVALID_CODE' END,
      'remaining', GREATEST(p_max_attempts - v.attempts - 1, 0)
    );
  END IF;

  UPDATE account_deletion_codes SET consumed_at = now() WHERE id = v.id;
  RETURN jsonb_build_object('ok', true);
END;
$$ LANGUAGE plpgsql SET search_path = public;

REVOKE ALL ON FUNCTION verify_account_deletion_code(UUID, TEXT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION verify_account_deletion_code(UUID, TEXT, INT) TO service_role;

-- ─── The deletion ──────────────────────────────────────────────────────────
-- Raises ACCOUNT_GONE, STAFF_ACCOUNT, ORGANIZER_ACCOUNT, PARTNER_OWNER, or
-- HAS_UPCOMING_TICKETS (unless p_allow_upcoming). Nothing changes on a raise.
-- p_actor: NULL when the person deleted their own account; the admin's id
-- when support did it (a suspended account), with p_reason.
--
-- An earlier draft took (UUID, BOOLEAN). Dropped first so a database that ran
-- it does not keep two versions, which would make a call by name ambiguous.
DROP FUNCTION IF EXISTS delete_user_account(UUID, BOOLEAN);
CREATE OR REPLACE FUNCTION delete_user_account(
  p_user UUID,
  p_allow_upcoming BOOLEAN DEFAULT false,
  p_actor UUID DEFAULT NULL,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
  v_profile   profiles%ROWTYPE;
  v_check     JSONB;
  v_n         INT;
  v_out       JSONB := '{}'::jsonb;
BEGIN
  -- The row lock makes two taps of the button one deletion.
  SELECT * INTO v_profile FROM profiles WHERE id = p_user FOR UPDATE;
  IF NOT FOUND OR v_profile.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'ACCOUNT_GONE' USING ERRCODE = 'P0001';
  END IF;

  v_check := account_deletion_check(p_user);
  IF v_check->>'blocker' IS NOT NULL THEN
    RAISE EXCEPTION '%', v_check->>'blocker' USING ERRCODE = 'P0001';
  END IF;
  IF (v_check->>'upcomingTickets')::int > 0 AND NOT COALESCE(p_allow_upcoming, false) THEN
    RAISE EXCEPTION 'HAS_UPCOMING_TICKETS' USING ERRCODE = 'P0001';
  END IF;

  -- Signed out everywhere. Revoked, not deleted: the auth middleware reads a
  -- missing row as "could not check" and a revoked one as "signed out".
  UPDATE sessions
     SET revoked_at = COALESCE(revoked_at, now()),
         revoked_reason = COALESCE(revoked_reason, 'account_deleted'),
         user_agent = NULL, device_name = NULL, ip_hash = NULL
   WHERE user_id = p_user;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_out := v_out || jsonb_build_object('sessionsEnded', v_n);

  DELETE FROM push_devices WHERE user_id = p_user;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_out := v_out || jsonb_build_object('pushDevicesRemoved', v_n);

  DELETE FROM saved_events        WHERE user_id = p_user;
  DELETE FROM user_notifications  WHERE user_id = p_user;
  DELETE FROM event_access_grants WHERE user_id = p_user;
  DELETE FROM app_auth_codes      WHERE user_id = p_user;
  DELETE FROM email_verifications WHERE user_id = p_user;
  DELETE FROM password_resets     WHERE user_id = p_user;
  DELETE FROM account_deletion_codes WHERE user_id = p_user;
  DELETE FROM event_notify_signups WHERE user_id = p_user OR email = v_profile.email;
  DELETE FROM partner_members     WHERE user_id = p_user;   -- owners were refused above

  -- Door-team access ends; the row stays so their past scans keep a name.
  UPDATE event_staff SET revoked_at = now() WHERE user_id = p_user AND revoked_at IS NULL;

  -- Every SMS consent tied to the account is withdrawn. The history trigger
  -- writes the withdrawal to sms_consent_log, which is protected. One UPDATE,
  -- so the log gets one entry per withdrawal; a consent already withdrawn is
  -- left as it is (its user_id names only the anonymised account now).
  --
  -- Also the consents recorded against the account's own number without the
  -- account (a guest checkout on the same phone), when the profile holds it
  -- in +E.164 form — the only form that can be matched without guessing a
  -- country. Spaces, dashes and brackets are ignored.
  UPDATE sms_consents
     SET status = 'opted_out', source = 'account', updated_at = now(), user_id = NULL,
         evidence = jsonb_build_object('source', 'account', 'at', now(), 'statement', 'Account deleted by its owner')
   WHERE status <> 'opted_out'
     AND (user_id = p_user
          OR (v_profile.phone ~ '^\s*\+'
              AND phone_e164 = '+' || regexp_replace(v_profile.phone, '[^0-9]', '', 'g')));

  -- Orders: detached, with the checkout name and email kept as the sale's
  -- record (an order must name a buyer — buyer_identified). Amounts are not
  -- touched, so the sale-price trigger has nothing to object to.
  UPDATE orders
     SET guest_email = COALESCE(guest_email, v_profile.email),
         guest_name  = COALESCE(guest_name, v_profile.full_name),
         user_id     = NULL
   WHERE user_id = p_user;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_out := v_out || jsonb_build_object('ordersKept', v_n);

  UPDATE reservations SET user_id = NULL WHERE user_id = p_user;

  -- The account itself, with nobody in it.
  UPDATE profiles
     SET email = 'erased-' || id::text || '@erased.invalid',
         full_name = NULL,
         phone = NULL,
         password_hash = NULL,
         email_verified_at = NULL,
         organization_name = NULL,
         offers_push_opt_in = false,
         offers_push_opt_in_at = NULL,
         failed_login_count = 0,
         locked_until = NULL,
         last_login_at = NULL,
         is_blocked = true,
         deleted_at = now(),
         updated_at = now()
   WHERE id = p_user;

  -- Who did it and why, with counts and no personal data. The actor is the
  -- person themself, or the admin who acted for a suspended account.
  INSERT INTO admin_audit (actor_id, action, target_type, target_id, payload)
  VALUES (COALESCE(p_actor, p_user), 'account.deleted', 'profile', p_user,
          v_out || jsonb_build_object(
            'upcomingTickets', (v_check->>'upcomingTickets')::int,
            'by', CASE WHEN p_actor IS NULL OR p_actor = p_user THEN 'owner' ELSE 'support' END,
            'reason', NULLIF(left(btrim(COALESCE(p_reason, '')), 1000), '')));

  RETURN v_out || jsonb_build_object('deleted', true, 'upcomingTickets', (v_check->>'upcomingTickets')::int);
END;
$$ LANGUAGE plpgsql SET search_path = public;

REVOKE ALL ON FUNCTION delete_user_account(UUID, BOOLEAN, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION delete_user_account(UUID, BOOLEAN, UUID, TEXT) TO service_role;

NOTIFY pgrst, 'reload schema';

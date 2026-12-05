-- ─────────────────────────────────────────────────────────────────────────────
-- WHO PAYS THE EVENTSLI BOOKING FEE (owner, 2026-12-05).
--
-- The organizer now makes two separate choices per event:
--   fee_bearer         who pays Stripe's card processing fee (since the base schema)
--   commission_bearer  who pays Eventsli's commission, shown to a buyer who pays
--                      it as its own "Booking fee" line
--
-- Default 'organizer': every existing event keeps exactly what it does today,
-- the commission taken from the organizer's share and never added to the
-- buyer's total. Nothing else in the database changes. An order already stores
-- its own buyer total, commission and fee, so orders placed before a change
-- keep what they paid, and `fulfill_checkout` records whatever the API priced.
--
-- Apply BEFORE the backend that reads it: utils/fees.js EVENT_FEE_COLUMNS
-- selects this column on every checkout.
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE events
  ADD COLUMN IF NOT EXISTS commission_bearer fee_bearer NOT NULL DEFAULT 'organizer';

COMMENT ON COLUMN events.commission_bearer IS
  'Who pays the Eventsli commission (the buyer''s "Booking fee"): organizer (default) or buyer. Card sales and pay-the-organizer reservations only; a door sale is always the organizer''s.';

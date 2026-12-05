'use client';

import { useState } from 'react';
import { put } from '../../utils/apiClient';
import { describeError } from '../../utils/errors';
import ExtrasList from '../../e/[slug]/tickets/ExtrasList';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * EXTRAS, ADDED RIGHT HERE (owner, 2026-12-04: "from where i can add extras").
 *
 * The checkout used to only REPORT the extras ("No extras added — Add extras"),
 * and the link went back to the seat page, whose extras list a computer never
 * showed. Now the same "Make it special" list sits in the checkout: each tap
 * sends the whole choice onto this hold (`PUT /public/reservations/:id/addons`,
 * the one the seat page and the ticket picker use) and the quote is read
 * again, so every figure on the page stays the server's.
 *
 * The rules are the server's and are checked there again under a lock: one
 * extra per ticket, never past the organizer's stock. `remaining` from the
 * quote already counts what THIS hold carries, so what this buyer may still
 * take is that plus their own.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function checkoutExtraRows(quote) {
  const offered = Array.isArray(quote?.addonsOffered) ? quote.addonsOffered : [];
  const held = Array.isArray(quote?.addons) ? quote.addons : [];
  const tickets = ticketCount(quote);
  return offered.map((a) => {
    const mine = held.filter((h) => h.addonId === a.id).reduce((n, h) => n + Number(h.quantity || 0), 0);
    const left = a.remaining === null || a.remaining === undefined ? null : Number(a.remaining) + mine;
    return {
      ...a,
      mine,
      ceiling: left === null ? tickets : Math.min(tickets, left),
      soldOut: left === 0,
      note: left !== null && left > 0 && left <= 10 ? `only ${left} left` : null,
    };
  });
}

/** Tickets on the order: what "one per ticket" counts. */
function ticketCount(quote) {
  const fromLines = (quote?.tickets || []).reduce((n, t) => n + Number(t.quantity || 0), 0);
  return fromLines || Number(quote?.admits) || 0;
}

export default function CheckoutExtras({ quote, reservationId, headers, organizerName, onChanged, step = null }) {
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState(null);
  const rows = checkoutExtraRows(quote);
  if (rows.length === 0) return null;

  async function set(addonId, quantity) {
    setBusyId(addonId);
    setError(null);
    // The WHOLE choice goes up each time: the endpoint replaces, it does not add.
    const lines = rows
      .map((r) => ({ addonId: r.id, quantity: r.id === addonId ? Math.max(0, quantity) : r.mine }))
      .filter((l) => l.quantity > 0);
    try {
      await put(`/public/reservations/${reservationId}/addons`, { lines }, { headers, noRedirect: true });
      await onChanged();
    } catch (err) {
      setError(err);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="es-co__extras">
      <ExtrasList
        rows={rows}
        currency={quote.currency}
        organizerName={organizerName}
        tickets={ticketCount(quote)}
        disabled={false}
        busyId={busyId}
        onSet={set}
        headingId="co-extras"
        step={step}
      />
      {error && <p role="alert" className="es-co__extras-error">{describeError(error).recovery || error.message}</p>}
    </div>
  );
}

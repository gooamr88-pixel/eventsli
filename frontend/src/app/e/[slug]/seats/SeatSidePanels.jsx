'use client';

import Link from 'next/link';
import NavIcon from '../../../components/shell/NavIcon';
import PaymentBadges from '../../../components/PaymentBadges';
import { formatMoney } from '../../../utils/money';
import { checkoutAdds } from '../../../lib/fees';
import { hasDetails } from '../../../components/tickets/TierDetailsDialog';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * The seat page's two side columns on a wide screen.
 *
 * LEFT, the ticket categories: what each kind of seat costs and how many are
 * left, with a checkbox that picks those seats out on the map (2D, 3D and
 * 360° alike). Checking none shows everything. It never restricts: a dimmed
 * seat can still be chosen.
 *
 * RIGHT, the basket: every chosen seat named and priced, the running sum, and
 * the way on. The sum is labelled as the sum of seat prices; the real total,
 * with tax and fees, comes from the server's quote after the hold.
 *
 * On a phone neither column exists: the categories fold to chips above the
 * map and the basket is the sticky SelectionBar, as before.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function priceLabel(tier, currency) {
  if (tier.min === Infinity) return 'At checkout';
  if (tier.max === 0) return 'Free';
  if (tier.min === tier.max) return formatMoney(tier.max, currency);
  return `${formatMoney(tier.min, currency)}–${formatMoney(tier.max, currency)}`;
}

export function TicketCategories({ tiers, palette, currency, picked, onToggle, showTaken, onShowTaken, onDetails }) {
  return (
    <section className="es-sidecard es-catcard" aria-labelledby="cat-title">
      <h2 id="cat-title" className="es-sidecard__title">Ticket categories</h2>
      <ul className="es-catlist">
        {tiers.map((t) => {
          const on = picked.has(t.id);
          return (
            <li key={t.id}>
              <label className={`es-catlist__row ${on ? 'is-on' : ''}`}>
                <input type="checkbox" checked={on} onChange={() => onToggle(t.id)} className="es-catlist__check" />
                <span className="es-swatch es-swatch--lg" style={{ background: palette.get(t.id) }} aria-hidden="true" />
                <span className="fx-min0">
                  <b>{t.name}</b>
                  <small>{t.free === 0 ? 'Sold out' : `${t.free.toLocaleString('en')} left`}</small>
                </span>
                <span className="es-nums es-catlist__price">{priceLabel(t, currency)}</span>
              </label>
              {/* The organizer's details card (TierDetailsDialog): what is
                  included, the notes, and buying N straight from it. */}
              {onDetails && hasDetails(t) && (
                <button type="button" className="es-tdx-open es-catlist__more" onClick={() => onDetails(t.id)}>
                  <NavIcon name="info" size={14} />What’s included<span className="sr-only"> in {t.name}</span>
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-subtle">Tick a category to jump to its seats on the map.</p>
      <label className="es-catlist__toggle">
        <span>Show unavailable seats</span>
        <input type="checkbox" role="switch" className="es-studio-switch" checked={showTaken} onChange={(e) => onShowTaken(e.target.checked)} />
      </label>
    </section>
  );
}

export function Basket({
  seats, tableLabel, nameFor, tierOf, currency, subtotal, count, busy, onRemove, onClear, onContinue, error, payments,
  onAddToCart = null, inCart = false, cartCount = 0, extrasCount = 0, extrasCents = 0,
  // Places at open tables (2026-11-29): [{ key, title, sub, amount, onEdit, onRemove }].
  places = [],
}) {
  const empty = count === 0;
  return (
    <section className="es-sidecard es-basket" aria-labelledby="basket-title">
      <div className="fx-row fx-row--between">
        <h2 id="basket-title" className="es-sidecard__title">Your selection {count > 0 && <span className="es-nums">({count})</span>}</h2>
        {!empty && (
          <button type="button" className="es-iconbtn es-iconbtn--sm" onClick={onClear} disabled={busy} aria-label="Clear the selection">
            <NavIcon name="trash" size={16} />
          </button>
        )}
      </div>

      {empty ? (
        <div className="es-basket__empty">
          <NavIcon name="pointer" size={22} />
          <p>Tap seats or a table on the map, or open 3D and pick a seat to see its view.</p>
        </div>
      ) : (
        <ul className="es-basket__list">
          {tableLabel && (
            <li className="es-basket__row">
              <span className="fx-min0"><b>Table {tableLabel}</b><small>The whole table</small></span>
              <span className="es-nums">{subtotal === null ? '' : formatMoney(subtotal, currency)}</span>
            </li>
          )}
          {places.map((pl) => (
            <li key={pl.key} className="es-basket__row">
              <span className="es-swatch" style={{ background: pl.color }} aria-hidden="true" />
              <span className="fx-min0">
                <b>{pl.title}</b>
                <small>{pl.sub} · <button type="button" className="es-basket__edit" onClick={pl.onEdit} disabled={busy}>Change</button></small>
              </span>
              <span className="es-nums">{pl.amount ?? ''}</span>
              <button type="button" className="es-basket__x" onClick={pl.onRemove} disabled={busy} aria-label={`Remove ${pl.title}`}>
                <NavIcon name="close" size={14} />
              </button>
            </li>
          ))}
          {seats.map((seat) => {
            const tier = tierOf(seat);
            // 'Section Gold · Row C · Seat 11' reads as two lines: where in the
            // section on top, the category and section beneath.
            const full = nameFor(seat);
            const parts = full.split(' · ');
            const sectioned = parts[0].startsWith('Section ') && parts.length > 1;
            const title = sectioned ? parts.slice(1).join(' · ') : full;
            const sub = sectioned ? [tier?.name, parts[0]].filter(Boolean).join(' · ') : tier?.name;
            return (
              <li key={seat.id} className="es-basket__row">
                <span className="es-swatch" style={{ background: tier?.color }} aria-hidden="true" />
                <span className="fx-min0">
                  <b>{title}</b>
                  {sub && <small>{sub}</small>}
                </span>
                <span className="es-nums">
                  {seat.priceCents === null || seat.priceCents === undefined ? '' : seat.priceCents === 0 ? 'Free' : formatMoney(seat.priceCents, currency)}
                </span>
                <button type="button" className="es-basket__x" onClick={() => onRemove(seat)} disabled={busy} aria-label={`Remove ${nameFor(seat)}`}>
                  <NavIcon name="close" size={14} />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <dl className="es-basket__sum">
        <div><dt>Tickets ({count})</dt><dd className="es-nums">{subtotal === null ? '—' : subtotal === 0 ? 'Free' : formatMoney(subtotal, currency)}</dd></div>
        {/* The extras chosen under the map (2026-11-22). */}
        {extrasCount > 0 && (
          <div><dt>Extras ({extrasCount})</dt><dd className="es-nums">{extrasCents === 0 ? 'Free' : formatMoney(extrasCents, currency)}</dd></div>
        )}
        {/* Only what the checkout really adds (2026-12-05, lib/fees checkoutAdds). */}
        {checkoutAdds(payments).label && (
          <div className="es-basket__fees"><dt>{checkoutAdds(payments).label}</dt><dd>At checkout</dd></div>
        )}
      </dl>

      {error}

      <button type="button" className="es-btn es-btn--primary es-basket__go" disabled={empty || busy} onClick={onContinue}>
        {busy ? 'Holding your seats…' : 'Proceed to checkout'}<NavIcon name="arrow" size={18} />
      </button>
      {/* THE CART (2026-11-17): hold these and keep browsing. With this event
          already in the cart it becomes "Update cart" — the cart then holds
          exactly what is selected here. */}
      {onAddToCart && (
        <button type="button" className="es-btn es-btn--secondary es-basket__go" disabled={empty || busy} onClick={onAddToCart}>
          <NavIcon name="cart" size={18} />{inCart ? 'Update cart' : 'Add to cart'}
        </button>
      )}
      {cartCount > 0 && (
        <Link href="/cart" className="es-basket__cartlink">
          <NavIcon name="cart" size={16} />View cart ({cartCount} {cartCount === 1 ? 'ticket' : 'tickets'})
        </Link>
      )}

      {/* As in the owner's mockup: the payment reassurance under the button.
          Cards only, because that is what checkout takes (Stripe). */}
      <div className="es-paysafe">
        <p><NavIcon name="shield" size={18} />Secure &amp; encrypted payment</p>
        {/* Stripe and Manual as SVG badges, from the event's own payment
            setting (owner, 2026-11-10; components/PaymentBadges.jsx). */}
        <PaymentBadges payments={payments} />
      </div>
    </section>
  );
}

/** What happens after paying, in its own card under the basket (owner's mockup). */
export function TrustCard({ payments }) {
  const card = payments ? payments.card !== false : true;
  const manual = Boolean(payments?.manual);
  return (
    <section className="es-sidecard es-trustcard" aria-label="What you get">
      <ul className="es-trustcard__list">
        <li><NavIcon name="qr" size={20} />Instant e-ticket with a QR code</li>
        <li><NavIcon name="clock" size={20} />Your seats are held while you pay</li>
        <li><NavIcon name="shield" size={20} />{card && manual
          ? 'Pay by card with Stripe, or manually'
          : manual ? 'Pay the organizer by e-Transfer, bank or cash' : 'Secure card payment with Stripe'}</li>
      </ul>
    </section>
  );
}

/** Phones and tablets: the categories as chips, the same toggles as the card. */
export function CategoryChips({ tiers, palette, currency, picked, onToggle, onDetails }) {
  return (
    <ul className="es-seatpage__chips fx-row fx-row--gap" aria-label="Seat prices">
      {tiers.map((tier) => {
        const on = picked.has(tier.id);
        return (
          <li key={tier.id}>
            <button
              type="button"
              onClick={() => onToggle(tier.id)}
              aria-pressed={on}
              className={`es-pill fx-row gap-2 ${on ? 'es-pill--accent' : ''}`}
            >
              <span className="es-swatch" style={{ background: palette.get(tier.id) }} aria-hidden="true" />
              <span className="text-ink">{tier.name}</span>
              <span className="es-nums">{priceLabel(tier, currency)}</span>
              {tier.free === 0 && <span className="text-subtle">· sold out</span>}
            </button>
            {onDetails && hasDetails(tier) && (
              <button type="button" className="es-tdx-open ml-1" onClick={() => onDetails(tier.id)} aria-label={`What’s included in ${tier.name}`}>
                <NavIcon name="info" size={14} />Details
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

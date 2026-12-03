'use client';

import { formatMoney } from '../../../utils/money';
import NavIcon from '../../../components/shell/NavIcon';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * The seat picker's action bar: what is chosen, what it costs, and the way on.
 *
 * Split out of `SeatPicker.jsx` when that file crossed the project's 500-line
 * cap. The seam was already there — everything left behind is the map and the
 * state of what is chosen on it, and this only renders a selection it is
 * handed and calls back. It holds nothing of its own.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default function SelectionBar({
  count, subtotal, currency, label, seats = [], busy, onContinue, onRemoveSeat, onClear,
  // Said instead of "N seats" when the selection has places at open tables
  // (2026-11-29): "Table 9 · 2 places, 1 seat".
  summary = null,
  // Places at open tables, listed like seats (2026-11-30): the phone's bar is
  // the only basket a phone has. [{ key, title, sub, amount, onEdit, onRemove }]
  places = [],
  onAddToCart = null, inCart = false,
  // The Venue Studio names a seat by its section and row when it has one
  // ("Section Gold · Row B · Seat 15"); null falls back to the table's name.
  nameFor = null,
}) {
  return (
    /* Sticky to the bottom: on a phone the map fills the screen, so an action
       bar above it scrolls away the moment you start choosing. */
    <div className="es-seatbar fx-safe-bottom sticky bottom-0 z-(--es-z-sticky)">
      {/**
        * EVERY SEAT, NAMED, WITH A WAY OUT.
        *
        * The total alone used to be the whole of this bar, and taking a seat
        * back meant finding it again on the map and clicking it a second time —
        * on a two-hundred-seat plan, zoomed out, after picking six. The seat
        * you want to drop is the one you are least able to point at.
        *
        * Capped and scrolled rather than allowed to grow: this is fixed to the
        * bottom of the viewport, and ten seats listed in full would cover the
        * map they were chosen from.
        */}
      {(seats.length > 0 || places.length > 0) && (
        <div className="fx-stack fx-stack--sm mb-3 border-b border-border-base pb-3">
          <div className="fx-row fx-row--between items-baseline">
            <p className="text-sm text-ink">
              {places.length && !seats.length ? `Your selection (${count})`
                : places.length ? `Selected (${count})`
                  : `Selected ${seats.length === 1 ? 'seat' : 'seats'} (${seats.length})`}
            </p>
            {/* `.fx-hit`, not `.es-btn`. This bar is fixed to the bottom of a
                phone over the seat map, so every row of it costs map — and the
                text has to stay on the same baseline as the count beside it.
                `.fx-hit` is the file's answer to exactly that trade: the press
                area grows to the 44px floor, the painted control does not move.
                It was a ~20px target that DISCARDS a selection, one thumb-width
                from the button that pays for it. */}
            <button
              type="button"
              onClick={onClear}
              disabled={busy}
              className="fx-hit text-sm text-accent disabled:opacity-40"
            >
              Clear
            </button>
          </div>

          {/* `.es-seatbar__list` hides the native scrollbar, which on Android
              drew a hard grey slab down the right of the panel — the loudest
              thing on a screen whose job is to be quiet. It fades the last row
              instead, which says "there is more" without a widget. */}
          <ul className="es-seatbar__list fx-stack fx-stack--sm">
            {places.map((pl) => (
              <li key={pl.key} className="es-seatbar__row">
                <span className="fx-min0 text-sm text-ink">
                  {pl.title}
                  <span className="text-xs text-muted"> · {pl.sub} · </span>
                  <button type="button" onClick={pl.onEdit} disabled={busy} className="fx-hit text-xs text-accent underline">Change</button>
                </span>
                <span className="fx-row shrink-0 items-center gap-2">
                  <span className="es-nums text-sm text-muted">{pl.amount ?? ''}</span>
                  <button
                    type="button"
                    onClick={pl.onRemove}
                    disabled={busy}
                    aria-label={`Remove ${pl.title}`}
                    className="fx-hit grid h-7 w-7 place-items-center rounded-full text-subtle transition-colors hover:bg-bg-sunken hover:text-ink"
                  >
                    ×
                  </button>
                </span>
              </li>
            ))}
            {seats.map((seat) => (
              <li key={seat.id} className="es-seatbar__row">
                <span className="fx-min0 text-sm text-ink">{nameFor?.(seat) || seatName(seat)}</span>
                <span className="fx-row shrink-0 items-center gap-2">
                  <span className="es-nums text-sm text-muted">
                    {/* An em dash beside a × read as a broken row. A seat whose
                        price comes from the tier says so. */}
                    {seat.priceCents === null || seat.priceCents === undefined
                      ? <span className="text-xs text-subtle">at checkout</span>
                      : seat.priceCents === 0 ? 'Free' : formatMoney(seat.priceCents, currency)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onRemoveSeat(seat)}
                    disabled={busy}
                    aria-label={`Remove ${seatName(seat)}`}
                    // 28px painted, 44px to press (`.fx-hit`). This drops a
                    // seat from an order mid-purchase, so a mis-tap costs the
                    // buyer their seat — and the row is too tight to draw it
                    // any bigger without pushing the price off the line.
                    className="fx-hit grid h-7 w-7 place-items-center rounded-full text-subtle transition-colors hover:bg-bg-sunken hover:text-ink"
                  >
                    ×
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="fx-row fx-row--between">
        <div className="fx-min0">
          {count > 0 ? (
            <>
              {/* The money leads. This pair was 13px over 10.4px — the running
                  total of what you are about to spend, set two steps below the
                  venue address on the page before it. The subtotal is now the
                  larger of the two and the seat description supports it,
                  because the number is what a person checks before pressing
                  Continue. */}
              <p className="es-nums text-lg font-medium text-ink">
                {/* "Free", as the price legend says, not "CA$0.00 · before tax
                    and fees" — a free seat has neither. */}
                {subtotal === null
                  ? 'Price at checkout'
                  : subtotal === 0 ? 'Free' : formatMoney(subtotal, currency)}
              </p>
              <p className="text-sm text-muted">
                {summary || label || `${count} ${count === 1 ? 'seat' : 'seats'}`}
                {!summary && label && ` · ${count} seats`}
                {subtotal !== null && subtotal > 0 && ' · before tax and fees'}
              </p>
            </>
          ) : (
            <p className="text-muted">Tap a seat to choose it</p>
          )}
        </div>

        <div className="fx-row">
          {count > 0 && !onAddToCart && (
            <button type="button" onClick={onClear} className="es-btn es-btn--ghost es-btn--sm">
              Clear
            </button>
          )}
          {/* The cart (2026-11-17): hold and keep browsing. An icon button on
              a phone, named for screen readers, so the bar keeps one row. */}
          {onAddToCart && (
            <button
              type="button" onClick={onAddToCart} disabled={count === 0 || busy}
              className="es-btn es-btn--secondary es-selbar__cart"
              aria-label={inCart ? 'Update cart' : 'Add to cart'} title={inCart ? 'Update cart' : 'Add to cart'}
            >
              <NavIcon name="cart" size={20} />
            </button>
          )}
          <button
            type="button"
            disabled={count === 0 || busy}
            onClick={onContinue}
            /* `aria-busy` as well as `disabled`, and the label changes rather
               than being replaced by a spinner: a spinner alone announces
               nothing, and this is the control that spends money. */
            aria-busy={busy || undefined}
            className="es-btn es-btn--primary"
          >
            {busy ? 'Holding…' : onAddToCart ? 'Checkout' : 'Continue'}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * One seat, as a person reads it off a map.
 *
 * `row_label` is 'A' for every seat attached to a table, so repeating it next
 * to a section that is already the table's name reads as noise — the same rule
 * `TicketStub` applies to the printed ticket, so the seat is described
 * identically here, on the ticket, and at the door.
 */
function seatName(seat) {
  const { section, row, number } = seat;
  if (row && row !== 'A') return `${section} · row ${row} · seat ${number}`;
  return `${section} · seat ${number}`;
}

export function Legend() {
  return (
    /* Was `text-xs` — 10.4px on a phone. This is the key to the only piece of
       information on the screen that is carried by colour alone, so it is the
       last thing that should have been set at the smallest size in the app. */
    <ul className="fx-row fx-row--gap text-sm text-muted">
      {/* Chairs are black on the map (mapStyle.js, THE MAP'S COLOUR RULES);
          the key shows their states, as the map draws them. */}
      <Swatch color="#111018">Available</Swatch>
      <Swatch color="#111018" extra={{ boxShadow: '0 0 0 2px var(--es-surface), 0 0 0 3.5px var(--es-accent)' }}>Selected</Swatch>
      {/* Sold is not unavailable (owner, 2026-12-03). */}
      <Swatch color="#111018" extra={{ opacity: 0.28 }}>Sold</Swatch>
      <li className="fx-row gap-2">
        <span className="inline-block size-3.5 rounded-full es-maplegend__dot--off" />
        Unavailable
      </li>
    </ul>
  );
}

function Swatch({ color, extra = null, children }) {
  return (
    <li className="fx-row gap-2">
      <span
        className="inline-block size-3.5 rounded-full"
        style={{ background: color, ...extra }}
      />
      {children}
    </li>
  );
}

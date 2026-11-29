import { formatMoney } from '../../../../utils/money';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * WHERE THE MONEY WENT, as one bar (2026-11-29: "the organizer does not know
 * what Stripe or card fees take and what Eventsli takes").
 *
 * Every dollar buyers paid, split four ways and drawn to scale:
 *   You keep · Card processing (Stripe) · Eventsli · Refunded to buyers
 * Each part is named with its amount and its share beside the bar, so the
 * picture is never the only way to read it. A server component: it draws.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export const PARTS = [
  { key: 'keepCents', label: 'You keep', tone: 'keep' },
  { key: 'processingCents', label: 'Card processing (Stripe)', tone: 'card' },
  { key: 'eventsliCents', label: 'Eventsli', tone: 'eventsli' },
  { key: 'refundedCents', label: 'Refunded to buyers', tone: 'refund' },
];

export function share(part, whole) {
  if (!whole) return '0%';
  const pct = (part / whole) * 100;
  if (pct > 0 && pct < 0.1) return '<0.1%';
  return `${pct >= 10 ? Math.round(pct) : pct.toFixed(1)}%`;
}

export default function MoneySplit({ totals, currency, compact = false }) {
  const whole = Number(totals?.buyersPaidCents) || 0;
  const parts = PARTS.map((p) => ({ ...p, cents: Math.max(0, Number(totals?.[p.key]) || 0) }))
    .filter((p) => p.cents > 0 || p.key === 'keepCents' || p.key === 'eventsliCents');

  return (
    <div className={`es-split${compact ? ' es-split--compact' : ''}`}>
      <div className="es-split__bar" aria-hidden="true">
        {whole > 0 && parts.filter((p) => p.cents > 0).map((p) => (
          <span key={p.key} className="es-split__seg" data-tone={p.tone} style={{ flexGrow: p.cents }} />
        ))}
      </div>
      <dl className="es-split__legend">
        {parts.map((p) => (
          <div key={p.key} className="es-split__item" data-tone={p.tone}>
            <dt><span className="es-split__swatch" aria-hidden="true" />{p.label}</dt>
            <dd>
              <b className="es-nums">{formatMoney(p.cents, currency)}</b>
              <span className="es-nums">{share(p.cents, whole)}</span>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

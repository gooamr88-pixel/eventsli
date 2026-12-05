import { commissionRate, commissionNote, paymentFeeRate } from '../../../lib/fees';
import NavIcon from '../../../components/shell/NavIcon';

/**
 * Every amount an organizer bears on one event, read-only (BRD §04–§06, §21).
 *
 * One component because the same list is shown in two places that must never
 * disagree: beside the terms an organizer is about to accept, and on the
 * overview of an event that is already on sale. It used to be written out in
 * the overview only — two screens away from the button that agreed to it.
 *
 * `rich` is the Event details card: the same rows, each with an icon and its
 * value as a pill. Same list, same numbers — only the drawing differs.
 */
export default function FeeSummary({ event, compact = false, rich = false }) {
  const fees = event.fees || {};
  const rows = [
    {
      term: 'Eventsli commission',
      icon: 'percent',
      // "1.5% + $0.50 per ticket" when there is a fixed part (lib/fees.js).
      value: commissionRate(fees, event.currency),
      note: compact ? null : commissionNote(fees, event.currency),
    },
    ...(fees.commissionTaxPct > 0 ? [{ term: 'Tax on commission', icon: 'receipt', value: `${fees.commissionTaxPct}%` }] : []),
    /**
     * THE CARD FEE IS NOT EVENTSLI'S (owner, 2026-12-05: "differentiate
     * between card tx and Eventsli commission"). It is what Stripe charges for
     * the card payment; the organizer chooses who pays it. The commission
     * above is Eventsli's own and always the organizer's.
     */
    {
      term: 'Card processing fee (Stripe)',
      icon: 'card',
      value: paymentFeeRate(fees, event.currency),
      note: fees.feeBearer === 'buyer'
        ? 'Stripe’s cost of each card payment, not Eventsli’s. Paid by buyers: added to their total.'
        : 'Stripe’s cost of each card payment, not Eventsli’s. Paid by you: taken from your proceeds.',
    },
    ...(fees.eventTaxPct > 0 ? [{
      term: 'Event tax',
      icon: 'receipt',
      value: `${fees.eventTaxPct}%`,
      note: compact ? null : 'Added to the buyer’s total. You remit it.',
    }] : []),
  ];

  if (rich) {
    return (
      <dl className="es-charges">
        {rows.map((row) => (
          <div key={row.term} className="es-charges__row">
            <span className="es-charges__icon" aria-hidden="true"><NavIcon name={row.icon} size={20} /></span>
            <dt className="fx-min0">
              <span className="block font-semibold text-ink">{row.term}</span>
              {row.note && <span className="block text-xs text-muted">{row.note}</span>}
            </dt>
            <dd className="es-charges__value">{row.value}</dd>
          </div>
        ))}
      </dl>
    );
  }

  return (
    <dl className="es-deflist">
      {rows.map((row) => (
        <div key={row.term} className="es-deflist__row">
          <dt className="fx-min0">
            <span className="block text-ink">{row.term}</span>
            {row.note && <span className="block text-xs text-subtle">{row.note}</span>}
          </dt>
          <dd className="es-nums text-right text-ink">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

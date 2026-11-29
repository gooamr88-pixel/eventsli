'use client';

import Link from 'next/link';
import { useApi } from '../../../../hooks/useApi';
import { formatMoney } from '../../../../utils/money';
import { Panel } from '../../../../components/ui/Page';
import MoneySplit from './MoneySplit';

/**
 * The event overview's "Where your money goes" (2026-11-29): the same bar as
 * Fees & payouts, small, with a link to the full statement. Before anything
 * sells it shows what one ticket comes to instead, so the fees are known up
 * front. Quiet if the figures cannot be read — the overview has its own job.
 */
export default function MoneyCard({ eventId }) {
  const { data, error } = useApi(`/events/${eventId}/fees`);
  if (error || !data) return null;
  const { totals: t, currency, examples = [] } = data;
  const link = `/organizer/events/${eventId}/money`;

  if (t.buyersPaidCents > 0) {
    return (
      <Panel icon="coins" title="Where your money goes" action={<Link href={link} className="es-btn es-btn--secondary es-btn--sm">Fees & payouts</Link>}>
        <MoneySplit totals={t} currency={currency} compact />
      </Panel>
    );
  }

  const e = examples[0];
  if (!e) return null;
  return (
    <Panel icon="coins" title="What one ticket comes to" action={<Link href={link} className="es-btn es-btn--secondary es-btn--sm">How fees work</Link>}>
      <p className="text-sm text-muted">
        On a <b className="text-ink es-nums">{formatMoney(e.priceCents, currency)}</b> ticket paid by card, the buyer pays{' '}
        <b className="text-ink es-nums">{formatMoney(e.card.buyerPaysCents, currency)}</b>, Stripe takes about{' '}
        <b className="text-ink es-nums">{formatMoney(e.card.processingCents, currency)}</b>, Eventsli takes{' '}
        <b className="text-ink es-nums">{formatMoney(e.card.eventsliCents, currency)}</b> and you get{' '}
        <b className="text-ink es-nums">{formatMoney(e.card.youGetCents, currency)}</b>.
        {' '}Paid offline, you get <b className="text-ink es-nums">{formatMoney(e.offline.youGetCents, currency)}</b>.
      </p>
    </Panel>
  );
}

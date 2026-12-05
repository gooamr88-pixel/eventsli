'use client';

import Link from 'next/link';
import { useApi } from '../../../../hooks/useApi';
import { formatMoney } from '../../../../utils/money';
import { commissionRate } from '../../../../lib/fees';
import { SectionHeader, Panel } from '../../../../components/ui/Page';
import { Kpi, KpiRow } from '../../../../components/ui/Kpi';
import DataTable from '../../../../components/ui/DataTable';
import { Loading, ErrorNotice } from '../../../../components/Feedback';
import NavIcon from '../../../../components/shell/NavIcon';
import MoneySplit, { share } from './MoneySplit';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * FEES & PAYOUTS (owner, 2026-11-29: "the organizer does not know what Stripe
 * or card fees take and what Eventsli takes — solve professionally").
 *
 *   1. The answer first: of what buyers paid, what you keep, what card
 *      processing took, what Eventsli took — one bar, to scale, with amounts.
 *   2. The statement for each way of selling: card sales (paid out by Stripe)
 *      and offline / door sales (paid to you; Eventsli invoices its part).
 *   3. The rates behind it, in plain words, and what ONE ticket at each of
 *      this event's prices comes to — before anything is sold.
 *
 * Every figure comes from the orders as they were charged (GET
 * /events/:id/fees). Stripe's own fee is an ESTIMATE at Stripe's standard
 * rate — the exact one is in the organizer's Stripe dashboard — and says so.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function Line({ label, note, cents, currency, sign = '', strong = false, tone }) {
  return (
    <div className="es-statement__row" data-strong={strong ? '' : undefined} data-tone={tone}>
      <dt>
        <span className="es-statement__label">{label}</span>
        {note && <span className="es-statement__note">{note}</span>}
      </dt>
      <dd className="es-nums">{sign}{formatMoney(cents, currency)}</dd>
    </div>
  );
}

export default function FeesPayouts({ eventId }) {
  const { data, error, loading, reload } = useApi(`/events/${eventId}/fees`);
  if (error) return <ErrorNotice error={error} onRetry={reload} />;
  if (loading && !data) return <Loading variant="stats" rows={4} label="Working out your fees" />;

  const { currency, card, offline, totals: t, rates, examples = [], channels } = data;
  const sold = t.buyersPaidCents > 0;
  const stripeRate = `${rates.stripePct}% + ${formatMoney(rates.stripeFixedCents, currency)}`;
  const eventsliRate = commissionRate(rates, currency);

  return (
    <div className="fx-stack">
      <SectionHeader
        title="Fees & payouts"
        lede="Everything buyers paid for this event, and where it went: what card processing took, what Eventsli took, and what is yours."
      />

      <Panel icon="coins" title={sold ? 'Where your money went' : 'Nothing sold yet'}
        description={sold
          ? `From ${card.orders + offline.orders} paid ${card.orders + offline.orders === 1 ? 'order' : 'orders'}, as they were charged.`
          : 'Once tickets sell, this shows exactly who took what. Until then, the examples below show what one ticket comes to.'}
      >
        {sold && (
          <div className="fx-stack fx-stack--sm">
            <p className="es-split__headline">
              You keep <b className="es-nums">{formatMoney(t.keepCents, currency)}</b>
              <span> of <span className="es-nums">{formatMoney(t.buyersPaidCents, currency)}</span> buyers paid · {share(t.keepCents, t.buyersPaidCents)}</span>
            </p>
            <MoneySplit totals={t} currency={currency} />
          </div>
        )}
      </Panel>

      {sold && (
        <KpiRow label="Fees at a glance" tiles>
          <Kpi icon="ticket" label="Buyers paid" value={formatMoney(t.buyersPaidCents, currency)} note={t.eventTaxCents ? `Includes ${formatMoney(t.eventTaxCents, currency)} event tax you remit` : 'Tickets, add-ons and any card fee'} />
          <Kpi icon="card" label="Card processing" sub="Stripe" value={formatMoney(t.processingCents, currency)} note={card.orders ? `About ${stripeRate} per card payment` : 'No card sales'} />
          <Kpi icon="percent" label="Eventsli" value={formatMoney(t.eventsliCents, currency)} note={`Commission at ${eventsliRate}`} />
          <Kpi icon="check" iconTone="success" label="You keep" value={formatMoney(t.keepCents, currency)} note={t.buyersPaidCents ? `${share(t.keepCents, t.buyersPaidCents)} of what buyers paid` : null} />
        </KpiRow>
      )}

      <div className="grid gap-[var(--fx-gap)] lg:grid-cols-2">
        <Panel icon="card" title="Card sales" description="Paid online by card. Stripe pays this out to your bank on its usual schedule.">
          {card.orders === 0 ? (
            <p className="text-sm text-muted">{channels?.card ? 'No card sales yet.' : 'This event does not take cards.'}</p>
          ) : (
            <dl className="es-statement">
              <Line label="Buyers paid" note={`${card.orders} ${card.orders === 1 ? 'order' : 'orders'} · ${card.tickets} ${card.tickets === 1 ? 'ticket' : 'tickets'}`} cents={card.buyersPaidCents} currency={currency} />
              {card.refundedCents > 0 && <Line label="Refunded to buyers" cents={card.refundedCents} currency={currency} sign="− " tone="refund" />}
              <Line
                label="Card processing — Stripe"
                note={`Stripe’s fee on each card payment, about ${stripeRate}. Taken by Stripe from your Stripe balance; the exact figure is on each payment in your Stripe dashboard.`}
                cents={card.processingCents} currency={currency} sign="− " tone="card"
              />
              <Line label="Eventsli commission" note={`${eventsliRate}${rates.commissionTaxPct ? ` + ${rates.commissionTaxPct}% tax on it` : ''}, taken when each payment is made.`} cents={card.eventsliCents} currency={currency} sign="− " tone="eventsli" />
              <Line label="Paid out to you by Stripe" cents={card.keepCents} currency={currency} strong tone="keep" />
              {card.buyerFeeCents > 0 && (
                <p className="es-statement__aside">
                  <NavIcon name="info" size={14} /> Buyers paid {formatMoney(card.buyerFeeCents, currency)} in card fees on top of the ticket price, which covered Stripe’s fee.
                </p>
              )}
              {/* Eventsli's commission, when buyers pay it (2026-12-05). */}
              {card.buyerBookingFeeCents > 0 && (
                <p className="es-statement__aside">
                  <NavIcon name="info" size={14} /> Buyers paid {formatMoney(card.buyerBookingFeeCents, currency)} in booking fees on top of the ticket price, which covered the Eventsli commission.
                </p>
              )}
            </dl>
          )}
        </Panel>

        <Panel icon="cash" title="Offline and door sales" description="Zelle, bank transfer, cash — paid to you directly, so there is no card fee.">
          {offline.orders === 0 ? (
            <p className="text-sm text-muted">{channels?.offline ? 'No offline or door sales yet.' : 'No offline or door sales.'}</p>
          ) : (
            <dl className="es-statement">
              <Line label="Buyers paid you" note={`${offline.orders} ${offline.orders === 1 ? 'order' : 'orders'} · ${offline.tickets} ${offline.tickets === 1 ? 'ticket' : 'tickets'}`} cents={offline.buyersPaidCents} currency={currency} />
              <Line label="Eventsli commission" note="You owe this to Eventsli; it is invoiced to you." cents={offline.eventsliCents} currency={currency} sign="− " tone="eventsli" />
              <Line label="Yours to keep" cents={offline.keepCents} currency={currency} strong tone="keep" />
              <p className="es-statement__aside">
                <NavIcon name="receipt" size={14} />
                {offline.owedCents > 0
                  ? <>Still owed to Eventsli: <b className="es-nums">{formatMoney(offline.owedCents, currency)}</b>. <Link href={`/organizer/events/${eventId}/commission`} className="text-accent">See your commission invoices</Link></>
                  : <>Nothing owed to Eventsli right now. <Link href={`/organizer/events/${eventId}/commission`} className="text-accent">Commission invoices</Link></>}
              </p>
            </dl>
          )}
        </Panel>
      </div>

      <Panel icon="info" title="How the fees work" description="The same rules apply to every sale on this event.">
        <dl className="es-feerules">
          <div>
            <dt><NavIcon name="percent" size={18} /> Eventsli commission</dt>
            <dd>
              <b>{eventsliRate}</b> of each paid ticket{rates.commissionTaxPct ? `, plus ${rates.commissionTaxPct}% tax on the commission` : ''}.
              Never on free tickets. By card it is taken automatically; on offline and door sales it is invoiced to you.
              {rates.commissionBearer === 'buyer'
                ? ' On this event the buyer pays it, as a booking fee added at checkout, so it does not come out of your ticket price (except at the door).'
                : ' On this event you pay it: it comes out of your ticket price.'}
            </dd>
          </div>
          <div>
            <dt><NavIcon name="card" size={18} /> Card processing (Stripe)</dt>
            <dd>
              Stripe charges about <b>{stripeRate}</b> on each card payment, on your own Stripe account — Eventsli does not keep any of it.
              {rates.feeBearer === 'buyer'
                ? ' On this event the buyer pays it, as a card fee added at checkout, so it does not come out of your ticket price.'
                : ' On this event you pay it: it comes out of what the buyer paid.'}
              {' '}International cards and currency conversion can cost more; your Stripe dashboard has the exact fee.
            </dd>
          </div>
          <div>
            <dt><NavIcon name="cash" size={18} /> Offline and door sales</dt>
            <dd>No card fee. Only the Eventsli commission applies, invoiced to you after the sale.</dd>
          </div>
          {rates.eventTaxPct > 0 && (
            <div>
              <dt><NavIcon name="receipt" size={18} /> Event tax</dt>
              <dd><b>{rates.eventTaxPct}%</b> added to the buyer’s total. It reaches you with the sale, and it is yours to remit.</dd>
            </div>
          )}
        </dl>
      </Panel>

      {examples.length > 0 && (
        <Panel icon="ticket" title="On one ticket" description="What one ticket at each of this event’s prices comes to, worked out exactly as a sale is charged.">
          <DataTable
            caption="What one ticket comes to"
            rowKey={(r) => r.priceCents}
            rows={examples}
            columns={[
              { key: 'price', label: 'Ticket price', primary: true, render: (r) => <b className="es-nums">{formatMoney(r.priceCents, currency)}</b> },
              { key: 'pays', label: 'Buyer pays by card', align: 'end', render: (r) => <span className="es-nums">{formatMoney(r.card.buyerPaysCents, currency)}</span> },
              { key: 'stripe', label: 'Stripe takes', align: 'end', render: (r) => <span className="es-nums">{formatMoney(r.card.processingCents, currency)}</span> },
              { key: 'eventsli', label: 'Eventsli takes', align: 'end', render: (r) => <span className="es-nums">{formatMoney(r.card.eventsliCents, currency)}</span> },
              { key: 'you', label: 'You get, by card', align: 'end', render: (r) => <b className="es-nums text-ink">{formatMoney(r.card.youGetCents, currency)}</b> },
              { key: 'offline', label: 'You get, paid offline', align: 'end', render: (r) => <span className="es-nums">{formatMoney(r.offline.youGetCents, currency)}</span> },
            ]}
          />
          <p className="mt-2 text-xs text-muted">
            Stripe’s fee is estimated at its standard rate{rates.eventTaxPct ? '; the buyer’s total includes the event tax, which is yours to remit' : ''}.
          </p>
        </Panel>
      )}
    </div>
  );
}

'use client';

import Link from 'next/link';
import { useApi } from '../../hooks/useApi';
import { formatMoney } from '../../utils/money';
import { Panel } from '../../components/ui/Page';
import DataTable from '../../components/ui/DataTable';
import MoneySplit from '../events/[id]/money/MoneySplit';

/**
 * FEES & PAYOUTS, every event at once (owner, 2026-11-29: "the organizer does
 * not know what Stripe or card fees take and what Eventsli takes").
 *
 * All time, in the currency the dashboard is showing: of everything buyers
 * paid, what card processing took, what Eventsli took and what the organizer
 * kept — then the same per event, each linking to its full statement.
 * Renders nothing until something has sold.
 */
export default function FeesOverview({ currency }) {
  const { data } = useApi('/organizer/fees');
  const cur = data?.currencies?.[currency] ? currency : Object.keys(data?.currencies || {})[0];
  const block = cur ? data.currencies[cur] : null;
  if (!block || !block.totals.buyersPaidCents) return null;
  const rows = (data.events || []).filter((e) => e.currency === cur).slice(0, 8);

  return (
    <Panel
      icon="coins"
      title="Fees & payouts"
      description={`All time, in ${cur}: everything buyers paid, and who took what — card processing (Stripe), Eventsli, and you.`}
    >
      <div className="fx-stack">
        <MoneySplit totals={block.totals} currency={cur} />
        <DataTable
          caption="Fees and payouts per event"
          rows={rows}
          columns={[
            {
              key: 'event',
              label: 'Event',
              primary: true,
              render: (e) => <Link href={`/organizer/events/${e.id}/money`} className="fx-break text-ink hover:text-accent">{e.title}</Link>,
            },
            { key: 'paid', label: 'Buyers paid', align: 'end', render: (e) => <span className="es-nums">{formatMoney(e.buyersPaidCents, cur)}</span> },
            { key: 'stripe', label: 'Stripe', align: 'end', render: (e) => <span className="es-nums">{formatMoney(e.processingCents, cur)}</span> },
            { key: 'eventsli', label: 'Eventsli', align: 'end', render: (e) => <span className="es-nums">{formatMoney(e.eventsliCents, cur)}</span> },
            { key: 'keep', label: 'You keep', align: 'end', render: (e) => <b className="es-nums text-ink">{formatMoney(e.keepCents, cur)}</b> },
          ]}
        />
      </div>
    </Panel>
  );
}

'use client';

import { useState } from 'react';
import { post } from '../../../../utils/apiClient';
import { describeError } from '../../../../utils/errors';
import { formatMoney } from '../../../../utils/money';
import { formatEventTime } from '../../../../lib/eventTime';
import { centsToInput, parseMoneyToCents } from '../../../../lib/moneyInput';
import { useApi } from '../../../../hooks/useApi';
import { useToast } from '../../../../components/ui/Toast';
import { useConfirm } from '../../../../components/ui/Confirm';
import { SectionHeader, Panel } from '../../../../components/ui/Page';
import { Kpi, KpiRow } from '../../../../components/ui/Kpi';
import NavIcon from '../../../../components/shell/NavIcon';
import { Loading, ErrorNotice, Notice } from '../../../../components/Feedback';
import { useEventContext } from '../EventContext';
import Reservations from './Reservations';
import PaymentLog from './PaymentLog';
import DownloadMenu from '../../../../components/ui/DownloadMenu';
import { exportReservations } from './offlineExport';
import { useOrganizerEvents } from '../../../nav/OrganizerEvents';
import { useNowMinute } from '../../../../hooks/useNowMinute';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * OFFLINE PAYMENTS (phase 2) — buyers who reserved online and pay you directly.
 *
 * Awaiting first: each shows what to expect, the reference the buyer was told
 * to quote, and the deadline after which the seats go back on sale on their
 * own. "Mark as paid" asks for the amount received and records EXACTLY the
 * amount owed — the server refuses more or less, and a second click (or a
 * colleague clicking at the same moment) returns the first answer. Only then
 * are the tickets issued and emailed.
 *
 * Everything that happens here is in the payment log at the bottom.
 *
 * REDONE 2026-11-29 (owner: "very weak in design", "I cannot download /
 * archive / delete"): totals at the top, the history as a filterable table
 * with ticks, archive and delete (Reservations.jsx), the log as a timeline
 * (PaymentLog.jsx), and Excel / CSV downloads of either.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default function OfflinePayments({ eventId }) {
  const event = useEventContext()?.event;
  const list = useApi(`/events/${eventId}/offline-payments`);
  const audit = useApi(`/events/${eventId}/payment-audit`);
  // The sidebar's count of payments awaiting approval moves with them.
  const sidebar = useOrganizerEvents();
  const reload = () => { list.reload(); audit.reload(); sidebar.reload?.(); };

  if (list.error) return <ErrorNotice error={list.error} onRetry={list.reload} />;
  if (!list.data) return <Loading variant="stats" rows={4} label="Loading offline payments" />;

  const payments = list.data.payments || [];
  const awaiting = payments.filter((p) => p.status === 'awaiting');
  const tz = event?.timezone;
  const currency = payments[0]?.currency || event?.currency || 'USD';
  const sum = (rows) => rows.reduce((n, p) => n + (Number(p.amountCents) || 0), 0);
  const paid = payments.filter((p) => p.status === 'paid');
  const undone = payments.filter((p) => p.status === 'refunded' || p.status === 'voided');
  const lapsed = payments.filter((p) => p.status === 'cancelled' || p.status === 'expired');

  return (
    <div className="fx-stack">
      <SectionHeader
        title="Offline payments"
        lede="Buyers who reserved online and pay you directly — Zelle, bank transfer, cash. Mark each one paid when the money arrives; their tickets are issued then."
        actions={(
          <DownloadMenu
            label="Download all"
            disabled={!payments.length}
            onDownload={(format) => exportReservations({ event, rows: payments, format, label: 'all' })}
          />
        )}
      />

      {!list.data.enabled && (
        <Notice tone="info" title="Offline checkout is not switched on for Eventsli yet.">
          <p>Until it is, buyers cannot reserve and pay you online. Sales you take yourself still go under Door sales.</p>
        </Notice>
      )}

      {/* At a glance (2026-11-29): what came in, what is still owed to you. */}
      <KpiRow label="Offline payments at a glance" tiles>
        <Kpi icon="check" iconTone="success" label="Collected" value={formatMoney(sum(paid), currency)} note={`${paid.length} paid ${paid.length === 1 ? 'reservation' : 'reservations'}`} />
        <Kpi
          icon="clock"
          label="Waiting for payment"
          value={formatMoney(sum(awaiting), currency)}
          note={awaiting.length ? `${awaiting.length} holding seats now` : 'Nothing waiting'}
        />
        <Kpi icon="undo" label="Refunded & voided" value={formatMoney(sum(undone), currency)} note={`${undone.length} ${undone.length === 1 ? 'sale' : 'sales'} undone`} />
        <Kpi icon="ban" label="Cancelled & expired" value={lapsed.length} note="Never paid — seats went back on sale" />
      </KpiRow>

      <Panel icon="clock" title={`Waiting for payment (${awaiting.length})`} description="Check the money has arrived, then mark it paid. Unpaid reservations end by themselves at their deadline.">
        {awaiting.length === 0 ? (
          <p className="text-sm text-muted">Nothing is waiting for payment.</p>
        ) : (
          <ul className="fx-stack fx-stack--sm">
            {awaiting.map((p) => <AwaitingRow key={p.id} eventId={eventId} payment={p} tz={tz} onDone={reload} />)}
          </ul>
        )}
      </Panel>

      <Reservations eventId={eventId} event={event} payments={payments} onChanged={reload} />

      <PaymentLog audit={audit} event={event} />
    </div>
  );
}

/** One unpaid reservation, with Mark as paid and Cancel. */
function AwaitingRow({ eventId, payment, tz, onDone }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(centsToInput(payment.amountCents, payment.currency));
  const [reference, setReference] = useState('');
  // One key per confirmation being entered: a double click sends the same one.
  const [confirmKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const cents = parseMoneyToCents(amount, payment.currency);
  const exact = cents === payment.amountCents;

  async function markPaid(e) {
    e.preventDefault();
    if (!exact) return;
    setBusy(true);
    setError(null);
    try {
      await post(`/events/${eventId}/offline-payments/${payment.id}/confirm`,
        { amountCents: cents, reference: reference.trim() || undefined, confirmKey }, { noRedirect: true });
      toast.success('Marked as paid. The tickets were issued and emailed to the buyer.');
      onDone();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  async function cancel() {
    const answer = await confirm({
      title: 'Cancel this reservation?',
      tone: 'danger',
      body: <p>The seats go back on sale and the buyer is told by email. If they already paid you, return the money.</p>,
      confirmLabel: 'Cancel reservation',
      reason: { label: 'A note for the buyer (optional)', minLength: 0, maxLength: 300 },
    });
    if (!answer) return;
    try {
      await post(`/events/${eventId}/offline-payments/${payment.id}/cancel`, { reason: answer.reason || undefined }, { noRedirect: true });
      toast.success('Reservation cancelled.');
      onDone();
    } catch (err) {
      toast.error(describeError(err).recovery || 'That could not be cancelled.');
    }
  }

  /* REDESIGNED (owner, 2026-11-24: "the design is very weak"). Who and how
     much first, large; then the three facts an organizer checks — the
     reference, the deadline, what the buyer did — and the receipt; the
     actions on their own row. "Ready to confirm" once the buyer says sent
     and the receipt is in. */
  const name = payment.buyer.name || payment.buyer.email || 'A buyer';
  const initials = String(name).split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
  const ready = Boolean(payment.buyerSentAt && payment.proof);
  const missingReceipt = !payment.proof && payment.proofRequired;
  return (
    <li className="es-opay" data-ready={ready ? 'true' : undefined}>
      <div className="es-opay__top">
        <div className="es-opay__who">
          <span className="es-opay__avatar" aria-hidden="true">{initials}</span>
          <div className="fx-min0">
            <p className="es-opay__name">{name}</p>
            <p className="es-opay__contact">
              {[payment.buyer.email, payment.buyer.phone].filter(Boolean).join(' · ') || 'No contact details'}
            </p>
          </div>
        </div>
        <div className="es-opay__amount">
          {ready && <span className="es-opay__ready"><NavIcon name="check" size={14} /> Ready to confirm</span>}
          <b className="es-nums">{formatMoney(payment.amountCents, payment.currency)}</b>
          <span>via {payment.method || 'offline payment'}</span>
        </div>
      </div>

      <dl className="es-opay__facts">
        <div>
          <dt>Reference</dt>
          <dd className="es-opay__ref es-nums">{payment.reference}</dd>
        </div>
        <div>
          <dt>Pay by</dt>
          <dd>{formatEventTime(payment.dueAt, tz)} <DueIn dueAt={payment.dueAt} /></dd>
        </div>
        <div>
          <dt>Buyer</dt>
          {/* The buyer pressed "I've sent the payment" (2026-11-24): check for it. */}
          <dd>
            {payment.buyerSentAt
              ? <span className="es-opay__chip es-opay__chip--ok"><NavIcon name="check" size={13} /> Says sent · {formatEventTime(payment.buyerSentAt, tz)}</span>
              : <span className="es-opay__chip">Not marked as sent yet</span>}
          </dd>
        </div>
        <div>
          <dt>Receipt</dt>
          {/* Proof of payment (2026-11-24): the buyer's transfer receipt. */}
          <dd>
            {payment.proof
              ? <span className="es-opay__chip es-opay__chip--ok"><NavIcon name="receipt" size={13} /> Received · {formatEventTime(payment.proof.uploadedAt, tz)}</span>
              : <span className={`es-opay__chip${missingReceipt ? ' es-opay__chip--bad' : ''}`}>{missingReceipt ? 'Required — not uploaded yet' : 'None uploaded'}</span>}
          </dd>
        </div>
      </dl>

      <div className="es-opay__actions">
        {payment.proof?.url && (
          <a href={payment.proof.url} target="_blank" rel="noreferrer" className="es-btn es-btn--secondary es-btn--sm">
            <NavIcon name="external" size={16} /> View the receipt<span className="sr-only"> (opens in a new tab)</span>
          </a>
        )}
        <span className="es-opay__spacer" />
        <button type="button" className="es-btn es-btn--ghost es-btn--sm" onClick={cancel}>Cancel reservation</button>
        <button type="button" className="es-btn es-btn--primary es-btn--sm" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <NavIcon name="check" size={16} /> Mark as paid
        </button>
      </div>

      {open && (
        <form onSubmit={markPaid} className="es-opay__confirm fx-stack fx-stack--sm">
          <p className="es-opay__confirm-title">Confirm the payment you received</p>
          <div className="fx-grid fx-grid--2">
            <label className="fx-stack fx-stack--sm gap-1.5 text-sm text-ink">
              Amount received ({payment.currency})
              <input className="es-input es-nums" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
            </label>
            <label className="fx-stack fx-stack--sm gap-1.5 text-sm text-ink">
              Their payment reference (optional)
              <input className="es-input" value={reference} maxLength={120} onChange={(e) => setReference(e.target.value)} placeholder="e.g. the transfer ID" />
            </label>
          </div>
          {!exact && cents !== null && (
            <p className="text-sm text-danger" role="status">
              Mark it paid only for exactly {formatMoney(payment.amountCents, payment.currency)}. If more arrived, return the difference; if less, wait for the rest.
            </p>
          )}
          {error && <p className="text-sm text-danger" role="alert">{describeError(error).recovery || error.message}</p>}
          <div>
            <button type="submit" className="es-btn es-btn--primary es-btn--sm" disabled={busy || !exact}>
              {busy ? 'Issuing tickets…' : 'Confirm payment and issue tickets'}
            </button>
          </div>
        </form>
      )}
    </li>
  );
}

/** "in 2 days", "in 5 h", "overdue" — beside the deadline, to the minute. */
function DueIn({ dueAt }) {
  const now = useNowMinute();
  if (now == null || !dueAt) return null;
  const mins = Math.floor((new Date(dueAt).getTime() - now) / 60_000);
  if (mins <= 0) return <span className="es-opay__due es-opay__due--late">overdue</span>;
  const label = mins >= 1440 ? `in ${Math.floor(mins / 1440)} day${mins >= 2880 ? 's' : ''}`
    : mins >= 60 ? `in ${Math.floor(mins / 60)} h` : `in ${mins} min`;
  return <span className={`es-opay__due${mins < 360 ? ' es-opay__due--soon' : ''}`}>{label}</span>;
}

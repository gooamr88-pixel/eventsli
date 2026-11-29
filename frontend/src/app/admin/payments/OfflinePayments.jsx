'use client';

import { useState } from 'react';
import Link from 'next/link';
import { formatMoney } from '../../utils/money';
import { formatEventTime } from '../../lib/eventTime';
import { useApi } from '../../hooks/useApi';
import { PageHeader, Panel } from '../../components/ui/Page';
import { Segmented, SearchBox, Pagination } from '../../components/ui/Filters';
import DataTable from '../../components/ui/DataTable';
import { Kpi, KpiRow } from '../../components/ui/Kpi';
import { Loading, ErrorNotice, Notice } from '../../components/Feedback';
import { post } from '../../utils/apiClient';
import { messageFor } from '../../utils/errors';
import { useToast } from '../../components/ui/Toast';
import { useConfirm } from '../../components/ui/Confirm';
import MoreActions, { MoreItem, MoreDivider } from '../../components/ui/MoreActions';
import DownloadMenu from '../../components/ui/DownloadMenu';
import { exportFiltered, exportRows } from './paymentsExport';
import NavIcon from '../../components/shell/NavIcon';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * EVERY PAYMENT TAKEN OUTSIDE STRIPE (2026-11-29).
 *
 * Owner: an organizer sold tables by Zelle and "we do not have any commission
 * on him or any logs in admin dashboard". Each "Mark as paid" already booked
 * Eventsli's commission as owed and wrote an audit trail, but only the
 * organizer could see either. This is the admin's view: every reservation, who
 * confirmed it and when, and the commission it owes — which is then invoiced
 * from Commission invoices › Ready to invoice.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const STATUSES = [
  { value: '', label: 'All' },
  { value: 'paid', label: 'Paid' },
  { value: 'awaiting', label: 'Awaiting payment' },
  { value: 'expired', label: 'Expired' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'voided', label: 'Voided' },
  { value: 'refunded', label: 'Refunded' },
];

const PILL = {
  paid: 'es-pill es-pill--success',
  awaiting: 'es-pill es-pill--warning',
  voided: 'es-pill es-pill--danger',
  refunded: 'es-pill es-pill--danger',
};
const STATUS_LABEL = Object.fromEntries(STATUSES.filter((s) => s.value).map((s) => [s.value, s.label]));

const ACTION_LABEL = {
  'offline.reserved': 'Reserved — waiting for the buyer to pay',
  'offline.proof_uploaded': 'Buyer uploaded a receipt',
  'offline.buyer_sent': 'Buyer said the payment was sent',
  'offline.confirmed': 'Marked as paid — tickets issued, commission owed',
  'offline.cancelled': 'Cancelled',
  'offline.expired': 'Expired — the deadline passed',
  'offline.voided': 'Voided — commission reversed',
  'offline.refunded': 'Refunded — commission reversed',
  'order.voided': 'Order voided — commission reversed',
  'order.refunded': 'Order refunded — commission reversed',
};

/**
 * One figure per currency, ONE PER LINE — CAD and USD are never summed. A
 * currency with nothing in it is left out (2026-11-29: "$2,450.00 · CA$0.0"
 * ran off the tile); if every one is zero, the busiest currency's zero shows.
 */
function perCurrency(byCurrency, key) {
  const entries = Object.entries(byCurrency || {});
  if (!entries.length) return '—';
  const shown = entries.filter(([, t]) => Number(t[key]) > 0);
  const lines = shown.length
    ? shown
    : [[...entries].sort((a, b) => Number(b[1].paidCents || 0) - Number(a[1].paidCents || 0))[0]];
  return lines.map(([currency, t]) => (
    <span key={currency} className="block">{formatMoney(t[key], currency)}</span>
  ));
}

/** "1.5%", "1.5% + $0.50 a ticket", or "0%". */
function rateText(pct, fixedCents, currency) {
  const p = `${Number(pct) || 0}%`;
  return fixedCents > 0 ? `${p} + ${formatMoney(fixedCents, currency)} a ticket` : p;
}

const ARCHIVE_VIEWS = [
  { value: 'exclude', label: 'Active' },
  { value: 'only', label: 'Archived' },
  { value: 'include', label: 'Both' },
];

/** Deletable: never took money — cancelled or expired, no order. */
const deletable = (r) => ['cancelled', 'expired'].includes(r.status) && !r.orderId;

const who = (p) => (p ? [p.name, p.email && `(${p.email})`].filter(Boolean).join(' ') : null);

export default function OfflinePayments({ initialOrganizerId = '', eventId = '' }) {
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [organizerId, setOrganizerId] = useState(initialOrganizerId);
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState(null);
  // Archive and delete (2026-11-29: "I cannot download / archive / delete").
  const [archived, setArchived] = useState('exclude');
  const [picked, setPicked] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const confirm = useConfirm();

  const query = new URLSearchParams({ limit: '25', page: String(page) });
  if (archived !== 'exclude') query.set('archived', archived);
  if (status) query.set('status', status);
  if (organizerId) query.set('organizerId', organizerId);
  if (eventId) query.set('eventId', eventId);
  if (search) query.set('q', search);
  const { data, error, loading, reload } = useApi(`/admin/offline-payments?${query}`, { raw: true });
  const organizers = useApi('/admin/organizers?limit=200&sort=display_name&order=asc', { raw: true });
  const rows = data?.data || [];
  const totals = data?.meta?.totals;
  const open = rows.find((r) => r.id === openId) || null;
  const ticked = rows.filter((r) => picked.has(r.id));
  const allTicked = rows.length > 0 && rows.every((r) => picked.has(r.id));
  const toggle = (id) => setPicked((x) => { const n = new Set(x); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleAll = () => setPicked(allTicked ? new Set() : new Set(rows.map((r) => r.id)));
  const reset = () => { setPicked(new Set()); setPage(1); };

  async function archive(list, on) {
    const ids = list.filter((r) => r.status !== 'awaiting').map((r) => r.id);
    if (!ids.length) { toast.error('A reservation still waiting for payment cannot be archived.'); return; }
    setBusy(true);
    try {
      const r = await post('/admin/offline-payments/archive', { ids, archived: on }, { noRedirect: true });
      toast.success(`${r.changed} ${r.changed === 1 ? 'reservation' : 'reservations'} ${on ? 'archived' : 'restored'}.`);
      setPicked(new Set());
      reload();
    } catch (err) { toast.error(messageFor(err)); } finally { setBusy(false); }
  }

  async function remove(list) {
    const ok = list.filter(deletable);
    if (!ok.length) { toast.error('Only cancelled or expired reservations can be deleted — they never took money. Archive the others.'); return; }
    const answer = await confirm({
      title: ok.length === 1 ? 'Delete this reservation?' : `Delete ${ok.length} reservations?`,
      tone: 'danger',
      body: (
        <>
          <p>{ok.length === 1 ? `${ok[0].buyer?.name || 'This buyer'}’s ${ok[0].status} reservation (${ok[0].reference})` : `${ok.length} cancelled or expired reservations`} will be removed for good. None of them took money.</p>
          {list.length > ok.length && <p>{list.length - ok.length} ticked {list.length - ok.length === 1 ? 'one is a sale record and stays' : 'are sale records and stay'}.</p>}
          <p>The organizer’s payment log and the audit log keep a line for each, with your name and reason.</p>
        </>
      ),
      confirmLabel: ok.length === 1 ? 'Delete reservation' : `Delete ${ok.length}`,
      reason: { label: 'Why?', minLength: 5, maxLength: 300 },
    });
    if (!answer) return;
    setBusy(true);
    try {
      const r = await post('/admin/offline-payments/delete', { ids: ok.map((x) => x.id), reason: answer.reason, confirm: 'DELETE' }, { noRedirect: true });
      toast.success(`${r.deleted} ${r.deleted === 1 ? 'reservation' : 'reservations'} deleted.`);
      setPicked(new Set());
      reload();
    } catch (err) { toast.error(messageFor(err)); } finally { setBusy(false); }
  }

  return (
    <div className="fx-stack">
      <PageHeader
        eyebrow="Money"
        icon="bank"
        title="Offline payments"
        lede="Every payment an organizer took outside the card checkout — Zelle, bank transfer, cash — with who confirmed it and the commission it owes Eventsli."
        actions={(
          <>
            <Link href="/admin/invoices" className="es-btn es-btn--secondary es-btn--sm">Commission invoices</Link>
            <DownloadMenu label="Download" onDownload={(format) => exportFiltered(query, format)} />
          </>
        )}
      />

      {totals && (
        <KpiRow label="Offline payments at a glance" tiles>
          <Kpi icon="check" label="Paid" value={perCurrency(totals.byCurrency, 'paidCents')} note={`${totals.byStatus?.paid ?? 0} confirmed by organizers`} iconTone="success" />
          <Kpi
            icon="percent"
            label="Commission owed"
            value={perCurrency(totals.byCurrency, 'commissionCents')}
            note="On paid ones — invoiced from Commission invoices"
            href="/admin/invoices"
          />
          <Kpi icon="clock" label="Awaiting payment" value={perCurrency(totals.byCurrency, 'awaitingCents')} note={`${totals.byStatus?.awaiting ?? 0} reservations holding seats`} />
          <Kpi icon="list" label="All reservations" value={(totals.count ?? 0).toLocaleString()} note="Every state, these filters" />
        </KpiRow>
      )}

      {totals?.noCommission?.length > 0 && (
        <Notice tone="danger" title="Paid sales that earned Eventsli no commission">
          <p>
            These events were set to 0% commission when the organizer marked the payments as paid, so nothing is owed on
            them. Set the commission on each event under <strong>Fees, tax and commission</strong>. That applies to sales from then on; sales
            already made keep the rate they were sold at.
          </p>
          <ul className="fx-stack fx-stack--sm mt-2">
            {totals.noCommission.map((u) => (
              <li key={u.eventId}>
                <Link href={`/admin/events/${u.eventId}`} className="text-accent">{u.title || 'Event'}</Link>
                {' — '}{u.count} paid {u.count === 1 ? 'sale' : 'sales'}, {formatMoney(u.paidCents, u.currency)}.
                {' '}Commission now: <strong>{rateText(u.commissionPct, u.commissionFixedCents, u.currency)}</strong>
                {u.commissionPct === 0 && !u.commissionFixedCents ? ' — future sales will not be charged either.' : '.'}
              </li>
            ))}
          </ul>
        </Notice>
      )}

      <div className="es-restools">
        <Segmented label="Status" value={status} onChange={(v) => { setStatus(v); reset(); }} options={STATUSES} />
        <Segmented label="Archive" value={archived} onChange={(v) => { setArchived(v); reset(); }} options={ARCHIVE_VIEWS} />
      </div>

      <div className="es-invfilters">
        <label className="es-selectfield">
          <span className="sr-only">Organizer</span>
          <NavIcon name="users" size={20} />
          <select className="es-input" value={organizerId} onChange={(e) => { setOrganizerId(e.target.value); setPage(1); }}>
            <option value="">All organizers</option>
            {(organizers.data?.data || []).map((o) => <option key={o.id} value={o.id}>{o.displayName}</option>)}
          </select>
        </label>
        <SearchBox
          label="Search offline payments"
          placeholder="Buyer, reference or event title"
          value={search}
          onSearch={(v) => { setSearch(v); setPage(1); }}
        />
      </div>

      {error ? (
        <ErrorNotice error={error} onRetry={reload} />
      ) : loading && !data ? (
        <Loading variant="list" rows={4} label="Loading offline payments" />
      ) : rows.length === 0 ? (
        <Panel icon="bank" title={status || organizerId || search || archived !== 'exclude' ? 'Nothing matches these filters.' : 'No offline payments yet.'}>
          <p className="text-sm text-muted">
            They appear here as soon as a buyer reserves to pay an organizer directly.
          </p>
        </Panel>
      ) : (
        <>
          {ticked.length > 0 && (
            <div className="es-bulkbar" role="region" aria-label="Ticked reservations">
              <span className="es-bulkbar__count">{ticked.length} selected</span>
              {ticked.some((r) => !r.archivedAt && r.status !== 'awaiting') && (
                <button type="button" className="es-btn es-btn--sm" disabled={busy} onClick={() => archive(ticked.filter((r) => !r.archivedAt), true)}>
                  <NavIcon name="archive" size={15} /> Archive
                </button>
              )}
              {ticked.some((r) => r.archivedAt) && (
                <button type="button" className="es-btn es-btn--sm" disabled={busy} onClick={() => archive(ticked.filter((r) => r.archivedAt), false)}>
                  <NavIcon name="undo" size={15} /> Restore
                </button>
              )}
              <button type="button" className="es-btn es-btn--sm" disabled={busy} onClick={() => exportRows(ticked)}>
                <NavIcon name="download" size={15} /> Excel
              </button>
              <button type="button" className="es-btn es-btn--danger es-btn--sm" disabled={busy || !ticked.some(deletable)} onClick={() => remove(ticked)}>
                <NavIcon name="trash" size={15} /> Delete
              </button>
              <button type="button" className="es-btn es-btn--sm" onClick={() => setPicked(new Set())}>Clear</button>
            </div>
          )}
          <label className="es-selectall">
            <input type="checkbox" className="es-tick" checked={allTicked} onChange={toggleAll} />
            Select all {rows.length} on this page
          </label>
          <DataTable
            caption="Offline payments"
            rows={rows}
            columns={[
              {
                key: 'pick',
                label: 'Select',
                hideLabel: true,
                render: (r) => (
                  <input type="checkbox" className="es-tick" checked={picked.has(r.id)} onChange={() => toggle(r.id)}
                    aria-label={`Select ${r.buyer?.name || 'buyer'}, ${r.reference}`} />
                ),
              },
              {
                key: 'buyer',
                label: 'Buyer',
                primary: true,
                render: (r) => (
                  <span className="fx-stack fx-stack--sm gap-0.5">
                    <span className="text-ink">{r.buyer?.name || 'Buyer'}</span>
                    <span className="text-sm text-muted">
                      <span className="font-mono">{r.reference}</span>
                      {r.method ? ` · ${r.method}` : ''}
                      {r.tickets ? ` · ${r.tickets} ${r.tickets === 1 ? 'ticket' : 'tickets'}` : ''}
                    </span>
                  </span>
                ),
              },
              {
                key: 'event',
                label: 'Event',
                render: (r) => (
                  <span className="fx-stack fx-stack--sm gap-0.5">
                    {r.event?.title
                      ? <Link href={`/admin/events/${r.event.id}`} className="fx-break text-ink hover:text-accent">{r.event.title}</Link>
                      : <span className="text-ink">Event</span>}
                    <span className="text-sm text-muted">{r.organizer?.name}</span>
                  </span>
                ),
              },
              {
                key: 'amount',
                label: 'Amount',
                align: 'end',
                render: (r) => <span className="es-nums text-ink">{formatMoney(r.amountCents, r.currency)}</span>,
              },
              {
                key: 'commission',
                label: 'Commission',
                align: 'end',
                render: (r) => (
                  <span className="fx-stack fx-stack--sm items-end gap-0.5">
                    <span className={`es-nums ${r.commissionOwed ? 'text-ink' : 'text-muted line-through'}`}>
                      {formatMoney(r.commissionCents, r.currency)}
                    </span>
                    {r.commissionOwed && r.commissionCents === 0 ? (
                      <span className="text-xs text-danger">Sold at 0%</span>
                    ) : r.event?.commissionPct !== undefined && (
                      <span className="text-xs text-muted">
                        Event at {rateText(r.event.commissionPct, r.event.commissionFixedCents, r.currency)}
                      </span>
                    )}
                  </span>
                ),
              },
              {
                key: 'status',
                label: 'Status',
                wide: true,
                render: (r) => (
                  <span className="fx-stack fx-stack--sm gap-0.5">
                    <span className="fx-row gap-1">
                      <span className={PILL[r.status] || 'es-pill'}>{STATUS_LABEL[r.status] || r.status}</span>
                      {r.archivedAt && <span className="es-pill">Archived</span>}
                    </span>
                    <span className="text-xs text-muted">
                      {r.confirmedAt
                        ? `Confirmed by ${who(r.confirmedBy) || 'the organizer'} · ${formatEventTime(r.confirmedAt, r.event?.timezone)}`
                        : r.status === 'awaiting'
                          ? `Due ${formatEventTime(r.dueAt, r.event?.timezone)}${r.buyerSentAt ? ' · buyer says sent' : ''}`
                          : `Reserved ${formatEventTime(r.createdAt, r.event?.timezone)}`}
                    </span>
                    {r.closeReason && <span className="text-xs text-muted">{r.closeReason}</span>}
                  </span>
                ),
              },
              {
                key: 'actions',
                label: 'Actions',
                hideLabel: true,
                align: 'end',
                render: (r) => (
                  <span className="fx-row justify-end gap-1">
                    <button
                      type="button"
                      className="es-btn es-btn--ghost es-btn--sm"
                      aria-expanded={openId === r.id}
                      onClick={() => setOpenId(openId === r.id ? null : r.id)}
                    >
                      {openId === r.id ? 'Hide history' : 'History'}
                    </button>
                    <MoreActions compact align="end" srLabel={`More for ${r.buyer?.name || 'this reservation'}, ${r.reference}`}>
                      {r.status !== 'awaiting' && (r.archivedAt
                        ? <MoreItem icon="undo" onClick={() => archive([r], false)}>Restore from archive</MoreItem>
                        : <MoreItem icon="archive" onClick={() => archive([r], true)}>Archive</MoreItem>)}
                      <MoreItem icon="download" onClick={() => exportRows([r])}>Download (Excel)</MoreItem>
                      {deletable(r) && (
                        <>
                          <MoreDivider />
                          <MoreItem icon="trash" tone="danger" onClick={() => remove([r])}>Delete…</MoreItem>
                        </>
                      )}
                    </MoreActions>
                  </span>
                ),
              },
            ]}
          />
          <Pagination pagination={data.pagination} onPage={setPage} />
        </>
      )}

      {open && <History row={open} onClose={() => setOpenId(null)} />}
    </div>
  );
}

/** One reservation's trail, oldest first, from the append-only payment log. */
function History({ row, onClose }) {
  const { data, error, loading, reload } = useApi(`/admin/offline-payments/${row.id}`);
  return (
    <Panel
      icon="list"
      title={`History — ${row.reference}`}
      description={`${row.buyer?.name || 'Buyer'} · ${formatMoney(row.amountCents, row.currency)} · ${row.event?.title || ''}`}
      action={<button type="button" className="es-btn es-btn--ghost es-btn--sm" onClick={onClose}>Close</button>}
    >
      {error ? (
        <ErrorNotice error={error} onRetry={reload} />
      ) : loading && !data ? (
        <Loading variant="list" rows={3} label="Loading the history" />
      ) : (
        <div className="fx-stack fx-stack--sm">
          <ol className="fx-stack fx-stack--sm text-sm">
            {(data?.history || []).map((h) => (
              <li key={h.id} className="fx-stack gap-0.5">
                <span className="text-ink">{ACTION_LABEL[h.action] || h.action}</span>
                <span className="text-xs text-muted">
                  {formatEventTime(h.at, row.event?.timezone)}
                  {h.actor ? ` · ${who(h.actor)}` : h.role ? ` · ${h.role}` : ''}
                  {h.amountCents !== null && h.currency ? ` · ${formatMoney(h.amountCents, h.currency)}` : ''}
                  {h.details?.reference ? ` · ref ${h.details.reference}` : ''}
                  {h.details?.commission_cents !== undefined && h.currency
                    ? ` · commission ${formatMoney(Number(h.details.commission_cents), h.currency)}` : ''}
                </span>
                {h.reason && <span className="text-xs text-muted">{h.reason}</span>}
              </li>
            ))}
            {!data?.history?.length && <li className="text-muted">Nothing logged.</li>}
          </ol>
          {data?.receiptUrl && (
            <a href={data.receiptUrl} target="_blank" rel="noreferrer noopener" className="text-sm text-accent">
              View the buyer&rsquo;s receipt <span className="sr-only">(opens in a new tab)</span>
            </a>
          )}
        </div>
      )}
    </Panel>
  );
}

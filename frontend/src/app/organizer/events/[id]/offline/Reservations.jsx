'use client';

import { useState } from 'react';
import { post } from '../../../../utils/apiClient';
import { messageFor } from '../../../../utils/errors';
import { formatMoney } from '../../../../utils/money';
import { formatEventTime } from '../../../../lib/eventTime';
import { useToast } from '../../../../components/ui/Toast';
import { useConfirm } from '../../../../components/ui/Confirm';
import { Panel } from '../../../../components/ui/Page';
import { Segmented, SearchBox } from '../../../../components/ui/Filters';
import DataTable from '../../../../components/ui/DataTable';
import MoreActions, { MoreItem, MoreDivider } from '../../../../components/ui/MoreActions';
import NavIcon from '../../../../components/shell/NavIcon';
import { useOrderUndo } from './OrderUndo';
import DownloadMenu from '../../../../components/ui/DownloadMenu';
import { STATUS_LABEL, exportReservations } from './offlineExport';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * EVERY RESERVATION THAT IS NOT WAITING (2026-11-29: "very weak in design",
 * "I cannot download / archive / delete").
 *
 * A filter by state (with counts), a search, and a tick on every row. Ticked
 * rows get a bar: Archive, Restore, Delete, Download. Each row has its own
 * menu too: the receipt, Refund and Void for a paid one, Archive, Delete.
 *
 *   ARCHIVE  hides a closed reservation from this list; nothing changes, and
 *            "Archived" brings it back.
 *   DELETE   only a cancelled or expired one — it never took money. A paid,
 *            refunded or voided one is a sale record: archive it instead.
 * Both are in the payment log, with who did it.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'paid', label: 'Paid' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'expired', label: 'Expired' },
  { value: 'undone', label: 'Refunded & voided' },
  { value: 'archived', label: 'Archived' },
];

const PILL = {
  paid: 'es-pill--success',
  expired: '',
  cancelled: '',
  voided: 'es-pill--danger',
  refunded: 'es-pill--danger',
};

const deletable = (p) => ['cancelled', 'expired'].includes(p.status) && !p.orderId;

function matches(p, filter) {
  if (filter === 'archived') return Boolean(p.archivedAt);
  if (p.archivedAt) return false;
  if (filter === 'all') return true;
  if (filter === 'undone') return p.status === 'voided' || p.status === 'refunded';
  return p.status === filter;
}

function searchHit(p, q) {
  if (!q) return true;
  const text = [p.buyer?.name, p.buyer?.email, p.buyer?.phone, p.reference, p.method, p.paymentReference, p.closeReason]
    .filter(Boolean).join(' ').toLowerCase();
  return text.includes(q.toLowerCase());
}

const initials = (name) => String(name || '?').split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
const person = (p) => (p ? p.name || p.email || 'someone' : 'someone');

export default function Reservations({ eventId, event, payments, onChanged }) {
  const toast = useToast();
  const confirm = useConfirm();
  const undo = useOrderUndo(eventId, onChanged);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const tz = event?.timezone;

  const closed = payments.filter((p) => p.status !== 'awaiting');
  const count = (f) => closed.filter((p) => matches(p, f)).length;
  const rows = closed.filter((p) => matches(p, filter) && searchHit(p, search));
  // Ticks only ever refer to rows that still exist.
  const ticked = closed.filter((p) => picked.has(p.id));
  const allTicked = rows.length > 0 && rows.every((p) => picked.has(p.id));

  const toggle = (id) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleAll = () => setPicked((s) => {
    const n = new Set(s);
    if (allTicked) rows.forEach((p) => n.delete(p.id)); else rows.forEach((p) => n.add(p.id));
    return n;
  });

  async function setArchived(list, archived) {
    if (!list.length) return;
    setBusy(true);
    try {
      const r = await post(`/events/${eventId}/offline-payments/archive`, { ids: list.map((p) => p.id), archived }, { noRedirect: true });
      toast.success(`${r.changed} ${r.changed === 1 ? 'reservation' : 'reservations'} ${archived ? 'archived. Find them under Archived.' : 'restored.'}`);
      setPicked(new Set());
      onChanged();
    } catch (err) {
      toast.error(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(list) {
    const ok = list.filter(deletable);
    const kept = list.length - ok.length;
    if (!ok.length) {
      toast.error('Only cancelled or expired reservations can be deleted. Paid, refunded and voided ones are sale records — archive them instead.');
      return;
    }
    const answer = await confirm({
      title: ok.length === 1 ? 'Delete this reservation?' : `Delete ${ok.length} reservations?`,
      tone: 'danger',
      body: (
        <>
          <p>
            {ok.length === 1 ? `${ok[0].buyer?.name || 'This buyer'}’s ${ok[0].status} reservation (${ok[0].reference})` : `${ok.length} cancelled or expired reservations`}
            {' '}will be removed from this list for good. None of them took any money.
          </p>
          {kept > 0 && <p>{kept} of the ticked ones {kept === 1 ? 'is a sale record and stays' : 'are sale records and stay'} — archive {kept === 1 ? 'it' : 'them'} instead.</p>}
          <p>The payment log keeps a line for each, with your name and reason.</p>
        </>
      ),
      confirmLabel: ok.length === 1 ? 'Delete reservation' : `Delete ${ok.length}`,
      reason: { label: 'Why?', minLength: 5, maxLength: 300, hint: 'Kept in the payment log.' },
    });
    if (!answer) return;
    setBusy(true);
    try {
      const r = await post(`/events/${eventId}/offline-payments/delete`, { ids: ok.map((p) => p.id), reason: answer.reason, confirm: 'DELETE' }, { noRedirect: true });
      toast.success(`${r.deleted} ${r.deleted === 1 ? 'reservation' : 'reservations'} deleted.`);
      setPicked(new Set());
      onChanged();
    } catch (err) {
      toast.error(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  const label = filter === 'all' ? 'reservations' : filter;
  return (
    <Panel
      icon="receipt"
      title="Reservation history"
      description="Paid, cancelled, expired and refunded reservations. Archive what you no longer need to see; delete ones that never took money."
      action={(
        <DownloadMenu
          disabled={!rows.length}
          onDownload={(format) => exportReservations({ event, rows, format, label })}
        />
      )}
    >
      <div className="fx-stack fx-stack--sm">
        <div className="es-restools">
          <Segmented
            label="Show"
            value={filter}
            onChange={(v) => { setFilter(v); setPicked(new Set()); }}
            options={FILTERS.map((f) => ({ ...f, count: count(f.value) }))}
          />
          <div className="es-restools__search">
            <SearchBox label="Search reservations" placeholder="Buyer, email, reference…" value={search} onSearch={setSearch} />
          </div>
        </div>

        {ticked.length > 0 && (
          <div className="es-bulkbar" role="region" aria-label="Ticked reservations">
            <span className="es-bulkbar__count">{ticked.length} selected</span>
            {filter !== 'archived' && (
              <button type="button" className="es-btn es-btn--sm" disabled={busy} onClick={() => setArchived(ticked, true)}>
                <NavIcon name="archive" size={15} /> Archive
              </button>
            )}
            {ticked.some((p) => p.archivedAt) && (
              <button type="button" className="es-btn es-btn--sm" disabled={busy} onClick={() => setArchived(ticked.filter((p) => p.archivedAt), false)}>
                <NavIcon name="undo" size={15} /> Restore
              </button>
            )}
            <button type="button" className="es-btn es-btn--sm" disabled={busy} onClick={() => exportReservations({ event, rows: ticked, format: 'xlsx', label: 'selected' })}>
              <NavIcon name="download" size={15} /> Excel
            </button>
            <button type="button" className="es-btn es-btn--danger es-btn--sm" disabled={busy || !ticked.some(deletable)} onClick={() => remove(ticked)}>
              <NavIcon name="trash" size={15} /> Delete{ticked.some(deletable) && ticked.some((p) => !deletable(p)) ? ` ${ticked.filter(deletable).length}` : ''}
            </button>
            <button type="button" className="es-btn es-btn--sm" onClick={() => setPicked(new Set())}>Clear</button>
          </div>
        )}

        {rows.length === 0 ? (
          <p className="text-sm text-muted">
            {search ? 'No reservation matches that search.' : filter === 'archived' ? 'Nothing is archived.' : 'Nothing here yet.'}
          </p>
        ) : (
          <>
            <label className="es-selectall">
              <input type="checkbox" className="es-tick" checked={allTicked} onChange={toggleAll} />
              Select all {rows.length} shown
            </label>
            <DataTable
              caption="Reservation history"
              rows={rows}
              columns={[
                {
                  key: 'pick',
                  label: 'Select',
                  hideLabel: true,
                  render: (p) => (
                    <input type="checkbox" className="es-tick" checked={picked.has(p.id)} onChange={() => toggle(p.id)}
                      aria-label={`Select ${p.buyer?.name || 'buyer'}, ${p.reference}`} />
                  ),
                },
                {
                  key: 'buyer',
                  label: 'Buyer',
                  primary: true,
                  render: (p) => (
                    <span className="es-resbuyer">
                      <span className="es-resbuyer__avatar" aria-hidden="true">{initials(p.buyer?.name || p.buyer?.email)}</span>
                      <span className="fx-min0">
                        <span className="es-resbuyer__name">{p.buyer?.name || p.buyer?.email || 'Buyer'}</span>
                        <span className="es-resbuyer__sub">{[p.buyer?.email, p.buyer?.phone].filter(Boolean).join(' · ') || 'No contact details'}</span>
                      </span>
                    </span>
                  ),
                },
                {
                  key: 'ref',
                  label: 'Reference',
                  render: (p) => (
                    <span className="fx-stack gap-1">
                      <span className="es-resref">{p.reference}</span>
                      <span className="text-xs text-muted">{p.method || 'Offline'}</span>
                    </span>
                  ),
                },
                {
                  key: 'amount',
                  label: 'Amount',
                  align: 'end',
                  render: (p) => (
                    <span className="es-resamount">
                      <b className="es-nums">{formatMoney(p.amountCents, p.currency)}</b>
                      {p.tickets ? <span>{p.tickets} {p.tickets === 1 ? 'ticket' : 'tickets'}</span> : null}
                    </span>
                  ),
                },
                {
                  key: 'status',
                  label: 'Status',
                  wide: true,
                  render: (p) => (
                    <span className="es-resstatus">
                      <span className="fx-row gap-1">
                        <span className={`es-pill ${PILL[p.status] || ''}`}>{STATUS_LABEL[p.status] || p.status}</span>
                        {p.archivedAt && <span className="es-pill">Archived</span>}
                      </span>
                      <span className="es-resstatus__line">
                        {p.status === 'paid' && p.confirmedAt
                          ? `Confirmed by ${person(p.confirmedBy)} · ${formatEventTime(p.confirmedAt, tz)}`
                          : p.closedAt
                            ? `${STATUS_LABEL[p.status]} · ${formatEventTime(p.closedAt, tz)}${p.closeReason ? ` · ${p.closeReason}` : ''}`
                            : `Reserved ${formatEventTime(p.createdAt, tz)}`}
                      </span>
                    </span>
                  ),
                },
                {
                  key: 'actions',
                  label: 'Actions',
                  hideLabel: true,
                  align: 'end',
                  render: (p) => (
                    <span className="fx-row justify-end gap-1">
                      {p.proof?.url && (
                        <a href={p.proof.url} target="_blank" rel="noreferrer" className="es-btn es-btn--ghost es-btn--sm">
                          <NavIcon name="receipt" size={15} /> Receipt<span className="sr-only"> (opens in a new tab)</span>
                        </a>
                      )}
                      <MoreActions compact align="end" srLabel={`More for ${p.buyer?.name || 'this reservation'}, ${p.reference}`}>
                        {p.status === 'paid' && p.orderId && (
                          <>
                            <MoreItem icon="undo" onClick={() => undo.run('refund', { orderId: p.orderId, amountCents: p.amountCents, currency: p.currency })}>Record a refund…</MoreItem>
                            <MoreItem icon="ban" onClick={() => undo.run('void', { orderId: p.orderId, amountCents: p.amountCents, currency: p.currency })}>Void the sale…</MoreItem>
                            <MoreDivider />
                          </>
                        )}
                        {p.archivedAt
                          ? <MoreItem icon="undo" onClick={() => setArchived([p], false)}>Restore from archive</MoreItem>
                          : <MoreItem icon="archive" onClick={() => setArchived([p], true)}>Archive</MoreItem>}
                        <MoreItem icon="download" onClick={() => exportReservations({ event, rows: [p], format: 'xlsx', label: p.reference })}>Download (Excel)</MoreItem>
                        {deletable(p) && (
                          <>
                            <MoreDivider />
                            <MoreItem icon="trash" tone="danger" onClick={() => remove([p])}>Delete…</MoreItem>
                          </>
                        )}
                      </MoreActions>
                    </span>
                  ),
                },
              ]}
            />
          </>
        )}
      </div>
    </Panel>
  );
}

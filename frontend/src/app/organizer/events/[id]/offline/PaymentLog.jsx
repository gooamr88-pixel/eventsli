'use client';

import { useState } from 'react';
import { formatMoney } from '../../../../utils/money';
import { formatEventTime } from '../../../../lib/eventTime';
import { Panel } from '../../../../components/ui/Page';
import { Segmented } from '../../../../components/ui/Filters';
import NavIcon from '../../../../components/shell/NavIcon';
import { Loading } from '../../../../components/Feedback';
import DownloadMenu from '../../../../components/ui/DownloadMenu';
import { ACTION_LABEL, exportPaymentLog } from './offlineExport';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * THE PAYMENT LOG, as a timeline (2026-11-29: "very weak in design").
 *
 * Grouped by day on the event's clock; each kind of entry its own glyph and
 * colour, so a refund or a deletion stands out from the routine. Filters for
 * what an organizer looks for, 25 at a time, and the whole log (as filtered)
 * as Excel or CSV. It is append-only: nothing here edits it.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const KIND = {
  'offline.reserved': ['ticket', 'accent', 'payments'],
  'offline.proof_uploaded': ['receipt', 'accent', 'payments'],
  'offline.buyer_sent': ['send', 'accent', 'payments'],
  'offline.confirmed': ['check', 'success', 'payments'],
  'door_sale.recorded': ['cash', 'success', 'payments'],
  'offline.cancelled': ['ban', 'warning', 'closed'],
  'offline.expired': ['clock', 'warning', 'closed'],
  'offline.deleted': ['trash', 'danger', 'closed'],
  'order.voided': ['undo', 'danger', 'refunds'],
  'order.refunded': ['undo', 'danger', 'refunds'],
  'offline.archived': ['archive', '', 'tidy'],
  'offline.unarchived': ['archive', '', 'tidy'],
};

const FILTERS = [
  { value: '', label: 'Everything' },
  { value: 'payments', label: 'Payments' },
  { value: 'closed', label: 'Cancelled & deleted' },
  { value: 'refunds', label: 'Refunds & voids' },
  { value: 'tidy', label: 'Archive' },
];

const PAGE = 25;

function who(a) {
  const p = a.actor;
  const name = p ? (p.name && p.email ? `${p.name} (${p.email})` : p.name || p.email) : null;
  const role = { organizer: 'organizer', admin: 'Eventsli admin', buyer: 'the buyer', system: 'automatically' }[a.actorRole] || a.actorRole;
  if (!name) return role === 'automatically' ? 'Automatically' : `By ${role}`;
  return `By ${name}${a.actorRole === 'admin' ? ' · Eventsli admin' : ''}`;
}

function detail(a) {
  const d = a.details || {};
  const bits = [];
  if (d.reference_code) bits.push(d.reference_code);
  if (a.action === 'offline.deleted' && d.buyer?.name) bits.push(d.buyer.name);
  if (d.reference && a.action === 'offline.confirmed') bits.push(`their ref. ${d.reference}`);
  if (d.tickets) bits.push(`${d.tickets} ${d.tickets === 1 ? 'ticket' : 'tickets'}`);
  if (a.reason) bits.push(a.reason);
  return bits.join(' · ');
}

export default function PaymentLog({ audit, event }) {
  const [filter, setFilter] = useState('');
  const [shown, setShown] = useState(PAGE);
  const tz = event?.timezone;

  const all = audit.data || [];
  const rows = filter ? all.filter((a) => (KIND[a.action]?.[2] || 'payments') === filter) : all;

  // Day headings on the event's own clock.
  const groups = [];
  for (const a of rows.slice(0, shown)) {
    const day = formatEventTime(a.at, tz, { time: false });
    if (!groups.length || groups[groups.length - 1].day !== day) groups.push({ day, items: [] });
    groups[groups.length - 1].items.push(a);
  }

  return (
    <Panel
      icon="shield"
      title="Payment log"
      description="Every reservation, payment, cancellation, refund and tidy-up on this event — who did it and when. Nothing here can be edited."
      action={(
        <DownloadMenu
          label="Download log"
          disabled={!rows.length}
          onDownload={(format) => exportPaymentLog({ event, rows, format })}
        />
      )}
    >
      {!audit.data ? <Loading variant="list" rows={3} label="Loading the log" /> : (
        <div className="fx-stack fx-stack--sm">
          <Segmented label="Show" value={filter} onChange={(v) => { setFilter(v); setShown(PAGE); }} options={FILTERS} />
          {rows.length === 0 ? (
            <p className="text-sm text-muted">{all.length ? 'Nothing of this kind yet.' : 'Nothing has happened yet.'}</p>
          ) : (
            <ol className="es-ledger" aria-label="Payment log">
              {groups.map((g) => (
                <li key={g.day} className="es-ledger__day">
                  <p className="es-ledger__date">{g.day}</p>
                  <ol className="es-ledger__items">
                    {g.items.map((a) => {
                      const [icon, tone] = KIND[a.action] || ['info', ''];
                      const text = detail(a);
                      return (
                        <li key={a.id} className="es-ledger__item">
                          <span className="es-ledger__dot" data-tone={tone || undefined} aria-hidden="true"><NavIcon name={icon} size={15} /></span>
                          <div className="fx-min0">
                            <p className="es-ledger__what">{ACTION_LABEL[a.action] || a.action}</p>
                            <p className="es-ledger__who">{who(a)}{text ? ` · ${text}` : ''}</p>
                          </div>
                          <div className="es-ledger__side">
                            {a.amountCents !== null && a.amountCents !== undefined && (
                              <span className="es-ledger__amount">{formatMoney(a.amountCents, a.currency)}</span>
                            )}
                            <span className="es-ledger__time">{formatEventTime(a.at, tz, { date: false })}</span>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </li>
              ))}
            </ol>
          )}
          {rows.length > shown && (
            <div>
              <button type="button" className="es-btn es-btn--secondary es-btn--sm" onClick={() => setShown((n) => n + PAGE)}>
                Show {Math.min(PAGE, rows.length - shown)} more <span className="text-muted">· {rows.length - shown} left</span>
              </button>
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}

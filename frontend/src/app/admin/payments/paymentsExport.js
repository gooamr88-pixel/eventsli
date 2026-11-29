import { get } from '../../utils/apiClient';
import { exportTable } from '../../lib/tableExport';

/**
 * Admin › Offline payments, as Excel or CSV (2026-11-29). The API sends the
 * whole filtered list (up to 5,000) and records the download in the audit log;
 * ticked rows are written from what is already on screen.
 */
const STATUS = {
  awaiting: 'Awaiting payment', paid: 'Paid', expired: 'Expired', cancelled: 'Cancelled', voided: 'Voided', refunded: 'Refunded',
};
const person = (p) => (p ? [p.name, p.email].filter(Boolean).join(' · ') : '');
const money = (cents, currency) => ({ cents, currency });

export const COLUMNS = [
  { header: 'Reference', value: (r) => r.reference, width: 14 },
  { header: 'Event', value: (r) => r.event?.title || '', width: 30 },
  { header: 'Organizer', value: (r) => r.organizer?.name || '', width: 24 },
  { header: 'Buyer', value: (r) => r.buyer?.name || '', width: 24 },
  { header: 'Email', value: (r) => r.buyer?.email || '', width: 28 },
  { header: 'Phone', value: (r) => r.buyer?.phone || '', width: 16 },
  { header: 'Tickets', value: (r) => r.tickets || '', kind: 'number', width: 9 },
  { header: 'Amount', value: (r) => money(r.amountCents, r.currency), kind: 'money' },
  { header: 'Commission', value: (r) => money(r.commissionCents, r.currency), kind: 'money' },
  { header: 'Commission owed', value: (r) => (r.commissionOwed ? 'Yes' : 'No'), width: 10 },
  { header: 'Event commission now', value: (r) => (r.event?.commissionPct !== undefined ? `${r.event.commissionPct}%` : ''), width: 12 },
  { header: 'Currency', value: (r) => r.currency, width: 9 },
  { header: 'Method', value: (r) => r.method || '', width: 14 },
  { header: 'Status', value: (r) => STATUS[r.status] || r.status, width: 16 },
  { header: 'Reserved', value: (r) => r.createdAt, kind: 'date' },
  { header: 'Confirmed', value: (r) => r.confirmedAt, kind: 'date' },
  { header: 'Confirmed by', value: (r) => person(r.confirmedBy), width: 30 },
  { header: 'Their payment reference', value: (r) => r.paymentReference || '', width: 22 },
  { header: 'Closed', value: (r) => r.closedAt, kind: 'date' },
  { header: 'Note', value: (r) => r.closeReason || '', width: 30 },
  { header: 'Archived', value: (r) => (r.archivedAt ? 'Yes' : ''), width: 10 },
];

export async function exportFiltered(query, format) {
  const q = new URLSearchParams(query);
  q.delete('page');
  q.delete('limit');
  const rows = await get(`/admin/offline-payments/export?${q}`, { noRedirect: true, cache: 'no-store', timeoutMs: 5 * 60_000 });
  return exportTable({ format, filename: 'eventsli-offline-payments', sheet: 'Offline payments', title: 'Eventsli — offline payments', columns: COLUMNS, rows: rows || [] });
}

export function exportRows(rows, format = 'xlsx') {
  return exportTable({ format, filename: 'eventsli-offline-payments-selected', sheet: 'Offline payments', title: 'Eventsli — offline payments (selected)', columns: COLUMNS, rows });
}

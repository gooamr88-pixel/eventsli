import { exportTable, fileSlug } from '../../../../lib/tableExport';

/**
 * The offline payments page's downloads (2026-11-29): the reservations as
 * shown (the filter and search on screen, or the rows ticked), and the
 * payment log. Excel or CSV.
 */
export const STATUS_LABEL = Object.freeze({
  awaiting: 'Awaiting payment',
  paid: 'Paid',
  expired: 'Expired',
  cancelled: 'Cancelled',
  voided: 'Voided',
  refunded: 'Refunded',
});

export const ACTION_LABEL = Object.freeze({
  'offline.reserved': 'Reserved by the buyer',
  'offline.confirmed': 'Marked as paid',
  'offline.proof_uploaded': 'Receipt uploaded by the buyer',
  'offline.buyer_sent': 'Buyer says the payment was sent',
  'offline.cancelled': 'Reservation cancelled',
  'offline.expired': 'Expired unpaid',
  'offline.archived': 'Archived',
  'offline.unarchived': 'Restored from the archive',
  'offline.deleted': 'Reservation deleted',
  'order.voided': 'Order voided',
  'order.refunded': 'Order refunded',
  'door_sale.recorded': 'Door sale recorded',
});

const person = (p) => (p ? [p.name, p.email].filter(Boolean).join(' · ') : '');

export const RESERVATION_COLUMNS = [
  { header: 'Reference', value: (p) => p.reference, width: 14 },
  { header: 'Buyer', value: (p) => p.buyer?.name || '', width: 24 },
  { header: 'Email', value: (p) => p.buyer?.email || '', width: 28 },
  { header: 'Phone', value: (p) => p.buyer?.phone || '', width: 16 },
  { header: 'Tickets', value: (p) => p.tickets ?? '', kind: 'number', width: 9 },
  { header: 'Amount', value: (p) => ({ cents: p.amountCents, currency: p.currency }), kind: 'money' },
  { header: 'Currency', value: (p) => p.currency, width: 9 },
  { header: 'Method', value: (p) => p.method || '', width: 14 },
  { header: 'Status', value: (p) => STATUS_LABEL[p.status] || p.status, width: 16 },
  { header: 'Reserved', value: (p) => p.createdAt, kind: 'date' },
  { header: 'Pay by', value: (p) => p.dueAt, kind: 'date' },
  { header: 'Buyer said sent', value: (p) => p.buyerSentAt, kind: 'date' },
  { header: 'Receipt uploaded', value: (p) => p.proof?.uploadedAt || null, kind: 'date' },
  { header: 'Confirmed', value: (p) => p.confirmedAt, kind: 'date' },
  { header: 'Confirmed by', value: (p) => person(p.confirmedBy), width: 30 },
  { header: 'Their payment reference', value: (p) => p.paymentReference || '', width: 22 },
  { header: 'Closed', value: (p) => p.closedAt, kind: 'date' },
  { header: 'Note', value: (p) => p.closeReason || '', width: 30 },
  { header: 'Archived', value: (p) => (p.archivedAt ? 'Yes' : ''), width: 10 },
];

export const LOG_COLUMNS = [
  { header: 'When', value: (a) => a.at, kind: 'date' },
  { header: 'What', value: (a) => ACTION_LABEL[a.action] || a.action, width: 34 },
  { header: 'Reference', value: (a) => a.details?.reference_code || '', width: 14 },
  { header: 'Amount', value: (a) => (a.amountCents === null || a.amountCents === undefined ? null : { cents: a.amountCents, currency: a.currency }), kind: 'money' },
  { header: 'Currency', value: (a) => a.currency || '', width: 9 },
  { header: 'By', value: (a) => person(a.actor) || '', width: 30 },
  { header: 'Role', value: (a) => a.actorRole || '', width: 12 },
  { header: 'Reason / note', value: (a) => a.reason || '', width: 34 },
];

export function exportReservations({ event, rows, format, label = 'reservations' }) {
  return exportTable({
    format,
    filename: `${fileSlug(event?.title)}-offline-${label}`,
    sheet: 'Reservations',
    title: `${event?.title || 'Event'} — offline reservations`,
    columns: RESERVATION_COLUMNS,
    rows,
  });
}

export function exportPaymentLog({ event, rows, format }) {
  return exportTable({
    format,
    filename: `${fileSlug(event?.title)}-payment-log`,
    sheet: 'Payment log',
    title: `${event?.title || 'Event'} — payment log`,
    columns: LOG_COLUMNS,
    rows,
  });
}

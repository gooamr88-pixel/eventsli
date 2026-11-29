import { get } from '../../utils/apiClient';
import { exportTable } from '../../lib/tableExport';

/**
 * Commission invoices as Excel or CSV (2026-11-29: "I cannot download"). The
 * list as filtered on screen, every page of it (200 at a time, the API's
 * ceiling, up to 5,000).
 */
const STATUS = {
  open: 'Unpaid', submitted: 'Receipt sent', overdue: 'Overdue', paid: 'Settled',
  waived: 'Waived', credited: 'Credited', void: 'Void',
};
const money = (cents, currency) => ({ cents, currency });

export const COLUMNS = [
  { header: 'Invoice', value: (i) => i.number, width: 16 },
  { header: 'Event', value: (i) => i.event?.title || '', width: 30 },
  { header: 'Organizer', value: (i) => i.organizer?.name || '', width: 24 },
  { header: 'Status', value: (i) => (i.isOverdue && i.status !== 'paid' ? 'Overdue' : STATUS[i.status] || i.status), width: 14 },
  { header: 'Door sales', value: (i) => i.orderCount ?? '', kind: 'number', width: 11 },
  { header: 'Amount', value: (i) => money(i.amountCents, i.currency), kind: 'money' },
  { header: 'Paid', value: (i) => money(i.paidCents || 0, i.currency), kind: 'money' },
  { header: 'Credited', value: (i) => money(i.creditedCents || 0, i.currency), kind: 'money' },
  { header: 'Written off', value: (i) => money(i.writtenOffCents || 0, i.currency), kind: 'money' },
  { header: 'Still to pay', value: (i) => money(i.balanceCents ?? i.amountCents, i.currency), kind: 'money' },
  { header: 'Currency', value: (i) => i.currency, width: 9 },
  { header: 'Issued', value: (i) => i.issuedAt, kind: 'date' },
  { header: 'Due', value: (i) => i.dueAt, kind: 'date' },
  { header: 'Settled', value: (i) => i.confirmedAt, kind: 'date' },
  { header: 'Receipt', value: (i) => i.proofUrl || '', width: 30 },
];

export async function exportInvoices(query, format) {
  const rows = [];
  for (let page = 1; page <= 25; page += 1) {
    const q = new URLSearchParams(query);
    q.set('limit', '200');
    q.set('page', String(page));
    const body = await get(`/admin/invoices?${q}`, { raw: true, noRedirect: true, cache: 'no-store' });
    rows.push(...(body?.data || []));
    if (page >= (body?.pagination?.totalPages || 1)) break;
  }
  return exportTable({
    format, filename: 'eventsli-commission-invoices', sheet: 'Invoices', title: 'Eventsli — commission invoices', columns: COLUMNS, rows,
  });
}

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import ExcelJS from 'exceljs';

/**
 * The organizer's offline payments, redone (owner, 2026-11-29: "very weak in
 * design", "I cannot download / archive / delete").
 */
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn(), patch: vi.fn() }));
const confirmAnswer = vi.hoisted(() => ({ value: { reason: 'test reservation' } }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('../src/app/utils/apiClient', () => api);
vi.mock('../src/app/components/ui/Toast', () => ({ useToast: () => toast }));
vi.mock('../src/app/components/ui/Confirm', () => ({ useConfirm: () => vi.fn(async () => confirmAnswer.value) }));

const { default: Reservations } = await import('../src/app/organizer/events/[id]/offline/Reservations');
const { default: PaymentLog } = await import('../src/app/organizer/events/[id]/offline/PaymentLog');
const { toCsv, buildWorkbook, cellValue } = await import('../src/app/lib/tableExport');
const { RESERVATION_COLUMNS } = await import('../src/app/organizer/events/[id]/offline/offlineExport');

const event = { title: 'Adel OglA', timezone: 'America/Chicago', currency: 'USD' };
const res = (over) => ({
  id: over.id, status: 'paid', reference: over.id.toUpperCase(), amountCents: 125000, currency: 'USD', tickets: 1, method: 'ZELLE',
  buyer: { name: 'Azeez Alrifaie', email: 'azeez@example.com' }, createdAt: '2026-11-28T20:00:00Z',
  confirmedAt: '2026-11-29T03:01:00Z', confirmedBy: { name: 'Ahmed Albasrawi', email: 'org@example.com' }, orderId: 'o1',
  archivedAt: null, ...over,
});

const payments = [
  res({ id: 'p1' }),
  res({ id: 'p2', status: 'cancelled', orderId: null, confirmedAt: null, buyer: { name: 'Fadi Auchi' }, closedAt: '2026-11-28T18:00:00Z', closeReason: 'hold released' }),
  res({ id: 'p3', status: 'refunded', buyer: { name: 'Fadi Refunded' } }),
  res({ id: 'p4', status: 'paid', archivedAt: '2026-11-29T00:00:00Z', buyer: { name: 'Old Archived' } }),
  res({ id: 'p5', status: 'awaiting', orderId: null, confirmedAt: null, buyer: { name: 'Still Waiting' } }),
];

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  toast.success.mockReset();
  toast.error.mockReset();
  confirmAnswer.value = { reason: 'test reservation' };
});

function table() { return screen.getAllByRole('table')[0]; }

describe('Reservation history', () => {
  it('lists closed reservations, not awaiting or archived ones, with counts per filter', () => {
    render(<Reservations eventId="ev1" event={event} payments={payments} onChanged={vi.fn()} />);
    const t = table();
    expect(within(t).getByText('Azeez Alrifaie')).toBeInTheDocument();
    expect(within(t).getByText('Fadi Auchi')).toBeInTheDocument();
    expect(within(t).queryByText('Still Waiting')).toBeNull();
    expect(within(t).queryByText('Old Archived')).toBeNull();
    expect(within(t).getByText('Azeez Alrifaie').closest('tr').textContent).toMatch(/Confirmed by Ahmed Albasrawi/);

    fireEvent.click(screen.getByRole('button', { name: /^Archived/ }));
    expect(within(table()).getByText('Old Archived')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Archived/ }).textContent).toContain('1');
  });

  it('offers Delete only for a reservation that never took money', () => {
    render(<Reservations eventId="ev1" event={event} payments={payments} onChanged={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /More for Azeez Alrifaie/ }));
    expect(screen.queryByText('Delete…')).toBeNull();
    expect(screen.getByText('Record a refund…')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /More for Fadi Auchi/ }));
    expect(screen.getByText('Delete…')).toBeInTheDocument();
  });

  it('ticked rows get a bar; Delete sends only the deletable ones, with a reason and the typed word', async () => {
    api.post.mockResolvedValue({ deleted: 1, refused: [] });
    const onChanged = vi.fn();
    render(<Reservations eventId="ev1" event={event} payments={payments} onChanged={onChanged} />);
    fireEvent.click(screen.getByLabelText('Select all 3 shown'));
    const bar = screen.getByRole('region', { name: 'Ticked reservations' });
    expect(bar.textContent).toContain('3 selected');
    fireEvent.click(within(bar).getByRole('button', { name: /Delete/ }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(
      '/events/ev1/offline-payments/delete',
      { ids: ['p2'], reason: 'test reservation', confirm: 'DELETE' },
      expect.anything(),
    ));
    expect(onChanged).toHaveBeenCalled();
  });

  it('Archive sends the ticked ones', async () => {
    api.post.mockResolvedValue({ changed: 1, refused: [] });
    render(<Reservations eventId="ev1" event={event} payments={payments} onChanged={vi.fn()} />);
    fireEvent.click(screen.getByLabelText(/Select Azeez Alrifaie/));
    fireEvent.click(within(screen.getByRole('region', { name: 'Ticked reservations' })).getByRole('button', { name: /Archive/ }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/events/ev1/offline-payments/archive', { ids: ['p1'], archived: true }, expect.anything()));
  });

  it('search narrows by buyer or reference', () => {
    render(<Reservations eventId="ev1" event={event} payments={payments} onChanged={vi.fn()} />);
    fireEvent.change(screen.getByRole('searchbox', { name: /Search reservations/ }), { target: { value: 'P3' } });
    fireEvent.submit(screen.getByRole('searchbox', { name: /Search reservations/ }).closest('form'));
    expect(within(table()).getByText('Fadi Refunded')).toBeInTheDocument();
    expect(within(table()).queryByText('Azeez Alrifaie')).toBeNull();
  });
});

describe('Payment log timeline', () => {
  const audit = {
    data: [
      { id: 'a1', at: '2026-11-29T03:01:00Z', action: 'offline.confirmed', amountCents: 125000, currency: 'USD', actorRole: 'organizer', actor: { name: 'Ahmed Albasrawi', email: 'org@example.com' }, details: { reference_code: '1CB6-50AF' } },
      { id: 'a2', at: '2026-11-29T02:59:00Z', action: 'offline.reserved', amountCents: 125000, currency: 'USD', actorRole: 'buyer', actor: null, details: {} },
      { id: 'a3', at: '2026-11-27T10:00:00Z', action: 'offline.deleted', amountCents: 15000, currency: 'USD', actorRole: 'organizer', actor: { name: 'Ahmed Albasrawi' }, reason: 'test', details: { reference_code: '2461-3AE1', buyer: { name: 'Ahmed' } } },
    ],
  };

  it('groups by day, names who did it, and filters by kind', () => {
    render(<PaymentLog audit={audit} event={event} />);
    const log = screen.getByRole('list', { name: 'Payment log' });
    expect(log.textContent).toContain('Marked as paid');
    expect(log.textContent).toContain('By Ahmed Albasrawi (org@example.com) · 1CB6-50AF');
    expect(log.textContent).toContain('By the buyer');
    expect(log.textContent).toContain('Reservation deleted');
    fireEvent.click(screen.getByRole('button', { name: 'Cancelled & deleted' }));
    expect(screen.getByRole('list', { name: 'Payment log' }).textContent).not.toContain('Marked as paid');
  });
});

describe('Excel and CSV', () => {
  const rows = [payments[0], { ...payments[1], buyer: { name: '=HYPERLINK("x")' } }];

  it('CSV: a header, money in units, formulas neutralised', () => {
    const csv = toCsv(RESERVATION_COLUMNS, rows);
    const lines = csv.replace('﻿', '').trim().split('\r\n');
    expect(lines[0]).toMatch(/^Reference,Buyer,Email/);
    expect(lines[1]).toContain('1250.00');
    expect(lines[2]).toContain(`"'=HYPERLINK(""x"")"`);
    expect(cellValue(RESERVATION_COLUMNS.find((c) => c.header === 'Status'), rows[1])).toBe('Cancelled');
  });

  it('Excel: a title, a frozen header, real numbers and dates', async () => {
    const wb = buildWorkbook(ExcelJS, { sheet: 'Reservations', title: 'Adel OglA — offline reservations', columns: RESERVATION_COLUMNS, rows });
    const buf = await wb.xlsx.writeBuffer();
    const back = new ExcelJS.Workbook();
    await back.xlsx.load(buf);
    const ws = back.getWorksheet('Reservations');
    expect(ws.getCell('A1').value).toBe('Adel OglA — offline reservations');
    expect(ws.getRow(4).getCell(1).value).toBe('Reference');
    const amountCol = RESERVATION_COLUMNS.findIndex((c) => c.header === 'Amount') + 1;
    expect(ws.getRow(5).getCell(amountCol).value).toBe(1250);
    const reservedCol = RESERVATION_COLUMNS.findIndex((c) => c.header === 'Reserved') + 1;
    expect(ws.getRow(5).getCell(reservedCol).value).toBeInstanceOf(Date);
    expect(ws.views[0].ySplit).toBe(4);
  });
});

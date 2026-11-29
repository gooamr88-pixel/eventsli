import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';

/**
 * The admin sees money taken outside Stripe (2026-11-29). Owner: an organizer
 * sold tables by Zelle and "we do not have any commission on him or any logs
 * in admin dashboard". The commission was owed all along; the admin screens
 * hid it — no log at all, and an overview that opened on CAD's empty cards
 * while the sales were in USD.
 */
let answers = {};
vi.mock('../src/app/utils/apiClient', () => ({ get: vi.fn(), put: vi.fn(), post: vi.fn(), patch: vi.fn(), del: vi.fn() }));
vi.mock('../src/app/hooks/useApi', () => ({
  useApi: (path) => {
    const key = Object.keys(answers).find((k) => path && path.startsWith(k));
    return { data: key ? answers[key] : null, error: null, loading: false, reload: vi.fn() };
  },
}));
vi.mock('../src/app/components/ui/Toast', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }));
vi.mock('../src/app/components/ui/Confirm', () => ({ useConfirm: () => vi.fn() }));

const { default: OfflinePayments } = await import('../src/app/admin/payments/OfflinePayments');
const { default: Overview } = await import('../src/app/admin/overview/Overview');

const row = (over = {}) => ({
  id: '11111111-0000-4000-8000-000000000000', status: 'paid', reference: '1CB6-50AF',
  amountCents: 125000, currency: 'USD', commissionCents: 1875, commissionOwed: true, tickets: 1,
  method: 'ZELLE', buyer: { name: 'Azeez Alrifaie' }, createdAt: '2026-11-28T20:00:00Z',
  dueAt: '2026-11-30T20:00:00Z', confirmedAt: '2026-11-29T03:01:00Z',
  confirmedBy: { name: 'Ahmed Albasrawi', email: 'organizer@example.com' },
  event: { id: 'ev1', title: 'Houston Gala', timezone: 'America/Chicago', commissionPct: 1.5 },
  organizer: { id: 'org1', name: 'Houston Nights' },
  ...over,
});

describe('Offline payments (admin)', () => {
  it('lists each Zelle payment with who confirmed it and the commission it owes', () => {
    answers = {
      '/admin/offline-payments': {
        data: [row(), row({ id: '2', reference: '2682-84E2', status: 'cancelled', commissionOwed: false, confirmedAt: null, confirmedBy: null, buyer: { name: 'Adam Abraham' } })],
        pagination: { page: 1, totalPages: 1, total: 2 },
        meta: { totals: { count: 2, byStatus: { paid: 1, awaiting: 0 }, byCurrency: { USD: { paidCents: 125000, commissionCents: 1875, awaitingCents: 0 } } } },
      },
      '/admin/organizers': { data: [] },
    };
    render(<OfflinePayments />);
    const table = screen.getAllByRole('table')[0];
    const paid = within(table).getByText('Azeez Alrifaie').closest('tr');
    expect(paid.textContent).toContain('$1,250.00');
    expect(paid.textContent).toContain('$18.75');
    expect(paid.textContent).toMatch(/Confirmed by Ahmed Albasrawi/);
    expect(paid.textContent).toContain('ZELLE');
    // The tiles: what was received and what Eventsli is owed on it.
    expect(screen.getByText('Commission owed').closest('.es-kpi').textContent).toContain('$18.75');
  });

  it('names the events whose paid sales earned no commission, and drops empty currencies from the tiles', () => {
    answers = {
      '/admin/offline-payments': {
        data: [row({ commissionCents: 0, event: { id: 'ev1', title: 'Houston Gala', commissionPct: 0, commissionFixedCents: 0 } })],
        pagination: { page: 1, totalPages: 1, total: 1 },
        meta: {
          totals: {
            count: 9,
            byStatus: { paid: 3 },
            byCurrency: {
              USD: { paidCents: 245000, commissionCents: 0, awaitingCents: 0 },
              CAD: { paidCents: 0, commissionCents: 0, awaitingCents: 0 },
            },
            noCommission: [{ eventId: 'ev1', title: 'Houston Gala', currency: 'USD', count: 3, paidCents: 245000, commissionPct: 0, commissionFixedCents: 0 }],
          },
        },
      },
      '/admin/organizers': { data: [] },
    };
    render(<OfflinePayments />);
    expect(screen.getByText('Sold at 0%')).toBeInTheDocument();
    const paidTile = screen.getByText('Paid', { selector: '.es-kpi__label' }).closest('.es-kpi');
    expect(paidTile.textContent).toContain('$2,450.00');
    expect(paidTile.textContent).not.toContain('CA$');
    // Every currency zero: one figure, the busiest currency's.
    expect(screen.getByText('Commission owed').closest('.es-kpi').querySelector('.es-kpi__value').textContent).toBe('$0.00');
    const warning = screen.getByText('Paid sales that earned Eventsli no commission').closest('[role]');
    expect(warning.textContent).toMatch(/Houston Gala — 3 paid sales, \$2,450\.00/);
    expect(warning.textContent).toMatch(/future sales will not be charged either/);
  });
});

describe('Overview currency', () => {
  it('opens on the currency that has the sales, not on CAD', () => {
    const none = { orders: 66, tickets: 66, grossCents: 0, commissionCents: 0, platformNetCents: 0 };
    const usd = { orders: 3, tickets: 3, grossCents: 245000, commissionCents: 3675, platformNetCents: 3675 };
    answers = {
      '/admin/overview': {
        sales: { CAD: none, USD: usd },
        salesInWindow: { CAD: none, USD: usd },
        receivables: { USD: { openCents: 0, overdueCents: 0, overdueCount: 0, uninvoicedCents: 3675 } },
        timeline: [], events: {}, organizers: {}, people: {},
      },
    };
    render(<Overview />);
    const sales = screen.getByText('Ticket sales').closest('.es-kpi');
    expect(sales.textContent).toContain('$2,450.00');
    expect(screen.getByText('Owed by organizers').closest('.es-kpi').textContent).toMatch(/\$36\.75 more on door sales/);
  });
});

import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';

/**
 * Fees & payouts (owner, 2026-11-29: "the organizer does not know what Stripe
 * or card fees take and what Eventsli takes — solve professionally").
 */
let answer = null;
vi.mock('../src/app/utils/apiClient', () => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/app/hooks/useApi', () => ({ useApi: () => ({ data: answer, error: null, loading: false, reload: vi.fn() }) }));

const { default: FeesPayouts } = await import('../src/app/organizer/events/[id]/money/FeesPayouts');
const { default: MoneyCard } = await import('../src/app/organizer/events/[id]/money/MoneyCard');
const { default: MoneySplit, share } = await import('../src/app/organizer/events/[id]/money/MoneySplit');

const bucket = (over) => ({ orders: 0, tickets: 0, buyersPaidCents: 0, eventTaxCents: 0, buyerFeeCents: 0, refundedCents: 0, processingCents: 0, eventsliCents: 0, keepCents: 0, ...over });
const card = bucket({ orders: 1, tickets: 1, buyersPaidCents: 10000, processingCents: 320, eventsliCents: 150, keepCents: 9530 });
const offline = { ...bucket({ orders: 2, tickets: 2, buyersPaidCents: 250000, eventsliCents: 1875, keepCents: 248125 }), owedCents: 1875 };
const totals = { buyersPaidCents: 260000, refundedCents: 0, processingCents: 320, eventsliCents: 2025, keepCents: 257655, eventTaxCents: 0, buyerFeeCents: 0 };
const example = {
  priceCents: 125000,
  card: { buyerPaysCents: 125000, eventTaxCents: 0, buyerFeeCents: 0, processingCents: 3655, eventsliCents: 1875, youGetCents: 119470 },
  offline: { buyerPaysCents: 125000, eventsliCents: 1875, youGetCents: 123125 },
};
const data = {
  event: { id: 'ev1', title: 'Adel OglA', currency: 'USD' }, currency: 'USD',
  rates: { commissionPct: 1.5, commissionFixedCents: 0, commissionTaxPct: 0, eventTaxPct: 0, feeBearer: 'organizer', stripePct: 2.9, stripeFixedCents: 30 },
  channels: { card: true, offline: true }, card, offline, totals, examples: [example],
};

describe('Fees & payouts page', () => {
  it('leads with what the organizer keeps, then who took the rest', () => {
    answer = data;
    render(<FeesPayouts eventId="ev1" />);
    expect(screen.getByText(/You keep/, { selector: '.es-split__headline' }).textContent).toMatch(/You keep \$2,576\.55 of \$2,600\.00 buyers paid · 99%/);
    const split = document.querySelector('.es-split__legend');
    expect(split.textContent).toContain('Card processing (Stripe)');
    expect(split.textContent).toContain('$3.20');
    expect(split.textContent).toContain('Eventsli');
    expect(split.textContent).toContain('$20.25');
  });

  it('gives a statement for card sales and for offline sales that add up', () => {
    answer = data;
    render(<FeesPayouts eventId="ev1" />);
    const statements = document.querySelectorAll('.es-statement');
    expect(statements[0].textContent).toMatch(/Buyers paid.*\$100\.00/);
    expect(statements[0].textContent).toMatch(/Card processing — Stripe.*−\s?\$3\.20/);
    expect(statements[0].textContent).toMatch(/Eventsli commission.*−\s?\$1\.50/);
    expect(statements[0].textContent).toMatch(/Paid out to you by Stripe.*\$95\.30/);
    expect(statements[1].textContent).toMatch(/Buyers paid you.*\$2,500\.00/);
    expect(statements[1].textContent).toMatch(/Yours to keep.*\$2,481\.25/);
    expect(statements[1].textContent).toMatch(/Still owed to Eventsli: \$18\.75/);
  });

  it('explains the rules in words, with the rates, and who bears the card fee', () => {
    answer = data;
    render(<FeesPayouts eventId="ev1" />);
    const rules = document.querySelector('.es-feerules').textContent;
    expect(rules).toContain('1.5%');
    expect(rules).toContain('2.9% + $0.30');
    expect(rules).toContain('Eventsli does not keep any of it');
    expect(rules).toContain('On this event you pay it');
  });

  it('shows what one ticket comes to, by card and paid offline', () => {
    answer = data;
    render(<FeesPayouts eventId="ev1" />);
    const row = within(screen.getByRole('table')).getAllByRole('row')[1];
    expect(row.textContent).toContain('$1,250.00');
    expect(row.textContent).toContain('$36.55');
    expect(row.textContent).toContain('$1,194.70');
    expect(row.textContent).toContain('$1,231.25');
  });

  it('before anything sells, says so and still shows the one-ticket example', () => {
    answer = { ...data, card: bucket(), offline: { ...bucket(), owedCents: 0 }, totals: { ...totals, buyersPaidCents: 0, keepCents: 0, processingCents: 0, eventsliCents: 0 } };
    render(<FeesPayouts eventId="ev1" />);
    expect(screen.getByText('Nothing sold yet')).toBeInTheDocument();
    expect(screen.getByRole('table')).toBeInTheDocument();
  });
});

describe('Overview card', () => {
  it('shows the split once something sold, with a link to the statement', () => {
    answer = data;
    render(<MoneyCard eventId="ev1" />);
    expect(screen.getByText('Where your money goes')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Fees & payouts' })).toHaveAttribute('href', '/organizer/events/ev1/money');
  });

  it('before sales, one sentence: buyer pays, Stripe takes, Eventsli takes, you get', () => {
    answer = { ...data, totals: { ...totals, buyersPaidCents: 0 } };
    render(<MoneyCard eventId="ev1" />);
    expect(document.body.textContent).toMatch(/Stripe takes about \$36\.55, Eventsli takes \$18\.75 and you get \$1,194\.70/);
  });
});

describe('Split bar', () => {
  it('names every part with its amount and share — never colour alone', () => {
    render(<MoneySplit totals={{ buyersPaidCents: 10000, keepCents: 9000, processingCents: 500, eventsliCents: 500, refundedCents: 0 }} currency="USD" />);
    const legend = document.querySelector('.es-split__legend').textContent;
    expect(legend).toMatch(/You keep\$90\.0090%/);
    expect(legend).toMatch(/Card processing \(Stripe\)\$5\.005\.0%/);
    expect(legend).not.toContain('Refunded');
    expect(share(1, 100000)).toBe('<0.1%');
  });
});

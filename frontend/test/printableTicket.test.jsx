import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import PrintableTicket from '../src/app/checkout/PrintableTicket';

/**
 * The printed ticket (found in QA, 2026-11-30): a named ticket printed its
 * holder's name twice, and a place at an open table must name the table only.
 */
const event = { title: 'Sahara Night', venue: 'A Golden Tree Banquet', startsAt: '2026-12-12T03:00:00Z', timezone: 'America/Chicago' };

describe('PrintableTicket', () => {
  it('prints the holder’s name once', () => {
    const { container } = render(<PrintableTicket event={event} qrSrc={null}
      ticket={{ id: 't1', tierName: 'Regular', table: '10', seat: { number: '1' }, attendeeName: 'Omar Saleh', status: 'valid' }} />);
    const names = [...container.querySelectorAll('dt')].filter((d) => d.textContent === 'Name:');
    expect(names).toHaveLength(1);
    expect(container.textContent).toContain('Seat:1');
  });

  it('a place at an open table: the table, no seat', () => {
    const { container } = render(<PrintableTicket event={event} qrSrc={null}
      ticket={{ id: 't2', tierName: 'Premium', table: 'Premium Table 9', seat: null, attendeeName: 'Lina Alrifaie', status: 'valid' }} />);
    expect(container.textContent).toContain('Table:Premium Table 9');
    expect(container.textContent).not.toMatch(/Seat:/);
    expect([...container.querySelectorAll('dt')].filter((d) => d.textContent === 'Name:')).toHaveLength(1);
  });
});

import { describe, test, expect } from 'vitest';
import { checkoutAdds } from '../src/app/lib/fees';

/**
 * What the buyer is told the checkout adds (owner, 2026-12-05). Only the card
 * fee (when buyers pay it) and tax (when there is one); never the commission,
 * which is the organizer's. The ticket picker and both seat-page baskets read
 * this one answer.
 */
describe('checkoutAdds', () => {
  const p = (over) => ({ card: true, manual: false, cardFee: false, tax: false, ...over });

  test('card fee and tax', () => {
    expect(checkoutAdds(p({ cardFee: true, tax: true }))).toEqual({
      label: 'Card fee and tax',
      sentence: 'Before the card processing fee and tax, which are shown at the checkout.',
    });
  });

  test('card fee only', () => {
    expect(checkoutAdds(p({ cardFee: true })).label).toBe('Card fee');
  });

  test('tax only: the organizer pays the card fee', () => {
    expect(checkoutAdds(p({ tax: true }))).toEqual({ label: 'Tax', sentence: 'Before tax, which is shown at the checkout.' });
  });

  test('nothing added: no basket row, and the buyer is told so', () => {
    expect(checkoutAdds(p({}))).toEqual({ label: null, sentence: 'No fees are added at the checkout.' });
  });

  test('paying the organizer directly carries no card fee, and the buyer is told', () => {
    expect(checkoutAdds(p({ cardFee: true, manual: true })).sentence).toMatch(/card payments only/);
  });

  test('a booking fee the organizer pays is never mentioned', () => {
    for (const cardFee of [true, false]) {
      for (const tax of [true, false]) {
        const { label, sentence } = checkoutAdds(p({ cardFee, tax, bookingFee: false }));
        expect(`${label} ${sentence}`).not.toMatch(/commission|Eventsli|booking/i);
      }
    }
  });

  // Owner, 2026-12-05: the Stripe fee and the booking fee, each named apart.
  test('card fee, booking fee and tax are each named', () => {
    expect(checkoutAdds(p({ cardFee: true, bookingFee: true, tax: true }))).toEqual({
      label: 'Card fee, booking fee and tax',
      sentence: 'Before the card processing fee, the booking fee and tax, which are shown at the checkout.',
    });
  });

  test('booking fee alone: the organizer covers the card fee', () => {
    expect(checkoutAdds(p({ bookingFee: true }))).toEqual({
      label: 'Booking fee',
      sentence: 'Before the booking fee, which is shown at the checkout.',
    });
  });

  test('an API from before the flags keeps the general wording', () => {
    expect(checkoutAdds({ card: true, manual: false }).label).toBe('Fees and tax');
    expect(checkoutAdds(null).label).toBe('Fees and tax');
  });
});

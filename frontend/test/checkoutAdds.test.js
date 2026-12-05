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

  test('never names the commission', () => {
    for (const cardFee of [true, false]) {
      for (const tax of [true, false]) {
        const { label, sentence } = checkoutAdds(p({ cardFee, tax }));
        expect(`${label} ${sentence}`).not.toMatch(/commission|Eventsli|booking/i);
      }
    }
  });

  test('an API from before the flags keeps the general wording', () => {
    expect(checkoutAdds({ card: true, manual: false }).label).toBe('Fees and tax');
    expect(checkoutAdds(null).label).toBe('Fees and tax');
  });
});

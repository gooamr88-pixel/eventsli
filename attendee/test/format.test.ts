import type { Order } from '../src/api/types';
import { isUpcoming } from '../src/hooks/useTickets';
import { countdown, daysUntil, eventHours, eventLongDay, eventTime, eventSpanText, minorDigits, listedTime, money, price, splitName } from '../src/lib/format';

/**
 * Money is an integer in the currency's MINOR unit. Dividing everything by 100
 * would print yen a hundred times too small and dinar ten times too large —
 * and every one of those prices is on a Pay button.
 */
describe('money', () => {
  it('knows each currency\'s decimals', () => {
    expect(minorDigits('USD')).toBe(2);
    expect(minorDigits('EGP')).toBe(2);
    expect(minorDigits('JPY')).toBe(0);
    expect(minorDigits('KWD')).toBe(3);
  });

  it('prints the amount the minor units mean', () => {
    expect(money(320000, 'EGP')).toBe('EGP 3,200');
    expect(money(4050, 'USD')).toBe('$40.50');
    expect(money(3000, 'JPY')).toMatch(/3,000/);
    expect(money(12500, 'KWD')).toMatch(/12\.5/);
  });

  it('drops .00 on whole amounts but keeps a real fraction', () => {
    expect(money(4000, 'USD')).toBe('$40');
    expect(money(4001, 'USD')).toBe('$40.01');
  });

  it('says Free for zero and nothing for an unknown price', () => {
    expect(price(0, 'USD')).toBe('Free');
    expect(money(null, 'USD')).toBe('');
    expect(money(100, null)).toBe('');
  });
});

describe('event times', () => {
  it('are told in the event\'s zone, not the phone\'s', () => {
    // 18:00Z is 8 PM in Cairo (UTC+2 in November) whoever holds the phone.
    expect(eventTime('2026-11-20T18:00:00Z', 'Africa/Cairo')).toBe('8:00 PM');
    expect(eventTime('2026-11-20T18:00:00Z', 'America/Toronto')).toBe('1:00 PM');
  });

  it('name both days when an event runs past midnight into another date', () => {
    const span = eventSpanText('2026-11-20T18:00:00Z', '2026-11-22T02:00:00Z', 'Africa/Cairo');
    expect(span.date).toMatch(/Nov 20 – Nov 22, 2026/);
    expect(span.time).toMatch(/Nov 20, 8:00 PM – Nov 22, 4:00 AM/);
  });

  it('count a hold down in minutes and seconds', () => {
    expect(countdown(12 * 60_000 + 4_000)).toBe('12:04');
    expect(countdown(-5)).toBe('0:00');
  });
});

describe('My Tickets: upcoming or past', () => {
  const order = (startsAt: string, endsAt: string | null): Order => ({
    orderId: 'o', currency: 'USD', totalCents: 100, purchasedAt: startsAt, tickets: [],
    event: { id: 'e', title: 't', slug: 's', startsAt, endsAt, timezone: 'UTC', venue: null, cancelled: false },
  });
  const now = Date.parse('2026-11-20T21:00:00Z');

  it('keeps a show that has started but not ended under Upcoming — that is when the code is needed', () => {
    expect(isUpcoming(order('2026-11-20T20:00:00Z', '2026-11-20T23:00:00Z'), now)).toBe(true);
  });

  it('files it under Past once it has ended', () => {
    expect(isUpcoming(order('2026-11-20T17:00:00Z', '2026-11-20T20:00:00Z'), now)).toBe(false);
  });

  it('gives an event with no end time six hours from its start', () => {
    expect(isUpcoming(order('2026-11-20T18:00:00Z', null), now)).toBe(true);
    expect(isUpcoming(order('2026-11-20T10:00:00Z', null), now)).toBe(false);
  });
});

describe('the event page hours line', () => {
  const tz = 'America/Chicago';
  test('a night out reads as one evening', () => {
    expect(eventHours('2026-12-12T03:00:00Z', '2026-12-12T08:00:00Z', tz)).toBe('9:00 PM – 2:00 AM');
  });
  test('longer than a day says until when', () => {
    expect(eventHours('2026-12-12T03:00:00Z', '2026-12-14T03:00:00Z', tz)).toBe('9:00 PM · until Sun, Dec 13');
  });
  test('no time entered (midnight) shows nothing', () => {
    expect(eventHours('2026-12-04T06:00:00Z', '2026-12-05T05:59:00Z', tz)).toBe('');
  });
  test('the long day', () => {
    expect(eventLongDay('2026-12-12T03:00:00Z', tz)).toBe('Friday, Dec 11, 2026');
  });
});

describe('the next-event pass day words', () => {
  const ny = 'America/New_York';
  const now = Date.parse('2026-12-03T18:15:00Z'); // 1:15 PM in New York, Dec 3
  test('midnight Dec 4 in New York is tomorrow, not "today"', () => {
    expect(daysUntil('2026-12-04T05:00:00Z', ny, now)).toBe(1);
  });
  test('the same evening is today', () => {
    expect(daysUntil('2026-12-04T01:00:00Z', ny, now)).toBe(0);
  });
  test('next week counts calendar days', () => {
    expect(daysUntil('2026-12-11T05:00:00Z', ny, now)).toBe(8);
  });
});

describe('splitName', () => {
  it('splits at the first space and keeps the rest as the last name', () => {
    expect(splitName('Yousef Amr Mahmoud')).toEqual({ first: 'Yousef', last: 'Amr Mahmoud' });
    expect(splitName('  Cher ')).toEqual({ first: 'Cher', last: '' });
    expect(splitName(null)).toEqual({ first: '', last: '' });
  });
});

describe('listedTime on iPhone', () => {
  it('hides midnight even when the clock writes a narrow space before AM (iOS)', () => {
    expect(listedTime('2026-12-31T08:00:00Z', 'America/Los_Angeles')).toBe('');
    expect(eventTime('2026-12-31T08:00:00Z', 'America/Los_Angeles')).toBe('12:00 AM');
    expect(eventTime('2026-12-12T02:00:00Z', 'America/Chicago')).toBe('8:00 PM');
  });
  it('treats the iPhone narrow no-break space as a plain one', () => {
    const spy = jest.spyOn(Date.prototype, 'toLocaleTimeString').mockReturnValue('12:00 AM');
    try {
      expect(listedTime('2026-12-31T08:00:00Z', 'America/Los_Angeles')).toBe('');
      spy.mockReturnValue('8:00 PM');
      expect(eventTime('2026-12-12T02:00:00Z', 'America/Chicago')).toBe('8:00 PM');
    } finally {
      spy.mockRestore();
    }
  });
});

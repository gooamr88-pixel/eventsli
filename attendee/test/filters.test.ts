import { dateHint, dateLabel, dateRange, eventQueryFor, filterCount, flagOf, fromParams, NO_FILTERS, toParams, weekendRange } from '@/lib/filters';

// Local times throughout: the filters work in the phone's own day.
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h, 0, 0);

describe('event filters', () => {
  test('the weekend is Friday 00:00 to Monday 00:00, and on a Saturday the one under way', () => {
    const wed = weekendRange(at(2026, 12, 2));
    expect(wed.from).toEqual(new Date(2026, 11, 4));
    expect(wed.to).toEqual(new Date(2026, 11, 7));
    const sat = weekendRange(at(2026, 12, 5));
    expect(sat.from).toEqual(new Date(2026, 11, 4));
    const sun = weekendRange(at(2026, 12, 6));
    expect(sun.from).toEqual(new Date(2026, 11, 4));
    const fri = weekendRange(at(2026, 12, 4));
    expect(fri.from).toEqual(new Date(2026, 11, 4));
  });

  test('a date choice becomes from/to; today starts now, so nothing already over is listed', () => {
    const now = at(2026, 12, 2, 15);
    expect(dateRange(null, now)).toBeNull();
    expect(dateRange('today', now)).toEqual({ from: now.toISOString(), to: new Date(2026, 11, 3).toISOString() });
    expect(dateRange('tomorrow', now)).toEqual({ from: new Date(2026, 11, 3).toISOString(), to: new Date(2026, 11, 4).toISOString() });
    expect(dateRange('month', now)?.to).toBe(new Date(2027, 0, 1).toISOString());
    expect(dateRange('2026-12-24', now)).toEqual({ from: new Date(2026, 11, 24).toISOString(), to: new Date(2026, 11, 25).toISOString() });
    expect(dateRange('nonsense', now)).toBeNull();
  });

  test('labels', () => {
    expect(dateLabel(null)).toBe('Any date');
    expect(dateLabel('weekend')).toBe('This weekend');
    expect(dateLabel('2026-12-24')).toMatch(/24/);
  });

  test('the API query: a place or country wins over Home’s city; nothing unset is sent', () => {
    const now = at(2026, 12, 2, 15);
    expect(eventQueryFor(NO_FILTERS, 'Houston', now)).toEqual({
      q: undefined, venue: undefined, city: 'Houston', country: undefined, category: undefined, from: undefined, to: undefined, onSale: undefined,
    });
    expect(eventQueryFor({ ...NO_FILTERS, country: 'CA' }, 'Houston', now).city).toBeUndefined();
    expect(eventQueryFor({ ...NO_FILTERS, place: 'Toronto' }, 'Houston', now).city).toBe('Toronto');
    const q = eventQueryFor({ ...NO_FILTERS, name: ' Adel ', venue: 'Golden', when: 'tomorrow', onSale: true }, null, now);
    expect(q).toMatchObject({ q: 'Adel', venue: 'Golden', onSale: true, from: new Date(2026, 11, 3).toISOString() });
  });

  test('flags and date hints', () => {
    expect(flagOf('ca')).toBe('🇨🇦');
    expect(flagOf('USA')).toBe('');
    expect(flagOf(null)).toBe('');
    expect(dateHint('weekend', at(2026, 12, 2))).toMatch(/4.*6/);
    expect(dateHint('month', at(2026, 12, 2))).toMatch(/December 2026/);
  });

  test('params carry only what is set, and come back the same', () => {
    expect(toParams(NO_FILTERS)).toEqual({});
    const f = { name: ' Adel ', venue: 'Golden Tree', place: 'Houston', country: 'US', when: 'weekend', category: 'concert', onSale: true };
    const p = toParams(f);
    expect(p).toEqual({ q: 'Adel', venue: 'Golden Tree', place: 'Houston', country: 'US', when: 'weekend', category: 'concert', onSale: '1' });
    expect(fromParams(p)).toEqual({ ...f, name: 'Adel' });
    expect(filterCount(f)).toBe(7);
    expect(filterCount(NO_FILTERS)).toBe(0);
  });
});

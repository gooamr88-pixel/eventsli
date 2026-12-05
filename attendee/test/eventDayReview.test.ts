jest.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'file:///docs/', readAsStringAsync: jest.fn(), writeAsStringAsync: jest.fn(async () => undefined),
  deleteAsync: jest.fn(async () => undefined), readDirectoryAsync: jest.fn(async () => []),
}));
jest.mock('../src/api/endpoints', () => ({ eventDay: jest.fn() }));

import type { Order } from '../src/api/types';
import { eventsToPrefetch } from '../src/lib/dayPrefetch';
import { fitToEvent, pickDayEvent, type DayEventFacts } from '../src/lib/eventDay';

/**
 * The Event Day page's rules for a phone holding older copies (2026-12-04
 * final review): which copy of the event to believe, what of the guide still
 * fits it, and which days are saved ahead for a venue with no signal.
 */
const H = 3_600_000;
const NOW = Date.parse('2026-12-10T12:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();
const EV: DayEventFacts = {
  id: 'e1', slug: 's', title: 'Oud Night', cancelled: false, startsAt: iso(NOW + 6 * H), endsAt: iso(NOW + 10 * H),
  timezone: 'Africa/Cairo', coverUrl: null, venue: 'Garden', city: 'Cairo', organizer: { name: 'Nile' },
};
const orderEvent = (over: Partial<DayEventFacts> = {}) => {
  const { organizer: _o, ...rest } = { ...EV, ...over };
  return rest;
};

describe('pickDayEvent — which copy of the event to believe', () => {
  it('a live answer wins', () => {
    const moved = { ...EV, startsAt: iso(NOW + 30 * H) };
    expect(pickDayEvent(moved, { event: EV, savedAt: NOW }, { event: orderEvent(), updatedAt: NOW + 1 })?.startsAt).toBe(moved.startsAt);
  });
  it('else the newer of the saved page and My Tickets sets the date', () => {
    const later = iso(NOW + 7 * 24 * H);
    expect(pickDayEvent(null, { event: EV, savedAt: NOW - H }, { event: orderEvent({ startsAt: later }), updatedAt: NOW })?.startsAt).toBe(later);
    expect(pickDayEvent(null, { event: EV, savedAt: NOW }, { event: orderEvent({ startsAt: later }), updatedAt: NOW - H })?.startsAt).toBe(EV.startsAt);
  });
  it('cancelled from either source wins, whichever is newer', () => {
    expect(pickDayEvent(null, { event: EV, savedAt: NOW }, { event: orderEvent({ cancelled: true }), updatedAt: NOW - H })?.cancelled).toBe(true);
    expect(pickDayEvent(null, { event: { ...EV, cancelled: true }, savedAt: NOW - H }, { event: orderEvent(), updatedAt: NOW })?.cancelled).toBe(true);
    expect(pickDayEvent(EV, null, { event: orderEvent({ cancelled: true }), updatedAt: NOW })?.cancelled).toBe(true);
  });
  it('with only one source, that one; with none, nothing', () => {
    expect(pickDayEvent(null, null, { event: orderEvent(), updatedAt: NOW })?.organizer).toBeNull();
    expect(pickDayEvent(null, { event: EV, savedAt: NOW }, null)).toEqual(EV);
    expect(pickDayEvent(null, null, null)).toBeNull();
  });
});

describe('fitToEvent — the saved guide against the event as it stands now', () => {
  const guide = { doorsOpenAt: iso(NOW + 5 * H), lastEntryAt: iso(NOW + 8 * H), tips: ['x'] };
  const schedule = [{ startsAt: iso(NOW + 7 * H), title: 'Headliner' }, { startsAt: null, title: 'Meet the band' }];
  it('unchanged when it fits', () => {
    const f = fitToEvent(guide, schedule, EV);
    expect(f.guide).toBe(guide);
    expect(f.schedule).toHaveLength(2);
  });
  it('postponed: the old doors, last entry and timed programme go; the rest stays', () => {
    const f = fitToEvent(guide, schedule, { ...EV, startsAt: iso(NOW + 7 * 24 * H), endsAt: iso(NOW + 7 * 24 * H + 4 * H) });
    expect(f.guide).toEqual({ ...guide, doorsOpenAt: null, lastEntryAt: null });
    expect(f.schedule.map((s) => s.title)).toEqual(['Meet the band']);
  });
  it('cancelled: nothing at all', () => {
    expect(fitToEvent(guide, schedule, { ...EV, cancelled: true })).toEqual({ guide: null, schedule: [] });
  });
});

describe('eventsToPrefetch — which Event Day pages are saved ahead', () => {
  const o = (id: string, startIn: number, over: Partial<NonNullable<Order['event']>> = {}, gone = false): Order => ({
    orderId: `o-${id}`, currency: null, totalCents: null, purchasedAt: iso(NOW),
    event: { id, title: id, slug: id, startsAt: iso(NOW + startIn), endsAt: iso(NOW + startIn + 3 * H), timezone: null, venue: null, cancelled: false, ...over },
    tickets: [{ id: `t-${id}`, status: 'valid', attendeeName: null, tierName: null, seat: null, table: null, addons: [], transferred: false, transferredAway: gone, scannedAt: null, qr: 'q' }],
  });
  it('the next three days, not over, not cancelled, still holding a ticket, once each, at most four', () => {
    const orders = [
      o('tonight', 5 * H), o('tonight', 5 * H), o('in2days', 48 * H), o('nextweek', 7 * 24 * H),
      o('over', -10 * H), o('called-off', 10 * H, { cancelled: true }), o('given-away', 10 * H, {}, true),
      o('a', 20 * H), o('b', 21 * H), o('c', 22 * H),
    ];
    expect(eventsToPrefetch(orders, NOW)).toEqual(['tonight', 'in2days', 'a', 'b']);
  });
});

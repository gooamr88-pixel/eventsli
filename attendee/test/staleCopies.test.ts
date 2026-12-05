/**
 * OLD COPIES ON THE PHONE (2026-12-04, owner's follow-up to the final review):
 *
 *   · an entry code is drawn only for a ticket that can still get in — the
 *     door decides, but the phone must not show a pass it knows is dead;
 *   · a saved Event Day page never goes BACKWARDS: an older reply (asked for
 *     before an admin hid the guide or removed a tip) cannot overwrite a newer
 *     one, and a page for a ticket no longer held is deleted;
 *   · "Last updated" reads on the phone's clock.
 */
const mockDisk = new Map<string, string>();
jest.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'file:///docs/',
  readAsStringAsync: jest.fn(async (f: string) => { if (!mockDisk.has(f)) throw new Error('missing'); return mockDisk.get(f); }),
  writeAsStringAsync: jest.fn(async (f: string, s: string) => { mockDisk.set(f, s); }),
  deleteAsync: jest.fn(async (f: string) => { mockDisk.delete(f); }),
  readDirectoryAsync: jest.fn(async () => [...mockDisk.keys()].map((k) => k.replace('file:///docs/', ''))),
}));
jest.mock('../src/api/endpoints', () => ({ eventDay: jest.fn() }));

import { ApiError } from '../src/api/client';
import * as endpoints from '../src/api/endpoints';
import type { EventDayData, Order, Ticket } from '../src/api/types';
import { loadDay, saveDay } from '../src/lib/dayCache';
import { heldEventIds, prefetchDays } from '../src/lib/dayPrefetch';
import { updatedAgo } from '../src/lib/i18n';
import { drawableCode, noCodeReason } from '../src/lib/ticketCode';

const api = endpoints as jest.Mocked<typeof endpoints>;
const H = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
const file = (id: string) => `file:///docs/eventsli-day-${id}.json`;

function day(id: string, tips: string[]): EventDayData {
  return {
    event: { id, slug: id, title: 'Oud Night', cancelled: false, startsAt: iso(Date.now() + 26 * H), endsAt: null, timezone: 'Africa/Cairo' } as EventDayData['event'],
    guide: { doorsOpenAt: null, lastEntryAt: null, arriveEarlyMinutes: null, entrance: { en: null, ar: null }, dressCode: { en: null, ar: null }, facts: {}, tips: tips.map((text) => ({ text, textAr: null })), updatedAt: null, empty: tips.length === 0 } as EventDayData['guide'],
    schedule: [],
    organizerProfile: null,
  };
}

const ticket = (over: Partial<Ticket> = {}): Ticket => ({
  id: 't1', status: 'valid', attendeeName: null, tierName: null, seat: null, table: null, addons: [],
  transferred: false, transferredAway: false, scannedAt: null, qr: 'SIGNED', ...over,
} as Ticket);

function order(eventId: string, tickets: Ticket[], startsIn = 26 * H): Order {
  return {
    orderId: `o-${eventId}`, currency: 'EGP', totalCents: 0, purchasedAt: iso(Date.now() - H),
    event: { id: eventId, title: 'x', slug: eventId, startsAt: iso(Date.now() + startsIn), endsAt: null, timezone: 'Africa/Cairo', venue: null, cancelled: false, city: null },
    tickets,
  } as Order;
}

beforeEach(() => { mockDisk.clear(); jest.clearAllMocks(); });

describe('entry codes: only for a ticket that can still get in', () => {
  it('a good ticket shows its code', () => {
    expect(drawableCode(ticket(), false)).toBe('SIGNED');
  });
  it('voided, given away, or the event cancelled: no code, and the reason', () => {
    expect(drawableCode(ticket({ status: 'void' }), false)).toBeNull();
    expect(noCodeReason(ticket({ status: 'void' }), false)).toBe('void');
    expect(drawableCode(ticket({ transferredAway: true }), false)).toBeNull();
    expect(noCodeReason(ticket({ transferredAway: true }), false)).toBe('given');
    expect(drawableCode(ticket(), true)).toBeNull();
    expect(noCodeReason(ticket(), true)).toBe('cancelled');
  });
  it('a scanned ticket keeps its code (the door answers "already used", with the time)', () => {
    expect(drawableCode(ticket({ status: 'scanned', scannedAt: iso(Date.now()) }), false)).toBe('SIGNED');
  });
  it('no token from the server: nothing to draw', () => {
    expect(drawableCode(ticket({ qr: null }), false)).toBeNull();
  });
});

describe('saved Event Day pages never go backwards', () => {
  it('an older reply landing last does not bring back a removed tip', async () => {
    const t0 = Date.now();
    // The page asked at t0+2s, after the admin removed the tip: one tip left.
    expect(await saveDay('u1', day('e1', ['Bring a jacket.']), t0 + 2000)).toBe(true);
    // The quiet prefetch asked at t0, before the removal, and answers late.
    expect(await saveDay('u1', day('e1', ['Free parking behind the hall.', 'Bring a jacket.']), t0)).toBe(false);
    const kept = await loadDay('u1', 'e1');
    expect(kept?.data.guide.tips.map((x) => x.text)).toEqual(['Bring a jacket.']);
    expect(kept?.savedAt).toBe(t0 + 2000);
  });

  it('a newer reply replaces the copy: a hidden guide empties the saved page', async () => {
    const t0 = Date.now();
    await saveDay('u1', day('e1', ['Free parking behind the hall.']), t0);
    expect(await saveDay('u1', day('e1', []), t0 + 1000)).toBe(true);
    expect((await loadDay('u1', 'e1'))?.data.guide.empty).toBe(true);
  });

  it('prefetch: a 404 (ticket no longer theirs) deletes the saved page', async () => {
    await saveDay('u1', day('e1', ['Come early.']), Date.now() - 2 * H);
    api.eventDay.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'That event is not available.'));
    await prefetchDays('TOKEN', 'u1', [order('e1', [ticket()])]);
    expect(mockDisk.has(file('e1'))).toBe(false);
  });

  it('prefetch: no signal keeps the saved page', async () => {
    await saveDay('u1', day('e1', ['Come early.']), Date.now() - 2 * H);
    api.eventDay.mockRejectedValue(new Error('Network request failed'));
    await prefetchDays('TOKEN', 'u1', [order('e1', [ticket()])]);
    expect(mockDisk.has(file('e1'))).toBe(true);
  });

  it('prefetch: pages of events no longer held go, even if never opened again', async () => {
    const old = Date.now() - 2 * H;
    await saveDay('u1', day('kept', ['a']), old);
    await saveDay('u1', day('refunded', ['b']), old);
    await saveDay('u1', day('voided', ['c']), old);
    await saveDay('u1', day('given', ['d']), old);
    api.eventDay.mockRejectedValue(new Error('Network request failed'));
    await prefetchDays('TOKEN', 'u1', [
      order('kept', [ticket()]),
      order('voided', [ticket({ status: 'void' })]),
      order('given', [ticket({ transferredAway: true })]),
    ]);
    expect([...mockDisk.keys()]).toEqual([file('kept')]);
  });

  it('heldEventIds: one per event, only with a ticket that can still get in', () => {
    expect(heldEventIds([order('a', [ticket(), ticket({ id: 't2' })]), order('a', [ticket()]), order('b', [ticket({ status: 'void' })])])).toEqual(['a']);
  });
});

describe('"Last updated" on the phone\'s clock', () => {
  const now = Date.parse('2026-12-10T18:00:00Z');
  it('reads as minutes, then hours, then the day', () => {
    expect(updatedAgo(now - 20_000, 'en', now)).toBe('just now');
    expect(updatedAgo(now - 12 * 60_000, 'en', now)).toBe('12 min ago');
    expect(updatedAgo(now - 3 * H, 'en', now)).toBe('3 h ago');
    expect(updatedAgo(now - 30 * H, 'en', now)).toMatch(/Dec 9/);
  });
  it('in Arabic', () => {
    expect(updatedAgo(now - 20_000, 'ar', now)).toBe('الآن');
    expect(updatedAgo(now - 12 * 60_000, 'ar', now)).toBe('قبل 12 دقيقة');
    expect(updatedAgo(now - 3 * H, 'ar', now)).toBe('قبل 3 ساعة');
  });
  it('a clock set behind the saved time still reads "just now", never negative', () => {
    expect(updatedAgo(now + 5 * 60_000, 'en', now)).toBe('just now');
  });
});

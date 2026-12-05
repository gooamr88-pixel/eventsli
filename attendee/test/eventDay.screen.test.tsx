/**
 * The EVENT DAY SCREEN (2026-12-04 final review), rendered, against a mocked
 * API and an in-memory phone mockDisk: what a ticket holder sees online, with no
 * signal, after their ticket stopped being theirs, and after the event was
 * cancelled or postponed while the phone held an older copy.
 */
const mockDisk = new Map<string, string>();
jest.mock('expo-router', () => ({
  router: { replace: jest.fn(), push: jest.fn(), back: jest.fn(), canGoBack: () => true },
  useLocalSearchParams: () => ({ eventId: 'ev-1' }),
}));
jest.mock('@/api/endpoints');
jest.mock('@/hooks/useNearMe', () => ({ useNearMe: () => ({ status: 'off', pos: null }) }));
jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(async () => undefined), impactAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined), ImpactFeedbackStyle: {}, NotificationFeedbackType: {},
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null), setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined), WHEN_UNLOCKED_THIS_DEVICE_ONLY: 0,
}));
jest.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'file:///docs/',
  readAsStringAsync: jest.fn(async (f: string) => { if (!mockDisk.has(f)) throw new Error('missing'); return mockDisk.get(f); }),
  writeAsStringAsync: jest.fn(async (f: string, s: string) => { mockDisk.set(f, s); }),
  deleteAsync: jest.fn(async (f: string) => { mockDisk.delete(f); }),
  readDirectoryAsync: jest.fn(async () => [...mockDisk.keys()].map((k) => k.replace('file:///docs/', ''))),
}));
jest.mock('react-native-reanimated', () => require('./mocks/reanimated'));
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react-native';

import { ApiError } from '../src/api/client';
import * as endpoints from '../src/api/endpoints';
import type { EventDayData, Order } from '../src/api/types';
import DayScreen from '../src/app/day/[eventId]';
import { useSession } from '../src/auth/session';
import { packDay } from '../src/lib/dayCache';
import { useLang } from '../src/lib/i18n';
import { queryClient } from '../src/lib/queryClient';

const api = endpoints as jest.Mocked<typeof endpoints>;
const H = 3_600_000;
const START = Date.now() + 26 * H;   // tomorrow: the "ahead" phase, nothing time-critical
const FILE = 'file:///docs/eventsli-day-ev-1.json';
const iso = (ms: number) => new Date(ms).toISOString();

function day(over: Partial<EventDayData['event']> = {}, guide: Partial<EventDayData['guide']> = {}): EventDayData {
  return {
    event: {
      id: 'ev-1', slug: 'oud-night', title: 'Oud Night', cancelled: false, startsAt: iso(START), endsAt: iso(START + 4 * H),
      timezone: 'Africa/Cairo', coverUrl: null, category: 'music', categoryLabel: 'Music', venue: 'Garden Theatre',
      venueAddress: null, city: 'Cairo', country: 'EG', venueLocation: null, organizer: { name: 'Nile Nights' },
      ...over,
    } as EventDayData['event'],
    guide: {
      doorsOpenAt: iso(START - H), lastEntryAt: null, arriveEarlyMinutes: null,
      entrance: { en: 'Gate 3, by the fountain', ar: null }, dressCode: { en: null, ar: null },
      facts: { prayerArea: true }, tips: [{ text: 'Come early, the gate is busy.', textAr: null }],
      updatedAt: null, empty: false, ...guide,
    } as EventDayData['guide'],
    schedule: [],
    organizerProfile: null,
  };
}

function order(over: Partial<NonNullable<Order['event']>> = {}): Order {
  return {
    orderId: 'o1', currency: 'EGP', totalCents: 25000, purchasedAt: iso(Date.now() - 24 * H),
    event: { id: 'ev-1', title: 'Oud Night', slug: 'oud-night', startsAt: iso(START), endsAt: iso(START + 4 * H), timezone: 'Africa/Cairo', venue: 'Garden Theatre', cancelled: false, city: 'Cairo', ...over },
    tickets: [{ id: 't1', status: 'valid', attendeeName: 'Sara', tierName: 'General', seat: null, table: null, addons: [], transferred: false, transferredAway: false, scannedAt: null, qr: 'QR' }],
  };
}

/** My Tickets as the phone has it, and when it was last fetched. */
function tickets(orders: Order[], updatedAt: number) {
  api.myTickets.mockResolvedValue(orders);
  queryClient.setQueryData(['tickets'], orders, { updatedAt });
}

const draw = () => render(<QueryClientProvider client={queryClient}><DayScreen /></QueryClientProvider>);

beforeEach(() => {
  jest.clearAllMocks();
  queryClient.clear();
  mockDisk.clear();
  useLang.setState({ lang: 'en', loaded: true });
  useSession.setState({
    account: { token: 'SESSION', expiresAt: iso(Date.now() + 24 * H), user: { id: 'u1', email: 'sara@example.com', fullName: 'Sara', role: 'attendee', accountTypes: ['attendee'] } },
  });
});
afterAll(() => { queryClient.clear(); });

it('online: the guide is shown and saved on the phone for later', async () => {
  tickets([order()], Date.now());
  api.eventDay.mockResolvedValue(day());
  await draw();
  expect(await screen.findByText('Come early, the gate is busy.')).toBeTruthy();
  expect(screen.getByText(/Gate 3, by the fountain/)).toBeTruthy();
  await waitFor(() => expect(mockDisk.has(FILE)).toBe(true));
  // Always says how fresh it is; live, so no "no connection".
  expect(await screen.findByText('Last updated just now.')).toBeTruthy();
  expect(screen.queryByText(/No connection/)).toBeNull();
});

it('no signal: the saved copy opens, and says it is a saved copy', async () => {
  mockDisk.set(FILE, packDay('u1', day(), Date.now() - H));
  tickets([order()], Date.now() - 2 * H);
  api.eventDay.mockRejectedValue(new Error('Network request failed'));
  await draw();
  expect(await screen.findByText('Come early, the gate is busy.')).toBeTruthy();
  // After the app's own retries (about three seconds) give up.
  expect(await screen.findByText('No connection. Showing the copy saved on this phone, last updated 1 h ago.', {}, { timeout: 8000 })).toBeTruthy();
});

it('a saved copy, while the live page loads: says it is saved and being checked', async () => {
  mockDisk.set(FILE, packDay('u1', day(), Date.now() - 2 * H));
  tickets([order()], Date.now());
  api.eventDay.mockReturnValue(new Promise(() => undefined));   // never answers
  await draw();
  expect(await screen.findByText('Saved on this phone, last updated 2 h ago. Checking for changes…')).toBeTruthy();
});

it('hidden or tip removed since the copy was saved: the live answer replaces it, on screen and on the phone', async () => {
  mockDisk.set(FILE, packDay('u1', day(), Date.now() - H));
  tickets([order()], Date.now());
  api.eventDay.mockResolvedValue(day({}, { empty: true, tips: [], entrance: { en: null, ar: null }, doorsOpenAt: null, facts: {} }));
  await draw();
  await waitFor(() => expect(screen.queryByText('Come early, the gate is busy.')).toBeNull());
  await waitFor(() => expect(JSON.parse(mockDisk.get(FILE) as string).data.guide.tips).toEqual([]));
  expect(screen.queryByText(/Gate 3, by the fountain/)).toBeNull();
});

it('in Arabic, the stamp is Arabic too', async () => {
  useLang.setState({ lang: 'ar', loaded: true });
  tickets([order()], Date.now());
  api.eventDay.mockResolvedValue(day());
  await draw();
  expect(await screen.findByText('آخر تحديث الآن.')).toBeTruthy();
});

it('a copy saved by another account on this phone is never shown', async () => {
  mockDisk.set(FILE, packDay('someone-else', day(), Date.now() - H));
  tickets([order()], Date.now() - 2 * H);
  api.eventDay.mockRejectedValue(new Error('Network request failed'));
  await draw();
  expect(await screen.findByText('Oud Night')).toBeTruthy();
  expect(screen.queryByText('Come early, the gate is busy.')).toBeNull();
});

it('the ticket is no longer theirs (404): the saved copy is deleted, not shown', async () => {
  mockDisk.set(FILE, packDay('u1', day(), Date.now() - H));
  tickets([order()], Date.now() - 2 * H);
  api.eventDay.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'That event is not available.'));
  await draw();
  await waitFor(() => expect(mockDisk.has(FILE)).toBe(false));
  await waitFor(() => expect(screen.queryByText('Come early, the gate is busy.')).toBeNull());
  expect(screen.queryByText(/No connection|Saved on this phone/)).toBeNull();
});

it('cancelled since the page was saved: My Tickets knows, so it says cancelled and drops the tips', async () => {
  mockDisk.set(FILE, packDay('u1', day(), Date.now() - 3 * H));
  tickets([order({ cancelled: true })], Date.now());
  api.eventDay.mockRejectedValue(new Error('Network request failed'));
  await draw();
  expect(await screen.findByText(/This event has been cancelled/)).toBeTruthy();
  expect(screen.queryByText('Come early, the gate is busy.')).toBeNull();
});

it('cancelled, live answer: says so, no tips', async () => {
  tickets([order({ cancelled: true })], Date.now());
  api.eventDay.mockResolvedValue(day({ cancelled: true }, { empty: true, tips: [], entrance: { en: null, ar: null }, doorsOpenAt: null, facts: {} }));
  await draw();
  expect(await screen.findByText(/This event has been cancelled/)).toBeTruthy();
});

it('postponed since the page was saved: the new date shows, the old doors time does not', async () => {
  const moved = START + 7 * 24 * H;
  mockDisk.set(FILE, packDay('u1', day(), Date.now() - 3 * H));
  tickets([order({ startsAt: iso(moved), endsAt: iso(moved + 4 * H) })], Date.now());
  api.eventDay.mockRejectedValue(new Error('Network request failed'));
  await draw();
  // The tips stay (they are about the place, not the date)…
  expect(await screen.findByText('Come early, the gate is busy.')).toBeTruthy();
  // …but no "Doors" line from the old date anywhere in the plan.
  const oldDoors = new Date(START - H).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Cairo' });
  expect(screen.queryByText(new RegExp(`Doors.*${oldDoors.replace(/\s/g, '\\s')}`))).toBeNull();
});

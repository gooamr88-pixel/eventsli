/**
 * THE TICKET SCREEN (2026-12-04): a code on a phone is not proof of entry —
 * the door scans every one against the server. What the phone can do is not
 * show a pass it knows is dead, and say how old its list is.
 */
jest.mock('expo-router', () => ({
  router: { replace: jest.fn(), push: jest.fn(), back: jest.fn(), canGoBack: () => true },
  useLocalSearchParams: () => ({ orderId: 'o1' }),
}));
jest.mock('@/api/endpoints');
jest.mock('expo-calendar/legacy', () => ({ createEventInCalendarAsync: jest.fn() }));
jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(async () => undefined), impactAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined), ImpactFeedbackStyle: {}, NotificationFeedbackType: {},
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null), setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined), WHEN_UNLOCKED_THIS_DEVICE_ONLY: 0,
}));
jest.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'file:///docs/', readAsStringAsync: jest.fn(async () => { throw new Error('missing'); }),
  writeAsStringAsync: jest.fn(async () => undefined), deleteAsync: jest.fn(async () => undefined), readDirectoryAsync: jest.fn(async () => []),
}));
jest.mock('react-native-reanimated', () => require('./mocks/reanimated'));
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('@/ui/QrCode', () => {
  const { Text } = require('react-native');
  return { QrCode: ({ value }: { value: string }) => <Text>{`QR:${value}`}</Text> };
});

import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react-native';

import * as endpoints from '../src/api/endpoints';
import type { Order, Ticket } from '../src/api/types';
import TicketScreen from '../src/app/ticket/[orderId]';
import { useSession } from '../src/auth/session';
import { queryClient } from '../src/lib/queryClient';

const api = endpoints as jest.Mocked<typeof endpoints>;
const H = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();

const ticket = (over: Partial<Ticket> = {}): Ticket => ({
  id: 'aaaaaaaa-1', status: 'valid', attendeeName: 'Sara', tierName: 'General', seat: null, table: null, addons: [],
  transferred: false, transferredAway: false, scannedAt: null, qr: 'SIGNED-1', ...over,
} as Ticket);

function order(tickets: Ticket[], cancelled = false): Order {
  return {
    orderId: 'o1', currency: 'EGP', totalCents: 25000, purchasedAt: iso(Date.now() - 24 * H),
    event: { id: 'ev-1', title: 'Oud Night', slug: 'oud-night', startsAt: iso(Date.now() + 26 * H), endsAt: iso(Date.now() + 30 * H), timezone: 'Africa/Cairo', venue: 'Garden Theatre', cancelled, city: 'Cairo' },
    tickets,
  } as Order;
}

const draw = () => render(<QueryClientProvider client={queryClient}><TicketScreen /></QueryClientProvider>);

beforeEach(() => {
  jest.clearAllMocks();
  queryClient.clear();
  useSession.setState({
    account: { token: 'SESSION', expiresAt: iso(Date.now() + 24 * H), user: { id: 'u1', email: 'sara@example.com', fullName: 'Sara', role: 'attendee', accountTypes: ['attendee'] } },
  });
});
afterAll(() => { queryClient.clear(); });

it('a good ticket shows its code, says staff scan it, and says how fresh the list is', async () => {
  api.myTickets.mockResolvedValue([order([ticket()])]);
  await draw();
  expect(await screen.findByText('QR:SIGNED-1')).toBeTruthy();
  expect(screen.getByText(/staff scan it to let you in/)).toBeTruthy();
  expect(screen.getByText('Last updated just now')).toBeTruthy();
  expect(screen.queryByText(/works offline/)).toBeNull();
});

it('a voided ticket in a saved list shows no code, and says why', async () => {
  // The token is still in the old saved copy; the phone must not draw it.
  api.myTickets.mockResolvedValue([order([ticket({ status: 'void' })])]);
  await draw();
  expect(await screen.findByText('This ticket was cancelled and will not get you in.')).toBeTruthy();
  expect(screen.queryByText(/^QR:/)).toBeNull();
  expect(screen.queryByText('Give this ticket to someone')).toBeNull();
});

it('a cancelled event shows no code on any ticket', async () => {
  api.myTickets.mockResolvedValue([order([ticket()], true)]);
  await draw();
  expect(await screen.findByText('This event was cancelled, so this ticket has no entry code.')).toBeTruthy();
  expect(screen.queryByText(/^QR:/)).toBeNull();
});

it('no signal: the saved list shows, with "No connection" and its age', async () => {
  queryClient.setQueryData(['tickets'], [order([ticket()])], { updatedAt: Date.now() - 3 * H });
  api.myTickets.mockRejectedValue(new Error('Network request failed'));
  await draw();
  expect(await screen.findByText('QR:SIGNED-1')).toBeTruthy();
  expect(await screen.findByText('No connection. Last updated 3h ago', {}, { timeout: 8000 })).toBeTruthy();
});

/**
 * OPEN SEATING in the app (owner, 2026-11-29): buyers choose how many places
 * at an open table, never a seat — the rules, the map model, and the sheet.
 */
jest.mock('expo-router', () => ({
  router: { replace: jest.fn(), push: jest.fn(), back: jest.fn(), canGoBack: () => true },
  useLocalSearchParams: () => ({}),
}));
jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(async () => undefined), impactAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined),
  ImpactFeedbackStyle: {}, NotificationFeedbackType: {},
}));
jest.mock('react-native-reanimated', () => require('./mocks/reanimated'));
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

import { fireEvent, render, screen } from '@testing-library/react-native';

import type { SeatMap } from '../src/api/types';
import { buildModel } from '../src/seating/model';
import { PlacesSheet } from '../src/seating/PlacesSheet';
import { bounds, freePlaces, placesCount, placesPrice, sellsPlaces, setPlaces, tableTitle } from '../src/seating/places';

const seat = (id: string, tableId: string, index: number, over: Partial<SeatMap['seats'][number]> = {}) => ({
  id, tableId, tierId: 'premium', section: null, row: null, number: null, priceCents: 30000, index, available: true, ...over,
});

function payload(): SeatMap {
  return {
    event: { id: 'e', slug: 's', title: 'Sahara', currency: 'CAD', purchaseMode: 'seat_only', admissionType: 'reserved', maxTicketsPerOrder: 10, startsAt: '2026-12-11T03:00:00Z', endsAt: null },
    map: { id: 'm', version: 1, layout: {} },
    tiers: [
      { id: 'premium', name: 'Premium', priceCents: 30000, onSale: true, soldOut: false, maxPerOrder: null, description: 'Includes appetizers & dinner.', kind: 'standard' },
      { id: 'regular', name: 'Regular', priceCents: 15000, onSale: true, soldOut: false, maxPerOrder: null, description: null, kind: 'standard' },
    ],
    tables: [
      { id: 'T9', label: 'Premium Table 9', seatCount: 4, priceCents: 120000, status: 'available', canBookWhole: false, isPrivate: false,
        position: { x: 30, y: 40, rotation: 0 }, shape: 'rect', tierId: 'premium', placesOpen: true, placesMin: 2, placesLeft: 3, placePrices: [30000, 30000, 30000] },
      { id: 'T10', label: '10', seatCount: 2, priceCents: null, status: 'available', canBookWhole: false, isPrivate: false,
        position: { x: 70, y: 40, rotation: 0 }, shape: 'round', tierId: 'regular' },
    ],
    seats: [
      seat('a', 'T9', 1), seat('b', 'T9', 2, { available: false, reason: 'taken' }), seat('c', 'T9', 3), seat('d', 'T9', 4),
      seat('r1', 'T10', 1, { tierId: 'regular', number: '1', priceCents: 15000 }), seat('r2', 'T10', 2, { tierId: 'regular', number: '2', priceCents: 15000 }),
    ],
    hiddenTableCount: 0,
  };
}

describe('the rules', () => {
  test('which tables sell places', () => {
    const d = payload();
    expect(sellsPlaces(d.tables[0], 'seat_only')).toBe(true);
    expect(sellsPlaces(d.tables[1], 'seat_only')).toBe(false);
    expect(sellsPlaces(d.tables[1], 'table_places')).toBe(true);
    expect(sellsPlaces({ ...d.tables[1], shape: 'row' }, 'table_places')).toBe(false);
  });

  test('free places by position; their price; the bounds', () => {
    const d = payload();
    expect(freePlaces(d.seats, 'T9').map((s) => s.id)).toEqual(['a', 'c', 'd']);
    expect(placesPrice(d.seats, 'T9', 2)).toBe(60000);
    expect(placesPrice(d.seats, 'T9', 4)).toBeNull();
    expect(bounds({ table: d.tables[0], left: 3, maxPerOrder: 10 })).toEqual({ min: 2, max: 3 });
    expect(bounds({ table: d.tables[0], left: 1, maxPerOrder: 10 })).toEqual({ min: 1, max: 1 });
    expect(bounds({ table: d.tables[0], left: 3, otherChosen: 9, maxPerOrder: 10 })).toEqual({ min: 2, max: 0 });
    const p = setPlaces(setPlaces([], 'T9', 2), 'T9', 3);
    expect(p).toEqual([{ tableId: 'T9', quantity: 3 }]);
    expect(placesCount(p)).toBe(3);
    expect(tableTitle({ label: '9' })).toBe('Table 9');
  });

  test('the map draws no number at an open table, and names its places by the table', () => {
    const d = payload();
    const model = buildModel(d)!;
    const at = (id: string) => model.seats.filter((p) => p.tableId === id).map((p) => p.number);
    expect(at('T9').every((n) => n === '')).toBe(true);
    expect(at('T10')).toEqual(['1', '2']);
    expect(model.nameOf(d.seats[0])).toBe('Table Premium Table 9');
    expect(model.nameOf(d.seats[4])).toBe('Table 10 · Seat 1');
  });
});

describe('the sheet', () => {
  test('the table, its facts, the price, Guests from the minimum, and Add', async () => {
    const onSet = jest.fn();
    const d = payload();
    await render(<PlacesSheet table={d.tables[0]} data={d} chosen={0} otherChosen={0} maxPerOrder={10} onSet={onSet} onClose={jest.fn()} />);
    expect(screen.getByText('Premium Table 9')).toBeTruthy();
    expect(screen.getByText('Min 2')).toBeTruthy();
    expect(screen.getByText('3 places left')).toBeTruthy();
    expect(screen.getByText('Sit anywhere at the table')).toBeTruthy();
    expect(screen.getByText('Includes appetizers & dinner.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Add 2 places · $600'));
    expect(onSet).toHaveBeenCalledWith(2);
  });

  test('places already chosen: update or remove', async () => {
    const onSet = jest.fn();
    const d = payload();
    await render(<PlacesSheet table={d.tables[0]} data={d} chosen={3} otherChosen={0} maxPerOrder={10} onSet={onSet} onClose={jest.fn()} />);
    expect(screen.getByText(/^Update 3 places/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Remove the 3 places'));
    expect(onSet).toHaveBeenCalledWith(0);
  });

  test('a full table says so and offers nothing to add', async () => {
    const d = payload();
    d.seats = d.seats.map((s) => (s.tableId === 'T9' ? { ...s, available: false } : s));
    await render(<PlacesSheet table={d.tables[0]} data={d} chosen={0} otherChosen={0} maxPerOrder={10} onSet={jest.fn()} onClose={jest.fn()} />);
    expect(screen.getByText(/Every place at this table is taken/)).toBeTruthy();
    expect(screen.queryByText(/^Add /)).toBeNull();
  });
});

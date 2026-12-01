import { describe, test, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SeatMapCanvas from '../src/app/components/seating/SeatMapCanvas';
import {
  freePlaces, placesPrice, placeUnitPrice, placeBounds, setPlaces, placesCount, placesFromCart, tableTierId, tableTitle, isOpenTable,
} from '../src/app/e/[slug]/seats/openTables';
import { withMyHolds } from '../src/app/e/[slug]/seats/cartSeats';
import { fromApi, toApi } from '../src/app/organizer/events/[id]/map/mapApi';

/**
 * OPEN TABLES (owner, 2026-11-29: "make the table public without any number
 * of seats — any buyer can buy a place at the table without detection of his
 * place or seats"), on the buyer's page and in the map editor.
 */
vi.mock('../src/app/utils/apiClient', () => ({ get: vi.fn(), post: vi.fn() }));
const { default: OpenTableCard } = await import('../src/app/e/[slug]/seats/OpenTableCard');

const seat = (id, tableId, index, { available = true, priceCents = 30000, tierId = 'premium', number = null } = {}) => ({
  id, tableId, index, number, available, priceCents, tierId,
});
const T9 = {
  id: 'T9', label: 'Premium Table 9', seatCount: 8, placesOpen: true, placesMin: 2, placesLeft: 6,
  position: { x: 30, y: 40, rotation: 0 }, shape: 'rect', tierId: 'premium',
};
const seats = [
  seat('s8', 'T9', 8), seat('s1', 'T9', 1), seat('s2', 'T9', 2, { available: false }), seat('s3', 'T9', 3),
  seat('s4', 'T9', 4, { priceCents: 35000 }), seat('s5', 'T9', 5), seat('s6', 'T9', 6), seat('s7', 'T9', 7, { available: false }),
  seat('r1', 'T10', 1, { tierId: 'regular', priceCents: 15000, number: '1' }),
];
const tiers = [
  { id: 'premium', name: 'Premium', priceCents: 30000, onSale: true, details: { included: [{ title: 'Price is per person.' }, { title: 'Includes appetizers & dinner.' }], priceUnit: 'person' } },
  { id: 'regular', name: 'Regular', priceCents: 15000, onSale: true },
];

describe('the rules', () => {
  test('free places are taken by position, as the server takes them', () => {
    expect(freePlaces(seats, 'T9').map((s) => s.id)).toEqual(['s1', 's3', 's4', 's5', 's6', 's8']);
  });

  test('the price of N places is the next N places, by position', () => {
    expect(placesPrice(seats, 'T9', 2)).toBe(60000);
    expect(placesPrice(seats, 'T9', 3)).toBe(95000);
    expect(placesPrice(seats, 'T9', 7)).toBeNull();
    expect(placeUnitPrice(seats, 'T9')).toEqual({ min: 30000, max: 35000 });
  });

  test('the stepper starts at the minimum, or at what is left when fewer remain', () => {
    expect(placeBounds({ table: T9, left: 6, maxPerOrder: 10 })).toEqual({ min: 2, max: 6 });
    expect(placeBounds({ table: T9, left: 1, maxPerOrder: 10 })).toEqual({ min: 1, max: 1 });
    expect(placeBounds({ table: T9, left: 6, otherChosen: 9, maxPerOrder: 10 })).toEqual({ min: 2, max: 0 });
    expect(placeBounds({ table: T9, left: 6, maxPerOrder: 10, tierCap: 4 })).toEqual({ min: 2, max: 4 });
  });

  test('setting places replaces that table’s; zero removes it', () => {
    let p = setPlaces([], 'T9', 2);
    p = setPlaces(p, 'T3', 4);
    p = setPlaces(p, 'T9', 3);
    expect(p).toEqual([{ tableId: 'T3', quantity: 4 }, { tableId: 'T9', quantity: 3 }]);
    expect(placesCount(p)).toBe(7);
    expect(setPlaces(p, 'T3', 0)).toEqual([{ tableId: 'T9', quantity: 3 }]);
  });

  test('the cart brings its places back, and counts them as this buyer’s on the map', () => {
    const item = { selection: { tables: [{ tableId: 'T9', quantity: 2 }], seatIds: ['r1'], placeSeatIds: ['s2', 's7'] } };
    expect(placesFromCart(item)).toEqual([{ tableId: 'T9', quantity: 2 }]);
    const map = withMyHolds({ seats, tables: [T9] }, item);
    expect(freePlaces(map.seats, 'T9')).toHaveLength(8);
  });

  test('names and types', () => {
    expect(tableTitle(T9)).toBe('Premium Table 9');
    expect(tableTitle({ label: '9' })).toBe('Table 9');
    expect(tableTierId(seats, { id: 'T9' })).toBe('premium');
    expect(isOpenTable(T9)).toBe(true);
    expect(isOpenTable({ id: 'T10' })).toBe(false);
  });
});

describe('the card', () => {
  test('titled with the table, its facts as chips, the type’s inclusions, guests from the minimum', async () => {
    const onSet = vi.fn();
    render(<OpenTableCard table={T9} seats={seats} tiers={tiers} currency="CAD" maxPerOrder={10} onSet={onSet} onClose={vi.fn()} />);
    const dialog = screen.getByRole('dialog');
    expect(screen.getByRole('heading', { name: 'Premium Table 9' })).toBeInTheDocument();
    expect(dialog.textContent).toContain('Premium · open seating');
    expect(dialog.textContent).toContain('Min 2');
    expect(dialog.textContent).toContain('6 places left');
    expect(dialog.textContent).toContain('Sit anywhere at the table');
    expect(dialog.textContent).toContain('Includes appetizers & dinner.');
    expect(dialog.textContent).toContain('Guests');
    expect(screen.getByRole('button', { name: 'One fewer' })).toBeDisabled();
    expect(dialog.querySelector('output').textContent).toBe('2');
    await userEvent.click(screen.getByRole('button', { name: 'One more' }));
    await userEvent.click(screen.getByRole('button', { name: /Add places/ }));
    expect(onSet).toHaveBeenCalledWith(3);
  });

  test('with places already chosen there: change them, or remove them', async () => {
    const onSet = vi.fn();
    render(<OpenTableCard table={T9} seats={seats} tiers={tiers} currency="CAD" chosen={4} maxPerOrder={10} onSet={onSet} onClose={vi.fn()} />);
    expect(screen.getByRole('dialog').querySelector('output').textContent).toBe('4');
    expect(screen.getByRole('button', { name: /Update places/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Remove the 4 places' }));
    expect(onSet).toHaveBeenCalledWith(0);
  });

  test('a full table says so and offers nothing', () => {
    const full = seats.map((s) => (s.tableId === 'T9' ? { ...s, available: false } : s));
    render(<OpenTableCard table={T9} seats={full} tiers={tiers} currency="CAD" maxPerOrder={10} onSet={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole('dialog').textContent).toContain('Every place at this table is taken');
    expect(screen.getByRole('button', { name: /Not available/ })).toBeDisabled();
  });
});

describe('the map', () => {
  test('an open table at a seat event: no chair numbers, a chair opens the table, it says how many are left', async () => {
    const onSelectTable = vi.fn();
    const onSelectSeat = vi.fn();
    render(
      <SeatMapCanvas
        tables={[T9]} seats={seats.filter((s) => s.tableId === 'T9')} purchaseMode="seat_only"
        selectedSeatIds={new Set()} selectedTableIds={new Set()}
        onSelectSeat={onSelectSeat} onSelectTable={onSelectTable} currency="CAD"
        className="h-96"
      />,
    );
    const table = screen.getByRole('button', { name: /Choose table Premium Table 9, 6 places left/ });
    await userEvent.click(table);
    expect(onSelectTable).toHaveBeenCalled();
    expect(onSelectSeat).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /^Seat / })).toBeNull();
    // A plain table (owner, 2026-12-02): no chairs drawn and no words on it
    // but its name — the count is for screen readers and the card only.
    expect(screen.queryByText('6 left')).toBeNull();
    expect(screen.queryByRole('button', { name: /Premium Table 9.*seat/i })).toBeNull();
  });
});

describe('the map editor', () => {
  test('loads and saves the setting; a row of a section is never open', () => {
    const loaded = fromApi({ id: 't', label: '9', seatCount: 8, placesOpen: true, placesMin: 2, seats: [] });
    expect(loaded).toMatchObject({ placesOpen: true, placesMin: 2 });
    expect(toApi(loaded)).toMatchObject({ placesOpen: true, placesMin: 2 });
    expect(toApi({ ...loaded, placesOpen: false })).toMatchObject({ placesOpen: false, placesMin: 1 });
    const row = toApi(loaded, new Map([['9', { section: 'Balcony', row: 'A' }]]));
    expect(row.placesOpen).toBe(false);
  });
});

import fs from 'node:fs';
import path from 'node:path';
import { describe, test, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  readNumbering, seatLabel, seatLabels, seatOrder, numberingSummary, isPlainNumbering,
  readSeatTiers, seatTierOf, withSeatTiers,
} from '../src/app/components/seating/seatNumbering';
import { fromApi, toApi } from '../src/app/organizer/events/[id]/map/mapApi';
import { mapProblems, renumbersBooked } from '../src/app/organizer/events/[id]/map/draftRules';
import { buildSection } from '../src/app/organizer/events/[id]/map/studio/sectionBuilder';
import SeatMapCanvas from '../src/app/components/seating/SeatMapCanvas';
import SeatTierPainter from '../src/app/organizer/events/[id]/map/style/SeatTierPainter';

/**
 * Theatre seat numbering and a ticket type per seat (owner, 2026-11-28; the
 * database side is migration 20261223090000).
 */
const SQL = fs.readFileSync(
  path.join(process.cwd(), '..', 'supabase', 'migrations', '20261223090000_seat_numbering.sql'), 'utf8',
);

describe('a seat’s number', () => {
  test('the four ways the owner’s plans number a row', () => {
    expect(seatLabels({ seatCount: 4 })).toEqual(['1', '2', '3', '4']);
    expect(seatLabels({ seatCount: 4, seatStep: 2 })).toEqual(['1', '3', '5', '7']);
    expect(seatLabels({ seatCount: 4, seatStart: 2, seatStep: 2, seatReverse: true })).toEqual(['8', '6', '4', '2']);
    expect(seatLabels({ seatCount: 3, seatStart: 101 })).toEqual(['101', '102', '103']);
  });

  test('is the database’s seat_label, formula for formula', () => {
    // The SQL: start + (CASE WHEN reverse THEN count - index ELSE index - 1 END) * step
    expect(SQL).toMatch(/p_start \+ \(CASE WHEN p_reverse THEN p_count - p_index ELSE p_index - 1 END\) \* p_step/);
    for (const [start, step, reverse] of [[1, 1, false], [2, 2, true], [101, 1, false], [0, 2, false], [5, 1, true]]) {
      for (let i = 1; i <= 6; i += 1) {
        const sql = start + (reverse ? 6 - i : i - 1) * step;
        expect(seatLabel({ start, step, reverse }, 6, i)).toBe(String(sql));
      }
    }
  });

  test('odd settings read as the defaults', () => {
    expect(readNumbering({ seatStart: -3, seatStep: 7, seatReverse: 'yes' })).toEqual({ start: 1, step: 1, reverse: false });
    expect(isPlainNumbering({})).toBe(true);
    expect(isPlainNumbering({ seatStart: 101 })).toBe(false);
    expect(numberingSummary({ seatCount: 14, seatStart: 2, seatStep: 2, seatReverse: true })).toBe('28 – 2, even');
  });

  test('seats are drawn by index, not by number', () => {
    const seats = [{ index: 2, number: '26' }, { index: 1, number: '28' }, { index: 3, number: '24' }];
    expect([...seats].sort(seatOrder).map((s) => s.number)).toEqual(['28', '26', '24']);
    // A payload without indexes: number order, as before.
    expect([{ number: '10' }, { number: '9' }].sort(seatOrder).map((s) => s.number)).toEqual(['9', '10']);
  });
});

describe('a ticket type per seat', () => {
  const t = { seatCount: 6, tierId: 'std', seatTiers: { 2: 'gold', 9: 'gold', x: 'gold', 3: '' } };

  test('only real seats are kept, and the rest follow the row', () => {
    expect(readSeatTiers(t)).toEqual({ 2: 'gold' });
    expect(seatTierOf(t, 2)).toBe('gold');
    expect(seatTierOf(t, 1)).toBe('std');
  });

  test('painting the row’s own type gives a seat back to the row', () => {
    expect(withSeatTiers(t, [4, 5], 'gold')).toEqual({ 2: 'gold', 4: 'gold', 5: 'gold' });
    expect(withSeatTiers(t, [2], 'std')).toBeNull();
    expect(withSeatTiers(t, [2], null)).toBeNull();
  });
});

describe('the editor’s save and load', () => {
  test('numbering and seat types travel both ways; defaults leave no trace', () => {
    const api = {
      id: 'a', label: 'L', seatCount: 4, shape: 'row', position: { x: 1, y: 1, rotation: 0 },
      seatStart: 2, seatStep: 2, seatReverse: true, seatTiers: { 1: 'gold' },
      seats: [{ id: 's', index: 3, number: '4', status: 'sold' }],
    };
    const draft = fromApi(api);
    expect(draft).toMatchObject({ seatStart: 2, seatStep: 2, seatReverse: true, seatTiers: { 1: 'gold' } });
    expect(draft.bookedSeats).toEqual([{ index: 3, number: '4' }]);
    expect(toApi(draft)).toMatchObject({ seatStart: 2, seatStep: 2, seatReverse: true, seatTiers: { 1: 'gold' } });

    const plain = fromApi({ ...api, seatStart: 1, seatStep: 1, seatReverse: false, seatTiers: null, seats: [] });
    expect('seatStart' in plain || 'seatStep' in plain || 'seatReverse' in plain || 'seatTiers' in plain).toBe(false);
    expect(toApi(plain)).toMatchObject({ seatStart: 1, seatStep: 1, seatReverse: false, seatTiers: {} });
  });

  test('a booked seat’s number may not change before the save is even tried', () => {
    const booked = { label: 'L', seatCount: 4, shape: 'row', bookedSeats: [{ index: 3, number: '3' }] };
    expect(renumbersBooked(booked)).toBe(false);
    expect(renumbersBooked({ ...booked, seatCount: 6 })).toBe(false);
    expect(renumbersBooked({ ...booked, seatReverse: true })).toBe(true);
    expect(mapProblems([{ ...booked, seatStart: 101 }], []).join(' ')).toMatch(/L has booked seats/);
  });

  test('the section builder numbers every row', () => {
    const { tables } = buildSection({
      name: 'Left', rows: 2, seatsPerRow: 14, origin: { x: 50, y: 50 }, existing: new Set(),
      numbering: { start: 2, step: 2, reverse: true },
    });
    expect(tables.every((t) => t.seatStart === 2 && t.seatStep === 2 && t.seatReverse === true)).toBe(true);
    const plain = buildSection({ name: 'P', rows: 1, seatsPerRow: 4, origin: { x: 50, y: 50 }, existing: new Set() }).tables[0];
    expect('seatStart' in plain).toBe(false);
  });
});

describe('the buyer’s map', () => {
  const table = { id: 'r', label: 'O', shape: 'row', seatCount: 3, tierId: 'std', position: { x: 50, y: 50, rotation: 0 } };

  test('draws each seat at its index, whatever its number', () => {
    const seats = [
      { id: 'c', tableId: 'r', number: '2', index: 3, available: true },
      { id: 'a', tableId: 'r', number: '6', index: 1, available: true },
      { id: 'b', tableId: 'r', number: '4', index: 2, available: true },
    ];
    const { container } = render(<SeatMapCanvas tables={[table]} seats={seats} onSelectSeat={() => {}} />);
    const xs = [...container.querySelectorAll('circle[aria-label^="Seat "]')]
      .map((el) => [el.getAttribute('aria-label').split(',')[0], Number(el.parentNode.getAttribute('transform').match(/translate\(([-\d.]+)/)[1])]);
    const order = [...xs].sort((p, q) => p[1] - q[1]).map((p) => p[0]);
    expect(order).toEqual(['Seat 6', 'Seat 4', 'Seat 2']);
  });

  test('a seat of its own type shows that type’s colour, not the row’s', () => {
    const seats = [
      { id: 'a', tableId: 'r', number: '1', index: 1, tierId: 'std', available: true },
      { id: 'b', tableId: 'r', number: '2', index: 2, tierId: 'gold', available: true },
    ];
    const colours = { std: '#111111', gold: '#ffcc00' };
    const { container } = render(
      <SeatMapCanvas
        tables={[{ ...table, seatCount: 2 }]} seats={seats} tableTint={() => '#111111'}
        seatFill={(s) => colours[s.tierId]} onSelectSeat={() => {}}
      />,
    );
    const fills = [...container.querySelectorAll('.es-seat-dot')].map((el) => el.getAttribute('fill'));
    expect(fills).toEqual(['#111111', '#ffcc00']);
  });
});

describe('the seat painter', () => {
  test('tap seats to give them a type; a booked seat cannot be painted', async () => {
    const onChange = vi.fn();
    const tiers = [{ id: 'std', name: 'Standard' }, { id: 'gold', name: 'Gold' }];
    render(
      <SeatTierPainter
        table={{ label: 'O', seatCount: 4, tierId: 'std', seatStart: 101, bookedSeats: [{ index: 4, number: '104' }] }}
        tiers={tiers} palette={new Map([['std', '#111111'], ['gold', '#ffcc00']])} onChange={onChange}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: /Seat 102/ }));
    expect(onChange).toHaveBeenLastCalledWith({ seatTiers: { 2: 'gold' } });
    expect(screen.getByRole('button', { name: /Seat 104/ })).toBeDisabled();
  });
});

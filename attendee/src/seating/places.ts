import type { SeatMap } from '@/api/types';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * OPEN SEATING in the app (owner, 2026-11-29: "implement a proper Open
 * Seating selection experience in the attendee app — buyers select the
 * number of places rather than individual seats").
 *
 * The same rules as the website's (frontend …/seats/openTables.js), on the
 * same seat-map payload: an open table is booked by the place; its chairs
 * carry no numbers and are never chosen; the sheet asks how many, from the
 * table's minimum (or every place left, when fewer remain) up to what is left
 * and what the order may still take. The server checks all of it again.
 * ─────────────────────────────────────────────────────────────────────────────
 */
type Table = SeatMap['tables'][number];
type Seat = SeatMap['seats'][number];
export type Places = { tableId: string; quantity: number }[];

/** A table booked by the place: its own switch, or an event in places mode. */
export function sellsPlaces(table: Table | null | undefined, purchaseMode?: string): boolean {
  if (!table) return false;
  if (table.placesOpen === true) return true;
  return purchaseMode === 'table_places' && table.shape !== 'row';
}

/** The free places at a table, in the order the hold takes them (by position). */
export function freePlaces(seats: Seat[], tableId: string): Seat[] {
  return seats
    .filter((s) => s.tableId === tableId && s.available)
    .sort((a, b) => (a.index ?? 1e9) - (b.index ?? 1e9) || String(a.number).localeCompare(String(b.number), 'en', { numeric: true }));
}

/** What `quantity` places cost: the next ones. Null when that is not known. */
export function placesPrice(seats: Seat[], tableId: string, quantity: number): number | null {
  const next = freePlaces(seats, tableId).slice(0, quantity);
  if (next.length < quantity) return null;
  let sum = 0;
  for (const s of next) {
    if (s.priceCents === null || s.priceCents === undefined) return null;
    sum += s.priceCents;
  }
  return sum;
}

/** The price of one place — a range when the table mixes ticket types. */
export function unitPrice(seats: Seat[], tableId: string): { min: number; max: number } | null {
  const prices = freePlaces(seats, tableId).map((s) => s.priceCents).filter((p): p is number => typeof p === 'number');
  return prices.length ? { min: Math.min(...prices), max: Math.max(...prices) } : null;
}

/** The smallest and largest number the sheet may offer. `max < min`: none. */
export function bounds({ table, left, otherChosen = 0, maxPerOrder = 10, tierCap = null }: {
  table: Pick<Table, 'placesMin'>; left: number; otherChosen?: number; maxPerOrder?: number; tierCap?: number | null;
}): { min: number; max: number } {
  const room = Math.max(0, maxPerOrder - otherChosen);
  const max = Math.max(0, Math.min(left, room, tierCap ?? Infinity));
  const min = Math.min(Math.max(1, Number(table.placesMin) || 1), Math.max(left, 1));
  return { min, max: max >= min ? max : 0 };
}

/** Set (or at 0 remove) the places at one table. */
export function setPlaces(places: Places, tableId: string, quantity: number): Places {
  const rest = places.filter((p) => p.tableId !== tableId);
  return quantity > 0 ? [...rest, { tableId, quantity }] : rest;
}

export const placesCount = (places: Places) => places.reduce((n, p) => n + p.quantity, 0);

/** The ticket type most of the table's places are, for the sheet's name and cap. */
export function tableTierId(seats: Seat[], table: Table): string | null {
  if (table.tierId) return table.tierId;
  const count = new Map<string, number>();
  for (const s of seats) if (s.tableId === table.id && s.tierId) count.set(s.tierId, (count.get(s.tierId) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** "Premium Table 9" reads as a name; a bare "9" needs the word. */
export function tableTitle(table: Pick<Table, 'label'>): string {
  const label = String(table.label ?? '').trim();
  return /table|[a-z]{3,}/i.test(label) ? label : `Table ${label}`;
}

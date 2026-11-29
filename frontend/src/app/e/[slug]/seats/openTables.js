/**
 * ─────────────────────────────────────────────────────────────────────────────
 * OPEN TABLES on the seat page (owner, 2026-11-29: "make the table public
 * without any number of seats — any ticket buyer can buy a place at the table
 * without detection of his place or seats").
 *
 * An open table is booked by the PLACE: "2 places at Premium Table 9". Its
 * chairs carry no numbers (the API sends none) and are never chosen one by
 * one; tapping the table or any chair opens its card, which asks how many.
 * The selection holds `places: [{ tableId, quantity }]` beside any numbered
 * seats at ordinary tables, and both go in one hold (hold_places).
 *
 * Pure: the map and the selection in, answers out. The server re-checks every
 * one of these at the hold — the minimum, what is left, and the prices.
 * ─────────────────────────────────────────────────────────────────────────────
 */

export const isOpenTable = (table) => table?.placesOpen === true;

/** The free places at a table, in the order the hold takes them (its position). */
export function freePlaces(seats, tableId) {
  return (seats || [])
    .filter((s) => s.tableId === tableId && s.available)
    .sort((a, b) => (a.index ?? 1e9) - (b.index ?? 1e9));
}

/** What `quantity` places cost: the next ones, in the hold's order. Null when unknown. */
export function placesPrice(seats, tableId, quantity) {
  const next = freePlaces(seats, tableId).slice(0, quantity);
  if (next.length < quantity) return null;
  let sum = 0;
  for (const s of next) {
    if (s.priceCents === null || s.priceCents === undefined) return null;
    sum += s.priceCents;
  }
  return sum;
}

/** The price per place, or a range when the table mixes ticket types. */
export function placeUnitPrice(seats, tableId) {
  const prices = freePlaces(seats, tableId).map((s) => s.priceCents).filter((p) => p !== null && p !== undefined);
  if (!prices.length) return null;
  return { min: Math.min(...prices), max: Math.max(...prices) };
}

/** The ticket type most of the table's places are, for its details card. */
export function tableTierId(seats, table) {
  if (table?.tierId) return table.tierId;
  const count = new Map();
  for (const s of seats || []) if (s.tableId === table?.id && s.tierId) count.set(s.tierId, (count.get(s.tierId) || 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}

/**
 * How many places the card may offer: at least the table's minimum (or every
 * place left, when fewer are left), at most what is left, the ticket type's
 * cap, and the order's cap net of everything else chosen.
 */
export function placeBounds({ table, left, otherChosen = 0, maxPerOrder = 10, tierCap = null }) {
  const room = Math.max(0, maxPerOrder - otherChosen);
  const max = Math.max(0, Math.min(left, room, tierCap ?? Infinity));
  const min = Math.min(Math.max(1, Number(table?.placesMin) || 1), Math.max(left, 1));
  return { min, max: max >= min ? max : 0 };
}

/** Set (or, at 0, remove) the places at one table. */
export function setPlaces(places, tableId, quantity) {
  const rest = (places || []).filter((p) => p.tableId !== tableId);
  return quantity > 0 ? [...rest, { tableId, quantity }] : rest;
}

export const placesCount = (places) => (places || []).reduce((n, p) => n + (Number(p.quantity) || 0), 0);

/** What the cart holds at open tables, as the page's `places`. */
export function placesFromCart(item) {
  return (item?.selection?.tables || []).map((t) => ({ tableId: t.tableId, quantity: Number(t.quantity) || 0 }))
    .filter((p) => p.quantity > 0);
}

/** "Premium Table 9" reads as a name; a bare "9" needs the word. */
export function tableTitle(table) {
  const label = String(table?.label || '').trim();
  return /table|[a-z]{3,}/i.test(label) ? label : `Table ${label}`;
}

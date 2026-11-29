import { worldOf } from '../../../../components/seating/seatingGeometry';
import { sellsWholeTables } from '../../../../lib/purchaseModes';
import { withTableStyles, readLook } from '../../../../components/seating/mapStyle';

/**
 * The organizer's own map, in the shape the buyer's SeatMapCanvas draws.
 *
 * Door sales used to load the PUBLIC seat map. That map leaves out private
 * tables — correctly, for buyers — so a private table could never be sold at
 * the door; and it 404s for any event not yet published, so a draft with a
 * finished map read "No seat map yet". The organizer map has every table, with
 * each seat's real status, and this converts it without changing the canvas.
 *
 * Seat prices resolve the way the buyer map resolves them: the seat's own
 * price, else its ticket type's. Pure, so it is tested without a browser.
 */
export function toSaleMap(map, tiers, purchaseMode) {
  const tierPrice = new Map((tiers || []).map((t) => [t.id, t.priceCents ?? null]));

  const seatFor = (seat, tableId) => ({
    id: seat.id,
    tableId,
    tierId: seat.tierId || null,
    section: seat.section,
    row: seat.row,
    number: seat.number,
    // Where it is drawn among its table's seats (theatre numbering, 2026-11-28).
    index: seat.index ?? null,
    priceCents: seat.priceOverrideCents ?? tierPrice.get(seat.tierId) ?? null,
    available: seat.status === 'available',
  });

  // Seats per side and shapes come from the layout's table styles, so seat 4
  // sits where the organizer drew it (mapStyle.js).
  const tables = withTableStyles((map?.tables || []).map((t) => ({
    id: t.id,
    label: t.label,
    seatCount: t.seatCount,
    priceCents: t.priceCents,
    isPrivate: t.isPrivate,
    status: t.status,
    canBookWhole: t.status === 'available' && t.priceCents !== null && t.priceCents !== undefined
      && sellsWholeTables(purchaseMode),
    position: t.position,
    shape: t.shape,
    categoryId: t.categoryId,
    // Its ticket type, for its colour (venueModel.tableTint).
    tierId: t.tierId || null,
  })), map?.layout);

  const seats = [
    ...(map?.tables || []).flatMap((t) => (t.seats || []).map((s) => seatFor(s, t.id))),
    ...(map?.looseSeats || []).map((s) => seatFor(s, null)),
  ];

  // The venue's size: table positions are percentages of it.
  // The look, so the door's map is painted as the buyer's is.
  return {
    tables, seats, world: worldOf(map?.layout), look: readLook(map?.layout), hasMap: tables.length > 0 || seats.length > 0,
  };
}

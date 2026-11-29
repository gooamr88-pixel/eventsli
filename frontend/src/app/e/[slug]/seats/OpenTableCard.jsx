'use client';

import TierDetailsDialog from '../../../components/tickets/TierDetailsDialog';
import { formatMoney } from '../../../utils/money';
import {
  freePlaces, placeUnitPrice, placeBounds, placesPrice, tableTierId, tableTitle,
} from './openTables';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * AN OPEN TABLE'S CARD (owner, 2026-11-29, after eveenty's "Premium Table #9 ·
 * Min 2 · CA$300 · 8 tickets left · [quantity]").
 *
 * The ticket type's own details card — its photo, what is included, its
 * notes — titled with the TABLE, with three facts as chips (the smallest
 * booking, the places left, and that no seat is numbered), and a guests
 * stepper that starts at the table's minimum. "Add N places" puts them in the
 * selection; with places already chosen there, it changes how many, and
 * "Remove" takes them back out. The hold re-checks all of it.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default function OpenTableCard({
  table, seats, tiers, currency, chosen = 0, otherChosen = 0, maxPerOrder = 10, onSet, onClose,
}) {
  const tierId = tableTierId(seats, table);
  const tier = (tiers || []).find((t) => t.id === tierId) || { id: `table-${table.id}`, name: tableTitle(table), details: null };
  // The buyer's own places count as free here: they may keep or change them.
  const left = freePlaces(seats, table.id).length;
  const { min, max } = placeBounds({
    table, left, otherChosen, maxPerOrder, tierCap: tier.maxPerOrder ?? null,
  });
  const unit = placeUnitPrice(seats, table.id);
  const sameTier = tier.name && tableTitle(table).toLowerCase() !== String(tier.name).toLowerCase();

  let unavailable = null;
  if (table.locked) unavailable = 'This table is private. Unlock it with its password first.';
  else if (left === 0) unavailable = 'Every place at this table is taken. Choose another table on the map.';
  else if (tier.onSale === false) unavailable = 'Not on sale right now.';
  else if (max < min) unavailable = `You already have the most allowed in one order (${maxPerOrder}).`;

  const facts = [
    ...(Number(table.placesMin) > 1 ? [{ icon: 'users', text: `Min ${table.placesMin}` }] : []),
    { icon: 'ticket', text: left === 1 ? '1 place left' : `${left} places left`, tone: left > 0 && left <= 4 ? 'hot' : null },
    { icon: 'check', text: 'Sit anywhere at the table' },
  ];

  return (
    <TierDetailsDialog
      tier={tier}
      currency={currency}
      title={tableTitle(table)}
      eyebrow={sameTier ? `${tier.name} · open seating` : 'Open seating'}
      facts={facts}
      priceRange={unit}
      min={min}
      max={max}
      initialQuantity={chosen || min}
      qtyLabel="Guests"
      unavailable={unavailable}
      addLabel={chosen ? 'Update places' : 'Add places'}
      footnote={`No seat numbers — your party sits together at ${tableTitle(table)}, and your tickets name the table.${
        Number(table.placesMin) > 1 && left >= Number(table.placesMin) ? ` Bookings here start at ${table.placesMin} guests.` : ''}`}
      secondary={chosen ? { label: `Remove the ${chosen} ${chosen === 1 ? 'place' : 'places'}`, onClick: () => onSet(0) } : null}
      onAdd={(qty) => onSet(qty)}
      onClose={onClose}
    />
  );
}

/** "Table 9 · 2 places · $600" for the basket and the bar. */
export function placesLine(table, quantity, seats, currency) {
  const cents = placesPrice(seats, table.id, quantity);
  return {
    label: `${tableTitle(table)} · ${quantity} ${quantity === 1 ? 'place' : 'places'}`,
    amount: cents === null ? null : formatMoney(cents, currency),
    cents,
  };
}

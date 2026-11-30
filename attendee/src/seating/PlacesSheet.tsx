import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { SeatMap } from '@/api/types';
import { money } from '@/lib/format';
import { Stepper } from '@/ui/bits';
import { Button } from '@/ui/Button';
import { Icon } from '@/ui/Icon';
import { Sheet } from '@/ui/Sheet';
import { Text } from '@/ui/Text';
import { colors, space } from '@/ui/theme';

import { bounds, freePlaces, placesPrice, tableTierId, tableTitle, unitPrice } from './places';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * HOW MANY AT THIS TABLE — the app's open-seating sheet (2026-11-29), the
 * website's OpenTableCard in the app's own sheet.
 *
 * The table's name over its ticket type, three facts (the smallest booking,
 * the places left, and that nobody's seat is named), the price per place,
 * the type's own description, and a Guests stepper that starts at the
 * table's minimum. "Add 2 places · $600" puts them in the selection; with
 * places already chosen there it changes them, and Remove takes them out.
 * ─────────────────────────────────────────────────────────────────────────────
 */
type Table = SeatMap['tables'][number];

export function PlacesSheet({
  table, data, chosen, otherChosen, maxPerOrder, onSet, onClose,
}: {
  table: Table | null; data: SeatMap; chosen: number; otherChosen: number; maxPerOrder: number;
  onSet: (quantity: number) => void; onClose: () => void;
}) {
  return (
    <Sheet visible={Boolean(table)} onClose={onClose} title={table ? tableTitle(table) : ''} subtitle="Open seating">
      {table ? (
        <Body key={table.id} table={table} data={data} chosen={chosen} otherChosen={otherChosen} maxPerOrder={maxPerOrder} onSet={onSet} />
      ) : null}
    </Sheet>
  );
}

function Body({
  table, data, chosen, otherChosen, maxPerOrder, onSet,
}: {
  table: Table; data: SeatMap; chosen: number; otherChosen: number; maxPerOrder: number; onSet: (quantity: number) => void;
}) {
  const currency = data.event.currency;
  const tier = data.tiers.find((t) => t.id === tableTierId(data.seats, table)) ?? null;
  // Chosen here but not held yet (the hold is made at Continue), so still free.
  const left = freePlaces(data.seats, table.id).length;
  const { min, max } = bounds({ table, left, otherChosen, maxPerOrder, tierCap: tier?.maxPerOrder ?? null });
  const [qty, setQty] = useState(() => Math.max(min, Math.min(chosen || min, Math.max(max, min))));
  const unit = unitPrice(data.seats, table.id);
  const cost = placesPrice(data.seats, table.id, qty);

  const blocked = table.locked ? 'This table is private. Enter its password on the event’s seat page at eventsli.com to book it.'
    : left === 0 ? 'Every place at this table is taken. Choose another table.'
      : tier && tier.onSale === false ? 'Not on sale right now.'
        : max < min ? `You already have the most allowed in one order (${maxPerOrder}).` : null;

  const facts = [
    ...((table.placesMin ?? 1) > 1 ? [{ icon: 'users' as const, text: `Min ${table.placesMin}` }] : []),
    { icon: 'ticket' as const, text: left === 1 ? '1 place left' : `${left} places left` },
    { icon: 'check' as const, text: 'Sit anywhere at the table' },
  ];

  return (
    <View style={{ gap: space.lg }}>
      {tier ? <Text variant="small" weight="bold" color={colors.accent}>{tier.name.toUpperCase()}</Text> : null}
      <View style={styles.facts}>
        {facts.map((f) => (
          <View key={f.text} style={styles.fact}>
            <Icon name={f.icon} size={14} color={colors.text} />
            <Text variant="small" weight="bold">{f.text}</Text>
          </View>
        ))}
      </View>

      <View style={styles.priceRow}>
        <Text variant="body" color={colors.muted}>Price per person</Text>
        <Text variant="title" weight="bold">
          {unit ? (unit.min === unit.max ? money(unit.min, currency) : `${money(unit.min, currency)} – ${money(unit.max, currency)}`) : '—'}
        </Text>
      </View>

      {tier?.description ? <Text variant="body" color={colors.muted}>{tier.description}</Text> : null}

      {blocked ? (
        <Text variant="body" color={colors.accent} accessibilityLiveRegion="polite">{blocked}</Text>
      ) : (
        <View style={styles.qtyRow}>
          <Text variant="label" weight="bold" style={{ flex: 1 }}>Guests</Text>
          <Stepper label={`Guests at ${tableTitle(table)}`} value={qty} min={min} max={max} onChange={setQty} />
        </View>
      )}

      <Text variant="small" color={colors.muted}>
        No seat numbers — your party sits together at {tableTitle(table)}, and your tickets name the table.
        {(table.placesMin ?? 1) > 1 && left >= (table.placesMin ?? 1) ? ` Bookings here start at ${table.placesMin} guests.` : ''}
      </Text>

      {!blocked ? (
        <Button
          label={`${chosen ? 'Update' : 'Add'} ${qty} ${qty === 1 ? 'place' : 'places'}${cost !== null ? ` · ${money(cost, currency)}` : ''}`}
          onPress={() => onSet(qty)}
        />
      ) : null}
      {chosen ? <Button label={`Remove the ${chosen} ${chosen === 1 ? 'place' : 'places'}`} variant="ghost" onPress={() => onSet(0)} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  facts: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  fact: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, backgroundColor: colors.bgSunken },
  priceRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: space.md },
  qtyRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
});

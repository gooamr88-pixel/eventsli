import { Pressable, StyleSheet, View } from 'react-native';

import type { SeatMap } from '@/api/types';
import { money } from '@/lib/format';
import { Text } from '@/ui/Text';
import { colors, radius, space } from '@/ui/theme';

import { OPEN_SEAT, type MapModel, type MapSeat, type MapTable } from './model';
import { tableTitle } from './places';

/**
 * The same seats as a list — section, row, seat — for a screen reader, or for
 * anyone who would rather read than pan. The drawn map cannot be read aloud;
 * this can, seat by seat, with its price.
 */
export function SeatList({ data, model, picked, onSeat, placesTableIds = null, chosen = null, onTable }: {
  data: SeatMap; model: MapModel; picked: Set<string>; onSeat: (s: MapSeat) => void;
  /** Open seating (2026-11-29): these tables are a row each, booked by the place. */
  placesTableIds?: Set<string> | null;
  /** Places chosen per open table. */
  chosen?: Map<string, number> | null;
  onTable?: (t: MapTable) => void;
}) {
  const groups = group(data, model, placesTableIds);
  const open = data.tables.filter((t) => placesTableIds?.has(t.id));
  return (
    <View style={{ gap: space.lg }}>
      {open.map((t) => {
        const n = chosen?.get(t.id) ?? 0;
        const left = t.placesLeft ?? 0;
        return (
          <Pressable key={t.id} onPress={() => onTable?.(t)} disabled={!left && !n} accessibilityRole="button"
            accessibilityLabel={`${tableTitle(t)}, open seating, ${left} ${left === 1 ? 'place' : 'places'} left${n ? `, ${n} chosen` : ''}. Choose how many`}
            style={[styles.place, n ? styles.placeOn : null]}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="label" weight="bold">{tableTitle(t)}</Text>
              <Text variant="small" color={colors.muted}>Open seating · {left ? `${left} left` : 'Full'}{(t.placesMin ?? 1) > 1 ? ` · min ${t.placesMin}` : ''}</Text>
            </View>
            <Text variant="label" weight="bold" color={n ? colors.accent : colors.text}>{n ? `${n} chosen` : 'Choose'}</Text>
          </Pressable>
        );
      })}
      {groups.map(({ title, seats }) => (
        <View key={title} style={{ gap: space.sm }}>
          <Text variant="label" weight="bold" accessibilityRole="header">{title}</Text>
          <View style={styles.wrap}>
            {seats.map((s) => {
              const on = picked.has(s.id);
              const tint = (model.byTier && s.tierId ? model.palette.get(s.tierId) : null) || OPEN_SEAT;
              return (
                <Pressable
                  key={s.id}
                  disabled={!s.available && !on}
                  onPress={() => onSeat(s)}
                  accessibilityRole="button"
                  accessibilityLabel={`${model.nameOf(s)}${s.priceCents !== null ? `, ${money(s.priceCents, data.event.currency)}` : ''}${s.available ? '' : ', taken'}`}
                  accessibilityState={{ selected: on, disabled: !s.available && !on }}
                  style={[
                    styles.seat,
                    on ? styles.on : s.available ? { borderColor: tint, backgroundColor: `${tint}1f` } : styles.taken,
                  ]}
                >
                  <Text variant="caption" weight="bold" color={on ? colors.white : s.available ? colors.text : colors.subtle}>{s.number}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ))}
    </View>
  );
}

/** By the name a ticket prints, without the seat: "Section A · Row 3", "Table T4". */
function group(data: SeatMap, model: MapModel, skip: Set<string> | null = null) {
  const out = new Map<string, MapSeat[]>();
  for (const s of data.seats) {
    if (s.tableId && skip?.has(s.tableId)) continue;
    const name = model.nameOf(s).replace(/ · Seat .*$/, '');
    out.set(name, [...(out.get(name) ?? []), s]);
  }
  const cmp = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });
  return [...out.entries()].sort(([a], [b]) => cmp(a, b)).map(([title, seats]) => ({
    title,
    seats: seats.sort((a, b) => cmp(String(a.number), String(b.number))),
  }));
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  seat: { minWidth: 40, height: 40, paddingHorizontal: 6, borderRadius: radius.sm, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  on: { backgroundColor: colors.accent, borderColor: colors.accent },
  taken: { backgroundColor: colors.bgSunken, borderColor: colors.border },
  place: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.border },
  placeOn: { borderColor: colors.accent, backgroundColor: colors.coral50 },
});

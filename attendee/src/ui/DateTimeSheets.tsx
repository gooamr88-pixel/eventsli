import { useMemo, useRef, useState, type ComponentRef } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { monthGrid, QUARTER_HOURS, timeLabel } from '@/lib/listing';

import { IconButton } from './bits';
import { Sheet } from './Sheet';
import { Text } from './Text';
import { colors, radius, space } from './theme';

/**
 * A date and a time, picked in sheets drawn here (2026-12-05, "Post an
 * event"). Plain JavaScript on purpose: no native date picker, so it reaches
 * phones by an app update and looks the same on iOS, Android and the web.
 *
 * Both work in WALL-CLOCK strings ("2026-12-20", "19:00") — see lib/listing.
 */

const WEEK = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

export function CalendarSheet({ visible, value, min, onPick, onClose, title = 'Choose a date' }: {
  visible: boolean;
  /** "YYYY-MM-DD" */
  value: string;
  /** The first day that can be picked, "YYYY-MM-DD". */
  min: string;
  onPick: (date: string) => void;
  onClose: () => void;
  title?: string;
}) {
  return (
    <Sheet visible={visible} onClose={onClose} title={title}>
      {/* Mounted only while open, so each opening starts at the chosen month. */}
      {visible ? <Month value={value} min={min} onPick={onPick} onClose={onClose} /> : null}
    </Sheet>
  );
}

function Month({ value, min, onPick, onClose }: { value: string; min: string; onPick: (date: string) => void; onClose: () => void }) {
  const start = value || min;
  const [cursor, setCursor] = useState(() => ({ y: Number(start.slice(0, 4)), m: Number(start.slice(5, 7)) - 1 }));

  const cells = useMemo(() => monthGrid(cursor.y, cursor.m), [cursor]);
  const month = new Date(Date.UTC(cursor.y, cursor.m, 1)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const step = (n: number) => setCursor((c) => {
    const d = new Date(Date.UTC(c.y, c.m + n, 1));
    return { y: d.getUTCFullYear(), m: d.getUTCMonth() };
  });
  const minMonth = Number(min.slice(0, 4)) * 12 + Number(min.slice(5, 7)) - 1;
  const atFirst = cursor.y * 12 + cursor.m <= minMonth;

  return (
    <View>
      <View style={styles.monthRow}>
        <IconButton icon="chevronLeft" label="Previous month" onPress={() => step(-1)} disabled={atFirst} />
        <Text variant="label" weight="semibold" accessibilityLiveRegion="polite">{month}</Text>
        <IconButton icon="chevronRight" label="Next month" onPress={() => step(1)} />
      </View>
      <View style={styles.grid}>
        {WEEK.map((d, i) => (
          <View key={`h${i}`} style={styles.cell}><Text variant="caption" color={colors.muted}>{d}</Text></View>
        ))}
        {cells.map((day, i) => {
          if (!day) return <View key={`b${i}`} style={styles.cell} />;
          const off = day < min;
          const on = day === value;
          return (
            <Pressable
              key={day}
              disabled={off}
              onPress={() => { onPick(day); onClose(); }}
              accessibilityRole="button"
              accessibilityState={{ selected: on, disabled: off }}
              accessibilityLabel={new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })}
              style={styles.cell}
            >
              <View style={[styles.day, on && styles.dayOn]}>
                <Text variant="body" weight={on ? 'bold' : undefined} color={on ? colors.onAccent : off ? colors.subtle : colors.text}>
                  {Number(day.slice(8, 10))}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function TimeSheet({ visible, value, onPick, onClose, title = 'Choose a time' }: {
  visible: boolean;
  /** "HH:mm" */
  value: string;
  onPick: (time: string) => void;
  onClose: () => void;
  title?: string;
}) {
  const list = useRef<ComponentRef<typeof ScrollView>>(null);
  const ROW = 52;
  const index = Math.max(0, QUARTER_HOURS.indexOf(value));
  return (
    <Sheet visible={visible} onClose={onClose} title={title}>
      <ScrollView
        ref={list}
        style={{ maxHeight: ROW * 6 }}
        onLayout={() => list.current?.scrollTo({ y: Math.max(0, (index - 2) * ROW), animated: false })}
        showsVerticalScrollIndicator={false}
      >
        {QUARTER_HOURS.map((t) => {
          const on = t === value;
          return (
            <Pressable
              key={t}
              onPress={() => { onPick(t); onClose(); }}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              style={[styles.time, { height: ROW }, on && styles.timeOn]}
            >
              <Text variant="body" weight={on ? 'bold' : undefined} color={on ? colors.accent : colors.text}>{timeLabel(t)}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  monthRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: space.sm },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: `${100 / 7}%`, height: 46, alignItems: 'center', justifyContent: 'center' },
  day: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  dayOn: { backgroundColor: colors.accent },
  time: { justifyContent: 'center', paddingHorizontal: space.lg, borderRadius: radius.md },
  timeOn: { backgroundColor: colors.coral50 },
});

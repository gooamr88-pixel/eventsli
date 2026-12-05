import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, TextInput, View } from 'react-native';

import { listEvents, places as fetchPlaces } from '@/api/endpoints';
import { useCategoryCounts } from '@/hooks/useCategoryCounts';
import { useSession, useToken } from '@/auth/session';
import { countryName } from '@/lib/format';
import { countriesWithEvents } from '@/lib/home';
import {
  DATE_CHOICES, dateHint, dayKey, eventQueryFor, filterCount, NO_FILTERS, type DateChoice, type Filters,
} from '@/lib/filters';

import { Button } from './Button';
import { Flag } from './Flag';
import { Icon, type IconName } from './Icon';
import { haptic } from './motion';
import { Sheet } from './Sheet';
import { Text } from './Text';
import { colors, fonts, radius, space } from './theme';
import { inputColors, inputText } from './inputLook';

/** Days in the calendar strip: today and the next eight weeks. */
const STRIP_DAYS = 56;
/** Cities offered under the location box. */
const CITY_CHIPS = 8;
/** The live count waits for typing to settle. */
const COUNT_DELAY_MS = 400;
/** Apple's and Google's minimum: every control is at least this tall. */
const TOUCH = 44;

const DATE_ICONS: Record<string, IconName> = { today: 'calendar', tomorrow: 'calendar', weekend: 'sparkle', week: 'calendar', month: 'calendar' };

/**
 * THE FILTERS SHEET — the website's /events filters on a phone (owner,
 * 2026-12-02), redone the same day for "enhance the design more and make it
 * very accessible and easy":
 *
 *   · Six plain sections, each with an icon and a heading a screen reader
 *     can jump between: What, Where, Country, When, Category, Tickets.
 *   · Every control is at least 44 points tall, and text grows with the
 *     phone's text size (no fixed heights).
 *   · A choice is never shown by colour alone: a chosen option carries a
 *     tick, and a screen reader hears "selected".
 *   · Single choices (country, date, category) are radio groups; "Tickets on
 *     sale" is a real switch; the text boxes have a clear (×) button.
 *   · A section that is set has its own "Clear"; "Clear all" sits by the
 *     main button.
 *   · THE BUTTON SAYS WHAT YOU WILL GET: "Show 12 events", counted live as
 *     filters change (the same query Explore will run — eventQueryFor), and
 *     "No events match — try fewer filters" before anyone taps into nothing.
 *
 * Nothing applies while it is open; "Show events" applies it all at once.
 */
export function FilterSheet({ visible, initial, onClose, onApply }: {
  visible: boolean;
  initial: Filters;
  onClose: () => void;
  onApply: (filters: Filters) => void;
}) {
  const token = useToken();
  const homeCity = useSession((s) => s.city?.city ?? null);
  const [f, setF] = useState<Filters>(initial);
  // Opened again: start from what is applied now, not from the last draft.
  const [wasOpen, setWasOpen] = useState(visible);
  if (visible !== wasOpen) {
    setWasOpen(visible);
    if (visible) setF(initial);
  }
  const set = (patch: Partial<Filters>) => setF((cur) => ({ ...cur, ...patch }));

  const places = useQuery({ queryKey: ['places'], queryFn: fetchPlaces, staleTime: 600_000, enabled: visible });

  // EVERY COUNTRY WITH EVENTS (owner, 2026-12-05: "do not limit it to CA and
  // US"): the server's full list, not only the countries of the top 60 cities.
  // The one chosen stays offered even if its events have since ended.
  const countries = useMemo(() => {
    const list = countriesWithEvents(places.data);
    return f.country && !list.some((c) => c.country === f.country) ? [{ country: f.country, events: 0 }, ...list] : list;
  }, [places.data, f.country]);
  const cityChips = (places.data?.cities ?? []).filter((c) => !f.country || c.country === f.country).slice(0, CITY_CHIPS);

  const days = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Array.from({ length: STRIP_DAYS }, (_, i) => {
      const d = new Date(today);
      d.setDate(d.getDate() + i);
      return d;
    });
  }, []);

  // ── The live count ──
  const query = eventQueryFor(f, homeCity);
  const queryKey = JSON.stringify(query);
  const [settled, setSettled] = useState(queryKey);
  useEffect(() => {
    if (queryKey === settled) return undefined;
    const t = setTimeout(() => setSettled(queryKey), COUNT_DELAY_MS);
    return () => clearTimeout(t);
  }, [queryKey, settled]);
  // ONLY CATEGORIES WITH EVENTS (2026-12-05) where the list will look — the
  // place or country chosen here, else Home's city — once typing has settled.
  const scope = JSON.parse(settled) as { city?: string; country?: string };
  const cats = useCategoryCounts({ city: scope.city, country: scope.country }, undefined, visible);
  const catChoices = f.category && !cats.shown.some((c) => c.slug === f.category)
    ? [...cats.all.filter((c) => c.slug === f.category), ...cats.shown]
    : cats.shown;
  const count = useQuery({
    queryKey: ['events', 'count', settled],
    enabled: visible,
    staleTime: 30_000,
    queryFn: () => listEvents({ ...JSON.parse(settled), page: 1, limit: 1 }, token).then((r) => r.pagination?.total ?? null),
  });
  const counting = count.isFetching || queryKey !== settled;
  const total = count.data;

  const n = filterCount(f);
  const buttonLabel = counting || total === null || total === undefined
    ? 'Show events'
    : total === 0 ? 'Show events' : `Show ${total} ${total === 1 ? 'event' : 'events'}`;

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Filters"
      subtitle={n ? `${n} ${n === 1 ? 'filter' : 'filters'} on` : 'Choose what you are looking for'}
      footer={(
        <View style={{ gap: space.sm }}>
          {!counting && total === 0 ? (
            <View style={styles.none} accessibilityLiveRegion="polite">
              <Icon name="search" size={18} color={colors.warning} />
              <Text variant="small" color={colors.warning} style={{ flex: 1 }}>No events match. Try removing a filter.</Text>
            </View>
          ) : null}
          <View style={styles.footer}>
            <Button label="Clear all" variant="secondary" onPress={() => { haptic.select(); setF(NO_FILTERS); }} disabled={n === 0} style={{ flex: 1 }}
              accessibilityHint="Removes every filter" />
            <Button label={buttonLabel} onPress={() => { haptic.commit(); onApply(f); }} style={{ flex: 1.6 }}
              accessibilityHint="Closes the filters and shows the matching events" />
          </View>
        </View>
      )}
    >
      <View style={styles.body}>
        {/* ── What ── */}
        <Section first icon="search" title="What" onClear={f.name || f.venue ? () => set({ name: '', venue: '' }) : undefined}>
          <SearchBox label="Event name" icon="ticket" value={f.name} onChange={(name) => set({ name })} placeholder="e.g. Adel Ogla" />
          <SearchBox label="Venue" icon="pin" value={f.venue} onChange={(venue) => set({ venue })} placeholder="e.g. Golden Tree Banquet" />
        </Section>

        {/* ── Where ── */}
        <Section icon="locate" title="Where" onClear={f.place ? () => set({ place: '' }) : undefined}>
          <SearchBox label="City or address" icon="locate" value={f.place} onChange={(place) => set({ place })} placeholder="City, or the venue’s street" />
          {cityChips.length ? (
            <View style={styles.wrap} accessibilityRole="radiogroup" accessibilityLabel="Cities with events">
              {cityChips.map((c) => {
                const on = f.place.trim().toLowerCase() === c.city.toLowerCase();
                return (
                  <Option key={`${c.city}|${c.country}`} label={c.city} selected={on}
                    a11yLabel={`${c.city}, ${countryName(c.country)}, ${c.events} ${c.events === 1 ? 'event' : 'events'}`}
                    onPress={() => set({ place: on ? '' : c.city })} />
                );
              })}
            </View>
          ) : null}
        </Section>

        {/* ── Country ── */}
        {countries.length ? (
          <Section icon="globe" title="Country" onClear={f.country ? () => set({ country: null }) : undefined}>
            {/* Real flags, two across (owner, 2026-12-05: "all countries with
                their amazing and professional flags"), each with how much is on. */}
            <View style={styles.dateGrid} accessibilityRole="radiogroup" accessibilityLabel="Country">
              <CountryTile code={null} name="Anywhere" hint="Every country" selected={!f.country} onPress={() => set({ country: null })} />
              {countries.map((c) => (
                <CountryTile key={c.country} code={c.country} name={countryName(c.country)}
                  hint={c.events ? `${c.events} ${c.events === 1 ? 'event' : 'events'}` : 'Nothing on now'}
                  selected={f.country === c.country}
                  onPress={() => set({ country: f.country === c.country ? null : c.country, place: '' })} />
              ))}
            </View>
          </Section>
        ) : null}

        {/* ── When ── */}
        <Section icon="calendar" title="When" onClear={f.when ? () => set({ when: null }) : undefined}>
          <View style={styles.dateGrid} accessibilityRole="radiogroup" accessibilityLabel="Date">
            <DateTile label="Any date" hint="Everything coming up" icon="calendar" selected={!f.when} onPress={() => set({ when: null })} />
            {DATE_CHOICES.map((c) => (
              <DateTile key={c.key} label={c.label} hint={dateHint(c.key)} icon={DATE_ICONS[c.key] ?? 'calendar'} selected={f.when === c.key}
                onPress={() => set({ when: f.when === c.key ? null : c.key })} />
            ))}
          </View>
          <Text variant="small" weight="semibold" color={colors.muted} style={{ marginTop: space.xs }}>Or pick a day</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.days}
            accessibilityRole="radiogroup" accessibilityLabel="Pick a day">
            {days.map((d) => <DayTile key={dayKey(d)} day={d} selected={f.when === dayKey(d)} onPress={(k) => set({ when: f.when === k ? null : k })} />)}
          </ScrollView>
        </Section>

        {/* ── Category ── */}
        {catChoices.length ? (
          <Section icon="sparkle" title="Category" onClear={f.category ? () => set({ category: null }) : undefined}>
            <View style={styles.wrap} accessibilityRole="radiogroup" accessibilityLabel="Category">
              <Option label="All" selected={!f.category} onPress={() => set({ category: null })} />
              {catChoices.map((c) => (
                <Option key={c.slug} label={c.label} selected={f.category === c.slug} onPress={() => set({ category: f.category === c.slug ? null : c.slug })} />
              ))}
            </View>
          </Section>
        ) : null}

        {/* ── Tickets ── */}
        <Section icon="ticket" title="Tickets">
          <Pressable
            onPress={() => { haptic.select(); set({ onSale: !f.onSale }); }}
            accessibilityRole="switch"
            accessibilityState={{ checked: f.onSale }}
            accessibilityLabel="Tickets on sale"
            accessibilityHint="Shows only events you can buy tickets for in the app"
            style={styles.switchRow}
          >
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="label">Tickets on sale</Text>
              <Text variant="small" color={colors.muted}>Only events you can buy tickets for here</Text>
            </View>
            <Switch
              value={f.onSale}
              onValueChange={(onSale) => { haptic.select(); set({ onSale }); }}
              trackColor={{ true: colors.accent, false: colors.borderStrong }}
              thumbColor={colors.white}
              ios_backgroundColor={colors.borderStrong}
              importantForAccessibility="no"
              accessibilityElementsHidden
            />
          </Pressable>
        </Section>
      </View>
    </Sheet>
  );
}

// ─── Pieces ─────────────────────────────────────────────────────────────────

/** A section: a soft icon, a heading a screen reader can jump to, and its own Clear when set. */
function Section({ icon, title, onClear, children, first = false }: { icon: IconName; title: string; onClear?: () => void; children: ReactNode; first?: boolean }) {
  return (
    <View style={[styles.section, first && styles.sectionFirst]}>
      <View style={styles.sectionHead}>
        <View style={styles.sectionIcon}><Icon name={icon} size={18} color={colors.accent} strokeWidth={2} /></View>
        <Text variant="title" accessibilityRole="header" style={{ flex: 1 }}>{title}</Text>
        {onClear ? (
          <Pressable onPress={() => { haptic.select(); onClear(); }} accessibilityRole="button" accessibilityLabel={`Clear ${title.toLowerCase()}`}
            hitSlop={8} style={styles.clear}>
            <Text variant="small" weight="semibold" color={colors.accent}>Clear</Text>
          </Pressable>
        ) : null}
      </View>
      {children}
    </View>
  );
}

/** A labelled text box with an icon and a clear (×) button once it has text. */
function SearchBox({ label, icon, value, onChange, placeholder }: {
  label: string; icon: IconName; value: string; onChange: (v: string) => void; placeholder: string;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: space.xs }}>
      <Text variant="small" weight="semibold">{label}</Text>
      <View style={[styles.box, focused && styles.boxFocused]}>
        <Icon name={icon} size={20} color={focused ? colors.accent : colors.muted} />
        <TextInput {...inputColors}
          value={value}
          onChangeText={onChange}
          placeholder={placeholder}
          placeholderTextColor={colors.placeholder}
          accessibilityLabel={label}
          returnKeyType="done"
          autoCorrect={false}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={[styles.input, inputText]}
          maxFontSizeMultiplier={1.8}
        />
        {value ? (
          <Pressable onPress={() => onChange('')} accessibilityRole="button" accessibilityLabel={`Clear ${label.toLowerCase()}`} hitSlop={10} style={styles.boxClear}>
            <Icon name="close" size={16} color={colors.muted} strokeWidth={2.2} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

/** One choice of a group: a pill 44 tall; chosen = coral with a tick, so colour is never the only sign. */
function Option({ label, selected, onPress, lead, a11yLabel }: {
  label: string; selected: boolean; onPress: () => void; lead?: string; a11yLabel?: string;
}) {
  return (
    <Pressable
      onPress={() => { haptic.select(); onPress(); }}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, selected }}
      accessibilityLabel={a11yLabel ?? label}
      style={({ pressed }) => [styles.option, selected ? styles.optionOn : styles.optionOff, pressed && !selected && { backgroundColor: colors.bgSunken }]}
    >
      {selected ? <Icon name="check" size={17} color={colors.onAccent} strokeWidth={2.2} /> : lead ? <Text style={styles.flag} accessible={false}>{lead}</Text> : null}
      <Text variant="label" color={selected ? colors.onAccent : colors.text}>{label}</Text>
    </Pressable>
  );
}

/** A country: its flag, its name, how many events — or the globe for "Anywhere". */
function CountryTile({ code, name, hint, selected, onPress }: { code: string | null; name: string; hint: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={() => { haptic.select(); onPress(); }}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, selected }}
      accessibilityLabel={`${name}, ${hint}`}
      style={({ pressed }) => [styles.countryTile, selected ? styles.tileOn : styles.tileOff, pressed && !selected && { backgroundColor: colors.bgSunken }]}
    >
      {code ? <Flag code={code} width={36} /> : (
        <View style={styles.globe}><Icon name="globe" size={18} color={colors.accent} strokeWidth={2} /></View>
      )}
      <View style={{ flex: 1, gap: 1 }}>
        <Text variant="label" weight="semibold" numberOfLines={2}>{name}</Text>
        <Text variant="caption" color={colors.muted} numberOfLines={1}>{hint}</Text>
      </View>
      {selected ? <View style={styles.tick}><Icon name="check" size={16} color={colors.onAccent} strokeWidth={2.4} /></View> : null}
    </Pressable>
  );
}

/** A quick date: a tile with an icon, the choice, and the days it covers ("Fri 4 – Sun 6 Dec"). */
function DateTile({ label, hint, icon, selected, onPress }: { label: string; hint: string; icon: IconName; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={() => { haptic.select(); onPress(); }}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, selected }}
      accessibilityLabel={`${label}, ${hint}`}
      style={({ pressed }) => [styles.dateTile, selected ? styles.tileOn : styles.tileOff, pressed && !selected && { backgroundColor: colors.bgSunken }]}
    >
      <View style={styles.dateTileHead}>
        <Icon name={icon} size={18} color={selected ? colors.accent : colors.muted} strokeWidth={2} />
        {selected ? <View style={styles.tick}><Icon name="check" size={16} color={colors.onAccent} strokeWidth={2.4} /></View> : null}
      </View>
      <Text variant="label" weight="bold">{label}</Text>
      <Text variant="caption" color={colors.muted} numberOfLines={2}>{hint}</Text>
    </Pressable>
  );
}

/** One day of the calendar strip: "WED", a big "3", "DEC". */
function DayTile({ day, selected, onPress }: { day: Date; selected: boolean; onPress: (key: DateChoice) => void }) {
  const key = dayKey(day);
  const today = dayKey(new Date()) === key;
  const ink = selected ? colors.onAccent : colors.text;
  return (
    <Pressable
      onPress={() => { haptic.select(); onPress(key); }}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, selected }}
      accessibilityLabel={`${today ? 'Today, ' : ''}${day.toLocaleDateString('en', { weekday: 'long', day: 'numeric', month: 'long' })}`}
      style={({ pressed }) => [styles.day, selected ? styles.dayOn : styles.dayOff, pressed && !selected && { backgroundColor: colors.bgSunken }]}
    >
      <Text variant="caption" weight="semibold" color={selected ? colors.onAccent : colors.muted}>
        {today ? 'TODAY' : day.toLocaleDateString('en', { weekday: 'short' }).toUpperCase()}
      </Text>
      <Text style={[styles.dayNum, { color: ink }]}>{day.getDate()}</Text>
      <Text variant="caption" color={selected ? colors.onAccent : colors.muted}>{day.toLocaleDateString('en', { month: 'short' })}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  body: { paddingBottom: space.md },
  section: { gap: space.md, paddingVertical: space.xl, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  sectionFirst: { paddingTop: space.xs, borderTopWidth: 0 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 36 },
  sectionIcon: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.wash },
  clear: { minHeight: TOUCH, justifyContent: 'center', paddingHorizontal: space.xs },

  box: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 52, paddingHorizontal: space.lg,
    borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.field, backgroundColor: colors.field,
  },
  boxFocused: { borderColor: colors.accent, backgroundColor: colors.white },
  input: { flex: 1, fontFamily: fonts.regular, fontSize: 16, color: colors.text, paddingVertical: space.md },
  boxClear: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.border },

  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  option: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: TOUCH, paddingHorizontal: space.lg, paddingVertical: space.sm, borderRadius: radius.pill },
  optionOn: { backgroundColor: colors.accent },
  optionOff: { backgroundColor: colors.white, borderWidth: 1.5, borderColor: colors.border },
  flag: { fontSize: 17, lineHeight: 22 },

  dateGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  dateTile: { flexBasis: '47%', flexGrow: 1, minHeight: 84, padding: space.md, gap: 2, borderRadius: radius.lg },
  dateTileHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  tileOn: { backgroundColor: colors.wash, borderWidth: 2, borderColor: colors.accent },
  tileOff: { backgroundColor: colors.white, borderWidth: 1.5, borderColor: colors.border },
  countryTile: { flexBasis: '47%', flexGrow: 1, flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 64, paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.lg },
  globe: { width: 36, height: 24, borderRadius: 4, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.wash },
  tick: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accent },

  days: { gap: space.sm, paddingVertical: 2 },
  day: { minWidth: 58, minHeight: 76, paddingHorizontal: space.sm, paddingVertical: space.sm, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center', gap: 1 },
  dayOn: { backgroundColor: colors.accent },
  dayOff: { backgroundColor: colors.white, borderWidth: 1.5, borderColor: colors.border },
  dayNum: { fontFamily: fonts.display, fontSize: 22, lineHeight: 26 },

  switchRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 64, padding: space.lg, borderRadius: radius.lg, borderWidth: 1.5, borderColor: colors.border },

  none: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.md, backgroundColor: colors.warningSoft },
  footer: { flexDirection: 'row', gap: space.md },
});

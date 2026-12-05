import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { messageFor } from '@/api/client';
import { cities, eventsNear } from '@/api/endpoints';
import { approximatePosition } from '@/lib/location';
import { useSession } from '@/auth/session';
import { Failed, Header } from '@/ui/bits';
import { Icon, type IconName } from '@/ui/Icon';
import { Container } from '@/ui/layout';
import { haptic, RowSkeleton } from '@/ui/motion';
import { Text } from '@/ui/Text';
import { colors, fonts, radius, space } from '@/ui/theme';
import { inputColors, inputText } from '@/ui/inputLook';

/**
 * The city picker behind Home's "Cairo ▾". Only cities that have something on
 * (/public/cities) — a list of every city in the world would mostly lead to
 * empty pages — with a search box for when that list is long.
 */
export default function CityPicker() {
  const current = useSession((s) => s.city);
  const list = useQuery({ queryKey: ['cities'], queryFn: cities, staleTime: 600_000 });
  const [text, setText] = useState('');

  const choose = (c: { city: string; country: string } | null) => {
    haptic.select();
    void useSession.getState().setCity(c);
    router.back();
  };

  // "Use my current location": the nearest city that has something on.
  const [locating, setLocating] = useState(false);
  const [locNote, setLocNote] = useState<string | null>(null);
  async function locateMe() {
    setLocNote(null);
    setLocating(true);
    try {
      const p = await approximatePosition();
      if (p === 'denied') { setLocNote('Location is off for Eventsli. Turn it on in Settings, or choose a city below.'); return; }
      if (p === 'off') { setLocNote('Your phone’s location is off. Choose a city below instead.'); return; }
      if (!p) { setLocNote('We could not find where you are just now. Try again.'); return; }
      const answer = await eventsNear(p.lat, p.lng);
      // Only a city actually near: on a phone in Cairo the "nearest" city with
      // events can be Toronto, 9,000 km off (seen on production, 2026-11-24).
      const place = answer.nearest ?? answer.places[0];
      if (!place || place.distanceKm > Math.max(answer.radiusKm, 150)) {
        setLocNote('No events near you yet. Choose a city below, or Everywhere.');
        return;
      }
      choose({ city: place.city, country: place.country });
    } catch {
      setLocNote('We could not find where you are just now. Try again.');
    } finally {
      setLocating(false);
    }
  }

  const needle = text.trim().toLowerCase();
  // City names only. The `country` the API sends with a city is the events'
  // MARKET (the currency they sell in), not where the city is — written out
  // it read "Sydney, Canada" and "Highland, Canada" (2026-12-02). So it is
  // neither shown nor searched.
  const matches = (list.data ?? []).filter((c) => !needle || c.city.toLowerCase().includes(needle));

  // Grouped cards as in Settings (2026-12-02): the two quick choices first,
  // then the cities — busiest first — each with how much is on.
  return (
    <View style={styles.root}>
      <Header title="Choose a city" backIcon="close" />
      <ScrollView contentContainerStyle={{ paddingBottom: space.xxl }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <Container style={{ gap: space.xl, paddingTop: space.sm }}>
          <View style={styles.search}>
            <Icon name="search" size={20} color={colors.muted} />
            <TextInput {...inputColors}
              value={text}
              onChangeText={setText}
              placeholder="Search cities"
              placeholderTextColor={colors.placeholder}
              style={[styles.input, inputText]}
              accessibilityLabel="Search cities"
              autoCorrect={false}
              maxFontSizeMultiplier={1.4}
            />
          </View>

          {!needle ? (
            <View style={{ gap: space.sm }}>
              <View style={styles.card}>
                <CityRow icon="locate" title={locating ? 'Finding you…' : 'Use my current location'} sub="The nearest city with events" tone="accent"
                  onPress={() => { void locateMe(); }} busy={locating} />
                <View style={styles.line} />
                <CityRow icon="globe" title="Everywhere" sub="Every city on Eventsli" selected={!current} onPress={() => choose(null)} />
              </View>
              {locNote ? <Text variant="small" color={colors.warning} accessibilityLiveRegion="polite">{locNote}</Text> : null}
            </View>
          ) : null}

          {list.isLoading ? (
            <View style={{ gap: space.sm }}>{[0, 1, 2, 3].map((i) => <RowSkeleton key={i} />)}</View>
          ) : list.isError ? (
            <Failed message={messageFor(list.error)} onRetry={() => { void list.refetch(); }} />
          ) : matches.length ? (
            <View>
              <Text variant="overline" color={colors.muted} style={styles.groupTitle} accessibilityRole="header">{needle ? 'MATCHES' : 'CITIES WITH EVENTS'}</Text>
              <View style={styles.card}>
                {[...matches].sort((a, b) => b.events - a.events).map((c, i) => (
                  <View key={`${c.city}|${c.country}`}>
                    {i > 0 ? <View style={styles.line} /> : null}
                    <CityRow
                      icon="pin"
                      title={c.city}
                      sub={`${c.events} ${c.events === 1 ? 'event' : 'events'} on`}
                      selected={current?.city === c.city && current?.country === c.country}
                      onPress={() => choose({ city: c.city, country: c.country })}
                    />
                  </View>
                ))}
              </View>
            </View>
          ) : (
            <Text variant="body" color={colors.muted} align="center" style={{ padding: space.xl }}>No city matches “{text.trim()}”.</Text>
          )}
        </Container>
      </ScrollView>
    </View>
  );
}

/** One row: the tinted square, the name and a quiet line, the event count, a tick when chosen. */
function CityRow({ icon, title, sub, count, selected = false, tone, onPress, busy = false }: {
  icon: IconName; title: string; sub: string; count?: number; selected?: boolean; tone?: 'accent'; onPress: () => void; busy?: boolean;
}) {
  const label = [title, sub, count ? `${count} ${count === 1 ? 'event' : 'events'}` : null].filter(Boolean).join(', ');
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected, busy }} onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}>
      <View style={[styles.icon, (selected || tone === 'accent') && { backgroundColor: colors.accent }]}>
        <Icon name={icon} size={19} color={selected || tone === 'accent' ? colors.white : colors.text} strokeWidth={2} />
      </View>
      <View style={{ flex: 1 }}>
        <Text variant="label" weight="semibold" color={tone === 'accent' ? colors.accent : colors.text}>{title}</Text>
        <Text variant="caption" color={colors.muted}>{sub}</Text>
      </View>
      {count ? <Text variant="small" weight="semibold" color={colors.muted}>{count} {count === 1 ? 'event' : 'events'}</Text> : null}
      {selected ? <Icon name="check" size={20} color={colors.accent} strokeWidth={2.4} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  search: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 50,
    paddingHorizontal: space.lg, borderRadius: radius.pill, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
  },
  input: { flex: 1, fontFamily: fonts.regular, fontSize: 16, color: colors.text, paddingVertical: space.sm },
  card: { paddingHorizontal: space.lg, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  line: { height: StyleSheet.hairlineWidth * 2, marginLeft: 36 + space.md, backgroundColor: colors.border },
  groupTitle: { marginBottom: space.sm, paddingLeft: space.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 58, paddingVertical: space.md },
  icon: { width: 36, height: 36, borderRadius: 10, backgroundColor: colors.bgSunken, alignItems: 'center', justifyContent: 'center' },
});

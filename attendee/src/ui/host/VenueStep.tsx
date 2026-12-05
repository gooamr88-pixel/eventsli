import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { ApiError, messageFor } from '@/api/client';
import { placeDetails, placeSuggest } from '@/api/endpoints';
import type { PlaceSuggestion } from '@/api/types';
import { deviceZone, searchSession, zoneCity, type Draft, type Problems } from '@/lib/listing';
import { Button } from '@/ui/Button';
import { Field } from '@/ui/Field';
import { Icon } from '@/ui/Icon';
import { Text } from '@/ui/Text';
import { colors, radius, space } from '@/ui/theme';

/**
 * WHERE — a venue search (Google Places through our API, as the website's
 * wizard), or the address typed in. Picking a venue also sets the time zone,
 * so the times on the next step are the venue's (2026-11-11: a zone follows
 * the venue, never the market). Only the city is required: a listing may be
 * "venue to be announced", and the city is what puts it in "near me".
 */
export function VenueStep({ token, draft, onChange, problems, placesEnabled, hostCountry }: {
  token: string;
  draft: Draft;
  onChange: (patch: Partial<Draft>) => void;
  problems: Problems;
  placesEnabled: boolean;
  hostCountry?: string;
}) {
  const [manual, setManual] = useState(!placesEnabled || Boolean(draft.city && !draft.venuePlaceId));
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<PlaceSuggestion[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const session = useRef(searchSession());

  // Results show only while there is something to search for, so a cleared box
  // shows none without the effect having to clear them.
  const searchable = !manual && q.trim().length >= 3;
  useEffect(() => {
    if (!searchable) return undefined;
    let live = true;
    const t = setTimeout(async () => {
      setSearching(true);
      try {
        const found = await placeSuggest(token, q.trim(), session.current, hostCountry);
        if (live) { setHits(found); setError(null); }
      } catch (err) {
        if (!live) return;
        // Search switched off on this server: just type it in.
        if (err instanceof ApiError && err.code === 'PLACES_DISABLED') setManual(true);
        else setError('Venue search is not answering. Try again, or type the address.');
      } finally {
        if (live) setSearching(false);
      }
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [q, searchable, token, hostCountry]);

  const choose = async (hit: PlaceSuggestion) => {
    setSearching(true);
    try {
      const p = await placeDetails(token, hit.placeId, session.current);
      session.current = searchSession();   // one details call closes a billing session
      onChange({
        venueName: p.name || hit.primary,
        venueAddress: p.address || hit.secondary,
        city: p.city || draft.city,
        venuePlaceId: p.placeId,
        venueLat: p.lat,
        venueLng: p.lng,
        timezone: p.timeZone || draft.timezone,
      });
      setQ('');
      setHits([]);
      if (!p.city) setManual(true);   // let them type the city the place did not give
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setSearching(false);
    }
  };

  const clear = () => onChange({ venueName: '', venueAddress: '', venuePlaceId: null, venueLat: null, venueLng: null });
  const chosen = Boolean(draft.venuePlaceId);

  return (
    <View style={{ gap: space.lg }}>
      <View style={{ gap: space.md }}>
        <View style={styles.stepIcon}><Icon name="pin" size={22} color={colors.accent} strokeWidth={2.2} /></View>
        <View style={{ gap: space.xs }}>
          <Text variant="heading" accessibilityRole="header">Where is it?</Text>
          <Text variant="body" color={colors.muted}>Search for the venue, or type the address. Not sure yet? The city is enough.</Text>
        </View>
      </View>

      {chosen ? (
        <View style={styles.chosen}>
          <View style={styles.pin}><Icon name="pin" size={20} color={colors.accent} /></View>
          <View style={{ flex: 1 }}>
            <Text variant="label" weight="semibold" numberOfLines={2}>{draft.venueName}</Text>
            <Text variant="caption" color={colors.muted} numberOfLines={2}>{[draft.venueAddress, draft.city].filter(Boolean).join(' · ')}</Text>
          </View>
          <Button size="sm" variant="ghost" label="Change" onPress={clear} />
        </View>
      ) : null}

      {!chosen && !manual ? (
        <View style={{ gap: space.sm }}>
          <Field label="Venue" icon="search" placeholder="Search for a place or address" value={q} onChangeText={setQ}
            autoCorrect={false} returnKeyType="search" error={error} />
          {searching && (searchable || chosen) ? <ActivityIndicator color={colors.accent} style={{ alignSelf: 'flex-start' }} /> : null}
          {searchable && hits.length ? (
            <View style={styles.hits}>
              {hits.map((h, i) => (
                <Pressable key={h.placeId} accessibilityRole="button" onPress={() => { void choose(h); }}
                  style={({ pressed }) => [styles.hit, i > 0 && styles.hitLine, pressed && { opacity: 0.6 }]}>
                  <Icon name="pin" size={18} color={colors.muted} />
                  <View style={{ flex: 1 }}>
                    <Text variant="body" weight="medium" numberOfLines={1}>{h.primary}</Text>
                    {h.secondary ? <Text variant="caption" color={colors.muted} numberOfLines={1}>{h.secondary}</Text> : null}
                  </View>
                </Pressable>
              ))}
            </View>
          ) : null}
          <Button variant="ghost" size="sm" label="Type the address instead" onPress={() => setManual(true)} style={{ alignSelf: 'flex-start' }} />
        </View>
      ) : null}

      {manual && !chosen ? (
        <View style={{ gap: space.lg }}>
          <Field label="Venue name (optional)" placeholder="e.g. Riverside Community Hall" value={draft.venueName}
            onChangeText={(v) => onChange({ venueName: v })} maxLength={200} />
          <Field label="Address (optional)" placeholder="Street and number" value={draft.venueAddress}
            onChangeText={(v) => onChange({ venueAddress: v })} maxLength={300} />
        </View>
      ) : null}

      {manual || chosen ? (
        <Field label="City" placeholder="e.g. Toronto" value={draft.city} onChangeText={(v) => onChange({ city: v })}
          error={problems.city} maxLength={120} autoCapitalize="words" />
      ) : problems.city ? <Text variant="caption" color={colors.danger}>{problems.city}</Text> : null}

      {placesEnabled && manual && !chosen ? (
        <Button variant="ghost" size="sm" label="Search for the venue instead" onPress={() => setManual(false)} style={{ alignSelf: 'flex-start' }} />
      ) : null}

      <View style={styles.zone}>
        <Icon name="clock" size={16} color={colors.muted} />
        <Text variant="caption" color={colors.muted} style={{ flex: 1 }}>
          {chosen
            ? `Times will be ${zoneCity(draft.timezone)} time, where the venue is.`
            : `Times will be ${zoneCity(draft.timezone)} time${draft.timezone === deviceZone() ? ', like your phone' : ''}. Search for the venue to use its own.`}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stepIcon: { width: 48, height: 48, borderRadius: 16, backgroundColor: colors.coral50, alignItems: 'center', justifyContent: 'center' },
  chosen: {
    flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md,
    borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
  },
  pin: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.coral50, alignItems: 'center', justifyContent: 'center' },
  hits: { borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, overflow: 'hidden' },
  hit: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 56, paddingHorizontal: space.md, paddingVertical: space.sm },
  hitLine: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  zone: { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
});

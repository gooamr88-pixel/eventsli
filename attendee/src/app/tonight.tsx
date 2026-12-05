import { router } from 'expo-router';
import { type ComponentRef, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { messageFor } from '@/api/client';
import { useNearMe } from '@/hooks/useNearMe';
import { useTonight } from '@/hooks/useTonight';
import { useNow } from '@/lib/countdown';
import { countryLabel, nowLine, useLang, useT } from '@/lib/i18n';
import { filtered, placeName, quickFilters, SECTION_TITLE, type Filter } from '@/lib/tonightView';
import { Empty, Failed, IconButton } from '@/ui/bits';
import { Icon } from '@/ui/Icon';
import { Container } from '@/ui/layout';
import { Pressy, Skeleton } from '@/ui/motion';
import { Text } from '@/ui/Text';
import { TonightCard } from '@/ui/TonightCard';
import { colors, radius, space } from '@/ui/theme';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * TONIGHT (2026-12-04, Live Guide plan §5) — what's on now, tonight, tomorrow
 * and this weekend where the person is, each card with its one-tap booking
 * button. Works with no account and no ticket.
 *
 *   the clock line   "Thu · 6:05 PM · Cairo ▾": the city opens the picker
 *   quick filters    All · Free · the categories that have something on
 *   an honest note   when the area was widened ("Quiet in Cairo tonight…")
 *   the sections     Happening now & soon · Later tonight · Tomorrow ·
 *                    This weekend · Coming up — never an empty screen while
 *                    anything is on in the next month
 *
 * In English or Arabic (lib/i18n.ts), the toggle at the top right; Arabic
 * lays the screen out right to left.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default function TonightScreen() {
  const insets = useSafeAreaInsets();
  const { t, lang, rtl, row } = useT();
  const near = useNearMe();
  const feed = useTonight(near);
  const now = useNow(60_000);
  const [filter, setFilter] = useState<Filter>({ kind: 'all' });
  const chips = useRef<ComponentRef<typeof ScrollView>>(null);

  const quick = useMemo(() => quickFilters(feed.data), [feed.data]);
  const sections = useMemo(() => filtered(feed.data, filter), [feed.data, filter]);
  const place = placeName(feed.data, lang, feed.city?.city);
  const widened = feed.data?.widened;
  const flip = () => useLang.getState().set(lang === 'ar' ? 'en' : 'ar');
  const isOn = (f: Filter) => JSON.stringify(f) === JSON.stringify(filter);

  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={{ paddingTop: insets.top, paddingBottom: space.xxl * 2 }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl tintColor={colors.accent} refreshing={feed.isRefetching} onRefresh={() => { void feed.refetch(); }} />}
      >
        <Container>
          {/* Back, and the language — always the other language's own name. */}
          <View style={[styles.top, { flexDirection: row }]}>
            <IconButton icon={rtl ? 'chevronRight' : 'chevronLeft'} label={rtl ? 'رجوع' : 'Back'} variant="float" onPress={() => router.back()} />
            <Pressy accessibilityRole="button" accessibilityLabel={lang === 'ar' ? 'Show in English' : 'اعرض بالعربية'} onPress={flip} scale={0.95} style={styles.lang}>
              <Icon name="globe" size={16} color={colors.text} strokeWidth={2} />
              <Text variant="small" weight="semibold">{lang === 'ar' ? 'English' : 'العربية'}</Text>
            </Pressy>
          </View>

          <Animated.View entering={FadeInDown.duration(300)} style={styles.hero}>
            <View style={[styles.kickerRow, { flexDirection: row }]}>
              <View style={styles.pulse}><View style={styles.pulseDot} /></View>
              <Pressy accessibilityRole="button" accessibilityLabel={`${place}. ${t('changeCity')}`} onPress={() => router.push('/city')} scale={0.97}
                style={[styles.where, { flexDirection: row }]}>
                <Text variant="small" weight="semibold" color={colors.muted} rtl={rtl}>{nowLine(now, lang)} · </Text>
                <Text variant="small" weight="bold" rtl={rtl} numberOfLines={1} style={{ flexShrink: 1 }}>{place}</Text>
                <Icon name="chevronDown" size={14} color={colors.text} strokeWidth={2.4} />
              </Pressy>
            </View>
            <Text variant="display" rtl={rtl} accessibilityRole="header">{t('tonight')}</Text>
            <Text variant="body" color={colors.muted} rtl={rtl}>{t('tonightLede')}</Text>
          </Animated.View>
        </Container>

        {/* Quick filters: only what has something on. */}
        {(quick.free || quick.categories.length > 0) ? (
          <ScrollView ref={chips} horizontal showsHorizontalScrollIndicator={false}
            onContentSizeChange={() => { if (rtl) chips.current?.scrollToEnd({ animated: false }); }}
            contentContainerStyle={[styles.chips, { flexDirection: row }]}>
            <FilterChip label={t('all')} on={isOn({ kind: 'all' })} onPress={() => setFilter({ kind: 'all' })} />
            {quick.free ? <FilterChip label={t('free')} on={isOn({ kind: 'free' })} onPress={() => setFilter({ kind: 'free' })} /> : null}
            {quick.categories.map((c) => (
              <FilterChip key={c.slug} label={c.label} count={c.count} on={isOn({ kind: 'category', slug: c.slug })}
                onPress={() => setFilter({ kind: 'category', slug: c.slug })} />
            ))}
          </ScrollView>
        ) : null}

        <Container>
          {widened ? (
            <View style={[styles.note, { flexDirection: row }]}>
              <Icon name="info" size={18} color={colors.warning} strokeWidth={2} />
              <Text variant="small" color={colors.text} rtl={rtl} style={{ flex: 1 }}>
                {widened.kind === 'country'
                  ? t('widenedCountry', { city: place, country: countryLabel(widened.country, lang) })
                  : t('widenedRadius', { n: widened.radiusKm })}
              </Text>
            </View>
          ) : null}

          {feed.isError && !feed.data ? (
            <Failed message={messageFor(feed.error)} onRetry={() => { void feed.refetch(); }} />
          ) : !feed.data ? (
            <View style={{ gap: space.md, marginTop: space.xl }}>
              {[0, 1, 2, 3].map((i) => <Skeleton key={i} height={136} round={20} />)}
            </View>
          ) : sections.length === 0 ? (
            <View style={{ marginTop: space.xl }}>
              <Empty icon="calendar" title={t('emptyTitle')} body={t('emptyBody')}
                action={t('browseAll')} onAction={() => router.push('/(tabs)/explore')}
                secondary={t('changeCity')} onSecondary={() => router.push('/city')} />
            </View>
          ) : (
            sections.map((s, i) => (
              <Animated.View key={s.key} entering={FadeInDown.duration(280).delay(Math.min(i, 4) * 60)} style={styles.section}>
                <View style={[styles.sectionHead, { flexDirection: row }]}>
                  <View style={styles.bar} />
                  <Text variant="section" rtl={rtl} style={{ flexShrink: 1 }}>{t(SECTION_TITLE[s.key])}</Text>
                  {s.key === 'soon' && s.events.some((e) => e.tonight.live) ? <View style={styles.liveDot} /> : null}
                  <Text variant="small" color={colors.subtle} style={styles.count}>{s.events.length}</Text>
                </View>
                <View style={{ gap: space.md }}>
                  {s.events.map((e) => <TonightCard key={e.id} c={e} lang={lang} />)}
                </View>
              </Animated.View>
            ))
          )}
        </Container>
      </ScrollView>
    </View>
  );
}

function FilterChip({ label, on, onPress, count }: { label: string; on: boolean; onPress: () => void; count?: number }) {
  return (
    <Pressy accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={count ? `${label}, ${count}` : label}
      onPress={onPress} scale={0.95} style={[styles.chip, on ? styles.chipOn : styles.chipOff]}>
      <Text variant="small" weight="semibold" color={on ? colors.white : colors.text}>{label}</Text>
      {count ? <Text variant="caption" weight="semibold" color={on ? 'rgba(255,255,255,0.8)' : colors.subtle}>{count}</Text> : null}
    </Pressy>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  top: { alignItems: 'center', justifyContent: 'space-between', paddingTop: space.sm },
  lang: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 14, borderRadius: radius.pill, backgroundColor: colors.bgSunken },
  hero: { gap: 6, marginTop: space.lg },
  kickerRow: { alignItems: 'center', gap: 8 },
  pulse: { width: 18, height: 18, borderRadius: 9, backgroundColor: colors.coral100, alignItems: 'center', justifyContent: 'center' },
  pulseDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent },
  where: { alignItems: 'center', gap: 2, minHeight: 44, flexShrink: 1 },
  chips: { gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.lg, paddingBottom: 2 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 16, borderRadius: radius.pill },
  chipOn: { backgroundColor: colors.night },
  chipOff: { backgroundColor: colors.white, borderWidth: 1.5, borderColor: colors.border },
  note: { alignItems: 'flex-start', gap: space.sm, marginTop: space.lg, padding: space.md, borderRadius: 16, backgroundColor: colors.warningSoft },
  section: { marginTop: space.xl },
  sectionHead: { alignItems: 'center', gap: 10, marginBottom: space.md },
  bar: { width: 4, height: 22, borderRadius: 2, backgroundColor: colors.highlight },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent },
  count: { marginHorizontal: 2 },
});

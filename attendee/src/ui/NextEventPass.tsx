import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import type { Order } from '../api/types';
import { countdownParts, useNow } from '../lib/countdown';
import { daysUntil, eventDay, listedTime } from '../lib/format';
import { openEventDay } from '../lib/openDay';
import { Cover } from './Cover';
import { Icon } from './Icon';
import { Pressy } from './motion';
import { Perforation } from './Perforation';
import { Text } from './Text';
import { colors, fonts, space } from './theme';

/**
 * "Your next event" — Home's pass for a signed-in person with a ticket
 * coming up (2026-12-02, owner: the yellow "Never miss an event" box is not
 * wanted once someone is signed in; "something very amazing and
 * professional" instead).
 *
 * A boarding pass for the night out: the poster, the name, when and where,
 * a tear line, then a live countdown and Show ticket — one tap from Home to
 * the QR at the door.
 *
 * 2026-12-04 (Live Guide): the pass itself opens the Event Day page — when to
 * leave, the way in, the organizer's tips — and says so on the day ("It's
 * today · Open your plan"); the yellow button still goes straight to the QR.
 * Two separate buttons, so a screen reader reaches both.
 */
export function NextEventPass({ order }: { order: Order }) {
  const e = order.event!;
  const now = useNow(30_000);
  const parts = countdownParts(Date.parse(e.startsAt) - now);
  const n = order.tickets.filter((t) => !t.transferredAway).length;
  const when = [eventDay(e.startsAt, e.timezone), listedTime(e.startsAt, e.timezone)].filter(Boolean).join(' · ');
  const openTicket = () => router.push({ pathname: '/ticket/[orderId]', params: { orderId: order.orderId } });
  const openPlan = () => openEventDay(e.id);
  // With no start time entered (stored as midnight) a countdown to midnight
  // would mislead — "Starts in 10h" for an evening show — so those say the
  // day instead: Today / Tomorrow / In 8 days.
  const timed = Boolean(listedTime(e.startsAt, e.timezone));
  const dayGap = daysUntil(e.startsAt, e.timezone, now);
  const label = !parts ? null
    : !timed ? (dayGap <= 0 ? 'Today' : dayGap === 1 ? 'Tomorrow' : `In ${dayGap} days`)
      : parts.days === 0 ? `Starts in ${parts.hours ? `${parts.hours}h ` : ''}${String(parts.minutes).padStart(2, '0')}m`
        : null;
  const isToday = !parts || dayGap <= 0;

  return (
    <View style={styles.pass}>
      <LinearGradient colors={[colors.night, '#2a0c1c', '#4a0d1c']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />

      <Pressy accessibilityRole="button" accessibilityLabel={`Your next event: ${e.title}, ${when}${e.venue ? `, ${e.venue}` : ''}. Open your plan for the day`}
        onPress={openPlan} scale={0.98} style={styles.top}>
        <Cover uri={e.coverUrl ?? null} title={e.title} style={styles.poster} size={72} />
        <View style={{ flex: 1, gap: 3 }}>
          <Text variant="overline" color={colors.highlight}>YOUR NEXT EVENT</Text>
          <Text style={styles.title} numberOfLines={2}>{e.title}</Text>
          <Text variant="small" color="rgba(255,255,255,0.85)" numberOfLines={1}>{when}</Text>
          {e.venue ? <Text variant="small" color="rgba(255,255,255,0.65)" numberOfLines={1}>{e.venue}</Text> : null}
          <View style={[styles.plan, isToday && styles.planToday]}>
            <Icon name="sparkle" size={13} color={isToday ? colors.onHighlight : colors.highlight} strokeWidth={2.2} />
            <Text variant="caption" weight="bold" color={isToday ? colors.onHighlight : colors.highlight}>{isToday ? 'It’s today · Open your plan' : 'Your plan for the day'}</Text>
            <Icon name="chevronRight" size={13} color={isToday ? colors.onHighlight : colors.highlight} strokeWidth={2.4} />
          </View>
        </View>
      </Pressy>

      <Perforation ground={colors.bg} size={20} />

      <View style={styles.bottom}>
        {parts ? (
          <View style={styles.count} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {label ? (
              <Text style={styles.today}>{label}</Text>
            ) : (
              ([[parts.days, 'days'], [parts.hours, 'hrs'], [parts.minutes, 'min']] as const).map(([v, label]) => (
                <View key={label} style={styles.cell}>
                  <Text style={styles.num}>{String(v).padStart(2, '0')}</Text>
                  <Text variant="caption" color="rgba(255,255,255,0.6)">{label}</Text>
                </View>
              ))
            )}
          </View>
        ) : (
          <View style={styles.live}><View style={styles.liveDot} /><Text variant="small" weight="bold" color={colors.white}>Happening now</Text></View>
        )}
        <Pressy accessibilityRole="button" accessibilityLabel={n > 1 ? `Show your ${n} tickets` : 'Show ticket'} onPress={openTicket} scale={0.95} style={styles.cta}>
          <Icon name="qr" size={16} color={colors.onHighlight} strokeWidth={2.2} />
          <Text variant="small" weight="bold" color={colors.onHighlight}>{n > 1 ? `${n} tickets` : 'Show ticket'}</Text>
        </Pressy>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  pass: { borderRadius: 24, overflow: 'hidden', backgroundColor: colors.night, paddingTop: space.lg, paddingBottom: space.lg, shadowColor: '#111018', shadowOpacity: 0.22, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 6 },
  top: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingBottom: space.md },
  poster: { width: 72, height: 90, borderRadius: 12 },
  title: { fontFamily: fonts.display, fontSize: 19, lineHeight: 24, letterSpacing: -0.4, color: colors.white },
  bottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md, paddingHorizontal: space.lg, paddingTop: space.md },
  count: { flexDirection: 'row', alignItems: 'flex-end', gap: space.md },
  cell: { alignItems: 'center' },
  num: { fontFamily: fonts.display, fontSize: 22, lineHeight: 26, color: colors.white, fontVariant: ['tabular-nums'] },
  today: { fontFamily: fonts.display, fontSize: 18, lineHeight: 24, color: colors.highlight },
  live: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  plan: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 5, marginTop: 6, paddingVertical: 4, paddingHorizontal: 10, borderRadius: 999, backgroundColor: 'rgba(255,204,0,0.14)' },
  planToday: { backgroundColor: colors.highlight },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.highlight },
  cta: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, minHeight: 44, borderRadius: 999, backgroundColor: colors.highlight },
});

import { useQuery } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AppState, Linking, Platform, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ApiError } from '@/api/client';
import { eventDay } from '@/api/endpoints';
import type { EventDayData, Ticket } from '@/api/types';
import { useSession } from '@/auth/session';
import { useNearMe } from '@/hooks/useNearMe';
import { useTickets } from '@/hooks/useTickets';
import { useNow } from '@/lib/countdown';
import { clearDay, loadDay, saveDay } from '@/lib/dayCache';
import {
  distanceKm, fitToEvent, nextStep, pickDayEvent, nowAndNext, phaseAt, plan, travelMinutes, type DayInput, type DayPhase, type Step,
} from '@/lib/eventDay';
import { factLines, pickText, pickTip } from '@/lib/guideFacts';
import { clock, shortDay, span, translate, updatedAgo, useLang, useT, type Key, type Lang } from '@/lib/i18n';
import { Empty, IconButton } from '@/ui/bits';
import { Button } from '@/ui/Button';
import { Cover } from '@/ui/Cover';
import { Icon, type IconName } from '@/ui/Icon';
import { Container } from '@/ui/layout';
import { Pressy, Skeleton } from '@/ui/motion';
import { Text } from '@/ui/Text';
import { colors, fonts, radius, space } from '@/ui/theme';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * THE EVENT DAY PAGE (2026-12-04, Live Guide plan §6) — one screen per event
 * a person holds a ticket to, that answers "what do I do now?" and changes as
 * the day goes on (lib/eventDay.ts):
 *
 *   the hero          where it is on the clock: in 5 days · today · doors
 *                     open · happening now · thanks for coming
 *   what to do now    ONE instruction and the button for it — leave around
 *                     6:40 (an estimate, said so), have your QR ready at
 *                     Gate B, last entry at 9:30…
 *   your tickets      who, which seat or table, scanned or not; the QR
 *   your plan         leave · arrive by · doors · starts · the lineup ·
 *                     last entry · ends, past items dimmed
 *   getting there     the venue, the organizer's directions, Maps
 *   know before you go  the organizer's answers, with icons
 *   from the organizer  their tips, and the way to reach them
 *
 * WORKS OFFLINE: the tickets come from the phone's copy (lib/ticketCache) and
 * the rest from its own (lib/dayCache), so it opens in a basement. English or
 * Arabic, the toggle at the top.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default function EventDayScreen() {
  const { eventId } = useLocalSearchParams<{ eventId: string }>();
  const insets = useSafeAreaInsets();
  const { t, lang, rtl, row } = useT();
  const token = useSession((s) => s.account?.token ?? null);
  const userId = useSession((s) => s.account?.user.id ?? null);
  const now = useNow(30_000);
  const tickets = useTickets();
  const near = useNearMe();

  // The phone's copy first, so the page draws at once and with no signal.
  const [saved, setSaved] = useState<{ data: EventDayData; savedAt: number } | null>(null);
  useEffect(() => {
    if (userId && eventId) void loadDay(userId, eventId).then(setSaved);
  }, [userId, eventId]);

  const q = useQuery({
    queryKey: ['event-day', eventId],
    enabled: Boolean(token && eventId),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    // A 404 is an answer (the ticket was voided or passed on), not a blip.
    retry: (n, err) => !(err instanceof ApiError && err.status === 404) && n < 2,
    queryFn: async () => {
      const askedAt = Date.now();
      const d = await eventDay(token as string, eventId);
      // Stamped with when it was asked, so a slower, older reply cannot
      // overwrite it with a guide or tip an admin has since taken down.
      if (userId) void saveDay(userId, d, askedAt);
      return d;
    },
  });

  // The server says this account no longer holds a ticket: the copy on the
  // phone goes too, so a voided or given-away ticket's day is not shown.
  const gone = q.error instanceof ApiError && q.error.status === 404;
  useEffect(() => {
    if (gone && eventId) void clearDay(eventId).then(() => setSaved(null));
  }, [gone, eventId]);

  // Back from the background (the walk to the venue): fresh times and tickets.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') { void q.refetch(); void tickets.refetch(); }
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId]);

  const orders = useMemo(() => (tickets.data ?? []).filter((o) => o.event?.id === eventId), [tickets.data, eventId]);
  const data = q.data ?? (gone ? null : saved?.data) ?? null;
  const fromOrder = orders[0]?.event ?? null;
  // The live answer; else the newer of the saved page and My Tickets; a
  // cancellation from either wins (lib/eventDay pickDayEvent).
  const ev = pickDayEvent(
    q.data?.event ?? null,
    !gone && saved ? { event: saved.data.event, savedAt: saved.savedAt } : null,
    fromOrder ? {
      event: {
        id: fromOrder.id, slug: fromOrder.slug, title: fromOrder.title, cancelled: fromOrder.cancelled, startsAt: fromOrder.startsAt, endsAt: fromOrder.endsAt,
        timezone: fromOrder.timezone, coverUrl: fromOrder.coverUrl ?? null, venue: fromOrder.venue, city: fromOrder.city ?? null,
      },
      updatedAt: tickets.dataUpdatedAt,
    } : null,
  );

  // What the "Last updated" line says. The live answer's time is when it
  // arrived; a saved copy's is when it was asked for (lib/dayCache saveDay).
  const stamp: { key: 'updatedLive' | 'updatedChecking' | 'offlineCopy'; at: number } | null = q.data
    ? { key: 'updatedLive', at: q.dataUpdatedAt }
    : !gone && saved
      ? { key: q.isError ? 'offlineCopy' : 'updatedChecking', at: saved.savedAt }
      : null;

  if (!ev) {
    return (
      <View style={[styles.root, { paddingTop: insets.top }]}>
        <Container style={{ paddingTop: space.sm }}>
          <IconButton icon="chevronLeft" label="Back" variant="float" onPress={() => router.back()} />
        </Container>
        {q.isError || (!q.isLoading && !tickets.isLoading) ? (
          <Empty icon="ticket" title={lang === 'ar' ? 'لا نجد هذه التذكرة' : 'We can’t find this ticket'}
            body={lang === 'ar' ? 'افتح تذاكري وحاول مرة أخرى.' : 'Open My Tickets and try again.'}
            action={lang === 'ar' ? 'تذاكري' : 'My Tickets'} onAction={() => router.replace('/(tabs)/tickets')} />
        ) : (
          <Container style={{ gap: space.md, marginTop: space.xl }}>
            <Skeleton height={220} round={24} /><Skeleton height={120} round={20} /><Skeleton height={160} round={20} />
          </Container>
        )}
      </View>
    );
  }

  // Checked against the event as it stands now: nothing for a cancelled show,
  // no doors time or programme item left over from before a postponement.
  const fitted = fitToEvent(data?.guide, data?.schedule ?? [], ev);
  const guide = fitted.guide ?? undefined;
  const venuePoint = data?.event.venueLocation ?? null;
  const km = near.pos && venuePoint ? distanceKm(near.pos, venuePoint) : null;
  const input: DayInput = {
    startsAt: ev.startsAt,
    endsAt: ev.endsAt,
    timezone: ev.timezone,
    cancelled: ev.cancelled,
    doorsOpenAt: guide?.doorsOpenAt ?? null,
    lastEntryAt: guide?.lastEntryAt ?? null,
    arriveEarlyMinutes: guide?.arriveEarlyMinutes ?? null,
    distanceKm: km,
  };
  const phase = phaseAt(input, now);
  const step = nextStep(input, now);
  const items = plan(input, fitted.schedule);
  const lineup = nowAndNext(fitted.schedule, now);
  const entrance = pickText(guide?.entrance, lang);
  const facts = factLines(guide?.facts, lang);
  const dress = pickText(guide?.dressCode, lang);
  const tips = (guide?.tips ?? []).map((tip) => pickTip(tip, lang)).filter((x): x is string => Boolean(x));
  const organizerName = data?.organizerProfile?.name || ev.organizer?.name || '';
  const allTickets = orders.flatMap((o) => o.tickets.filter((tk) => !tk.transferredAway).map((tk) => ({ order: o, ticket: tk })));
  const firstOrder = orders[0] ?? null;
  const tz = ev.timezone;
  const c = (ms: number | string) => clock(ms, tz, lang);
  const flip = () => useLang.getState().set(lang === 'ar' ? 'en' : 'ar');

  const openTickets = () => {
    if (firstOrder) router.push({ pathname: '/ticket/[orderId]', params: { orderId: firstOrder.orderId } });
    else router.push('/(tabs)/tickets');
  };
  const directions = () => {
    const label = encodeURIComponent([ev.venue, ev.city].filter(Boolean).join(', '));
    const url = venuePoint
      ? Platform.select({
        ios: `maps://?daddr=${venuePoint.lat},${venuePoint.lng}&q=${label}`,
        default: `https://www.google.com/maps/dir/?api=1&destination=${venuePoint.lat},${venuePoint.lng}`,
      })
      : Platform.select({ ios: `maps://?daddr=${label}`, default: `https://www.google.com/maps/dir/?api=1&destination=${label}` });
    void Linking.openURL(url as string);
  };

  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={{ paddingBottom: space.xxl * 2 }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl tintColor={colors.white} refreshing={q.isRefetching} onRefresh={() => { void q.refetch(); void tickets.refetch(); }} />}
      >
        {/* ── The hero: where the day is ── */}
        <View style={[styles.hero, { paddingTop: insets.top + space.sm }]}>
          <LinearGradient colors={[colors.night, '#2a0c1c', '#4a0d1c']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
          <Container>
            <View style={[styles.heroTop, { flexDirection: row }]}>
              <IconButton icon={rtl ? 'chevronRight' : 'chevronLeft'} label={rtl ? 'رجوع' : 'Back'} variant="glass" color={colors.white} onPress={() => router.back()} />
              <Pressy accessibilityRole="button" accessibilityLabel={lang === 'ar' ? 'Show in English' : 'اعرض بالعربية'} onPress={flip} scale={0.95} style={styles.langPill}>
                <Icon name="globe" size={15} color={colors.white} strokeWidth={2} />
                <Text variant="small" weight="semibold" color={colors.white}>{lang === 'ar' ? 'English' : 'العربية'}</Text>
              </Pressy>
            </View>

            <View style={[styles.heroBody, { flexDirection: row }]}>
              <Cover uri={ev.coverUrl} title={ev.title} style={styles.poster} size={112} />
              <View style={styles.heroWords}>
                <PhasePill phase={phase} lang={lang} startsAt={ev.startsAt} tz={tz} now={now} />
                <Text style={[styles.heroTitle, rtl && { textAlign: 'right' }]} numberOfLines={3}>{ev.title}</Text>
                <Text variant="small" color="rgba(255,255,255,0.8)" rtl={rtl} numberOfLines={1}>
                  {[shortDay(ev.startsAt, tz, lang), c(ev.startsAt)].filter(Boolean).join(' · ')}
                </Text>
                {ev.venue ? <Text variant="small" color="rgba(255,255,255,0.65)" rtl={rtl} numberOfLines={1}>{ev.venue}</Text> : null}
              </View>
            </View>

            <HeroLine phase={phase} input={input} now={now} lang={lang} lineup={lineup} />
          </Container>
        </View>

        <Container style={styles.lift}>
          {/* ── What to do now ── */}
          <Animated.View entering={FadeInDown.duration(320)} style={styles.stepCard}>
            <View style={[styles.stepHead, { flexDirection: row }]}>
              <View style={styles.stepIcon}><Icon name={stepIcon(step)} size={20} color={colors.onHighlight} strokeWidth={2.2} /></View>
              <Text variant="overline" color={colors.accent} rtl={rtl}>{rtl ? t('nextStep') : t('nextStep').toUpperCase()}</Text>
            </View>
            <Text variant="title" rtl={rtl}>{stepText(step, lang, tz, entrance, guide?.facts.reEntry, organizerName)}</Text>
            {(step.kind === 'leave' || step.kind === 'leaveNow') && km !== null ? (
              <Text variant="caption" color={colors.subtle} rtl={rtl}>{t('leaveEstimate', { km: t('km', { n: km < 10 ? Math.round(km * 10) / 10 : Math.round(km) }) })}</Text>
            ) : null}
            <View style={[styles.stepActions, { flexDirection: row }]}>
              {phase === 'after' ? (
                <>
                  {data?.organizerProfile ? (
                    <Button label={t('organizerPage', { name: organizerName })} variant="dark" size="sm" style={{ flex: 1 }}
                      onPress={() => router.push({ pathname: '/organizer/[slug]', params: { slug: data.organizerProfile!.slug } })} />
                  ) : null}
                  <Button label={t('findTonight')} variant="highlight" size="sm" style={{ flex: 1 }} onPress={() => router.push('/tonight')} />
                </>
              ) : phase === 'cancelled' ? (
                data?.organizerProfile ? (
                  <Button label={t('messageOrganizer')} variant="dark" size="sm" style={{ flex: 1 }}
                    onPress={() => router.push({ pathname: '/organizer/[slug]', params: { slug: data.organizerProfile!.slug } })} />
                ) : null
              ) : (
                <>
                  {/* THE one way to the tickets on this page (2026-12-05: it was
                      offered twice). Same height as Directions, each on one line. */}
                  <Button label={['doors', 'live', 'today'].includes(phase) ? t('showQr') : t('showTickets')} icon="qr" variant="highlight" oneLine
                    style={[styles.stepBtn, { flex: ['today', 'doors', 'soon'].includes(phase) ? 1.25 : 1 }]} onPress={openTickets} />
                  {['today', 'doors', 'soon'].includes(phase) ? (
                    <Button label={t('directions')} icon="map" variant="secondary" oneLine style={[styles.stepBtn, { flex: 1 }]} onPress={directions} />
                  ) : null}
                </>
              )}
            </View>
          </Animated.View>

          {/* Always says how fresh the page is: the live answer, a saved copy
              while it checks, or a saved copy with no signal. */}
          {stamp ? (
            <View style={[styles.stamp, { flexDirection: row }]} accessible accessibilityLiveRegion="polite">
              <Icon name={stamp.key === 'offlineCopy' ? 'alert' : 'clock'} size={14} color={stamp.key === 'offlineCopy' ? colors.danger : colors.subtle} />
              <Text variant="caption" color={stamp.key === 'offlineCopy' ? colors.text : colors.subtle} rtl={rtl} style={{ flex: 1 }}>
                {t(stamp.key, { ago: updatedAgo(stamp.at, lang, now) })}
              </Text>
            </View>
          ) : null}

          {/* ── Your tickets ── */}
          {allTickets.length ? (
            <Block title={t('yourTickets')} rtl={rtl} action={allTickets.length > 1 ? t('ticketsN', { n: allTickets.length }) : t('ticketOne')}>
              <View style={styles.card}>
                {allTickets.slice(0, 8).map(({ order, ticket }, i) => (
                  <Pressy key={ticket.id} accessibilityRole="button" scale={0.99}
                    accessibilityLabel={[ticket.attendeeName || ticket.tierName || t('yourTickets'), placeText(ticket, lang), ticket.scannedAt ? '✓' : ''].filter(Boolean).join(', ')}
                    onPress={() => router.push({ pathname: '/ticket/[orderId]', params: { orderId: order.orderId } })}
                    style={[styles.ticketRow, { flexDirection: row }, i > 0 && styles.hair]}>
                    <View style={[styles.ticketIcon, ticket.scannedAt ? styles.ticketIn : null]}>
                      <Icon name={ticket.scannedAt ? 'check' : 'ticket'} size={18} color={ticket.scannedAt ? colors.success : colors.accent} strokeWidth={2.2} />
                    </View>
                    <View style={{ flex: 1, gap: 1 }}>
                      <Text variant="label" rtl={rtl} numberOfLines={1}>{ticket.attendeeName || ticket.tierName || t('yourTickets')}</Text>
                      <Text variant="caption" color={colors.subtle} rtl={rtl} numberOfLines={1}>
                        {[ticket.attendeeName ? ticket.tierName : null, placeText(ticket, lang)].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                    <Icon name={rtl ? 'chevronLeft' : 'chevronRight'} size={18} color={colors.subtle} strokeWidth={2.2} />
                  </Pressy>
                ))}
                {entrance ? (
                  <View style={[styles.gate, { flexDirection: row }]}>
                    <Icon name="door" size={18} color={colors.text} strokeWidth={2} />
                    <Text variant="small" weight="semibold" rtl={rtl} style={{ flex: 1 }}>{t('entrance')}: {entrance}</Text>
                  </View>
                ) : null}
              </View>
            </Block>
          ) : null}

          {/* ── Your plan ── */}
          {items.length >= 2 && phase !== 'after' && phase !== 'cancelled' ? (
            <Block title={t('plan')} rtl={rtl}>
              <View style={styles.card}>
                {items.map((it, i) => {
                  const past = it.at <= now;
                  const current = past && (items[i + 1]?.at ?? Infinity) > now && phase !== 'ahead' && phase !== 'soon';
                  const label = it.key === 'schedule' ? it.title ?? '' : t(`pl_${it.key}` as Key);
                  return (
                    <View key={`${it.key}-${it.at}-${i}`} style={[styles.planRow, { flexDirection: row }]}>
                      <Text variant="small" weight="bold" color={past && !current ? colors.subtle : colors.text} style={styles.planTime}>
                        {it.estimate ? '≈ ' : ''}{c(it.at)}
                      </Text>
                      <View style={styles.planRail}>
                        <View style={[styles.planDot, current && styles.planDotNow, past && !current && styles.planDotPast]} />
                        {i < items.length - 1 ? <View style={styles.planLine} /> : null}
                      </View>
                      <View style={{ flex: 1, paddingBottom: space.md }}>
                        <Text variant="small" weight={current ? 'bold' : 'semibold'} color={past && !current ? colors.subtle : colors.text} rtl={rtl}>{label}</Text>
                        {it.location ? <Text variant="caption" color={colors.subtle} rtl={rtl}>{it.location}</Text> : null}
                      </View>
                    </View>
                  );
                })}
              </View>
            </Block>
          ) : null}

          {/* ── Getting there ── */}
          {phase !== 'after' && phase !== 'cancelled' && (ev.venue || data?.event.venueAddressFull) ? (
            <Block title={t('gettingThere')} rtl={rtl}>
              <View style={styles.card}>
                <View style={[styles.place, { flexDirection: row }]}>
                  <View style={styles.placeIcon}><Icon name="pin" size={20} color={colors.accent} strokeWidth={2.2} /></View>
                  <View style={{ flex: 1, gap: 2 }}>
                    {ev.venue ? <Text variant="label" rtl={rtl}>{ev.venue}</Text> : null}
                    {data?.event.venueAddressFull || data?.event.venueAddress ? (
                      <Text variant="small" color={colors.muted} rtl={rtl}>{data.event.venueAddressFull || data.event.venueAddress}</Text>
                    ) : null}
                    {km !== null ? (
                      <Text variant="caption" color={colors.subtle} rtl={rtl}>
                        {t('km', { n: km < 10 ? Math.round(km * 10) / 10 : Math.round(km) })}
                        {travelMinutes(km) ? ` · ≈ ${span(travelMinutes(km)! * 60_000, lang)}` : ''}
                      </Text>
                    ) : null}
                  </View>
                </View>
                {data?.event.venueDirections ? (
                  <Text variant="small" color={colors.text} rtl={rtl} style={styles.directionsNote}>{data.event.venueDirections}</Text>
                ) : null}
                <Button label={t('directions')} icon="map" variant="secondary" size="sm" onPress={directions} style={{ marginTop: space.md }} />
              </View>
            </Block>
          ) : null}

          {/* ── Know before you go ── */}
          {facts.length || dress ? (
            <Block title={t('knowBefore')} rtl={rtl}>
              <View style={[styles.card, styles.facts]}>
                {dress ? <Fact icon="user" text={t('dressCode', { d: dress })} rtl={rtl} /> : null}
                {facts.map((f) => <Fact key={f.key} icon={f.icon} text={f.text} warn={f.warn} rtl={rtl} />)}
              </View>
            </Block>
          ) : null}

          {/* ── From the organizer ── */}
          {phase !== 'after' ? (
            <Block title={organizerName ? t('tipsBy', { name: organizerName }) : t('fromOrganizer')} rtl={rtl}>
              {tips.length ? (
                <View style={{ gap: space.sm }}>
                  {tips.map((tip, i) => (
                    <View key={`${i}-${tip.slice(0, 12)}`} style={[styles.tip, { flexDirection: row }]}>
                      <View style={styles.tipNum}><Text variant="caption" weight="bold" color={colors.onHighlight}>{i + 1}</Text></View>
                      <Text variant="body" rtl={rtl} style={{ flex: 1 }}>{tip}</Text>
                    </View>
                  ))}
                </View>
              ) : (
                <Text variant="small" color={colors.subtle} rtl={rtl}>{t('noGuide')}</Text>
              )}
              {data?.organizerProfile ? (
                <Pressy accessibilityRole="button" accessibilityLabel={t('messageOrganizer')} scale={0.98}
                  onPress={() => router.push({ pathname: '/organizer/[slug]', params: { slug: data.organizerProfile!.slug } })}
                  style={[styles.orgRow, { flexDirection: row }]}>
                  <Icon name="chat" size={18} color={colors.accent} strokeWidth={2} />
                  <Text variant="small" weight="semibold" color={colors.accent} rtl={rtl} style={{ flex: 1 }}>{t('messageOrganizer')}</Text>
                  <Icon name={rtl ? 'chevronLeft' : 'chevronRight'} size={16} color={colors.accent} strokeWidth={2.4} />
                </Pressy>
              ) : null}
            </Block>
          ) : null}

          <Pressy accessibilityRole="link" accessibilityLabel={t('openEventPage')} scale={0.98}
            onPress={() => router.push({ pathname: '/event/[slug]', params: { slug: ev.slug } })} style={styles.eventLink}>
            <Text variant="small" weight="semibold" color={colors.muted}>{t('openEventPage')}</Text>
          </Pressy>
        </Container>
      </ScrollView>
    </View>
  );
}

// ─── Pieces ────────────────────────────────────────────────────────────────

const PHASE_KEY: Record<DayPhase, Key> = {
  ahead: 'ph_ahead', soon: 'ph_soon', today: 'ph_today', doors: 'ph_doors', live: 'ph_live', after: 'ph_after', cancelled: 'ph_cancelled',
};

function PhasePill({ phase, lang, startsAt, tz, now }: { phase: DayPhase; lang: Lang; startsAt: string; tz: string | null; now: number }) {
  const t = (k: Key, v?: Record<string, string | number>) => translate(lang, k, v);
  // The pill NAMES the moment ("Coming up", "This week", "Today"…); the
  // countdown is said once, in the big line under the title (2026-12-05: "IN
  // 6 DAYS" and "Starts in 6 d 13 h" said it twice). Tomorrow stays "Tomorrow".
  const days = Math.round((Date.parse(new Date(Date.parse(startsAt)).toLocaleDateString('en-CA', { timeZone: tz || undefined }))
    - Date.parse(new Date(now).toLocaleDateString('en-CA', { timeZone: tz || undefined }))) / 86_400_000);
  const text = (phase === 'ahead' || phase === 'soon') && days === 1 ? t('inOneDay') : t(PHASE_KEY[phase]);
  const hot = phase === 'doors' || phase === 'live';
  return (
    <View style={[styles.phase, hot && styles.phaseHot, phase === 'cancelled' && styles.phaseOff, lang === 'ar' && { alignSelf: 'flex-end' }]}>
      {hot ? <View style={styles.phaseDot} /> : null}
      <Text variant="caption" weight="bold" color={hot ? colors.white : colors.onHighlight}>{lang === 'ar' ? text : text.toUpperCase()}</Text>
    </View>
  );
}

/** The one big line under the hero: a countdown, the door time, what's on. */
function HeroLine({ phase, input, now, lang, lineup }: {
  phase: DayPhase; input: DayInput; now: number; lang: Lang;
  lineup: { now: { title: string } | null; next: { title: string; startsAt: string | null } | null };
}) {
  const t = (k: Key, v?: Record<string, string | number>) => translate(lang, k, v);
  const tz = input.timezone;
  const start = Date.parse(input.startsAt);
  let big = '';
  let small = '';
  if (phase === 'ahead' || phase === 'soon') {
    big = t('startsIn', { d: span(start - now, lang) });
    small = input.doorsOpenAt ? t('doorsAt', { time: clock(input.doorsOpenAt, tz, lang) }) : '';
  } else if (phase === 'today') {
    big = clock(start, tz, lang) && !isMidnight(input) ? t('startsAt', { time: clock(start, tz, lang) }) : t('ph_today');
    small = input.doorsOpenAt ? t('doorsAt', { time: clock(input.doorsOpenAt, tz, lang) }) : '';
  } else if (phase === 'doors') {
    big = isMidnight(input) ? t('ph_doors') : t('startsIn', { d: span(start - now, lang) });
    small = isMidnight(input) ? '' : t('startsAt', { time: clock(start, tz, lang) });
  } else if (phase === 'live') {
    big = lineup.now ? `${t('nowOn')}: ${lineup.now.title}` : t('ph_live');
    small = lineup.next?.startsAt ? `${t('upNext')}: ${lineup.next.title} · ${clock(lineup.next.startsAt, tz, lang)}`
      : input.endsAt ? t('endsAround', { time: clock(input.endsAt, tz, lang) }) : '';
  }
  if (!big) return <View style={{ height: space.lg }} />;
  const rtl = lang === 'ar';
  return (
    <View style={styles.heroLine}>
      <Text style={[styles.heroBig, rtl && { textAlign: 'right' }]} rtl={rtl}>{big}</Text>
      {small ? <Text variant="small" color="rgba(255,255,255,0.75)" rtl={rtl}>{small}</Text> : null}
    </View>
  );
}

function isMidnight(input: DayInput): boolean {
  try {
    return new Date(input.startsAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: input.timezone || undefined }) === '00:00';
  } catch {
    return false;
  }
}

function stepIcon(step: Step): IconName {
  switch (step.kind) {
    case 'leave': case 'leaveNow': return 'map';
    case 'arrive': return 'clock';
    case 'doors': return 'qr';
    case 'lastEntry': return 'alert';
    case 'live': return 'sparkle';
    case 'after': return 'heart';
    case 'cancelled': return 'alert';
    default: return 'check';
  }
}

function stepText(step: Step, lang: Lang, tz: string | null, gate: string | null, reEntry: boolean | undefined, organizer: string): string {
  const t = (k: Key, v?: Record<string, string | number>) => translate(lang, k, v);
  const c = (ms: number) => clock(ms, tz, lang);
  switch (step.kind) {
    case 'leave': return t('step_leave', { time: c(step.at), arrive: c(step.arrive) });
    case 'leaveNow': return t('step_leaveNow', { arrive: c(step.arrive) });
    case 'arrive': return t('step_arrive', { arrive: c(step.arrive) });
    case 'doors': return t('step_doors', { gate: gate ? t('step_gate', { gate }) : '' });
    case 'lastEntry': return t('step_lastEntry', { time: c(step.at) });
    case 'live': return reEntry === false ? t('step_live_noreentry') : t('step_live', { reentry: '' });
    case 'after': return t('step_after', { organizer: organizer || (lang === 'ar' ? 'المنظِّم' : 'the organizer') });
    case 'cancelled': return t('step_cancelled');
    default: return t('step_ready');
  }
}

/** "Table 4 · Seat 12" / "Section A · Row 5 · Seat 12" / "General admission". */
function placeText(tk: Ticket, lang: Lang): string {
  const t = (k: Key, v?: Record<string, string | number>) => translate(lang, k, v);
  const parts: string[] = [];
  if (tk.table) parts.push(t('table', { t: tk.table }));
  if (tk.seat) {
    const { section, row, number } = tk.seat;
    if (section && row && number !== null && number !== undefined) parts.push(t('seatLine', { section, row, seat: number }));
    else if (number !== null && number !== undefined) parts.push(t('seat', { s: number }));
  }
  return parts.length ? parts.join(' · ') : t('generalAdmission');
}

function Block({ title, action, rtl, children }: { title: string; action?: string; rtl: boolean; children: ReactNode }) {
  return (
    <Animated.View entering={FadeInDown.duration(300)} style={styles.block}>
      <View style={[styles.blockHead, { flexDirection: rtl ? 'row-reverse' : 'row' }]}>
        <View style={[styles.blockTitle, { flexDirection: rtl ? 'row-reverse' : 'row' }]}>
          <View style={styles.bar} />
          <Text variant="section" rtl={rtl} style={{ flexShrink: 1 }}>{title}</Text>
        </View>
        {action ? <Text variant="small" color={colors.subtle} rtl={rtl}>{action}</Text> : null}
      </View>
      {children}
    </Animated.View>
  );
}

function Fact({ icon, text, warn, rtl }: { icon: IconName; text: string; warn?: boolean; rtl: boolean }) {
  return (
    <View style={[styles.fact, { flexDirection: rtl ? 'row-reverse' : 'row' }]}>
      <View style={[styles.factIcon, warn && styles.factWarn]}>
        <Icon name={icon} size={17} color={warn ? colors.warning : colors.success} strokeWidth={2.1} />
      </View>
      <Text variant="small" rtl={rtl} style={{ flex: 1 }}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bgSunken },
  hero: { paddingBottom: space.xxl + space.xl, overflow: 'hidden' },
  heroTop: { alignItems: 'center', justifyContent: 'space-between' },
  langPill: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 14, borderRadius: radius.pill, backgroundColor: 'rgba(255,255,255,0.14)' },
  // A bigger flyer beside the words, both centred on one line (2026-12-05).
  heroBody: { gap: space.lg, marginTop: space.xl, alignItems: 'center' },
  poster: { width: 112, height: 140, borderRadius: 16, borderWidth: 2, borderColor: 'rgba(255,255,255,0.18)' },
  heroWords: { flex: 1, minWidth: 0, gap: 6 },
  heroTitle: { fontFamily: fonts.display, fontSize: 21, lineHeight: 27, letterSpacing: -0.3, color: colors.white },
  heroLine: { marginTop: space.xl, gap: 4, paddingTop: space.lg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255,255,255,0.22)' },
  heroBig: { fontFamily: fonts.display, fontSize: 26, lineHeight: 32, letterSpacing: -0.4, color: colors.highlight },
  phase: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill, backgroundColor: colors.highlight },
  phaseHot: { backgroundColor: colors.accent },
  phaseOff: { backgroundColor: colors.borderStrong },
  phaseDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.highlight },
  lift: { marginTop: -space.xxl },
  stepCard: { gap: space.sm, padding: space.lg, borderRadius: 24, backgroundColor: colors.white, shadowColor: '#111018', shadowOpacity: 0.12, shadowRadius: 20, shadowOffset: { width: 0, height: 8 }, elevation: 6 },
  stepHead: { alignItems: 'center', gap: space.sm },
  stepIcon: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.highlight, alignItems: 'center', justifyContent: 'center' },
  stepActions: { gap: space.sm, marginTop: space.sm, alignItems: 'stretch' },
  stepBtn: { minHeight: 52, paddingHorizontal: space.md },
  block: { marginTop: space.xl },
  blockHead: { alignItems: 'center', justifyContent: 'space-between', gap: space.md, marginBottom: space.md },
  blockTitle: { alignItems: 'center', gap: 10, flexShrink: 1 },
  bar: { width: 4, height: 22, borderRadius: 2, backgroundColor: colors.highlight },
  card: { padding: space.lg, borderRadius: 20, backgroundColor: colors.white },
  stamp: { alignItems: 'center', gap: space.xs, marginTop: space.sm },
  hair: { borderTopWidth: 1, borderTopColor: colors.border },
  ticketRow: { alignItems: 'center', gap: space.md, paddingVertical: space.sm + 2 },
  ticketIcon: { width: 38, height: 38, borderRadius: 12, backgroundColor: colors.coral50, alignItems: 'center', justifyContent: 'center' },
  ticketIn: { backgroundColor: colors.successSoft },
  gate: { alignItems: 'center', gap: space.sm, marginTop: space.sm, padding: space.md, borderRadius: 14, backgroundColor: colors.sun100 },
  planRow: { gap: space.md },
  planTime: { width: 78, textAlign: 'center', fontVariant: ['tabular-nums'] },
  planRail: { width: 14, alignItems: 'center' },
  planDot: { width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: colors.accent, backgroundColor: colors.white, marginTop: 4 },
  planDotNow: { backgroundColor: colors.accent, borderColor: colors.coral200, width: 14, height: 14, borderRadius: 7, borderWidth: 3 },
  planDotPast: { borderColor: colors.borderStrong, backgroundColor: colors.borderStrong },
  planLine: { flex: 1, width: 2, backgroundColor: colors.border, marginTop: 2 },
  place: { gap: space.md, alignItems: 'flex-start' },
  placeIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: colors.coral50, alignItems: 'center', justifyContent: 'center' },
  directionsNote: { marginTop: space.md, padding: space.md, borderRadius: 14, backgroundColor: colors.bgSunken },
  facts: { gap: space.md },
  fact: { alignItems: 'center', gap: space.md },
  factIcon: { width: 34, height: 34, borderRadius: 10, backgroundColor: colors.successSoft, alignItems: 'center', justifyContent: 'center' },
  factWarn: { backgroundColor: colors.warningSoft },
  tip: { gap: space.md, padding: space.md, borderRadius: 18, backgroundColor: colors.white, alignItems: 'flex-start' },
  tipNum: { width: 26, height: 26, borderRadius: 13, backgroundColor: colors.highlight, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  orgRow: { alignItems: 'center', gap: space.sm, minHeight: 48, marginTop: space.md, paddingHorizontal: space.md, borderRadius: 14, backgroundColor: colors.white },
  eventLink: { alignSelf: 'center', minHeight: 44, justifyContent: 'center', marginTop: space.xl, paddingHorizontal: space.lg },
});


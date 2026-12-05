import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useMemo, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { ApiError, messageFor } from '@/api/client';
import {
  categories as fetchCategories, createHost, createListing, finishHost, listing as fetchListing, listingStart,
  submitListing, updateListing,
} from '@/api/endpoints';
import type { Listing, ListingInput, ListingStart } from '@/api/types';
import { useSession, useToken } from '@/auth/session';
import { photoPickerAvailable, pickPhoto, uploadCover, type PickedPhoto } from '@/lib/coverPicker';
import { showDialog } from '@/lib/dialog';
import {
  addMinutes, CONTENT_QUESTIONS, contentState, DEFAULT_LIMITS, defaultTimes, detailsProblems, deviceZone, hasProblems,
  joinLocal, minutesBetween, nowIn, splitLocal, dayLabel, timeLabel, whenLabel, whenProblems, whereProblems, zoneCity,
  type ContentAnswers, type Draft, type Problems,
} from '@/lib/listing';
import { Empty, Header, Loading } from '@/ui/bits';
import { BottomBar } from '@/ui/BottomBar';
import { Button } from '@/ui/Button';
import { CalendarSheet, TimeSheet } from '@/ui/DateTimeSheets';
import { Field } from '@/ui/Field';
import { HostProfileStep, type HostForm } from '@/ui/host/HostProfileStep';
import { VenueStep } from '@/ui/host/VenueStep';
import { Icon, type IconName } from '@/ui/Icon';
import { categoryLook } from '@/ui/categoryLook';
import { fieldBox } from '@/ui/inputLook';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, { FadeInDown, ZoomIn } from 'react-native-reanimated';
import { Container } from '@/ui/layout';
import { haptic } from '@/ui/motion';
import { Text } from '@/ui/Text';
import { colors, fonts, gradients, radius, space } from '@/ui/theme';

/**
 * POST AN EVENT (2026-12-05) — a display-only listing, made in the app.
 *
 *   kind     "Just showing it" carries on; "Selling tickets" opens the website.
 *   host     the first time only: host name, full name, about, country, the
 *            organizer agreement (POST /organizer, as the website's setup).
 *   details  name, kind of event, what it is.
 *   where    venue search or typed address; the city is required. The venue's
 *            time zone is taken from the search.
 *   when     start and end on the venue's clock.
 *   photo    optional, 4:5 like every poster in the app. The listing is saved
 *            as a draft before this step, because the photo is uploaded to it.
 *   check    a preview, the content question (the website's four answers)
 *            and the organizer terms, then "Send for review".
 *   done     every app listing waits for our team; an email says when it is live.
 *
 * `?id=` edits a listing that is not live yet; the same steps without kind/host.
 */
type Step = 'kind' | 'host' | 'details' | 'where' | 'when' | 'photo' | 'check' | 'done';

/** What the header says for each step (2026-12-05 redesign). */
const STEP_NAME: Record<Step, string> = {
  kind: 'Start', host: 'Host', details: 'Details', where: 'Place', when: 'Date & time', photo: 'Poster', check: 'Review', done: 'Sent',
};

const EMPTY_HOST: HostForm = { displayName: '', legalName: '', description: '', country: '', agreed: false };

function blankDraft(): Draft {
  return {
    title: '', category: null, description: '', ...defaultTimes(), timezone: deviceZone(),
    city: '', venueName: '', venueAddress: '', venuePlaceId: null, venueLat: null, venueLng: null,
  };
}

function fromListing(l: Listing): Draft {
  return {
    title: l.title, category: l.category, description: l.description,
    startLocal: l.startLocal ?? defaultTimes().startLocal, endLocal: l.endLocal ?? defaultTimes().endLocal,
    timezone: l.timezone, city: l.city ?? '', venueName: l.venueName ?? '', venueAddress: l.venueAddress ?? '',
    venuePlaceId: l.venuePlaceId, venueLat: l.venueLat, venueLng: l.venueLng,
  };
}

function input(d: Draft): ListingInput {
  const t = (s: string) => (s.trim() ? s.trim() : null);
  return {
    title: d.title.trim(), description: d.description.trim(), category: d.category ?? 'other', timezone: d.timezone,
    startLocal: d.startLocal, endLocal: d.endLocal, city: d.city.trim(),
    venueName: t(d.venueName), venueAddress: t(d.venueAddress), venuePlaceId: d.venuePlaceId,
    venueLat: d.venueLat, venueLng: d.venueLng,
  };
}

export default function PostEvent() {
  const token = useToken();
  const params = useLocalSearchParams<{ id?: string }>();
  const editingId = typeof params.id === 'string' ? params.id : null;

  const start = useQuery({ queryKey: ['listing-start'], queryFn: () => listingStart(token!), enabled: Boolean(token) });
  const existing = useQuery({
    queryKey: ['listing', editingId], queryFn: () => fetchListing(token!, editingId!), enabled: Boolean(token && editingId),
  });

  // ─── Gates ─────────────────────────────────────────────────────────────────
  if (!token) {
    return (
      <View style={styles.root}>
        <Header title="Post an event" backIcon="close" />
        <Empty icon="calendarPlus" title="Sign in to post an event" action="Sign In" onAction={() => router.push('/sign-in')} />
      </View>
    );
  }
  if (start.isLoading || (editingId && existing.isLoading)) {
    return <View style={styles.root}><Header title="Post an event" backIcon="close" /><Loading /></View>;
  }
  if (start.isError || existing.isError || !start.data) {
    return (
      <View style={styles.root}>
        <Header title="Post an event" backIcon="close" />
        <Empty icon="alert" title="Couldn’t open this" body={messageFor(start.error ?? existing.error)} action="Try again"
          onAction={() => { void start.refetch(); if (editingId) void existing.refetch(); }} />
      </View>
    );
  }
  if (editingId && existing.data && !existing.data.canEdit) {
    return (
      <View style={styles.root}>
        <Header title="Edit event" backIcon="close" />
        <Empty icon="info" title="This event is live" body="Changes to a live event are made on eventsli.com, where our team reviews them."
          action="Open eventsli.com" onAction={() => { void WebBrowser.openBrowserAsync(start.data!.links.sellTickets.replace(/\/events\/new$/, '')); }} />
      </View>
    );
  }
  return <Flow token={token} start={start.data} existing={existing.data ?? null} editingId={editingId} />;
}

/** The steps themselves, mounted once what they start from has loaded. */
function Flow({ token, start: startData, existing, editingId }: {
  token: string; start: ListingStart; existing: Listing | null; editingId: string | null;
}) {
  const cityChoice = useSession((s) => s.city);
  const qc = useQueryClient();
  const cats = useQuery({ queryKey: ['categories'], queryFn: fetchCategories, staleTime: 3_600_000 });
  // `start` as the rest of the screen reads it: `start.data`.
  const start = { data: startData };

  const [step, setStep] = useState<Step>(editingId ? 'details' : 'kind');
  // An edit starts from what was saved.
  const [draft, setDraft] = useState<Draft>(() => (existing ? fromListing(existing) : blankDraft()));
  // The host form starts from the account's name and the city being browsed.
  const [host, setHost] = useState<HostForm>(() => ({
    ...EMPTY_HOST,
    legalName: startData.suggestedName,
    country: cityChoice?.country && startData.hostCountries.includes(cityChoice.country) ? cityChoice.country : '',
  }));
  const [hostErrors, setHostErrors] = useState<Partial<Record<keyof HostForm, string>>>({});
  const [problems, setProblems] = useState<Problems>({});
  const [id, setId] = useState<string | null>(editingId);
  const [saved, setSaved] = useState<Listing | null>(existing);
  const [photo, setPhoto] = useState<PickedPhoto | null>(null);
  const [answers, setAnswers] = useState<ContentAnswers>({});
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Listing | null>(null);

  const needsHost = Boolean(start.data && (!start.data.host || !start.data.host.setupComplete));
  const steps: Step[] = useMemo(() => (editingId
    ? ['details', 'where', 'when', 'photo', 'check']
    : ['kind', ...(needsHost ? ['host' as Step] : []), 'details', 'where', 'when', 'photo', 'check']), [editingId, needsHost]);
  const counted: Step[] = steps.filter((s) => s !== 'kind');
  const position = counted.indexOf(step);
  const limits = start.data?.limits ?? DEFAULT_LIMITS;

  const patch = (p: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...p }));
    setProblems((old) => {
      const next = { ...old };
      for (const k of Object.keys(p)) delete next[k as keyof Draft];
      return next;
    });
  };

  const go = (to: Step) => {
    setError(null);
    setStep(to);   // the ScrollView is keyed by step, so each step opens at its top
  };
  const back = () => {
    const i = steps.indexOf(step);
    if (i <= 0 || step === 'done') { router.back(); return; }
    go(steps[i - 1]);
  };
  const nextOf = (s: Step) => steps[steps.indexOf(s) + 1];

  const failed = (err: unknown) => {
    haptic.error();
    if (err instanceof ApiError && err.code === 'CONTENT_NOT_ALLOWED') {
      showDialog({ title: 'This event can’t be posted', body: err.message, icon: 'ban' });
      return;
    }
    setError(messageFor(err));
  };

  // ─── Each step's Continue ──────────────────────────────────────────────────
  const saveHost = async () => {
    const e: typeof hostErrors = {};
    if (host.displayName.trim().length < 2) e.displayName = 'Enter the name people will see.';
    if (host.legalName.trim().length < 2) e.legalName = 'Enter your full name.';
    if (host.description.trim().length < 20) e.description = `A sentence or two about the host (${20 - host.description.trim().length} more characters).`;
    if (!start.data?.host && !host.country) e.country = 'Choose your country.';
    if (!host.agreed) e.agreed = 'Agree to the organizer agreement to continue.';
    setHostErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      const fields = { displayName: host.displayName.trim(), legalName: host.legalName.trim(), description: host.description.trim() };
      if (start.data?.host) await finishHost(token!, fields);
      else await createHost(token!, { ...fields, country: host.country });
      await qc.invalidateQueries({ queryKey: ['listing-start'] });
      go('details');
    } catch (err) {
      failed(err);
    } finally {
      setBusy(false);
    }
  };

  const check = (p: Problems, then: () => void | Promise<void>) => {
    setProblems(p);
    if (hasProblems(p)) { haptic.error(); return; }
    void then();
  };

  /** Saved as a draft on leaving "when": the photo is uploaded to it. */
  const saveDraft = async () => {
    setBusy(true);
    try {
      const body = input(draft);
      const row = id ? await updateListing(token!, id, body) : await createListing(token!, body);
      setId(row.id);
      setSaved(row);
      void qc.invalidateQueries({ queryKey: ['my-listings'] });
      go('photo');
    } catch (err) {
      if (err instanceof ApiError && err.meta?.field === 'startLocal') { setProblems({ startLocal: err.message }); return; }
      if (err instanceof ApiError && err.meta?.field === 'endLocal') { setProblems({ endLocal: err.message }); return; }
      failed(err);
    } finally {
      setBusy(false);
    }
  };

  const choosePhoto = async () => {
    if (!id) return;
    setError(null);
    try {
      const picked = await pickPhoto();
      if (!picked) return;
      setBusy(true);
      await uploadCover(token!, id, picked);
      setPhoto(picked);
      haptic.success();
    } catch (err) {
      setError(err instanceof Error && !(err instanceof ApiError) ? err.message : messageFor(err));
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    if (!id) return;
    setBusy(true);
    try {
      const row = await submitListing(token!, id, {
        alcohol: answers.alcohol === true, gambling: answers.gambling === true, adult: answers.adult === true, drugs: answers.drugs === true,
      });
      haptic.success();
      setResult(row);
      void qc.invalidateQueries({ queryKey: ['my-listings'] });
      void qc.invalidateQueries({ queryKey: ['listing-start'] });
      go('done');
    } catch (err) {
      failed(err);
    } finally {
      setBusy(false);
    }
  };

  // Over a limit before anything was made: say so instead of a form that cannot be saved.
  if (!editingId && !start.data.canCreate.ok && step !== 'done' && !id) {
    return (
      <View style={styles.root}>
        <Header title="Post an event" backIcon="close" />
        <Empty icon="clock" title="Not right now" body={start.data.canCreate.message} action="See your events" onAction={() => router.replace('/host')} />
      </View>
    );
  }

  const links = start.data.links;
  const content = contentState(answers);

  // ─── Each step's body ──────────────────────────────────────────────────────
  let body: ReactNode = null;
  let primary: { label: string; onPress: () => void; disabled?: boolean } | null = null;

  if (step === 'kind') {
    body = (
      <View style={{ gap: space.lg }}>
        <StepTitle icon="sparkle" title="What are you posting?" body="Share an event here in a few minutes. Ticket sales are set up on the website." />
        <Choice icon="calendarPlus" title="An event to share" tag="Free · in the app" featured
          body="A free event, a meetup or anything people should know about. Shown for information, no tickets."
          onPress={() => go(nextOf('kind'))} />
        <Choice icon="ticket" title="An event with tickets" tag="On eventsli.com"
          body="Sell tickets, seats or tables and get paid. You set it up on the website, where all the tools are."
          onPress={() => { void WebBrowser.openBrowserAsync(links.sellTickets); }} external />
      </View>
    );
  }

  if (step === 'host') {
    body = (
      <HostProfileStep form={host} onChange={(p) => { setHost((h) => ({ ...h, ...p })); setHostErrors({}); }}
        countries={start.data.hostCountries} askCountry={!start.data.host} errors={hostErrors} termsUrl={links.organizerTerms} />
    );
    primary = { label: 'Continue', onPress: () => { void saveHost(); } };
  }

  if (step === 'details') {
    body = (
      <View style={{ gap: space.lg }}>
        <StepTitle icon="pencil" title="About the event" body="What people see first. Keep it clear and inviting." />
        <Field label="Event name" placeholder="e.g. Saturday book swap" value={draft.title} onChangeText={(v) => patch({ title: v })}
          error={problems.title} maxLength={limits.title.max} autoCapitalize="sentences" />
        <View style={{ gap: space.sm }}>
          <Text variant="small" weight="semibold">Kind of event</Text>
          <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Kind of event">
            {(cats.data ?? []).map((c, i) => (
              <CategoryPill key={c.slug} slug={c.slug} label={c.label} index={i} on={draft.category === c.slug} onPress={() => patch({ category: c.slug })} />
            ))}
          </View>
          {problems.category ? <Text variant="caption" color={colors.danger}>{problems.category}</Text> : null}
        </View>
        <Field label="What is it?" placeholder="What happens, who it is for, anything to bring or know."
          value={draft.description} onChangeText={(v) => patch({ description: v })} error={problems.description}
          multiline maxLength={limits.description.max} style={{ minHeight: 150 }} textAlignVertical="top"
          hint={`${draft.description.trim().length} / ${limits.description.max} characters`} />
      </View>
    );
    primary = { label: 'Continue', onPress: () => check(detailsProblems(draft, limits), () => go('where')) };
  }

  if (step === 'where') {
    body = (
      <VenueStep token={token} draft={draft} onChange={patch} problems={problems}
        placesEnabled={start.data.placesEnabled} hostCountry={start.data.host?.country} />
    );
    primary = { label: 'Continue', onPress: () => check(whereProblems(draft), () => go('when')) };
  }

  if (step === 'when') {
    body = <WhenStep draft={draft} onChange={patch} problems={problems} />;
    primary = {
      label: id ? 'Save and continue' : 'Continue',
      onPress: () => check(whenProblems(draft, limits, nowIn(draft.timezone)), saveDraft),
    };
  }

  if (step === 'photo') {
    const shown = photo?.uri ?? saved?.coverUrl ?? null;
    const canPick = photoPickerAvailable();
    body = (
      <View style={{ gap: space.lg }}>
        <StepTitle icon="image" title="Add a poster" body="A poster or a photo of the event. Events with a picture get noticed far more." />
        <Pressable accessibilityRole="button" accessibilityLabel={shown ? 'Change the photo' : 'Choose a photo'}
          onPress={() => { if (canPick) void choosePhoto(); }} disabled={!canPick || busy} style={styles.poster}>
          {shown ? (
            <Image source={{ uri: shown }} style={StyleSheet.absoluteFill} contentFit="cover" />
          ) : (
            <View style={styles.posterEmpty}>
              <View style={styles.posterIcon}><Icon name="plus" size={28} color={colors.accent} strokeWidth={2.4} /></View>
              <Text variant="label" weight="bold" align="center">{canPick ? 'Add your poster' : 'Add a photo on eventsli.com'}</Text>
              {canPick ? <Text variant="caption" color={colors.muted} align="center">Tall (4:5) looks best</Text> : null}
            </View>
          )}
        </Pressable>
        {canPick ? (
          <Button variant="soft" icon="image" label={shown ? 'Choose another photo' : 'Choose a photo'} busy={busy} onPress={() => { void choosePhoto(); }} />
        ) : (
          <Text variant="caption" color={colors.muted}>Adding a photo needs the latest version of the app. You can also add one on eventsli.com.</Text>
        )}
        <Text variant="caption" color={colors.muted}>JPEG, PNG or WebP, up to 5 MB. Don’t use photos you don’t have the rights to.</Text>
      </View>
    );
    primary = { label: shown ? 'Continue' : 'Skip for now', onPress: () => go('check') };
  }

  if (step === 'check') {
    const cover = photo?.uri ?? saved?.coverUrl ?? null;
    const category = cats.data?.find((c) => c.slug === draft.category)?.label;
    body = (
      <View style={{ gap: space.xl }}>
        <StepTitle icon="eye" title="Check and send" body="This is how people will see it. Our team looks at every event before it appears." />

        <View style={styles.preview}>
          <View style={styles.previewPoster}>
            {cover ? <Image source={{ uri: cover }} style={StyleSheet.absoluteFill} contentFit="cover" />
              : <Icon name="image" size={28} color={colors.subtle} />}
            <DateChip local={draft.startLocal} />
          </View>
          <View style={{ flex: 1, gap: 6 }}>
            {category ? <Text variant="overline" color={colors.accent}>{category.toUpperCase()}</Text> : null}
            <Text variant="label" weight="bold" numberOfLines={3}>{draft.title}</Text>
            <View style={styles.previewLine}>
              <Icon name="clock" size={13} color={colors.accent} strokeWidth={2.2} />
              <Text variant="caption" color={colors.muted} style={{ flex: 1 }}>{whenLabel(draft.startLocal, draft.endLocal)}</Text>
            </View>
            <View style={styles.previewLine}>
              <Icon name="pin" size={13} color={colors.accent} strokeWidth={2.2} />
              <Text variant="caption" color={colors.muted} numberOfLines={2} style={{ flex: 1 }}>{[draft.venueName, draft.city].filter(Boolean).join(' · ')}</Text>
            </View>
            <View style={styles.infoTag}><Text variant="caption" weight="semibold" color={colors.text}>Info only · no tickets</Text></View>
          </View>
        </View>

        <View style={{ gap: space.md }}>
          <Text variant="label" weight="bold">Is the event built around any of these?</Text>
          <Text variant="small" color={colors.muted}>Eventsli doesn’t carry events built around alcohol, gambling, adult content or drugs. Answer each one.</Text>
          {CONTENT_QUESTIONS.map((q) => (
            <View key={q.key} style={[styles.question, answers[q.key] !== undefined && styles.questionDone]}>
              <Text variant="small" style={{ flex: 1 }}>{q.ask}</Text>
              <View style={styles.yesNo}>
                {([false, true] as const).map((v) => {
                  const on = answers[q.key] === v;
                  return (
                    <Pressable key={String(v)} accessibilityRole="radio" accessibilityState={{ checked: on }}
                      accessibilityLabel={`${q.label}: ${v ? 'yes' : 'no'}`}
                      onPress={() => { haptic.select(); setAnswers((a) => ({ ...a, [q.key]: v })); }}
                      style={[styles.yn, on && (v ? styles.ynYes : styles.ynNo)]}>
                      <Text variant="small" weight="semibold" color={on ? colors.white : colors.text}>{v ? 'Yes' : 'No'}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ))}
          {content === 'not_allowed' ? (
            <View style={styles.stop}>
              <Icon name="ban" size={18} color={colors.dangerStrong} />
              <Text variant="small" color={colors.dangerStrong} style={{ flex: 1 }}>
                Events built around these can’t be posted on Eventsli.{' '}
                <Text variant="small" weight="semibold" color={colors.dangerStrong} onPress={() => { void WebBrowser.openBrowserAsync(links.guidelines); }}>See the guidelines</Text>
              </Text>
            </View>
          ) : null}
        </View>

        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: agreed }} onPress={() => { haptic.select(); setAgreed((v) => !v); }} style={[styles.agree, agreed && styles.agreeOn]}>
          <View style={[styles.box, agreed && styles.boxOn]}>
            {agreed ? <Icon name="tick" size={16} color={colors.onAccent} strokeWidth={2.6} /> : null}
          </View>
          <Text variant="small" style={{ flex: 1 }}>
            The details are true, and I agree to the{' '}
            <Text variant="small" weight="semibold" color={colors.accent} onPress={() => { void WebBrowser.openBrowserAsync(links.organizerTerms); }}>organizer terms</Text>
            {' '}for this event.
          </Text>
        </Pressable>
      </View>
    );
    primary = { label: 'Send for review', onPress: () => { void send(); }, disabled: content !== 'clean' || !agreed };
  }

  if (step === 'done') {
    body = (
      <View style={styles.done}>
        <Animated.View entering={ZoomIn.springify().damping(12)} style={styles.doneBadge}>
          <LinearGradient colors={[...gradients.sunset]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
          <Icon name="check" size={44} color={colors.white} strokeWidth={2.8} />
          <View style={[styles.spark, { left: 6, top: 4 }]}><Icon name="sparkle" size={18} color={colors.highlight} /></View>
        </Animated.View>
        <Animated.View entering={FadeInDown.delay(150).duration(300)} style={{ alignItems: 'center', gap: space.sm }}>
          <Text variant="heading" align="center" accessibilityRole="header">You’re all set!</Text>
          <Text variant="body" color={colors.muted} align="center">
            {result?.heldForContentCheck
              ? 'Our team will take a closer look before it appears. We’ll email you when it’s decided.'
              : `“${draft.title.trim()}” is with our team. We check every event before it appears, usually within a day.`}
          </Text>
        </Animated.View>
        <Animated.View entering={FadeInDown.delay(260).duration(300)} style={styles.next}>
          <NextRow icon="check" done title="Sent" body="Your event is in the queue." />
          <NextRow icon="clock" title="In review" body="Usually within a day." />
          <NextRow icon="mail" title="Live on Eventsli" body="We’ll email you the moment it’s up." last />
        </Animated.View>
        <Button label="See your events" iconRight="arrow" onPress={() => router.replace('/host')} style={{ alignSelf: 'stretch', marginTop: space.lg }} />
        <Button label="Done" variant="ghost" onPress={() => router.back()} />
      </View>
    );
  }

  const title = editingId ? 'Edit event' : 'Post an event';
  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Header title={title} backIcon="close" />
      {position >= 0 ? (
        <Container>
          <View accessible accessibilityLabel={`Step ${position + 1} of ${counted.length}: ${STEP_NAME[step]}`} style={styles.stepper}>
            <View style={styles.stepperHead}>
              <Text variant="caption" weight="bold" color={colors.accent}>STEP {position + 1} OF {counted.length}</Text>
              <Text variant="caption" weight="semibold" color={colors.muted}>{STEP_NAME[step]}</Text>
            </View>
            <View style={styles.progress}>
              {counted.map((s, i) => <View key={s} style={[styles.bar, i < position && styles.barDone, i === position && styles.barOn]} />)}
            </View>
          </View>
        </Container>
      ) : null}
      <ScrollView key={step} contentContainerStyle={{ paddingTop: space.lg, paddingBottom: space.xxl * 2 }}
        keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <Container>
          {editingId && existing?.stage === 'waiting' && step !== 'done' ? (
            <View style={styles.note}>
              <Icon name="info" size={18} color={colors.muted} />
              <Text variant="caption" color={colors.muted} style={{ flex: 1 }}>Saving a change takes it out of the review queue until you send it again.</Text>
            </View>
          ) : null}
          {editingId && existing?.rejectionReason && step !== 'done' ? (
            <View style={[styles.note, { backgroundColor: colors.dangerSoft }]}>
              <Icon name="alert" size={18} color={colors.dangerStrong} />
              <Text variant="caption" color={colors.dangerStrong} style={{ flex: 1 }}>Reviewer: {existing.rejectionReason}</Text>
            </View>
          ) : null}
          {body}
          {error ? (
            <Text variant="small" color={colors.danger} style={{ marginTop: space.lg }} accessibilityLiveRegion="polite">{error}</Text>
          ) : null}
        </Container>
      </ScrollView>
      {primary ? (
        <BottomBar>
          <View style={styles.barRow}>
            {steps.indexOf(step) > 0 ? <Button variant="soft" icon="chevronLeft" label="Back" onPress={back} disabled={busy} style={styles.backBtn} oneLine /> : null}
            <Button label={primary.label} onPress={primary.onPress} busy={busy} disabled={primary.disabled} style={{ flex: 1 }}
              iconRight={step === 'check' ? 'send' : 'arrow'} oneLine />
          </View>
        </BottomBar>
      ) : null}
    </KeyboardAvoidingView>
  );
}

/** A step's heading: an icon in a soft coral square, the question, one line under it. */
function StepTitle({ icon, title, body }: { icon: IconName; title: string; body: string }) {
  return (
    <View style={styles.stepTitle}>
      <View style={styles.stepIcon}><Icon name={icon} size={22} color={colors.accent} strokeWidth={2.2} /></View>
      <View style={{ gap: space.xs }}>
        <Text variant="heading" accessibilityRole="header">{title}</Text>
        <Text variant="body" color={colors.muted}>{body}</Text>
      </View>
    </View>
  );
}

function Choice({ icon, title, tag, body, onPress, external = false, featured = false }: {
  icon: 'calendarPlus' | 'ticket'; title: string; tag: string; body: string; onPress: () => void; external?: boolean; featured?: boolean;
}) {
  return (
    <Pressable accessibilityRole={external ? 'link' : 'button'} accessibilityLabel={`${title}, ${tag}. ${body}`} onPress={onPress}
      style={({ pressed }) => [styles.choice, featured && styles.choiceFeatured, pressed && { opacity: 0.8 }]}>
      <View style={[styles.choiceIcon, featured && { backgroundColor: colors.accent }]}>
        <Icon name={icon} size={24} color={featured ? colors.white : colors.accent} />
      </View>
      <View style={{ flex: 1, gap: 6 }}>
        <View style={[styles.choiceTag, featured && { backgroundColor: colors.highlight }]}>
          <Text variant="caption" weight="bold" color={featured ? colors.onHighlight : colors.muted}>{tag}</Text>
        </View>
        <Text variant="label" weight="bold">{title}</Text>
        <Text variant="small" color={colors.muted}>{body}</Text>
      </View>
      <Icon name={external ? 'external' : 'chevronRight'} size={20} color={featured ? colors.accent : colors.subtle} strokeWidth={2.2} />
    </Pressable>
  );
}

/** A kind of event: its icon and name in a pill; chosen = coral with a tick. */
function CategoryPill({ slug, label, index, on, onPress }: { slug: string; label: string; index: number; on: boolean; onPress: () => void }) {
  const look = categoryLook(slug, index);
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ checked: on, selected: on }} accessibilityLabel={label}
      onPress={() => { haptic.select(); onPress(); }}
      style={({ pressed }) => [styles.catPill, on ? styles.catPillOn : null, pressed && !on && { backgroundColor: colors.bgSunken }]}>
      <View style={[styles.catIcon, { backgroundColor: on ? 'rgba(255,255,255,0.22)' : look.bg }]}>
        <Icon name={on ? 'tick' : look.icon} size={14} color={on ? colors.white : look.ink} strokeWidth={2.4} />
      </View>
      <Text variant="small" weight="semibold" color={on ? colors.white : colors.text}>{label}</Text>
    </Pressable>
  );
}

/** "12 / DEC" on the preview's poster, as the event cards show it. */
function DateChip({ local }: { local: string }) {
  const { date } = splitLocal(local);
  const [y, m, d] = date.split('-').map(Number);
  if (!y || !m || !d) return null;
  const month = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }).toUpperCase();
  return (
    <View style={styles.dateChip}>
      <Text style={styles.dateDay}>{String(d).padStart(2, '0')}</Text>
      <Text style={styles.dateMonth}>{month}</Text>
    </View>
  );
}

/** What happens next, on the "sent" screen. */
function NextRow({ icon, title, body, done = false, last = false }: { icon: IconName; title: string; body: string; done?: boolean; last?: boolean }) {
  return (
    <View style={styles.nextRow}>
      <View style={{ alignItems: 'center', width: 32 }}>
        <View style={[styles.nextIcon, done && styles.nextDone]}>
          <Icon name={icon} size={15} color={done ? colors.white : colors.accent} strokeWidth={2.4} />
        </View>
        {!last ? <View style={styles.nextLine} /> : null}
      </View>
      <View style={{ flex: 1, gap: 1, paddingBottom: last ? 0 : space.md }}>
        <Text variant="label" weight="bold">{title}</Text>
        <Text variant="small" color={colors.muted}>{body}</Text>
      </View>
    </View>
  );
}

/** Start and end, each a date and a time on the venue's clock. Moving the start keeps the length. */
function WhenStep({ draft, onChange, problems }: { draft: Draft; onChange: (p: Partial<Draft>) => void; problems: Problems }) {
  const [open, setOpen] = useState<null | 'startDate' | 'startTime' | 'endDate' | 'endTime'>(null);
  const s = splitLocal(draft.startLocal);
  const e = splitLocal(draft.endLocal);
  const today = splitLocal(nowIn(draft.timezone)).date;
  const length = minutesBetween(draft.startLocal, draft.endLocal);

  const moveStart = (next: string) => {
    const keep = length > 0 ? length : 180;
    onChange({ startLocal: next, endLocal: addMinutes(next, keep) });
  };

  return (
    <View style={{ gap: space.xl }}>
      <StepTitle icon="calendar" title="When is it?" body={`${zoneCity(draft.timezone)} time, where the event is.`} />
      <View style={{ gap: space.sm }}>
        <Text variant="small" weight="semibold">Starts</Text>
        <View style={styles.pickRow}>
          <PickBox icon="calendar" label={dayLabel(s.date)} onPress={() => setOpen('startDate')} wide />
          <PickBox icon="clock" label={timeLabel(s.time)} onPress={() => setOpen('startTime')} />
        </View>
        {problems.startLocal ? <Text variant="caption" color={colors.danger}>{problems.startLocal}</Text> : null}
      </View>
      <View style={{ gap: space.sm }}>
        <Text variant="small" weight="semibold">Ends</Text>
        <View style={styles.pickRow}>
          <PickBox icon="calendar" label={dayLabel(e.date)} onPress={() => setOpen('endDate')} wide />
          <PickBox icon="clock" label={timeLabel(e.time)} onPress={() => setOpen('endTime')} />
        </View>
        {problems.endLocal ? <Text variant="caption" color={colors.danger}>{problems.endLocal}</Text> : null}
      </View>
      {length > 0 && !problems.startLocal && !problems.endLocal ? (
        <View style={styles.span}>
          <Icon name="clock" size={18} color={colors.accent} strokeWidth={2.2} />
          <Text variant="small" style={{ flex: 1 }}>
            <Text variant="small" weight="bold">{lengthWords(length)}</Text>
            {' · '}{whenLabel(draft.startLocal, draft.endLocal)}
          </Text>
        </View>
      ) : null}

      <CalendarSheet visible={open === 'startDate'} value={s.date} min={today} title="Start date"
        onPick={(d) => moveStart(joinLocal(d, s.time))} onClose={() => setOpen(null)} />
      <TimeSheet visible={open === 'startTime'} value={s.time} title="Start time"
        onPick={(t) => moveStart(joinLocal(s.date, t))} onClose={() => setOpen(null)} />
      <CalendarSheet visible={open === 'endDate'} value={e.date} min={s.date || today} title="End date"
        onPick={(d) => onChange({ endLocal: joinLocal(d, e.time) })} onClose={() => setOpen(null)} />
      <TimeSheet visible={open === 'endTime'} value={e.time} title="End time"
        onPick={(t) => onChange({ endLocal: joinLocal(e.date, t) })} onClose={() => setOpen(null)} />
    </View>
  );
}

/** "3 hours", "1 h 30 min", "2 days". */
function lengthWords(min: number): string {
  if (min >= 24 * 60) { const d = Math.round(min / (24 * 60)); return `${d} ${d === 1 ? 'day' : 'days'}`; }
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (!h) return `${m} min`;
  if (!m) return `${h} ${h === 1 ? 'hour' : 'hours'}`;
  return `${h} h ${m} min`;
}

/** A date or a time that opens its picker: the field look, the icon, what is chosen. */
function PickBox({ icon, label, onPress, wide = false }: { icon: 'calendar' | 'clock'; label: string; onPress: () => void; wide?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
      style={({ pressed }) => [styles.pick, wide && { flex: 1.4 }, pressed && { borderColor: colors.accent }]}>
      <Icon name={icon} size={19} color={colors.accent} strokeWidth={2.2} />
      <Text variant="body" weight="semibold" numberOfLines={1} style={{ flexShrink: 1 }}>{label}</Text>
      <View style={{ marginLeft: 'auto' }}><Icon name="chevronDown" size={16} color={colors.subtle} /></View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  stepper: { gap: 8, paddingTop: space.sm },
  stepperHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  progress: { flexDirection: 'row', gap: 6 },
  bar: { flex: 1, height: 6, borderRadius: 3, backgroundColor: colors.border },
  barDone: { backgroundColor: colors.coral300 },
  barOn: { backgroundColor: colors.accent },
  barRow: { flexDirection: 'row', gap: space.md, alignItems: 'center' },
  backBtn: { paddingHorizontal: space.lg },
  stepTitle: { gap: space.md },
  stepIcon: { width: 48, height: 48, borderRadius: 16, backgroundColor: colors.coral50, alignItems: 'center', justifyContent: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  catPill: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingLeft: 6, paddingRight: 14, borderRadius: 999, borderWidth: 1.5, borderColor: colors.border, backgroundColor: colors.white },
  catPillOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  catIcon: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  choice: {
    flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg,
    borderRadius: 20, borderWidth: 1.5, borderColor: colors.border, backgroundColor: colors.surface,
  },
  choiceFeatured: { borderWidth: 2, borderColor: colors.accent, backgroundColor: colors.coral50 },
  choiceIcon: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.coral50, alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-start' },
  choiceTag: { alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, backgroundColor: colors.bgSunken },
  pickRow: { flexDirection: 'row', gap: space.sm },
  pick: { ...fieldBox, flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: 14 },
  span: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: colors.coral50 },
  poster: {
    width: '72%', alignSelf: 'center', aspectRatio: 4 / 5, borderRadius: 20, overflow: 'hidden',
    backgroundColor: colors.coral50, borderWidth: 2, borderColor: colors.coral300, borderStyle: 'dashed',
  },
  posterEmpty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.xs, padding: space.lg },
  posterIcon: { width: 60, height: 60, borderRadius: 30, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center', marginBottom: space.sm },
  preview: {
    flexDirection: 'row', gap: space.md, padding: space.md, borderRadius: 20,
    borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
    shadowColor: '#111018', shadowOpacity: 0.08, shadowRadius: 14, shadowOffset: { width: 0, height: 4 }, elevation: 2,
  },
  previewPoster: {
    width: 110, aspectRatio: 4 / 5, borderRadius: 14, overflow: 'hidden', backgroundColor: colors.bgSunken,
    alignItems: 'center', justifyContent: 'center',
  },
  previewLine: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  infoTag: { alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, backgroundColor: colors.bgSunken },
  dateChip: { position: 'absolute', top: 6, left: 6, minWidth: 40, paddingVertical: 3, borderRadius: 8, backgroundColor: colors.white, alignItems: 'center' },
  dateDay: { fontFamily: fonts.displayBlack, fontSize: 15, lineHeight: 17, color: colors.text },
  dateMonth: { fontFamily: fonts.bold, fontSize: 11, lineHeight: 13, letterSpacing: 0.4, color: colors.accent },
  questionDone: { borderColor: colors.borderStrong },
  question: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  yesNo: { flexDirection: 'row', gap: 6 },
  yn: {
    minWidth: 56, minHeight: 44, borderRadius: 999, borderWidth: 1, borderColor: colors.borderStrong,
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.md,
  },
  ynNo: { backgroundColor: colors.night, borderColor: colors.night },
  ynYes: { backgroundColor: colors.dangerStrong, borderColor: colors.dangerStrong },
  stop: { flexDirection: 'row', gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: colors.dangerSoft },
  agree: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 56, padding: space.md, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.border },
  agreeOn: { borderColor: colors.accent, backgroundColor: colors.coral50 },
  box: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  done: { alignItems: 'center', gap: space.md, paddingTop: space.xxl },
  doneBadge: { width: 104, height: 104, borderRadius: 52, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', marginBottom: space.sm },
  spark: { position: 'absolute' },
  next: { alignSelf: 'stretch', padding: space.lg, borderRadius: 20, backgroundColor: colors.bgSunken, marginTop: space.sm },
  nextRow: { flexDirection: 'row', gap: space.md },
  nextIcon: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.white, borderWidth: 1.5, borderColor: colors.coral200, alignItems: 'center', justifyContent: 'center' },
  nextDone: { backgroundColor: colors.success, borderColor: colors.success },
  nextLine: { flex: 1, width: 2, marginTop: 2, backgroundColor: colors.coral100 },
  note: { flexDirection: 'row', gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: colors.bgSunken, marginBottom: space.lg },
});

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
import { Chip, Empty, Header, Loading } from '@/ui/bits';
import { BottomBar } from '@/ui/BottomBar';
import { Button } from '@/ui/Button';
import { CalendarSheet, TimeSheet } from '@/ui/DateTimeSheets';
import { Field } from '@/ui/Field';
import { HostProfileStep, type HostForm } from '@/ui/host/HostProfileStep';
import { VenueStep } from '@/ui/host/VenueStep';
import { Icon } from '@/ui/Icon';
import { Container } from '@/ui/layout';
import { haptic } from '@/ui/motion';
import { Text } from '@/ui/Text';
import { colors, radius, space } from '@/ui/theme';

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
        <View style={{ gap: space.xs }}>
          <Text variant="heading" accessibilityRole="header">What are you posting?</Text>
          <Text variant="body" color={colors.muted}>The app is for sharing events. Ticket sales are set up on the website.</Text>
        </View>
        <Choice icon="calendarPlus" title="An event to show" tag="In the app"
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
        <View style={{ gap: space.xs }}>
          <Text variant="heading" accessibilityRole="header">About the event</Text>
          <Text variant="body" color={colors.muted}>What people will see first.</Text>
        </View>
        <Field label="Event name" placeholder="e.g. Saturday book swap" value={draft.title} onChangeText={(v) => patch({ title: v })}
          error={problems.title} maxLength={limits.title.max} autoCapitalize="sentences" />
        <View style={{ gap: space.sm }}>
          <Text variant="small" weight="semibold">Kind of event</Text>
          <View style={styles.chips}>
            {(cats.data ?? []).map((c) => (
              <Chip key={c.slug} label={c.label} active={draft.category === c.slug} onPress={() => patch({ category: c.slug })} />
            ))}
          </View>
          {problems.category ? <Text variant="caption" color={colors.danger}>{problems.category}</Text> : null}
        </View>
        <Field label="What is it?" placeholder="What happens, who it is for, anything to bring or know."
          value={draft.description} onChangeText={(v) => patch({ description: v })} error={problems.description}
          multiline maxLength={limits.description.max} style={{ minHeight: 140 }} textAlignVertical="top" />
        <Text variant="caption" color={colors.muted} align="right" style={{ marginTop: -space.md }}>
          {draft.description.trim().length} / {limits.description.max}
        </Text>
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
        <View style={{ gap: space.xs }}>
          <Text variant="heading" accessibilityRole="header">Add a photo</Text>
          <Text variant="body" color={colors.muted}>A poster or a photo of the event. Events with a picture get noticed far more.</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={shown ? 'Change the photo' : 'Choose a photo'}
          onPress={() => { if (canPick) void choosePhoto(); }} disabled={!canPick || busy} style={styles.poster}>
          {shown ? (
            <Image source={{ uri: shown }} style={StyleSheet.absoluteFill} contentFit="cover" />
          ) : (
            <View style={styles.posterEmpty}>
              <Icon name="image" size={36} color={colors.muted} />
              <Text variant="small" color={colors.muted} align="center">{canPick ? 'Tap to choose from your photos' : 'Add a photo on eventsli.com'}</Text>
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
        <View style={{ gap: space.xs }}>
          <Text variant="heading" accessibilityRole="header">Check and send</Text>
          <Text variant="body" color={colors.muted}>Our team looks at every event before it appears.</Text>
        </View>

        <View style={styles.preview}>
          <View style={styles.previewPoster}>
            {cover ? <Image source={{ uri: cover }} style={StyleSheet.absoluteFill} contentFit="cover" />
              : <Icon name="image" size={24} color={colors.subtle} />}
          </View>
          <View style={{ flex: 1, gap: 4 }}>
            {category ? <Text variant="overline" color={colors.accent}>{category.toUpperCase()}</Text> : null}
            <Text variant="label" weight="semibold" numberOfLines={3}>{draft.title}</Text>
            <Text variant="caption" color={colors.muted}>{whenLabel(draft.startLocal, draft.endLocal)}</Text>
            <Text variant="caption" color={colors.muted} numberOfLines={2}>{[draft.venueName, draft.city].filter(Boolean).join(' · ')}</Text>
            <Text variant="caption" color={colors.muted}>Info only · no tickets</Text>
          </View>
        </View>

        <View style={{ gap: space.md }}>
          <Text variant="label" weight="semibold">Is the event built around any of these?</Text>
          <Text variant="small" color={colors.muted}>Eventsli doesn’t carry events built around alcohol, gambling, adult content or drugs. Answer each one.</Text>
          {CONTENT_QUESTIONS.map((q) => (
            <View key={q.key} style={styles.question}>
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

        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: agreed }} onPress={() => setAgreed((v) => !v)} style={styles.agree}>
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
        <View style={styles.doneIcon}><Icon name="check" size={36} color={colors.success} strokeWidth={2.4} /></View>
        <Text variant="heading" align="center" accessibilityRole="header">Sent for review</Text>
        <Text variant="body" color={colors.muted} align="center">
          {result?.heldForContentCheck
            ? 'Our team will take a closer look before it appears. We’ll email you when it’s decided.'
            : 'We check every event before it appears, usually within a day. We’ll email you when it’s live.'}
        </Text>
        <Button label="See your events" onPress={() => router.replace('/host')} style={{ alignSelf: 'stretch', marginTop: space.lg }} />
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
          <View style={styles.progress} accessibilityLabel={`Step ${position + 1} of ${counted.length}`}>
            {counted.map((s, i) => <View key={s} style={[styles.bar, i <= position && styles.barOn]} />)}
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
            {steps.indexOf(step) > 0 ? <Button variant="soft" label="Back" onPress={back} disabled={busy} /> : null}
            <Button label={primary.label} onPress={primary.onPress} busy={busy} disabled={primary.disabled} style={{ flex: 1 }} />
          </View>
        </BottomBar>
      ) : null}
    </KeyboardAvoidingView>
  );
}

function Choice({ icon, title, tag, body, onPress, external = false }: {
  icon: 'calendarPlus' | 'ticket'; title: string; tag: string; body: string; onPress: () => void; external?: boolean;
}) {
  return (
    <Pressable accessibilityRole={external ? 'link' : 'button'} onPress={onPress}
      style={({ pressed }) => [styles.choice, pressed && { opacity: 0.7 }]}>
      <View style={styles.choiceIcon}><Icon name={icon} size={24} color={colors.accent} /></View>
      <View style={{ flex: 1, gap: 4 }}>
        <View style={styles.choiceHead}>
          <Text variant="label" weight="semibold">{title}</Text>
          <Text variant="caption" weight="semibold" color={colors.muted}>{tag}</Text>
        </View>
        <Text variant="small" color={colors.muted}>{body}</Text>
      </View>
      <Icon name={external ? 'external' : 'chevronRight'} size={18} color={colors.subtle} />
    </Pressable>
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
      <View style={{ gap: space.xs }}>
        <Text variant="heading" accessibilityRole="header">When is it?</Text>
        <Text variant="body" color={colors.muted}>{zoneCity(draft.timezone)} time, where the event is.</Text>
      </View>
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

function PickBox({ icon, label, onPress, wide = false }: { icon: 'calendar' | 'clock'; label: string; onPress: () => void; wide?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
      style={({ pressed }) => [styles.pick, wide && { flex: 1.4 }, pressed && { opacity: 0.7 }]}>
      <Icon name={icon} size={18} color={colors.muted} />
      <Text variant="body" numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  progress: { flexDirection: 'row', gap: 6, paddingTop: space.sm },
  bar: { flex: 1, height: 4, borderRadius: 2, backgroundColor: colors.border },
  barOn: { backgroundColor: colors.accent },
  barRow: { flexDirection: 'row', gap: space.md, alignItems: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  choice: {
    flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg,
    borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
  },
  choiceIcon: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.coral50, alignItems: 'center', justifyContent: 'center' },
  choiceHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, flexWrap: 'wrap' },
  pickRow: { flexDirection: 'row', gap: space.sm },
  pick: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 52, paddingHorizontal: space.md,
    borderRadius: radius.md, borderWidth: 1, borderColor: colors.fieldBorder, backgroundColor: colors.field,
  },
  poster: {
    width: '72%', alignSelf: 'center', aspectRatio: 4 / 5, borderRadius: radius.lg, overflow: 'hidden',
    backgroundColor: colors.bgSunken, borderWidth: 1, borderColor: colors.border, borderStyle: 'dashed',
  },
  posterEmpty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.sm, padding: space.lg },
  preview: {
    flexDirection: 'row', gap: space.md, padding: space.md, borderRadius: radius.lg,
    borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
  },
  previewPoster: {
    width: 88, aspectRatio: 4 / 5, borderRadius: radius.md, overflow: 'hidden', backgroundColor: colors.bgSunken,
    alignItems: 'center', justifyContent: 'center',
  },
  question: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.xs },
  yesNo: { flexDirection: 'row', gap: 6 },
  yn: {
    minWidth: 56, minHeight: 44, borderRadius: 999, borderWidth: 1, borderColor: colors.borderStrong,
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.md,
  },
  ynNo: { backgroundColor: colors.night, borderColor: colors.night },
  ynYes: { backgroundColor: colors.dangerStrong, borderColor: colors.dangerStrong },
  stop: { flexDirection: 'row', gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: colors.dangerSoft },
  agree: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 44 },
  box: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  done: { alignItems: 'center', gap: space.sm, paddingTop: space.xxl },
  doneIcon: { width: 80, height: 80, borderRadius: 40, backgroundColor: colors.successSoft, alignItems: 'center', justifyContent: 'center', marginBottom: space.md },
  note: { flexDirection: 'row', gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: colors.bgSunken, marginBottom: space.lg },
});

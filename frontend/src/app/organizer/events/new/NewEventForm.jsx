'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { get, post } from '../../../utils/apiClient';
import { useOrganizer } from '../../../hooks/useOrganizer';
import { useFocusFirstInvalid } from '../../../hooks/useFocusFirstInvalid';
import { categoryLabel } from '../../../lib/categories';
import { useCategories } from '../../../hooks/useCategories';
import { zoneLabel as nameZone, zoneOptions } from '../../../lib/timezones';
import { toIso } from '../../../lib/eventTime';
import {
  TYPES, STEP_TEXT, STEP_TEXT_DISPLAY, ADMISSION_TYPES, PURCHASE_MODES, FEE_BEARERS, COMMISSION_BEARERS,
  PAYMENT_OPTIONS, draftKey, initialForm, problemsFor, blockingFields, SUBMIT_ONLY_FIELDS,
} from './wizardModel';
import { TypeChooser, RadioCards, Review, WizardStepper } from './WizardParts';
import Field, { SelectField, TextareaField } from '../../../components/forms/Field';
import PlaceAutocomplete from '../../../components/forms/PlaceAutocomplete';
import VenuePin, { pinProblem } from '../../../components/forms/VenuePin';
import FormError from '../../../components/forms/FormError';
import SubmitButton from '../../../components/forms/SubmitButton';
import NavIcon from '../../../components/shell/NavIcon';
import { useShellFocus } from '../../../components/shell/shellFocus';
import { Loading, ErrorNotice, Notice } from '../../../components/Feedback';
import CreateProfile from '../../CreateProfile';
import AiCreator from './ai/AiCreator';
import ComingSoonForm from './ComingSoonForm';
import DateOnlyFields from './DateOnlyFields';
import { useTemplate, formFromTemplate, applyTemplate, TemplateBanner } from './TemplateStart';
import { useToast } from '../../../components/ui/Toast';
import { dateOnlyRange } from '../../../lib/dateOnly';
import { useOpenCountries, openCountryFor } from '../../../hooks/useOpenCountries';
import { withCurrency, currencyHint } from '../../../lib/markets';
import CommissionPreview from '../../../components/fees/CommissionPreview';
import AmPmCheck from '../../../components/forms/AmPmCheck';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * Create an event.
 *
 * FIRST, ONE QUESTION: is this a ticketed event or a display-only listing? The
 * two are different products — one sells seats and takes money, the other is a
 * page with no buy button — and every screen after it shows only what that kind
 * needs. A listing is never asked about seats, fees or payments.
 *
 * THEN, ONE STEP AT A TIME. On a phone a single long form is a wall; each step
 * here is one group of related questions with Back and Continue at the thumb,
 * and nothing moves forward until the step is valid. Required fields carry "*",
 * optional ones say "Optional".
 *
 * WHY THIS IS SAFE NOW when an earlier version refused to be a wizard: the
 * answers are kept in sessionStorage as they are typed, so a closed tab or a
 * detour to set up payments loses nothing. Ticket types, the seat map and the
 * cover are still built on the saved event, where they belong.
 *
 * Kept from before: the time zone is a list (now worldwide, set by the venue) and the API refuses one
 * that does not exist; times are anchored to the EVENT's zone — `toIso`, which
 * now lives in `lib/eventTime.js` beside `toLocalInput`, its exact inverse.
 *
 * WHAT IS WHERE, because this is three files now. It passed the project's
 * 500-line cap, and the seams are the ones that were already there:
 *
 *   wizardModel.js   the steps, the choices, the draft, the validation — what
 *                    this wizard can ASK, which changes when the product gains
 *                    an option
 *   WizardParts.jsx  the type chooser, the card radios, the review table —
 *                    stateless, each rendered from its props
 *   here             where the organizer is up to, and what Continue does
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default function NewEventForm() {
  const params = useSearchParams();
  const type = params.get('type');
  const { loading, organizer, error, refresh } = useOrganizer();

  /**
   * CREATING AN EVENT IS A TASK — the shell drops the tab bar and the event
   * picker and names it "Create event" (see shellFocus.js). On a 320×568 phone
   * the wizard was left about 160px between five bars.
   *
   * Not while the organization is still being set up: that form names its own
   * task, and two pages claiming the shell at once would leave whichever
   * effect ran last.
   */
  const settingUp = !loading && !error && (!organizer || !organizer.setupComplete);
  useShellFocus(settingUp ? null : { title: 'Create event' });

  if (loading) return <Loading variant="card" />;
  if (error) return <ErrorNotice error={error} onRetry={refresh} />;
  if (!organizer || !organizer.setupComplete) return <CreateProfile organizer={organizer} onCreated={refresh} />;

  // From a template (2026-11-19): read it, then the wizard opens pre-filled.
  if (params.get('template')) return <FromTemplate id={params.get('template')} type={type} organizer={organizer} />;
  // The Smart Event Creator (`?mode=ai`) — its own three steps, in ./ai.
  if (params.get('mode') === 'ai') return <AiCreator organizer={organizer} />;
  // "Coming soon" (2026-11-17): one screen — title, city, month — in ./ComingSoonForm.
  if (type === 'coming_soon') return <ComingSoonForm organizer={organizer} />;
  // `key={type}` so switching between the two products rebuilds the wizard
  // rather than carrying one type's answers into the other's steps.
  if (!TYPES[type]) return <TypeChooser />;
  return <EventWizard key={type} type={type} organizer={organizer} />;
}

function FromTemplate({ id, type, organizer }) {
  const { template, error, loading } = useTemplate(id);
  if (loading) return <Loading variant="card" />;
  if (error || !template) return <ErrorNotice error={error} action={<Link href="/organizer/templates" className="es-btn es-btn--secondary">Back to templates</Link>} />;
  const kind = TYPES[type] ? type : template.listingType === 'display_only' ? 'display_only' : 'ticketed';
  return <EventWizard key={`${kind}:${id}`} type={kind} organizer={organizer} template={template} />;
}

function EventWizard({ type, organizer, template = null }) {
  const router = useRouter();
  const headingRef = useRef(null);
  const { steps, title: typeTitle } = TYPES[type];
  const ticketed = type === 'ticketed';

  const toast = useToast();
  const [initial] = useState(() => {
    if (!template) return initialForm(type, organizer);
    // A template's answers, never a saved draft of some other event.
    const blank = initialForm(type, organizer, { ignoreDraft: true });
    return { form: formFromTemplate(template, blank.form), step: 0 };
  });
  const [form, setForm] = useState(initial.form);
  const [index, setIndex] = useState(Math.min(initial.step, steps.length - 1));
  const [showErrors, setShowErrors] = useState(false);
  // Bumped on every refused submit, so focus moves to the problem each time
  // rather than only on the first press. See `next()` below.
  const [attempt, setAttempt] = useState(0);
  // The admin's categories, with the admin's labels (hooks/useCategories).
  const categories = useCategories();
  // Only the markets an admin has open are offered; a closed country (the
  // organizer's own, or a saved draft's) moves to the first open one.
  const { options: countryOptions, ready: countriesReady } = useOpenCountries();
  const openCountry = countriesReady ? openCountryFor(form.country, countryOptions) : null;
  if (openCountry && openCountry !== form.country) {
    // The zone stays: the country is the market (the currency), not where the
    // venue is, and a zone the organizer or the venue search set is not the
    // market's to undo.
    setForm((f) => ({ ...f, country: openCountry }));
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const moved = useRef(false);
  const formRef = useRef(null);

  useFocusFirstInvalid(formRef, attempt);

  const step = steps[index];
  const choices = organizer.payments?.choices || [];

  // Keep the answers as they are typed — not a template's, which would
  // otherwise come back as the next blank event's draft.
  useEffect(() => {
    if (template) return;
    try { sessionStorage.setItem(draftKey(type), JSON.stringify({ form, step: index })); } catch { /* private mode */ }
  }, [type, form, index, template]);

  // A new step is a new screen: take focus to its heading so a screen reader
  // announces where they are, and so the page starts at the top.
  useEffect(() => {
    if (!moved.current) return;
    headingRef.current?.focus();
  }, [index]);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const setCountry = (e) => {
    const country = e.target.value;
    // Only the currency follows the country. The zone used to be reset to the
    // country's default here — so a Sydney venue picked first and the market
    // changed after came back on Toronto time.
    setForm((f) => ({ ...f, country }));
  };

  /**
   * ───────────────────────────────────────────────────────────────────────────
   * TYPING THE VENUE NAME DROPS THE CHOSEN PLACE.
   *
   * `PlaceAutocomplete` is a text input, so the name can be edited after a
   * suggestion was picked — and the moment it is, the place id and the
   * coordinates beside it describe a DIFFERENT venue from the one in the field.
   *
   * That is worse than having none: a stale pin puts the map on the public event
   * page at the wrong building, and it does it confidently, with no visible sign
   * that the name and the pin ever disagreed. Clearing them costs an organizer
   * who mistyped one letter a re-pick, which is the cheap side of the trade.
   *
   * The address and the city are deliberately NOT cleared. They are free text
   * the organizer may have corrected on purpose — a suite number, a building
   * name Google renders differently — and wiping them on a keystroke in another
   * field would delete work nobody asked to delete.
   *
   * ONLY A GOOGLE PIN IS DROPPED, and `venuePlaceId` is the test. The
   * coordinates are typed into visible fields now (see `VenuePin`), so they are
   * no longer necessarily Google's: a pin somebody entered by hand belongs to
   * the event rather than to a suggestion's name, and clearing it because they
   * corrected a letter in the venue name would delete the only pin the event
   * has — on a deployment where venue search may not be able to supply another.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const setVenueName = (venueName) => setForm((f) => (
    f.venuePlaceId
      ? { ...f, venueName, venuePlaceId: '', venueLat: '', venueLng: '' }
      : { ...f, venueName }
  ));

  /**
   * A chosen suggestion, resolved — the one write that fills four fields.
   *
   * `null` means the details lookup failed after the name was already in the
   * field. Nothing is overwritten in that case: the organizer keeps the name
   * they picked and whatever address and city they had, and the event simply has
   * no pin, which is the state every event had before this feature existed.
   *
   * The address and city only fill when the place HAS them and the field is
   * still empty — re-picking a venue must not wipe a suite number somebody added
   * to the address line by hand.
   */
  const applyPlace = (place) => {
    if (!place) return;
    setForm((f) => ({
      ...f,
      venueName: place.name || f.venueName,
      venueAddress: place.address || f.venueAddress,
      city: place.city || f.city,
      // Filled only where still empty, like the address line above.
      venueRegion: f.venueRegion || place.region || '',
      venuePostalCode: f.venuePostalCode || place.postalCode || '',
      venuePlaceId: place.placeId || '',
      // Both or neither, always — `venue_coords_together` refuses half a pin.
      venueLat: place.lat === null || place.lat === undefined ? '' : String(place.lat),
      venueLng: place.lng === null || place.lng === undefined ? '' : String(place.lng),
      // THE VENUE DECIDES THE ZONE. The times typed above are wall-clock text
      // and are anchored with `toIso` at submit, so switching the zone here
      // keeps "8 pm" as 8 pm — at the venue, which is what the organizer meant.
      ...(place.timeZone ? { timezone: place.timeZone } : {}),
    }));
  };

  // A listing is date-only: the whole day(s) at the venue (lib/dateOnly.js).
  const days = ticketed ? null : dateOnlyRange(form.firstDay, form.lastDay, form.timezone);
  const startIso = ticketed ? toIso(form.startsAt, form.timezone) : days.startsAt;
  const endIso = ticketed ? toIso(form.endsAt, form.timezone) : days.endsAt;
  const perOrder = Number(form.maxTicketsPerOrder);

  const problems = problemsFor({ form, startIso, endIso, choices, type });
  /**
   * WHAT BLOCKS CONTINUE, AND WHAT ONLY WARNS.
   *
   * The venue fields are asked for here and required at submit, but they do
   * not hold a draft hostage — an organizer starts an event before the room
   * is booked, and a form that refuses to move just gets "TBC" typed into it,
   * which then reaches the listing. See `SUBMIT_ONLY_FIELDS`.
   */
  const stepValid = blockingFields(step).every((f) => !problems[f]);
  const shown = (field) => (
    showErrors && !SUBMIT_ONLY_FIELDS.includes(field) ? problems[field] : null
  );
  /** The same message, said as "you will need this" rather than as a refusal. */
  const pending = (field) => (problems[field] ? `Needed before you submit. ${problems[field]}` : null);

  function go(nextIndex) {
    moved.current = true;
    setShowErrors(false);
    setError(null);
    setIndex(nextIndex);
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch { /* old browsers */ }
  }

  function next(e) {
    e.preventDefault();
    if (!stepValid) {
      setShowErrors(true);
      /**
       * A COUNTER, not a flag, and the distinction is the whole fix.
       *
       * `showErrors` is already true on a second refused press, so an effect
       * watching it would not re-run — the first "Continue" would move focus to
       * the problem and every press after it would do nothing at all.
       *
       * The alert further down ("Fix the highlighted fields to continue") was
       * the only thing this form said on a refusal. It announces THAT something
       * is wrong; moving focus is what says WHICH — the field's own label, its
       * invalid state and its message, all of it wiring `Field` already has.
       */
      setAttempt((n) => n + 1);
      return;
    }
    if (index < steps.length - 1) go(index + 1);
    else create();
  }

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const event = await post('/events', {
        title: form.title.trim(),
        category: form.category,
        country: form.country,
        timezone: form.timezone,
        startsAt: startIso,
        endsAt: endIso,
        listingType: type,
        ...(ticketed ? {
          admissionType: form.admissionType,
          purchaseMode: form.purchaseMode,
          feeBearer: form.feeBearer,
          commissionBearer: form.commissionBearer || 'organizer',
          maxTicketsPerOrder: perOrder,
          allowTicketTransfer: form.allowTicketTransfer,
          ...(form.paymentOption && choices.includes(form.paymentOption) ? { paymentOption: form.paymentOption } : {}),
        } : {}),
        ...(form.venueName.trim() ? { venueName: form.venueName.trim() } : {}),
        ...(form.venueAddress.trim() ? { venueAddress: form.venueAddress.trim() } : {}),
        // The rest of the address (2026-11-22), sent only when given.
        ...Object.fromEntries(['venueAddressLine2', 'venueRegion', 'venuePostalCode', 'venueDirections']
          .filter((k) => String(form[k] || '').trim())
          .map((k) => [k, String(form[k]).trim()])),
        // The column and the API have always accepted it; nothing ever sent
        // one, which is why "near me" could not see a manually entered venue.
        ...(form.city.trim() ? { city: form.city.trim() } : {}),
        /**
         * WHAT VENUE SEARCH ADDS TO THE PAYLOAD.
         *
         * Present only when a suggestion was chosen — an organizer who typed
         * their venue sends the three text fields above and nothing else, which
         * is the same request this form has always made.
         *
         * The coordinates go together or not at all: the route and the
         * `venue_coords_together` CHECK both refuse half a pin, and `applyPlace`
         * only ever sets both or neither.
         */
        ...(form.venuePlaceId ? { venuePlaceId: form.venuePlaceId } : {}),
        ...(form.venueLat !== '' && form.venueLng !== ''
          ? { venueLat: Number(form.venueLat), venueLng: Number(form.venueLng) }
          : {}),
        ...(form.description.trim() ? { description: form.description.trim() } : {}),
      }, { noRedirect: true });
      try { sessionStorage.removeItem(draftKey(type)); } catch { /* fine */ }
      if (template) {
        // Ticket types, add-ons and the seating map, into the new draft.
        const applied = await applyTemplate(event.id, template);
        if (applied.ok) toast.success(applied.text, { title: 'Event created from a template' });
        else toast.error(applied.text, { title: 'Template not applied' });
        for (const w of applied.warnings) toast.error(w, { title: 'Check this' });
      }
      router.push(`/organizer/events/${event.id}?created=1`);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  const [heading, lede] = (!ticketed && STEP_TEXT_DISPLAY[step]) || STEP_TEXT[step];
  const zoneLabel = nameZone(form.timezone);

  return (
    <div className="es-wizard es-wizard--center">
      <div className="es-wizard__progress">
        <p className="es-wizard__count">
          <span>Step {index + 1} of {steps.length}</span>
          <span className="text-ink">{typeTitle}</span>
        </p>
        <WizardStepper steps={steps} index={index} title={typeTitle} onGo={go} disabled={busy} />
      </div>

      {template && <TemplateBanner template={template} />}

      <div className="es-wizard__head">
        <h1 ref={headingRef} tabIndex={-1} className="es-wizard__title outline-none">{heading}</h1>
        <p className="es-wizard__lede">{lede}</p>
      </div>

      <form ref={formRef} onSubmit={next} noValidate className="fx-stack">
        <div className="es-card fx-stack fx-stack--sm p-5">
          {step === 'basics' && (
            <>
              <Field
                label="Event title" name="title" required minLength={3} maxLength={200} autoFocus
                placeholder="e.g. Friday Night Jazz"
                error={shown('title')} value={form.title} onChange={set('title')}
              />
              <SelectField
                label="Category" required value={form.category} onChange={set('category')}
                options={categories.list.length
                  ? categories.list.map((c) => [c.slug, c.label])
                  : [[form.category || 'other', categoryLabel(form.category || 'other')]]}
                hint="Helps people find it on Eventsli."
              />
              <TextareaField
                label="Description" optional rows={5} maxLength={5000}
                hint="What people read on the event page. You can add it later."
                value={form.description} onChange={set('description')}
              />
            </>
          )}

          {step === 'when' && (
            <>
              <div className="fx-grid fx-grid--2">
                <SelectField
                  label="Country" required value={form.country} onChange={setCountry}
                  // Each country with its currency (lib/markets.js); the hint
                  // says what this event's tickets will be priced in.
                  options={withCurrency(countryOptions)}
                  hint={ticketed ? currencyHint(form.country) : null}
                />
                <SelectField
                  label="Time zone" required value={form.timezone} onChange={set('timezone')}
                  options={zoneOptions(form.country, form.timezone)}
                  hint="Where the event happens. Picking the venue below sets it for you."
                />
              </div>
              {ticketed ? (
                <>
                  <div className="fx-grid fx-grid--2">
                    <Field
                      label="Starts" type="datetime-local" name="startsAt" required
                      hint={`Local time, ${zoneLabel}.`}
                      error={shown('startsAt')} value={form.startsAt} onChange={set('startsAt')}
                    />
                    <Field
                      label="Ends" type="datetime-local" name="endsAt" required
                      min={form.startsAt || undefined}
                      error={shown('endsAt')} value={form.endsAt} onChange={set('endsAt')}
                    />
                  </div>
                  {/* "Did you mean PM?" — the Adel event's slip (2026-11-24). */}
                  <AmPmCheck start={form.startsAt} end={form.endsAt} onFix={(v) => setForm((f) => ({ ...f, startsAt: v }))} />
                </>
              ) : (
                <DateOnlyFields
                  firstDay={form.firstDay} lastDay={form.lastDay} timezone={form.timezone} zoneLabel={zoneLabel}
                  errorFirst={shown('startsAt')} errorLast={shown('endsAt')}
                  onChange={(patch) => setForm((f) => ({ ...f, ...patch }))}
                />
              )}
              {/**
                * ─────────────────────────────────────────────────────────────
                * VENUE SEARCH, replacing a plain text box.
                *
                * Three characters in, this offers Google Places suggestions;
                * choosing one fills the address, the city, the coordinates and
                * the place id below in a single write. Typing a venue Google
                * has never heard of still works exactly as it did — see
                * `PlaceAutocomplete.jsx`, which is a text input first and a
                * combobox second.
                *
                * `country` BIASES the results toward the market this event is
                * being created in. It never restricts them: an organizer in
                * Toronto running one night in Buffalo must still find it.
                * ─────────────────────────────────────────────────────────────
                */}
              <PlaceAutocomplete
                label="Venue name (optional)"
                name="venueName"
                maxLength={200}
                country={form.country}
                value={form.venueName}
                onChange={setVenueName}
                onPlace={applyPlace}
                // Only the validation hint. The "pick your venue" line belongs to
                // the component, which is the only thing that knows whether
                // search is actually available on this deployment.
                hint={pending('venueName')}
              />
              <Field
                label="Street address" optional name="venueAddress" maxLength={300} autoComplete="address-line1"
                placeholder="e.g. 147 Danforth Ave"
                hint="Leave the venue blank if it is not decided yet — the page will say “Venue to be announced”."
                value={form.venueAddress} onChange={set('venueAddress')}
              />
              {/* A HOME HAS A UNIT NUMBER (2026-11-22). Apartment, suite,
                  floor, building — what a guest needs at the door of a flat. */}
              <Field
                label="Apartment, suite or floor" optional name="venueAddressLine2" maxLength={120} autoComplete="address-line2"
                placeholder="e.g. Apt 4B, 2nd floor"
                value={form.venueAddressLine2} onChange={set('venueAddressLine2')}
              />
              {/* CITY IS ITS OWN FIELD, not the tail of the address line.
                  "Events near me" matches on `events.city`, so a city buried
                  inside a free-text address is a city the listing cannot read
                  — which is why manually entered venues never appeared there. */}
              <Field
                label="City" name="city" maxLength={120} autoComplete="address-level2"
                placeholder="e.g. Toronto"
                hint={pending('city')
                  || 'Buyers filter by city, and this is what puts your event in “near me”.'}
                value={form.city} onChange={set('city')}
              />
              <div className="fx-grid fx-grid--2">
                <Field
                  label="Province or state" optional name="venueRegion" maxLength={120} autoComplete="address-level1"
                  placeholder="e.g. Ontario"
                  value={form.venueRegion} onChange={set('venueRegion')}
                />
                <Field
                  label="Postal code" optional name="venuePostalCode" maxLength={20} autoComplete="postal-code"
                  placeholder="e.g. M4K 1N2"
                  value={form.venuePostalCode} onChange={set('venuePostalCode')}
                />
              </div>
              <TextareaField
                label="How to find the entrance" optional rows={2} maxLength={500} name="venueDirections"
                placeholder="e.g. Ring buzzer 12. The entrance is at the side of the house."
                hint="Shown on the event page and on every ticket."
                value={form.venueDirections} onChange={set('venueDirections')}
              />
              {/* The pin the venue search above fills — now visible, so it can
                  be checked, corrected, or typed in when search cannot find
                  the venue. A city puts an event in "near me" at all; this is
                  what makes the distance the real one. */}
              <VenuePin
                lat={form.venueLat}
                lng={form.venueLng}
                fromSearch={Boolean(form.venuePlaceId)}
                onChange={(key, value) => setForm((f) => ({ ...f, [key]: value }))}
              />
            </>
          )}

          {step === 'tickets' && (
            <>
              <RadioCards
                legend="How do tickets work?" name="admissionType" required
                value={form.admissionType} onChange={set('admissionType')}
                options={ADMISSION_TYPES.map(([value, title, desc, icon]) => ({ value, title, desc, icon }))}
                columns={2}
              />
              {/* Only reserved seating has anything to choose between — a
                  general-admission event has neither seats nor tables, so the
                  question has no answer rather than a default one. */}
              {form.admissionType === 'reserved' && (
                <RadioCards
                  legend="How do buyers choose their place?" name="purchaseMode" required
                  value={form.purchaseMode} onChange={set('purchaseMode')}
                  options={PURCHASE_MODES.map(([value, title, desc, icon]) => ({ value, title, desc, icon }))}
                  columns={2}
                />
              )}
              {/* No card, no card fee: not asked when the event takes manual
                  payment only (2026-12-05). The default stays on the form. */}
              {form.paymentOption !== 'manual' && (
                <RadioCards
                  legend="Who pays the card processing fee?" name="feeBearer" required
                  value={form.feeBearer} onChange={set('feeBearer')}
                  options={FEE_BEARERS.map(([value, title, desc]) => ({ value, title, desc }))}
                  columns={2}
                />
              )}
              {/* Who pays Eventsli's commission, apart from the card fee (2026-12-05). */}
              <RadioCards
                legend="Who pays the Eventsli booking fee?" name="commissionBearer" required
                value={form.commissionBearer || 'organizer'} onChange={set('commissionBearer')}
                options={COMMISSION_BEARERS.map(([value, title, desc]) => ({ value, title, desc }))}
                columns={2}
              />
              {/* The exact commission, before the event exists (2026-11-24). */}
              <CommissionPreview country={form.country} />
              <Field
                label="Most tickets in one order" type="number" name="maxTicketsPerOrder" required
                min={1} max={100} inputMode="numeric"
                error={shown('maxTicketsPerOrder') || (form.maxTicketsPerOrder && problems.maxTicketsPerOrder)}
                value={form.maxTicketsPerOrder} onChange={set('maxTicketsPerOrder')}
              />
              <label className="es-check">
                <input
                  type="checkbox" className="es-check__box" checked={form.allowTicketTransfer}
                  onChange={(e) => setForm((f) => ({ ...f, allowTicketTransfer: e.target.checked }))}
                />
                <span className="text-sm">
                  <span className="fx-row gap-2 text-ink">Let buyers pass a ticket on <span className="es-optional">Optional</span></span>
                  <span className="block text-muted">Once per ticket. The old QR code stops working.</span>
                </span>
              </label>
              <p className="fx-row items-start text-sm text-muted">
                <span className="text-accent"><NavIcon name="info" size={18} /></span>
                <span className="fx-min0 flex-1">
                  {form.admissionType === 'general'
                    ? 'Ticket types and prices come next, on the event itself. Draw the room — stage, bars, vendor booths — on the event map whenever you like.'
                    : 'Ticket types, prices and the event map come next, on the event itself.'}
                </span>
              </p>
            </>
          )}

          {step === 'payment' && (
            choices.length === 0 ? (
              <Notice tone="warning" title="You have no payment method yet.">
                <p>
                  You can still create this event as a draft. It cannot go on sale until you connect
                  Stripe or add a manual payment method — your answers here are kept while you do.
                </p>
                <div className="fx-row pt-1">
                  <Link href="/organizer/payments" className="es-btn es-btn--secondary es-btn--sm">
                    Set up payment methods
                  </Link>
                </div>
              </Notice>
            ) : (
              <>
                <RadioCards
                  legend="Payment options for this event" name="paymentOption" required
                  value={form.paymentOption} onChange={set('paymentOption')}
                  options={choices.map((c) => ({ value: c, title: PAYMENT_OPTIONS[c][0], desc: PAYMENT_OPTIONS[c][1], icon: PAYMENT_OPTIONS[c][2] }))}
                  columns={choices.length === 3 ? 3 : choices.length}
                  error={shown('paymentOption')}
                />
                {!organizer.payments.stripeReady && organizer.payments.cardAvailable !== false && (
                  <p className="text-sm text-muted">
                    Want card payments too? <Link href="/organizer/payments" className="text-accent underline">Connect Stripe</Link>.
                  </p>
                )}
                {organizer.payments.manualMethods === 0 && (
                  <p className="text-sm text-muted">
                    Want e-Transfer or cash too? <Link href="/organizer/payments" className="text-accent underline">Add a manual payment method</Link>.
                  </p>
                )}
              </>
            )
          )}

          {step === 'review' && (
            <>
              <Review form={form} ticketed={ticketed} startIso={startIso} endIso={endIso} choices={choices} onEdit={(s) => go(steps.indexOf(s))} />
              {ticketed && <CommissionPreview country={form.country} compact />}
            </>
          )}
        </div>

        <FormError error={error} />

        <div className="es-wizard__actions fx-sticky-actions">
          {/* IN THE PINNED BAR, above the button that was refused. In the flow
              of the form this line sat directly before the sticky bar, so on a
              phone it rendered behind it and the only visible answer to a
              refused Continue was a field somewhere above with focus on it. */}
          {showErrors && !stepValid && (
            <p className="es-wizard__alert text-sm text-danger" role="alert">Fix the highlighted fields to continue.</p>
          )}
          {index > 0 ? (
            <button type="button" className="es-btn es-btn--ghost" onClick={() => go(index - 1)} disabled={busy}>
              Back
            </button>
          ) : (
            <Link href="/organizer/events/new" className="es-btn es-btn--ghost">Change type</Link>
          )}
          <SubmitButton busy={busy} busyLabel="Creating…" className="es-btn--lg">
            {index < steps.length - 1 ? 'Continue' : 'Create event'}
            {index < steps.length - 1 && <NavIcon name="arrow" size={18} />}
          </SubmitButton>
        </div>
      </form>
    </div>
  );
}


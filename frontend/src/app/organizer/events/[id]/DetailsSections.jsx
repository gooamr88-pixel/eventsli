'use client';

import { useState } from 'react';
import Link from 'next/link';
import NavIcon from '../../../components/shell/NavIcon';
import StatusPill from '../../StatusPill';
import Field, { SelectField, TextareaField } from '../../../components/forms/Field';
import PlaceAutocomplete from '../../../components/forms/PlaceAutocomplete';
import VenuePin from '../../../components/forms/VenuePin';
import { categoryLabel } from '../../../lib/categories';
import { formatEventTime } from '../../../lib/eventTime';
import { isDateOnly, formatDateOnly } from '../../../lib/dateOnly';
import DateOnlyFields from '../new/DateOnlyFields';
import MonthFields from '../new/MonthFields';
import AmPmCheck from '../../../components/forms/AmPmCheck';
import { PURCHASE_MODE_LABELS } from '../../../lib/purchaseModes';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * The cards of the Event details form. `EventDetailsEditor` owns the state,
 * the rules and the save; these only draw a part of it, so a tab can unmount
 * without losing anything typed into it.
 *
 * `f` is the editor's working set: the form and its setters, plus the rules it
 * derived (`live`, `listing`, `venueOptional`, the validation flags). Passing
 * the one bundle keeps each card's signature from being a list of twenty props
 * that has to be kept in step with the editor by hand.
 * ─────────────────────────────────────────────────────────────────────────────
 */

function CardHead({ icon, title, lede, aside }) {
  return (
    <div className="es-dcard__head">
      <div className="es-ovcard__head">
        <span className="es-ovcard__glyph" aria-hidden="true"><NavIcon name={icon} size={24} /></span>
        <div className="fx-min0">
          <h2 className="es-dcard__title">{title}</h2>
          {lede && <p className="es-ovcard__desc">{lede}</p>}
        </div>
      </div>
      {aside}
    </div>
  );
}

function Fact({ term, value }) {
  return (
    <div className="fx-min0">
      <dt className="es-facts__term">{term}</dt>
      <dd className="es-facts__value">{value}</dd>
    </div>
  );
}

const CHOOSE = PURCHASE_MODE_LABELS;

// Two separate choices (owner, 2026-12-05): Stripe's card fee, and
// Eventsli's commission, which a buyer who pays it sees as a "Booking fee".
const FEE_BEARER_OPTIONS = [
  ['buyer', 'Buyers — added to their total at checkout'],
  ['organizer', 'You — taken from your payout'],
];
const COMMISSION_BEARER_OPTIONS = [
  ['organizer', 'You — taken from your ticket price'],
  ['buyer', 'Buyers — added at checkout as a booking fee'],
];

export function BasicSection({ f }) {
  const { event, form, set, setForm, live, listing, venueOptional, venueNote, categories } = f;
  return (
    <section className="es-dcard" aria-label="Event information">
      <CardHead icon="calendar" title="Event information" lede="The core details of your event." aside={<StatusPill status={event.status} />} />

      {/* ON SALE: what the reviewer approved is shown as facts, not as a wall of
          greyed-out inputs that look editable and are not. */}
      {live ? (
        <>
          <p className="text-sm text-muted">
            It is on sale, so the details Eventsli approved are fixed. You can still change the
            description, the order limit, transfers and how buyers pay.{' '}
            <Link href="/contact" className="text-accent underline">Need to change something else?</Link>
          </p>
          <dl className="es-facts rounded-(--es-radius-md) bg-bg-sunken p-4">
            <Fact term="Title" value={event.title} />
            <Fact term="Category" value={categories.label(event.category)} />
            {isDateOnly(event) ? (
              <Fact term="Date" value={formatDateOnly(event)} />
            ) : (
              <>
                <Fact term="Starts" value={formatEventTime(event.startsAt, event.timezone)} />
                <Fact term="Ends" value={formatEventTime(event.endsAt, event.timezone)} />
              </>
            )}
            <Fact term="Venue" value={event.venue?.name || '—'} />
            <Fact term="Address" value={event.venue?.address || '—'} />
            <Fact term="City" value={event.city || '—'} />
          </dl>
        </>
      ) : (
        <div className="fx-stack fx-stack--sm">
          <div className="es-dgrid">
            <Field label="Event title" name="title" required minLength={3} maxLength={200}
              error={f.titleInvalid ? 'At least 3 characters.' : null}
              value={form.title} onChange={set('title')} />
            <SelectField label="Category" required value={form.category} onChange={set('category')}
              options={categories.list.length
                ? categories.list.map((c) => [c.slug, c.label])
                : [[form.category, categoryLabel(form.category)]]} />
          </div>

          {f.teaser ? (
            /* A coming-soon teaser: a month, until the exact times are known. */
            <TeaserDates f={f} />
          ) : listing ? (
            /* A listing has a date, not a time (lib/dateOnly.js): the whole
               day(s) at the venue, written through the same two fields so the
               form's save and checks are unchanged. */
            <DateOnlyFields
              firstDay={form.startsAt.slice(0, 10)} lastDay={form.endsAt.slice(0, 10)} timezone={form.timezone}
              errorLast={f.endsBeforeStart ? 'The last day has to be on or after the first.' : null}
              onChange={({ firstDay, lastDay }) => setForm((x) => {
                const first = firstDay ?? x.startsAt.slice(0, 10);
                const last = lastDay === undefined ? x.endsAt.slice(0, 10) : (lastDay || first);
                return { ...x, startsAt: first ? `${first}T00:00` : '', endsAt: first ? `${last < first ? first : last}T23:59` : '' };
              })}
            />
          ) : (
            <>
              <div className="es-dgrid">
                <Field label="Start date & time" type="datetime-local" name="startsAt" required
                  value={form.startsAt} onChange={set('startsAt')} />
                <Field label="End date & time" type="datetime-local" name="endsAt" required
                  min={form.startsAt || undefined}
                  error={f.endsBeforeStart ? 'The event has to end after it starts.' : null}
                  value={form.endsAt} onChange={set('endsAt')} />
              </div>
              {/* "Did you mean PM?" — the Adel event's slip (2026-11-24). */}
              <AmPmCheck start={form.startsAt} end={form.endsAt} onFix={(v) => setForm((x) => ({ ...x, startsAt: v }))} />
            </>
          )}

          <div className="es-dgrid">
            {/* VENUE SEARCH, as in the creation wizard — which had it and this
                form did not, so editing a venue after creation was the one path
                that could only ever produce an unpinned event. Typing a venue
                Google has never heard of still works: it is a text input first
                and a combobox second. */}
            {/* ALL OPTIONAL BUT THE CITY (2026-11-22): the venue may be a home, or
                not decided yet — the page then says "Venue to be announced". */}
            <PlaceAutocomplete label="Venue (optional)" name="venueName" maxLength={200}
              country={event.country}
              value={form.venueName} onChange={f.setVenueName} onPlace={f.applyPlace} />
            <Field label="Street address" optional name="venueAddress" maxLength={300} autoComplete="address-line1"
              placeholder="e.g. 147 Danforth Ave"
              value={form.venueAddress} onChange={set('venueAddress')} />
            <Field label="Apartment, suite or floor" optional name="venueAddressLine2" maxLength={120}
              autoComplete="address-line2" placeholder="e.g. Apt 4B, 2nd floor"
              value={form.venueAddressLine2} onChange={set('venueAddressLine2')} />
            {/* The field that makes an event findable. "Events near me" matches
                `events.city` against a local coordinate table, and no organizer
                form had ever asked for one — so every venue typed by hand was
                invisible to it. */}
            <Field label="City" name="city" required={!venueOptional} maxLength={120}
              autoComplete="address-level2"
              hint="Buyers filter by city, and this is what puts your event in “near me”."
              {...venueNote(form.city, 'Add the city.')}
              value={form.city} onChange={set('city')} />
            <Field label="Province or state" optional name="venueRegion" maxLength={120}
              autoComplete="address-level1" placeholder="e.g. Ontario"
              value={form.venueRegion} onChange={set('venueRegion')} />
            <Field label="Postal code" optional name="venuePostalCode" maxLength={20}
              autoComplete="postal-code" placeholder="e.g. M4K 1N2"
              value={form.venuePostalCode} onChange={set('venuePostalCode')} />
            <SelectField label="Time zone" required value={form.timezone} onChange={set('timezone')}
              options={f.zoneOptions} hint={listing ? 'The dates are the venue’s, in this zone.' : 'Both times are local to the venue in this zone.'} />
          </div>

          <TextareaField
            label="How to find the entrance" optional rows={2} maxLength={500} name="venueDirections"
            placeholder="e.g. Ring buzzer 12. The entrance is at the side of the house."
            hint="Shown on the event page and on every ticket."
            value={form.venueDirections} onChange={set('venueDirections')}
          />

          {/* The pin, shown and editable. Filled by the venue search above when
              a suggestion is picked, and typed by hand when search is
              unavailable or the venue is somewhere Google has never heard of. */}
          <VenuePin
            lat={form.venueLat}
            lng={form.venueLng}
            fromSearch={Boolean(form.venuePlaceId)}
            onChange={(key, value) => setForm((x) => ({ ...x, [key]: value }))}
          />
        </div>
      )}
    </section>
  );
}

/**
 * A COMING-SOON TEASER'S DATE: a month, or — once known — exact times.
 *
 * Written through the same `startsAt`/`endsAt` wall-clock fields as every
 * event, so the form's save and checks are unchanged: a month is 00:00 on the
 * 1st to 23:59 on the last day at the venue (lib/comingSoon.js). Opening sales
 * on a ticketed event needs the exact times; the API refuses a month.
 */
function TeaserDates({ f }) {
  const { event, form, set, setForm } = f;
  const [exact, setExact] = useState(() => !event.roughMonth);
  // Keeps a year picked before its month (MonthFields' `'YYYY-'`).
  const [partial, setPartial] = useState('');
  const month = /^\d{4}-\d{2}/.test(form.startsAt) ? form.startsAt.slice(0, 7) : '';

  const setMonth = (ym) => {
    if (!/^\d{4}-\d{2}$/.test(ym)) { setPartial(ym); return; }
    setPartial('');
    const [y, m] = ym.split('-').map(Number);
    const last = String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0');
    setForm((x) => ({ ...x, startsAt: `${ym}-01T00:00`, endsAt: `${ym}-${last}T23:59` }));
  };

  return (
    <div className="fx-stack fx-stack--sm">
      {exact ? (
        <>
          <div className="es-dgrid">
            <Field label="Start date & time" type="datetime-local" name="startsAt" required
              value={form.startsAt} onChange={set('startsAt')} />
            <Field label="End date & time" type="datetime-local" name="endsAt" required
              min={form.startsAt || undefined}
              error={f.endsBeforeStart ? 'The event has to end after it starts.' : null}
              value={form.endsAt} onChange={set('endsAt')} />
          </div>
          <AmPmCheck start={form.startsAt} end={form.endsAt} onFix={(v) => setForm((x) => ({ ...x, startsAt: v }))} />
        </>
      ) : (
        <MonthFields
          value={partial || month} timezone={form.timezone} onChange={setMonth}
          hint="Shown as “Coming soon” with this month. Set the exact times before opening ticket sales."
        />
      )}
      <label className="es-check">
        <input
          type="checkbox" className="es-check__box" checked={exact}
          onChange={(e) => {
            setExact(e.target.checked);
            // Back to a month: the month the event starts in.
            if (!e.target.checked && month) setMonth(month);
          }}
        />
        <span className="text-sm text-ink">I know the exact date and time</span>
      </label>
    </div>
  );
}

export function DescriptionSection({ f }) {
  return (
    <section className="es-dcard" aria-label="Description">
      <CardHead icon="fileText" title="Description" lede="Tell people what your event is about." aside={<span className="es-ovchip">Optional</span>} />
      <TextareaField label="Description" rows={9} maxLength={5000}
        hint="What people read on the event page."
        value={f.form.description} onChange={f.set('description')} />
    </section>
  );
}

export function FormatSection({ f }) {
  const { event, form, set, live } = f;
  // The same free test as QuickSettings: derived by the API from the prices.
  const free = Boolean(event.needs && !event.needs.payment);
  const cardFee = !free && form.acceptsStripe !== false;
  return (
    <section className="es-dcard" aria-label="Tickets and format">
      <CardHead icon="ticket" title="Tickets & format" lede="How tickets work, who pays each fee, and the order limit." />

      {live ? (
        <dl className="es-facts rounded-(--es-radius-md) bg-bg-sunken p-4">
          <Fact term="How tickets work" value={event.admissionType === 'general' ? 'General admission' : 'Reserved seating'} />
          {event.admissionType !== 'general' && <Fact term="How buyers choose" value={CHOOSE[event.purchaseMode]} />}
        </dl>
      ) : (
        <>
          {/**
            * ─────────────────────────────────────────────────────────────────
            * RESERVED SEATING OR GENERAL ADMISSION — the choice that decides
            * how much of this product the organizer ever sees.
            *
            * Reserved means a venue map, table categories, seat-by-seat pricing
            * and a seat picker at the checkout. General admission means a
            * number on a ticket type, and none of the above.
            *
            * Presented as two described choices rather than a dropdown, because
            * a dropdown labelled "Admission type" tells somebody nothing about
            * what they are agreeing to build — and this is the one setting here
            * they cannot change after a ticket sells.
            * ─────────────────────────────────────────────────────────────────
            */}
          <fieldset className="fx-stack fx-stack--sm gap-2">
            <legend className="es-label mb-1.5">
              <span>How tickets work<span className="es-req" aria-hidden="true">*</span></span>
            </legend>
            <div className="es-choice-grid es-choice-grid--2">
              <AdmissionChoice value="reserved" current={form.admissionType} onChange={set('admissionType')} icon="map"
                title="Reserved seating"
                detail="You draw the room, buyers choose their seat or table. For theatres, galas and anything with a floor plan." />
              <AdmissionChoice value="general" current={form.admissionType} onChange={set('admissionType')} icon="users"
                title="General admission"
                detail="No seat map. You set how many tickets of each type exist, and buyers choose how many they want." />
            </div>
            <p className="text-xs text-subtle">
              This is fixed once a ticket sells — a sold ticket points at either a seat or a ticket type, and it cannot become the other.
            </p>
          </fieldset>

          {/* Only reserved seating has anything to choose BETWEEN. On a
              general-admission event there are no seats and no tables, so this
              question has no answer rather than a default one. */}
          {form.admissionType === 'reserved' && (
            <SelectField label="How buyers choose" required value={form.purchaseMode} onChange={set('purchaseMode')}
              options={Object.entries(CHOOSE)} />
          )}
        </>
      )}

      {/* Who pays the card fee stays the organizer's choice on a live event,
          sales or not (owner, 2026-12-05; backend eventRules.LIVE_EDITABLE).
          Asked only when there IS a card fee: never on free tickets, and
          never when the event takes no card payments. The stored value is
          kept, so turning cards back on finds the old choice. */}
      {cardFee ? (
        <SelectField label="Who pays the card processing fee (Stripe)" required value={form.feeBearer} onChange={set('feeBearer')}
          options={FEE_BEARER_OPTIONS}
          hint={`Stripe’s charge for taking the card payment. Eventsli’s commission is separate and always yours.${live ? ' A change applies to tickets sold from now on; orders already placed keep what they paid.' : ''}`} />
      ) : (
        <p className="text-sm text-muted">
          No card processing fee: {free ? 'every ticket on this event is free.' : 'this event does not take card payments.'}
        </p>
      )}

      {/* Eventsli's commission, a separate choice (2026-12-05). No commission
          on free tickets, so not asked on a free event. Door sales are always
          the organizer's: the price at the door is theirs. */}
      {!free && (
        <SelectField label="Who pays the Eventsli booking fee" required value={form.commissionBearer} onChange={set('commissionBearer')}
          options={COMMISSION_BEARER_OPTIONS}
          hint={`Eventsli’s commission, shown to buyers who pay it as its own “Booking fee” line, apart from the card fee. Door sales are always yours.${live ? ' A change applies to tickets sold from now on.' : ''}`} />
      )}

      <Field label="Most tickets in one order" type="number" name="maxTicketsPerOrder" min={1} max={100} required
        inputMode="numeric"
        error={f.perOrderInvalid ? 'Between 1 and 100.' : null}
        value={form.maxTicketsPerOrder} onChange={set('maxTicketsPerOrder')} />
    </section>
  );
}

/**
 * One of the two admission choices, as a described radio.
 *
 * A radio rather than a styled button, so the pair is one group to a screen
 * reader and to the keyboard: arrow keys move between them and the legend is
 * read as the question. The whole block is the label, so the detail text is
 * part of what is announced rather than decoration beside it.
 */
function AdmissionChoice({ value, current, onChange, title, detail, icon }) {
  return (
    <label className="es-choice">
      <input type="radio" name="admissionType" value={value}
        checked={current === value} onChange={() => onChange({ target: { value } })} />
      <span className="es-choice__icon" aria-hidden="true"><NavIcon name={icon} size={22} /></span>
      <span className="text-sm">
        <span className="block font-semibold text-ink">{title}</span>
        <span className="block text-muted">{detail}</span>
      </span>
    </label>
  );
}

/**
 * The switches that are safe to flip at any stage — transfers, and how buyers
 * pay. Each is a real field on the event; none is decoration.
 *
 * NO PAYMENT SWITCHES ON A FREE EVENT. `event.needs.payment` is false when
 * every ticket type is free — derived from the prices by the API, never from a
 * flag here, so this card and the submit endpoint cannot disagree about whether
 * a payment method is required. A note replaces them rather than nothing, so an
 * organizer who expected to set up payment is told why there is nothing to set.
 */
export function QuickSettings({ f }) {
  const { event, form, setForm, listing, organizer, asAdmin } = f;
  if (listing) {
    return (
      <section className="es-dcard" aria-label="Quick settings">
        <CardHead icon="settings" title="Quick settings" lede="Common event configurations." />
        <div className="es-qset">
          <div className="es-qset__row">
            <NavIcon name="eye" size={20} />
            <span className="es-qset__text">
              <b>Display only (showcase)</b>
              <small>A listing: shown on Eventsli, with no tickets sold here.</small>
            </span>
          </div>
        </div>
      </section>
    );
  }
  const free = event.needs && !event.needs.payment;
  // An admin edits on the organizer's behalf; the API checks nothing it would
  // check for them (eventController.update), so the switches are open.
  const stripeReady = Boolean(asAdmin || organizer?.payments?.stripeReady);
  const cardAvailable = organizer?.payments?.cardAvailable;
  const manualReady = Boolean(asAdmin) || organizer?.payments?.manualMethods > 0;
  return (
    <section className="es-dcard" aria-label="Quick settings">
      <CardHead icon="settings" title="Quick settings" lede="Common event configurations." />
      <div className="es-qset">
        <Switch icon="refresh" label="Allow ticket transfers" detail="Once per ticket. The old QR code stops working."
          checked={form.allowTicketTransfer} onChange={(v) => setForm((x) => ({ ...x, allowTicketTransfer: v }))} />
        {/* The app's Resend page and "email my tickets again" obey this (2026-12-03). */}
        <Switch icon="mail" label="Let buyers resend their tickets" detail="Buyers can have their tickets emailed again, to the address they booked with. Turn off if you send tickets yourself."
          checked={form.allowTicketResend} onChange={(v) => setForm((x) => ({ ...x, allowTicketResend: v }))} />
        {/* Who each ticket is for (2026-11-19): asked at checkout on orders of two or more. */}
        <div className="es-qset__row">
          <NavIcon name="users" size={20} />
          <span className="es-qset__text">
            <b id="qset-holders">Name on each ticket</b>
            <small>On orders of two or more tickets, ask who each ticket is for. One-ticket orders use the buyer&rsquo;s name{form.holderDetails === 'full' ? ', which must then include a last name' : ''}.</small>
          </span>
          <select className="es-input es-qset__select" aria-labelledby="qset-holders" value={form.holderDetails}
            onChange={(e) => setForm((x) => ({ ...x, holderDetails: e.target.value }))}>
            {/* 2026-11-24: the organizer may require both names on every ticket. */}
            <option value="full">First and last name required</option>
            <option value="required">First name required</option>
            <option value="optional">Ask, but optional</option>
            <option value="off">Don&rsquo;t ask</option>
          </select>
        </div>
        {free ? (
          <div className="es-qset__row">
            <NavIcon name="ticket" size={20} />
            <span className="es-qset__text">
              <b>Every ticket is free</b>
              <small>Nothing to set up for payment. Price any ticket type above zero and the payment options appear here.</small>
            </span>
          </div>
        ) : (
          <>
            <Switch icon="card" label="Card payments (Stripe)"
              detail={stripeReady ? 'Buyers pay by card at checkout.' : cardAvailable === false ? 'Not available in your country yet.' : 'Connect Stripe first.'}
              checked={form.acceptsStripe}
              // Turning one OFF is always allowed; turning one ON needs it set up.
              available={stripeReady || form.acceptsStripe}
              onChange={(v) => setForm((x) => ({ ...x, acceptsStripe: v }))} />
            <Switch icon="cash" label="Manual payments"
              detail={manualReady ? 'e-Transfer, bank transfer or cash, as you set them up.' : 'Add a manual payment method first.'}
              checked={form.acceptsManual}
              available={manualReady || form.acceptsManual}
              onChange={(v) => setForm((x) => ({ ...x, acceptsManual: v }))} />
            {/* Phase 2: how long a buyer who reserves has to pay you. */}
            {form.acceptsManual && organizer?.payments?.offlineCheckout && (
              <label className="fx-stack fx-stack--sm gap-1.5 text-sm text-ink">
                Hours buyers have to pay you (optional)
                <input className="es-input es-nums" type="number" min={1} max={336} step={1} inputMode="numeric"
                  placeholder="Platform default" value={form.offlinePaymentHours ?? ''}
                  onChange={(e) => setForm((x) => ({ ...x, offlinePaymentHours: e.target.value }))} />
                <span className="text-xs text-subtle">Unpaid reservations end after this, and never later than shortly before the event.</span>
              </label>
            )}
            {!form.acceptsStripe && !form.acceptsManual && (
              <p className="text-xs text-danger">Choose at least one way to pay before submitting this event.</p>
            )}
            <Link href="/organizer/payments" className="es-dcard__link">Manage payment methods <NavIcon name="arrow" size={16} /></Link>
          </>
        )}
      </div>
    </section>
  );
}

/** One setting as a row, with the product's own switch (`.es-switch`, as on Promo codes). */
function Switch({ icon, label, detail, checked, onChange, available = true }) {
  const id = `qset-${label.replace(/\W+/g, '-').toLowerCase()}`;
  return (
    <div className="es-qset__row" aria-disabled={!available || undefined}>
      <NavIcon name={icon} size={20} />
      <span className="es-qset__text">
        <b id={id}>{label}</b>
        <small>{detail}</small>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={id}
        className="es-switch"
        disabled={!available}
        onClick={() => onChange(!checked)}
      >
        <span aria-hidden className="es-switch__track"><span className="es-switch__thumb" /></span>
      </button>
    </div>
  );
}

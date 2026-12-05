'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import { post } from '../../../utils/apiClient';
import { useToast } from '../../../components/ui/Toast';
import FormError from '../../../components/forms/FormError';
import SubmitButton from '../../../components/forms/SubmitButton';
import NavIcon from '../../../components/shell/NavIcon';
import FeeSummary from './FeeSummary';
import SubmitReview from './SubmitReview';
import { isComingSoon } from '../../../lib/comingSoon';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * Going on sale: accept the terms, then submit for review.
 *
 * BRD §16 — an organizer SUBMITS; only an admin publishes. `draft → published`
 * does not exist as an edge, so there is no button here that could create it.
 *
 * BRD §21 — the organizer sees every amount they bear and accepts the terms,
 * recorded against a version, before the event can be submitted.
 *
 * THE BUG THIS SCREEN HAD. "Accept and continue" recorded the acceptance, then
 * re-read the event — whose `termsAccepted` came from a column only Submit
 * wrote. So the terms box came straight back, Submit stayed disabled, and
 * accepting looked like it did nothing, however many times it was clicked.
 * The API now stamps the event when the terms are accepted and returns it; this
 * component hands that event straight to the page (`onChanged(event)`), so the
 * next step unlocks from the server's own answer rather than a second guess.
 *
 * The fees are shown HERE, beside the checkbox that agrees to them, rather than
 * further down the overview where they used to be.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default function ReviewActions({ event, onChanged, buildReady = true }) {
  const toast = useToast();
  const agreeId = useId();
  const contentId = useId();
  const [agreed, setAgreed] = useState(false);
  // The content rule (2026-12-04): confirmed once per event, beside the terms.
  const [contentOk, setContentOk] = useState(false);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  /**
   * SUBMIT NOW OPENS A REVIEW, IT DOES NOT SEND.
   *
   * The event goes to Eventsli from inside the dialog, after the organizer has
   * seen the details, every fee, what a buyer pays and what they are left with,
   * and ticked a box saying so. Nothing else about the two steps above changed.
   */
  const [reviewing, setReviewing] = useState(false);

  /**
   * A COMING-SOON TEASER (2026-11-17) goes through this panel twice: once to
   * publish the teaser, and once, live, to OPEN TICKET SALES — the same two
   * steps (terms, then a reviewed confirm), against `/open-sales`.
   */
  const teaser = isComingSoon(event);
  const opening = teaser && event.status === 'published';
  const canSubmit = opening ? !event.launchRequestedAt : ['draft', 'rejected'].includes(event.status);
  const termsAccepted = Boolean(event.review?.termsAccepted);
  // An older API without the flag: never ask for something it cannot record.
  const contentDeclared = event.review?.contentDeclared !== false;
  const accepted = termsAccepted && contentDeclared;

  async function acceptTerms() {
    setBusy('terms');
    setError(null);
    try {
      // The content question first: a refusal there must not leave the terms
      // half-recorded behind a step that still shows as open.
      let latest = null;
      if (!contentDeclared) {
        const declared = await post(`/events/${event.id}/content-declaration`, {
          alcohol: false, gambling: false, adult: false, drugs: false,
        }, { noRedirect: true });
        latest = declared?.event || null;
      }
      if (!termsAccepted) {
        const result = await post(`/events/${event.id}/accept-terms`, undefined, { noRedirect: true });
        toast.success(`Recorded against version ${result?.version ?? '—'} of the organizer agreement.`, {
          title: 'Terms accepted',
        });
        latest = result?.event || latest;
      } else {
        toast.success('Thanks for confirming the content guidelines.', { title: 'Confirmed' });
      }
      onChanged?.(latest);
    } catch (err) {
      setError(err);
      // A refusal usually means this page is behind the server — re-read it.
      if (err?.code === 'CONFLICT') onChanged?.();
    } finally {
      setBusy(null);
    }
  }

  // Older API without the flag: say what it always said.
  const direct = event.requiresApproval === false;

  async function submit() {
    setBusy('submit');
    setError(null);
    try {
      const updated = await post(`/events/${event.id}/${opening ? 'open-sales' : 'submit'}`, undefined, { noRedirect: true });
      // Closed only once the server has taken it. A dialog that closes on the
      // click and fails behind the page is how somebody believes an event was
      // submitted that never was.
      setReviewing(false);
      if (opening) {
        toast.success(updated?.salesOpenedDirectly
          ? 'Tickets are on sale. Everyone who asked to be told is being emailed now.'
          : 'Eventsli approves ticket sales next — usually within a day. Your coming-soon page stays live meanwhile.', {
          title: updated?.salesOpenedDirectly ? 'Ticket sales open' : 'Sent for approval',
        });
      } else if (updated?.heldForContentCheck) {
        // The content rule's check found something worth a second look. Not a
        // refusal: a person reads it, usually within a day.
        toast.success('Eventsli checks every event against its content guidelines, and this one needs a quick look from our team first. You will get an email either way, usually within a day.', {
          title: 'Sent for a quick check',
        });
      } else if (updated?.publishedDirectly && teaser) {
        toast.success('Your coming-soon page is live. Share it — people can ask to be told when tickets go on sale.', {
          title: 'Published',
        });
      } else if (updated?.publishedDirectly) {
        toast.success('It is live on Eventsli now. Eventsli reviews new events afterwards and emails you if anything needs to change.', {
          title: 'Published',
        });
      } else {
        toast.success('Eventsli reviews it next — usually within a day. You will get an email either way.', {
          title: 'Submitted for review',
        });
      }
      onChanged?.(updated);
    } catch (err) {
      setError(err);
      // New terms published since the page loaded, or an edit elsewhere: the
      // re-read brings the terms step back rather than leaving a dead button.
      // The dialog closes with it — what it is showing has just been overtaken,
      // and the step the organizer now has to repeat is on the page behind it.
      if (['TERMS_NOT_ACCEPTED', 'CONTENT_NOT_DECLARED', 'CONFLICT'].includes(err?.code)) {
        setReviewing(false);
        onChanged?.();
      }
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="es-card fx-stack fx-stack--sm p-5" aria-labelledby={`${agreeId}-title`}>
      <div className="es-panel-head">
        <h2 id={`${agreeId}-title`} className="es-panel-head__title">
          {opening ? 'Opening ticket sales' : teaser ? 'Going live' : 'Going on sale'}
        </h2>
        {canSubmit && (
          <span className="es-status" data-tone={!buildReady ? 'muted' : accepted ? 'success' : 'neutral'}>
            {!buildReady ? 'Not yet' : accepted ? 'Ready to submit' : 'Step 1 of 2'}
          </span>
        )}
      </div>

      {/* Nothing to agree to yet. The fees and the Submit button used to fill
          half a phone screen on a draft with no tickets, and the one button
          that worked sent an empty event to review. */}
      {canSubmit && !buildReady && !accepted && (
        <p className="text-sm text-muted">
          {teaser && !opening
            ? 'This unlocks once the event has its city and a cover image. Then you review the fees that will apply, accept the terms and publish — two taps.'
            : 'This unlocks once the event has its ticket types, seating map and a way to pay. Then you review the fees, accept the terms and send it to Eventsli — two taps.'}
        </p>
      )}

      {canSubmit && (buildReady || accepted) && (
        <ol className="es-steps">
          <li className="es-steps__item" data-state={accepted ? 'done' : 'current'}>
            <span className="es-steps__marker" aria-hidden="true">
              {accepted ? <NavIcon name="tick" size={16} /> : '1'}
            </span>
            <div className="es-steps__body">
              <p className="es-steps__title">
                Review the fees and accept the terms
                {accepted && <span className="sr-only"> — done</span>}
              </p>

              {accepted && (
                <p className="text-sm text-muted">
                  Content confirmed against the{' '}
                  <Link href="/guidelines" target="_blank" rel="noreferrer" className="text-accent hover:text-accent-hover">
                    content guidelines<span className="sr-only"> (opens in a new tab)</span>
                  </Link>.
                </p>
              )}

              {accepted ? (
                <p className="text-sm text-muted">
                  Accepted for this event.{' '}
                  <Link href="/terms/organizer" target="_blank" rel="noreferrer" className="text-accent hover:text-accent-hover">
                    Read the agreement<span className="sr-only"> (opens in a new tab)</span>
                  </Link>
                </p>
              ) : (
                <>
                  {termsAccepted ? (
                    // Terms already agreed (an event started before the content
                    // rule): only the content question is left.
                    <p className="text-sm text-muted">Terms accepted. One more thing before this event can go live:</p>
                  ) : (
                  <>
                  <p className="text-sm text-muted">
                    What Eventsli charges on this event. Rates are set by Eventsli; who pays the
                    payment fee is yours to choose in the details below.
                  </p>
                  <div className="rounded-(--es-radius-md) bg-bg-sunken px-4 py-3">
                    <FeeSummary event={event} compact />
                  </div>
                  <label htmlFor={agreeId} className="es-check">
                    <input
                      id={agreeId}
                      type="checkbox"
                      className="es-check__box"
                      checked={agreed}
                      onChange={(e) => setAgreed(e.target.checked)}
                    />
                    <span className="text-sm text-ink">
                      I have read the{' '}
                      <Link href="/terms/organizer" target="_blank" rel="noreferrer" className="text-accent underline underline-offset-2 hover:text-accent-hover">
                        organizer agreement<span className="sr-only"> (opens in a new tab)</span>
                      </Link>{' '}
                      and accept these fees for this event.
                    </span>
                  </label>
                  </>
                  )}
                  {!contentDeclared && (
                    <label htmlFor={contentId} className="es-check">
                      <input
                        id={contentId}
                        type="checkbox"
                        className="es-check__box"
                        checked={contentOk}
                        onChange={(e) => setContentOk(e.target.checked)}
                      />
                      <span className="text-sm text-ink">
                        This event is not built around alcohol, gambling, adult content or drugs, as the{' '}
                        <Link href="/guidelines" target="_blank" rel="noreferrer" className="text-accent underline underline-offset-2 hover:text-accent-hover">
                          content guidelines<span className="sr-only"> (opens in a new tab)</span>
                        </Link>{' '}
                        describe. Events like that can’t be listed on Eventsli.
                      </span>
                    </label>
                  )}
                  <div>
                    <SubmitButton
                      type="button"
                      busy={busy === 'terms'}
                      busyLabel="Recording…"
                      disabled={(!termsAccepted && !agreed) || (!contentDeclared && !contentOk) || busy === 'submit'}
                      onClick={acceptTerms}
                    >
                      {termsAccepted ? 'Confirm' : 'Accept terms'}
                    </SubmitButton>
                  </div>
                </>
              )}
            </div>
          </li>

          <li className="es-steps__item" data-state={accepted ? 'current' : 'upcoming'}>
            <span className="es-steps__marker" aria-hidden="true">2</span>
            <div className="es-steps__body">
              {/* Publish first, review after (2026-11-03) unless the platform
                  requires approval — the API says which (`requiresApproval`). */}
              <p className="es-steps__title">
                {opening ? 'Open ticket sales' : direct ? (teaser ? 'Publish coming soon' : 'Publish') : 'Submit for review'}
              </p>
              <p className="text-sm text-muted">
                {opening ? (direct
                  ? 'Tickets go on sale as soon as you confirm, and everyone on your notify list is emailed.'
                  : 'Eventsli approves ticket sales first. Your coming-soon page stays live while it does, and everyone on your notify list is emailed once they open.')
                  : teaser && direct ? 'It goes live as soon as you confirm, with a “Notify me” button instead of tickets.'
                  : direct
                  ? (event.status === 'rejected'
                    ? 'Publish it again once you have made the changes Eventsli asked for.'
                    : 'It goes live as soon as you confirm. Eventsli reviews new events afterwards and emails you if anything needs to change.')
                  : (event.status === 'rejected'
                    ? 'Submit it again once you have made the changes Eventsli asked for.'
                    : 'Eventsli reviews every event before it goes on sale. It usually takes a day.')}
                {' '}Nothing {direct ? 'goes live' : 'is sent'} until you have read the summary and confirmed it.
              </p>
              <div>
                <button
                  type="button"
                  className="es-btn es-btn--primary"
                  disabled={!accepted || !buildReady || Boolean(busy)}
                  onClick={() => { setError(null); setReviewing(true); }}
                >
                  {opening
                    ? 'Review and open sales'
                    : direct
                      ? (event.status === 'rejected' ? 'Review and publish again' : 'Review and publish')
                      : (event.status === 'rejected' ? 'Review and submit again' : 'Review and submit')}
                </button>
              </div>
              {!buildReady
                ? <p className="text-xs text-subtle">Finish the steps in the checklist first — Eventsli needs to see what you are selling.</p>
                : !accepted && <p className="text-xs text-subtle">Accept the terms first.</p>}
            </div>
          </li>
        </ol>
      )}

      {event.status === 'pending_review' && (
        <div className="es-notice es-notice--info">
          <p>With Eventsli for review.</p>
          <p>You will get an email either way. Editing the details takes it out of the queue until you submit again.</p>
        </div>
      )}

      {opening && event.launchRequestedAt && (
        <div className="es-notice es-notice--info">
          <p>Waiting for Eventsli to approve ticket sales.</p>
          <p>Your coming-soon page stays live. Editing the details takes the request back — open sales again afterwards.</p>
        </div>
      )}

      {event.status === 'published' && !teaser && (
        <div className="es-notice es-notice--info">
          <p>On sale.</p>
          <p>Prices are locked for any ticket type that has already sold — buyers get what they paid for.</p>
        </div>
      )}

      <FormError error={error} />

      {error?.code === 'PAYMENT_METHOD_REQUIRED' && (
        <div className="fx-row">
          <Link href="/organizer/payments" className="es-btn es-btn--secondary es-btn--sm">Set up payment methods</Link>
          {/* The payment choice is a field in the details form, which is a
              screen of its own now — this used to be an anchor to a section of
              the page it is written on. */}
          <Link href={`/organizer/events/${event.id}/details`} className="es-btn es-btn--ghost es-btn--sm">
            Choose this event&rsquo;s payment option
          </Link>
        </div>
      )}

      {/* Mounted only while open, so the preview is fetched when it is asked
          for and the dialog cannot hold a stale copy of the fees behind a
          closed door. */}
      {reviewing && (
        <SubmitReview
          eventId={event.id}
          busy={busy === 'submit'}
          error={error}
          onClose={() => setReviewing(false)}
          onConfirm={submit}
        />
      )}

      {/* BRD §17 — the organizer cannot cancel an event; they request it with
          "Request cancellation" at the top of the page, and Eventsli decides. */}
    </section>
  );
}

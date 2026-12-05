'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { post } from '../../utils/apiClient';
import FormError from '../../components/forms/FormError';
import SubmitButton from '../../components/forms/SubmitButton';

/**
 * "Report this event" — the public half of the content rule (2026-12-04).
 *
 * Anyone, signed in or not, can say an event breaks the content guidelines.
 * The report goes to Admin › Content rule; the organizer is not told who sent
 * it (POST /public/events/:slug/report, services/contentModeration.js).
 *
 * A quiet text link at the end of the page, not a button: almost nobody needs
 * it, and the few who do will look for it there.
 */
const REASONS = [
  ['alcohol', 'It’s built around alcohol'],
  ['gambling', 'It’s about gambling or betting'],
  ['adult', 'It has sexual or adult content'],
  ['drugs', 'It involves drugs'],
  ['other', 'Something else breaks the guidelines'],
];

export default function ReportEvent({ slug, title }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="fx-row fx-row--center pt-2">
      <button type="button" className="text-xs text-subtle underline underline-offset-2 hover:text-ink" onClick={() => setOpen(true)}>
        Report this event
      </button>
      {open && <ReportDialog slug={slug} title={title} onClose={() => setOpen(false)} />}
    </div>
  );
}

function ReportDialog({ slug, title, onClose }) {
  const ref = useRef(null);
  const titleId = useId();
  const detailsId = useId();
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return undefined;
    const opener = document.activeElement;
    if (typeof dialog.showModal === 'function' && !dialog.open) dialog.showModal();
    else dialog.setAttribute('open', '');
    return () => {
      if (dialog.open && typeof dialog.close === 'function') dialog.close();
      if (opener?.isConnected && typeof opener.focus === 'function') opener.focus({ preventScroll: true });
    };
  }, []);

  async function submit(e) {
    e.preventDefault();
    if (!reason || busy) return;
    setBusy(true);
    setError(null);
    try {
      await post(`/public/events/${encodeURIComponent(slug)}/report`, {
        reason, details: details.trim() || null,
      }, { noRedirect: true });
      setSent(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={ref}
      className="es-dialog"
      aria-labelledby={titleId}
      onCancel={(e) => { e.preventDefault(); if (!busy) onClose(); }}
    >
      {sent ? (
        <div>
          <div className="es-dialog__body">
            <h2 id={titleId} className="text-lg text-ink">Thanks for telling us</h2>
            <p className="text-sm text-muted">
              Our team will look at this event against the{' '}
              <Link href="/guidelines" className="text-accent underline">content guidelines</Link>.
              The organizer won’t be told who reported it.
            </p>
          </div>
          <div className="es-dialog__actions">
            <button type="button" className="es-btn es-btn--primary" onClick={onClose}>Done</button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit}>
          <div className="es-dialog__body">
            <h2 id={titleId} className="text-lg text-ink">Report this event</h2>
            <p className="text-sm text-muted">
              {title ? <>What’s wrong with <strong className="text-ink">{title}</strong>? </> : 'What’s wrong? '}
              Eventsli doesn’t allow events built around alcohol, gambling, adult content or drugs.{' '}
              <Link href="/guidelines" target="_blank" rel="noreferrer" className="text-accent underline">
                Read the guidelines<span className="sr-only"> (opens in a new tab)</span>
              </Link>
            </p>

            <fieldset className="fx-stack fx-stack--sm gap-1.5">
              <legend className="sr-only">Reason</legend>
              {REASONS.map(([value, label]) => (
                <label key={value} className="es-check">
                  <input
                    type="radio"
                    name="report-reason"
                    className="es-check__box"
                    value={value}
                    checked={reason === value}
                    onChange={() => setReason(value)}
                  />
                  <span className="text-sm text-ink">{label}</span>
                </label>
              ))}
            </fieldset>

            <div className="fx-stack fx-stack--sm gap-1.5">
              <label htmlFor={detailsId} className="text-sm text-ink">Anything else we should know? <span className="text-subtle">(optional)</span></label>
              <textarea
                id={detailsId}
                rows={3}
                className="es-input py-2"
                value={details}
                maxLength={1000}
                onChange={(e) => setDetails(e.target.value)}
              />
            </div>
            <FormError error={error} />
          </div>

          <div className="es-dialog__actions">
            <button type="button" className="es-btn es-btn--secondary" onClick={onClose} disabled={busy}>Cancel</button>
            <SubmitButton busy={busy} busyLabel="Sending…" disabled={!reason}>Send report</SubmitButton>
          </div>
        </form>
      )}
    </dialog>
  );
}

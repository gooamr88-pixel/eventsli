'use client';

import { useState } from 'react';
import { del, post } from '../../../utils/apiClient';
import { useApi } from '../../../hooks/useApi';
import { useToast } from '../../../components/ui/Toast';
import { useConfirm } from '../../../components/ui/Confirm';
import { Panel } from '../../../components/ui/Page';
import { ErrorNotice, Notice } from '../../../components/Feedback';
import FormError from '../../../components/forms/FormError';
import { factLines } from '../../../lib/dayGuide';

/**
 * The organizer's Event Day guide, as an admin moderates it (2026-12-04
 * review). The guide goes live without review — it changes no price or term,
 * and the content rule screens every word — so this is the way to take
 * misleading or inappropriate words down AT ONCE:
 *
 *   Hide guide     the whole guide, from the event page and every ticket
 *                  holder's Event Day page, with a reason the organizer sees
 *   Remove (tip)   one tip, the rest kept
 *   Show again     after the organizer has put it right
 *
 * Phones that saved the Event Day page drop the hidden words the next time
 * they open it with a signal. Every action is in the audit log.
 */
export default function DayGuidePanel({ eventId }) {
  const toast = useToast();
  const confirm = useConfirm();
  const { data, error, loading, reload } = useApi(`/admin/events/${eventId}/day-guide`);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState(null);

  if (loading) return <Panel icon="sparkle" title="Event day guide"><p className="text-sm text-muted">Loading…</p></Panel>;
  if (error) return <Panel icon="sparkle" title="Event day guide"><ErrorNotice error={error} onRetry={reload} /></Panel>;

  const g = data?.guide;
  if (!g || g.empty) {
    return (
      <Panel icon="sparkle" title="Event day guide">
        <p className="text-sm text-muted">The organizer hasn’t written one.</p>
      </Panel>
    );
  }

  async function run(fn, done) {
    setBusy(true);
    setActionError(null);
    try {
      await fn();
      toast.success(done);
      reload();
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(false);
    }
  }

  async function hide() {
    const answer = await confirm({
      title: 'Hide this event day guide?',
      body: <p>Visitors and ticket holders stop seeing all of it straight away: doors time, entrance, facts and tips. The organizer sees your reason.</p>,
      confirmLabel: 'Hide guide',
      tone: 'danger',
      reason: { label: 'Why? The organizer sees this.', minLength: 3, maxLength: 300 },
    });
    if (!answer) return;
    await run(() => post(`/admin/events/${eventId}/day-guide/hide`, { reason: answer.reason }), 'Guide hidden.');
  }

  async function show() {
    const ok = await confirm({
      title: 'Show the guide again?',
      body: <p>Check the organizer has corrected it. Ticket holders see it the next time their Event Day page loads.</p>,
      confirmLabel: 'Show again',
    });
    if (!ok) return;
    await run(() => post(`/admin/events/${eventId}/day-guide/show`), 'Guide shown again.');
  }

  async function removeTip(i, text) {
    const ok = await confirm({
      title: 'Remove this tip?',
      body: <p>“{text}” is deleted for everyone. The organizer’s other tips stay.</p>,
      confirmLabel: 'Remove tip',
      tone: 'danger',
    });
    if (!ok) return;
    await run(
      () => del(`/admin/events/${eventId}/day-guide/tips/${i}`, { body: JSON.stringify({ expected: text }) }),
      'Tip removed.',
    );
  }

  const facts = factLines(g.facts, 'en');
  const entrance = [g.entrance?.en, g.entrance?.ar].filter(Boolean).join(' · ');
  const dress = [g.dressCode?.en, g.dressCode?.ar].filter(Boolean).join(' · ');

  return (
    <Panel icon="sparkle" title="Event day guide">
      {g.hidden ? (
        <Notice tone="danger" title="Hidden by Eventsli">
          <p>{g.hidden.reason || 'No reason given.'}</p>
          {g.updatedAt && Date.parse(g.updatedAt) > Date.parse(g.hidden.at)
            ? <p>The organizer has edited it since. Check it before showing it again.</p> : null}
        </Notice>
      ) : null}
      {g.timesOutdated ? (
        <Notice tone="warning" title="Times out of date">
          <p>The event moved after the guide was written, so its doors or last-entry time isn’t shown.</p>
        </Notice>
      ) : null}

      <dl className="fx-stack fx-stack--sm text-sm">
        {entrance ? <div><dt className="text-muted">Entrance</dt><dd className="fx-break">{entrance}</dd></div> : null}
        {dress ? <div><dt className="text-muted">Dress code</dt><dd className="fx-break">{dress}</dd></div> : null}
        {facts.length ? <div><dt className="text-muted">Facts</dt><dd>{facts.map((f) => f.text).join(' · ')}</dd></div> : null}
      </dl>

      {g.tips.length ? (
        <ol className="fx-stack fx-stack--sm text-sm">
          {g.tips.map((tip, i) => {
            const text = tip.text || tip.textAr || '';
            return (
              <li key={`${i}-${text}`} className="fx-row fx-row--between">
                <span className="fx-break fx-min0">
                  {i + 1}. {tip.text || tip.textAr}
                  {tip.text && tip.textAr ? <span className="text-muted" dir="rtl"> · {tip.textAr}</span> : null}
                </span>
                <button type="button" className="es-btn es-btn--ghost es-btn--sm" disabled={busy} onClick={() => removeTip(i, text)}>
                  Remove
                </button>
              </li>
            );
          })}
        </ol>
      ) : null}

      <FormError error={actionError} />
      <div className="fx-row">
        {g.hidden ? (
          <button type="button" className="es-btn es-btn--primary es-btn--sm" disabled={busy} onClick={show}>Show again</button>
        ) : (
          <button type="button" className="es-btn es-btn--danger es-btn--sm" disabled={busy} onClick={hide}>Hide guide</button>
        )}
      </div>
    </Panel>
  );
}

'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { get, post, del } from '../../utils/apiClient';
import { setAuthUser } from '../../hooks/useAuth';
import Field from '../../components/forms/Field';
import FormError from '../../components/forms/FormError';
import NavIcon from '../../components/shell/NavIcon';

/**
 * Delete my account (2026-12-04) — the website's twin of the app's Settings
 * row, for Apple App Review 5.1.1(v) and for anyone who signed up here.
 *
 *   GET    /me/account-deletion          blockers, upcoming tickets, what goes /
 *                                        stays, and how this account proves it
 *   POST   /me/account-deletion/code     email a 6-digit code
 *   POST   /me/account-deletion/verify   { password } | { code } → a 10-minute
 *                                        token for this session
 *   DELETE /me                           { confirm: 'DELETE', keepTickets,
 *                                          verificationToken }
 *
 * A signed-in browser alone cannot delete the account (owner, 2026-12-04): the
 * password — or an emailed code, the only way for a Google-only account — is
 * asked for first, and DELETE typed is the final, explicit confirmation.
 * The deleted / kept lists are the server's (backend utils/accountDeletion.js),
 * so the words a person agrees to are the words the database function enacts.
 */
export default function DeleteAccount() {
  const [check, setCheck] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  async function open() {
    setLoading(true);
    setError(null);
    try {
      setCheck(await get('/me/account-deletion', { cache: 'no-store', noRedirect: true }));
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="es-card es-sec-card" aria-labelledby="sec-delete">
      <div className="fx-row fx-row--between items-start">
        <div className="es-sec-head">
          <span className="es-sec-head__icon" aria-hidden="true"><NavIcon name="trash" size={28} /></span>
          <div className="fx-min0">
            <h2 id="sec-delete" className="es-sec-head__title">Delete your account</h2>
            <p className="es-sec-head__desc">Remove your account and personal details from Eventsli. Tickets you bought stay valid.</p>
          </div>
        </div>
        <button
          type="button"
          onClick={open}
          disabled={loading}
          aria-busy={loading || undefined}
          className="es-btn es-btn--ghost es-btn--sm text-danger whitespace-nowrap"
        >
          {loading ? 'Checking…' : 'Delete account'}
        </button>
      </div>
      <FormError error={error} />
      {check && <DeleteAccountDialog initial={check} onClose={() => setCheck(null)} />}
    </section>
  );
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function DeleteAccountDialog({ initial, onClose }) {
  const ref = useRef(null);
  const titleId = useId();
  const [check, setCheck] = useState(initial);
  const hasPassword = Boolean(check.verification?.hasPassword);
  const [mode, setMode] = useState(hasPassword ? 'password' : 'code');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [codeSentTo, setCodeSentTo] = useState(null);
  const [sending, setSending] = useState(false);
  const [proof, setProof] = useState(null);
  const [typed, setTyped] = useState('');
  const [keepTickets, setKeepTickets] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return undefined;
    if (typeof dialog.showModal === 'function' && !dialog.open) dialog.showModal();
    else dialog.setAttribute('open', '');
    return () => { if (dialog.open && typeof dialog.close === 'function') dialog.close(); };
  }, []);

  const word = check.confirmWord || 'DELETE';
  const upcoming = check.upcomingTickets > 0;
  const proofTyped = proof || (mode === 'password' ? password.length > 0 : code.replace(/\D/g, '').length === 6);
  const ready = proofTyped && typed.trim().toUpperCase() === word && (!upcoming || keepTickets);

  async function emailCode() {
    setSending(true);
    setError(null);
    try {
      const r = await post('/me/account-deletion/code', undefined, { noRedirect: true });
      setCodeSentTo(r?.to || check.verification?.codeTo || 'your email');
    } catch (err) {
      setError(err);
    } finally {
      setSending(false);
    }
  }

  async function confirm(e) {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      // 1. Prove it is you (once; the token lasts 10 minutes).
      let verificationToken = proof;
      if (!verificationToken) {
        const r = await post('/me/account-deletion/verify',
          mode === 'password' ? { password } : { code }, { noRedirect: true });
        verificationToken = r.verificationToken;
        setProof(verificationToken);
        setPassword('');
      }
      // 2. Delete, with the typed word as the final confirmation.
      const result = await del('/me', {
        body: JSON.stringify({ confirm: typed.trim(), keepTickets: upcoming && keepTickets, verificationToken }),
        noRedirect: true,
      });
      setDone(result || { deleted: true });
    } catch (err) {
      // Tickets bought since the dialog opened: show the numbers and ask.
      if (err?.code === 'HAS_UPCOMING_TICKETS' && err?.meta?.check) {
        setCheck((c) => ({ ...err.meta.check, verification: c.verification }));
        setKeepTickets(false);
      }
      // The 10 minutes ran out: ask for the password or a code again.
      if (err?.code === 'VERIFICATION_REQUIRED') { setProof(null); setCode(''); }
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  function leave() {
    // The server ended every session and cleared the cookie; the page's own
    // idea of who is signed in goes too, with a hard navigation.
    setAuthUser(null);
    // A hard navigation on purpose, as Security.jsx's sign-out: a soft one
    // keeps useAuth's module-level store and the page would still say who
    // you were.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign('/');
  }

  const cancel = (e) => { e?.preventDefault?.(); if (done) leave(); else if (!busy) onClose(); };

  return (
    <dialog ref={ref} className="es-dialog es-dialog--wide" aria-labelledby={titleId} onCancel={cancel}>
      {done ? (
        <>
          <div className="es-dialog__body">
            <h2 id={titleId} className="text-lg text-ink">Your account is deleted</h2>
            <p className="text-sm text-muted">
              You are signed out on every device.
              {done.upcomingTickets > 0
                ? ' Your tickets stay valid — use the copies in your email to get in.'
                : ' Thank you for using Eventsli.'}
            </p>
          </div>
          <div className="es-dialog__actions">
            <button type="button" className="es-btn es-btn--primary" onClick={leave}>Go to the homepage</button>
          </div>
        </>
      ) : !check.canDelete ? (
        <>
          <div className="es-dialog__body">
            <h2 id={titleId} className="text-lg text-ink">This account can’t be deleted here</h2>
            <p className="text-sm text-muted">{check.blockerMessage || 'Contact support and we will close it for you.'}</p>
          </div>
          <div className="es-dialog__actions">
            <button type="button" className="es-btn es-btn--secondary" onClick={onClose}>Close</button>
            <Link className="es-btn es-btn--primary" href="/contact">Contact support</Link>
          </div>
        </>
      ) : (
        <form onSubmit={confirm}>
          <div className="es-dialog__body">
            <h2 id={titleId} className="text-lg text-ink">Delete your account?</h2>
            <div className="fx-stack fx-stack--sm text-sm">
              <div>
                <p className="font-medium text-ink">Deleted</p>
                <ul className="list-disc pl-5 text-muted">{check.deletes.map((l) => <li key={l}>{l}</li>)}</ul>
              </div>
              <div>
                <p className="font-medium text-ink">Kept</p>
                <ul className="list-disc pl-5 text-muted">{check.keeps.map((l) => <li key={l}>{l}</li>)}</ul>
              </div>
            </div>

            {upcoming && (
              <div role="note" className="rounded-(--es-radius-md) bg-accent-wash px-3 py-2.5 text-sm text-ink">
                <p className="font-medium">
                  You have {plural(check.upcomingTickets, 'ticket')} for {plural(Math.max(1, check.upcomingEvents), 'upcoming event')}.
                </p>
                <p>They stay valid after your account is deleted, but will no longer show in your account. Keep the copies in your email.</p>
                <label className="mt-2 flex items-start gap-2">
                  <input type="checkbox" checked={keepTickets} onChange={(e) => setKeepTickets(e.target.checked)} />
                  <span>I understand — delete my account anyway</span>
                </label>
              </div>
            )}

            <fieldset className="fx-stack fx-stack--sm">
              <legend className="font-medium text-ink">Confirm it’s you</legend>
              {proof ? (
                <p className="text-sm text-muted">Confirmed for the next 10 minutes.</p>
              ) : mode === 'password' ? (
                <>
                  <Field
                    label="Your password" type="password" name="currentPassword"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <button type="button" className="self-start text-sm text-accent" onClick={() => { setMode('code'); setError(null); }}>
                    Signed up with Google, or forgot it? Email me a code
                  </button>
                </>
              ) : (
                <>
                  <p className="text-sm text-muted">
                    {codeSentTo
                      ? `We sent a 6-digit code to ${codeSentTo}. It works for 10 minutes.`
                      : `We will email a 6-digit code to ${check.verification?.codeTo || 'the address on your account'}.`}
                  </p>
                  {codeSentTo && (
                    <Field
                      label="Code from the email" name="deletionCode" inputMode="numeric"
                      autoComplete="one-time-code" maxLength={7}
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                    />
                  )}
                  <span className="fx-row">
                    <button type="button" className="es-btn es-btn--secondary es-btn--sm" onClick={emailCode} disabled={sending} aria-busy={sending || undefined}>
                      {sending ? 'Sending…' : codeSentTo ? 'Send a new code' : 'Email me a code'}
                    </button>
                    {hasPassword && (
                      <button type="button" className="text-sm text-accent" onClick={() => { setMode('password'); setError(null); }}>
                        Use my password instead
                      </button>
                    )}
                  </span>
                </>
              )}
            </fieldset>

            <Field
              label={`Type ${word} to confirm`}
              name="confirmDelete"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
            <FormError error={error} />
          </div>
          <div className="es-dialog__actions">
            <button type="button" className="es-btn es-btn--secondary" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="submit" className="es-btn es-btn--danger" disabled={!ready || busy} aria-busy={busy || undefined}>
              {busy ? 'Deleting…' : 'Delete my account'}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}

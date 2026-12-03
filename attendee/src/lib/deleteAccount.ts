import { ApiError, messageFor } from '../api/client';
import { deleteAccount, verifyDeletion } from '../api/endpoints';
import type { AccountDeletionCheck } from '../api/types';

import { showDialog } from './dialog';

/**
 * Delete my account (2026-12-04) — Apple App Review 5.1.1(v). The screen is
 * app/delete-account.tsx; the steps that talk to the server are here, with no
 * React, so they are testable one by one.
 *
 *   1. prove()             the password, or the emailed code → a 10-minute
 *                          verification token for this session. A signed-in
 *                          phone alone cannot delete the account.
 *   2. confirmAndDelete()  the last question, in the app's own dialog (never
 *                          the system alert), then DELETE /me, then signed
 *                          out here, then "Your account is deleted".
 */
export type Proof = { password: string } | { code: string };

export type ProveResult =
  | { ok: true; verificationToken: string }
  | { ok: false; message: string; remaining?: number };

export async function prove(token: string, proof: Proof): Promise<ProveResult> {
  try {
    const r = await verifyDeletion(token, proof);
    return { ok: true, verificationToken: r.verificationToken };
  } catch (err) {
    const remaining = err instanceof ApiError && typeof err.meta?.remaining === 'number' ? err.meta.remaining : undefined;
    const tail = remaining !== undefined && remaining > 0 ? ` ${remaining} ${remaining === 1 ? 'try' : 'tries'} left.` : '';
    return { ok: false, message: `${messageFor(err)}${tail}`, remaining };
  }
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function ticketsTitle(upcomingTickets: number, upcomingEvents: number) {
  return `You have ${plural(upcomingTickets, 'ticket')} for ${plural(Math.max(1, upcomingEvents), 'upcoming event')}`;
}

export type DeleteHooks = {
  token: string;
  verificationToken: string;
  /** The person ticked "delete anyway" for their upcoming tickets. */
  keepTickets: boolean;
  onBusy?: (busy: boolean) => void;
  /** Signs this phone out — the server has already ended every session. */
  onDeleted: () => Promise<void> | void;
  /** Tickets were bought since the screen loaded: show them and ask again. */
  onNewTickets?: (check: AccountDeletionCheck) => void;
  /** The 10-minute proof ran out: ask for the password or a code again. */
  onProofExpired?: () => void;
};

/** The last question. Nothing is deleted unless "Delete my account" is tapped here. */
export function confirmAndDelete(hooks: DeleteHooks) {
  showDialog({
    title: 'Delete for good?',
    body: hooks.keepTickets
      ? 'This can’t be undone. You will be signed out on every phone and browser. Your tickets stay valid — keep the copies in your email.'
      : 'This can’t be undone. You will be signed out on every phone and browser.',
    icon: 'trash',
    actions: [
      { label: 'Delete my account', style: 'destructive', onPress: () => { void run(hooks); } },
      { label: 'Cancel', style: 'cancel' },
    ],
  });
}

async function run(hooks: DeleteHooks) {
  hooks.onBusy?.(true);
  try {
    const done = await deleteAccount(hooks.token, hooks.verificationToken, hooks.keepTickets);
    await hooks.onDeleted();
    showDialog({
      title: 'Your account is deleted',
      body: done.upcomingTickets > 0
        ? 'You are signed out. Your tickets stay valid — use the copies in your email.'
        : 'You are signed out. Thank you for using Eventsli.',
      icon: 'check',
      tone: 'neutral',
    });
  } catch (err) {
    if (err instanceof ApiError && err.code === 'HAS_UPCOMING_TICKETS') {
      const check = err.meta?.check as AccountDeletionCheck | undefined;
      if (check) hooks.onNewTickets?.(check);
      showDialog({
        title: check ? ticketsTitle(check.upcomingTickets, check.upcomingEvents) : 'You have upcoming tickets',
        body: 'They were bought since you opened this page. They stay valid after deletion — tick the box to go ahead. Nothing was changed.',
        icon: 'ticket',
      });
      return;
    }
    if (err instanceof ApiError && err.code === 'VERIFICATION_REQUIRED') {
      hooks.onProofExpired?.();
      showDialog({ title: 'Confirm it’s you again', body: 'Your confirmation lasts 10 minutes and has run out. Nothing was changed.', icon: 'lock' });
      return;
    }
    // "Nothing was changed" only when the server SAID no: a lost connection
    // may have lost the answer, not the request.
    const refused = err instanceof ApiError && err.status < 500;
    showDialog({
      title: 'Account not deleted',
      body: refused ? `${messageFor(err)} Nothing was changed.` : `${messageFor(err)} Open this page again to check before retrying.`,
      icon: 'alert',
    });
  } finally {
    hooks.onBusy?.(false);
  }
}

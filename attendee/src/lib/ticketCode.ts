import type { Ticket } from '../api/types';

/**
 * Whether the phone may draw a ticket's entry code (2026-12-04).
 *
 * The code is never proof of entry on its own: the door scans it against the
 * server (check_in_ticket_v2 refuses void, superseded, unpaid, cancelled and
 * already-used tickets), and an offline scanner logs any doubt as a conflict.
 * This only keeps the phone from showing an entry pass for a ticket it already
 * knows is dead: one given away, voided, or for a cancelled event. A saved
 * copy can still be older than the server's word, so the ticket screens also
 * say when the list was last updated.
 */
export type NoCode = 'given' | 'void' | 'cancelled';

export const NO_CODE: Record<NoCode | 'none', string> = {
  given: 'You gave this ticket to someone else. Its code is theirs now.',
  void: 'This ticket was cancelled and will not get you in.',
  cancelled: 'This event was cancelled, so this ticket has no entry code.',
  none: 'This ticket has no code yet.',
};

/** Why a ticket shows no entry code, or null when it may show one. */
export function noCodeReason(t: Pick<Ticket, 'status' | 'transferredAway'>, eventCancelled: boolean): NoCode | null {
  if (t.transferredAway) return 'given';
  if (t.status === 'void') return 'void';
  if (eventCancelled) return 'cancelled';
  return null;
}

/** The code to draw, or null: the server's token only while the ticket can still get in. */
export function drawableCode(t: Pick<Ticket, 'status' | 'transferredAway' | 'qr'>, eventCancelled: boolean): string | null {
  return t.qr && !noCodeReason(t, eventCancelled) ? t.qr : null;
}

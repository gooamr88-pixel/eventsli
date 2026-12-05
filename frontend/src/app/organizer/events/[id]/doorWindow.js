/**
 * Whether the event's door is (about to be) open: from 3 h before the start
 * to the end (or 6 h after the start when no end was set).
 *
 * Used to warn an organizer who cancels or refunds a ticket while check-in
 * phones may be working without signal (2026-12-04): a phone offline since
 * its last sync still has the ticket as good and can let it in. The server
 * flags any such entry when the phone reconnects and emails the organizer,
 * but the door team hearing it first is better.
 */
const H = 3_600_000;

export function doorIsOpen(event, now = Date.now()) {
  const start = Date.parse(event?.startsAt ?? event?.starts_at ?? '');
  if (!Number.isFinite(start)) return false;
  const endRaw = Date.parse(event?.endsAt ?? event?.ends_at ?? '');
  const end = Number.isFinite(endRaw) ? endRaw : start + 6 * H;
  return now >= start - 3 * H && now <= end;
}

export const OFFLINE_DOOR_WARNING = 'Your event is on now. A check-in phone with no signal won’t know about this until it reconnects, and could still let these tickets in. Tell your door team. If it happens, you’ll get an email and it is marked on the attendee list.';

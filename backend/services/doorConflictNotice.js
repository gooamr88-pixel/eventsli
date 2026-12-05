const { supabase } = require('../config/supabase');
const logger = require('../utils/logger');
const email = require('./emailService');
const T = require('./emailTemplates');
const { loadForEmail } = require('./eventPublishing');

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * "SOMEONE GOT IN WHO SHOULDN'T HAVE" (2026-12-04).
 *
 * A door phone with no signal decides from the ticket list it last synced. A
 * ticket cancelled, refunded or passed on after that sync still looks good to
 * it, and it lets the person in. The server finds out when the phone uploads.
 * It cannot undo the entry, so the organizer is told AT ONCE, while the event
 * is still on and their team can still find the person: who, which seat, at
 * which door and when.
 *
 * One email per upload, listing every such guest, not one per guest: a phone
 * back from an hour without signal can carry several at once. Best effort; the
 * conflicts are also on the event's door list whatever happens here.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/** What happened, in the organizer's words, by the server's answer. */
const WHAT = {
  void: 'Their ticket had been cancelled or refunded.',
  transferred: 'Their ticket had been passed on to someone else; this was the old code.',
  event_cancelled: 'The event had been cancelled.',
  event_not_open: 'The event was not open for entry.',
  invalid: 'The code was not issued by Eventsli (forged or altered).',
  duplicate: 'The same ticket was let in at another door too.',
};

/** At most this many guests listed in one email; the door list has the rest. */
const LISTED = 20;

function guestLine(c, timeZone) {
  const who = c.attendee || 'A guest';
  const place = [c.seat ? `seat ${c.seat}` : null, c.table ? `table ${c.table}` : null, c.tier].filter(Boolean).join(', ');
  const at = c.occurredAt ? T.whenText(c.occurredAt, timeZone) : null;
  return { who: place ? `${who} (${place})` : who, what: WHAT[c.result] || 'The server would have refused this ticket.', at };
}

async function deviceLabel(deviceId) {
  if (!deviceId) return null;
  const { data } = await supabase.from('scan_devices').select('label').eq('id', deviceId).maybeSingle();
  return data?.label || null;
}

/**
 * @param conflicts the upload's answers that are conflicts (scanService.syncBatch),
 *                  each with result, attendee, seat, table, tier when known
 */
async function notifyDoorConflicts({ eventId, deviceId, conflicts }) {
  if (!conflicts?.length) return { sent: false, reason: 'none' };
  const info = await loadForEmail(eventId);
  if (!info?.organizerEmail) return { sent: false, reason: 'no_recipient' };
  const device = await deviceLabel(deviceId).catch(() => null);
  const site = T.siteUrl();
  const result = await email.sendDoorConflicts({
    to: info.organizerEmail,
    organizerName: info.organizerName,
    event: info.event,
    device,
    guests: conflicts.slice(0, LISTED).map((c) => guestLine(c, info.event.timezone)),
    more: Math.max(0, conflicts.length - LISTED),
    url: site ? `${site}/organizer/events/${eventId}/attendees?checkedIn=conflict` : null,
  });
  logger.warn({ eventId, deviceId, count: conflicts.length, sent: Boolean(result?.sent) }, 'door conflicts reported to the organizer');
  return result;
}

module.exports = { notifyDoorConflicts, WHAT };

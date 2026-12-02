/**
 * Ready-made app notifications (2026-12-02, owner: "too basic"). Each fills
 * in the chosen event — its name, day, time, venue and city, in the event's
 * own time zone — and stays editable. Without an event the words still read
 * ("the event", "soon").
 *
 * Kept short on purpose: a lock screen shows about 50 characters of a title
 * and 150 of a message (TITLE_MAX 65 / BODY_MAX 240 in the server).
 */

function when(event) {
  if (!event?.startsAt) return { day: 'soon', time: '' };
  const tz = event.timezone || undefined;
  try {
    const d = new Date(event.startsAt);
    return {
      day: new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' }).format(d),
      time: new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(d),
    };
  } catch {
    return { day: 'soon', time: '' };
  }
}

/** The words a template needs from an event. */
export function fill(event) {
  const { day, time } = when(event);
  return {
    event: event?.title || 'the event',
    day,
    time,
    at: time ? ` at ${time}` : '',
    venue: event?.venue || event?.city || 'the venue',
  };
}

export const TEMPLATES = {
  update: [
    { key: 'doors', label: 'Doors open', make: (f) => ({ title: `Doors open${f.at} tonight`, body: `See you at ${f.venue} for ${f.event}. Have your ticket ready in the app.` }) },
    { key: 'tomorrow', label: 'See you tomorrow', make: (f) => ({ title: `${f.event} is tomorrow`, body: `${f.day}${f.at} at ${f.venue}. Your tickets are in the app, under My Tickets.` }) },
    { key: 'change', label: 'Change of plans', make: (f) => ({ title: `Update about ${f.event}`, body: 'There is a change to the plan. Open the event for the details.' }) },
    { key: 'entry', label: 'Entry & parking', make: (f) => ({ title: `Getting into ${f.event}`, body: `Use the main entrance at ${f.venue}. Show your ticket's QR code at the door.` }) },
  ],
  offer: [
    { key: 'last', label: 'Last tickets', make: (f) => ({ title: `Last tickets for ${f.event}`, body: `Only a few left for ${f.day} at ${f.venue}. Get yours before they're gone.` }) },
    { key: 'new', label: 'New event', make: (f) => ({ title: `New: ${f.event}`, body: `${f.day}${f.at} at ${f.venue}. Tickets are on sale now in the app.` }) },
    { key: 'early', label: 'Early bird', make: (f) => ({ title: `Early-bird tickets: ${f.event}`, body: 'Early-bird prices for a short time only. Tap to choose your seats.' }) },
    { key: 'weekend', label: 'This weekend', make: () => ({ title: 'What’s on this weekend', body: 'New events near you, picked for this weekend. Tap to see them.' }) },
  ],
};

/** A template's words for an event, cut to the server's limits. */
export function apply(template, event) {
  const { title, body } = template.make(fill(event));
  return { title: title.slice(0, 65), body: body.slice(0, 240) };
}

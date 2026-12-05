/**
 * ─────────────────────────────────────────────────────────────────────────────
 * THE EVENT DAY PAGE'S CLOCK (2026-12-04, Live Guide plan §6).
 *
 * One page per event a person holds a ticket to, which answers "what do I do
 * now?" and changes as the day goes on. Everything here is pure — the time is
 * passed in — so the page re-renders it each minute and the tests pin it.
 *
 *   ahead      more than a week away
 *   soon       within the week
 *   today      the event's day, before the doors
 *   doors      the doors are open, it has not started
 *   live       it has started and not ended
 *   after      it is over
 *   cancelled  the organizer cancelled it
 *
 * "WHEN TO LEAVE" IS AN ESTIMATE AND SAYS SO. We do not know the traffic. With
 * the person's distance (only if they turned location on) the page suggests a
 * time from a cautious city speed plus a parking margin, labelled as an
 * estimate with a link to their maps app. Without a distance it says "arrive
 * by" and nothing more: an invented leave-by time is worse than none.
 * ─────────────────────────────────────────────────────────────────────────────
 */

export type DayPhase = 'ahead' | 'soon' | 'today' | 'doors' | 'live' | 'after' | 'cancelled';

export type DayInput = {
  startsAt: string;
  endsAt: string | null;
  timezone: string | null;
  cancelled?: boolean;
  doorsOpenAt?: string | null;
  lastEntryAt?: string | null;
  arriveEarlyMinutes?: number | null;
  /** Straight-line km from the person to the venue, if known. */
  distanceKm?: number | null;
};

const H = 3_600_000;
const MIN = 60_000;

function localDate(ms: number, timeZone: string | null): string {
  try {
    return new Date(ms).toLocaleDateString('en-CA', { timeZone: timeZone || undefined });
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

function localHM(ms: number, timeZone: string | null): string {
  try {
    return new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: timeZone || undefined });
  } catch {
    return '';
  }
}

/** Midnight on the event's clock: the organizer entered a date and no time. */
export function untimed(startsAt: string, timeZone: string | null): boolean {
  return localHM(Date.parse(startsAt), timeZone) === '00:00';
}

/** Whole days between today and the event's day, on the event's clock. */
export function daysAway(startsAt: string, timeZone: string | null, now: number): number {
  const a = Date.parse(localDate(now, timeZone));
  const b = Date.parse(localDate(Date.parse(startsAt), timeZone));
  return Math.round((b - a) / 86_400_000);
}

/** When it is over: its end, else 4 hours after a timed start, else the end of its day. */
export function endOf(input: Pick<DayInput, 'startsAt' | 'endsAt' | 'timezone'>): number {
  const start = Date.parse(input.startsAt);
  const end = Date.parse(input.endsAt || '');
  if (Number.isFinite(end) && end > start) return end;
  return start + (untimed(input.startsAt, input.timezone) ? 24 * H : 4 * H);
}

export function phaseAt(input: DayInput, now: number): DayPhase {
  if (input.cancelled) return 'cancelled';
  const start = Date.parse(input.startsAt);
  if (now >= endOf(input)) return 'after';
  const timed = !untimed(input.startsAt, input.timezone);
  if (timed && now >= start) return 'live';
  if (!timed && daysAway(input.startsAt, input.timezone, now) <= 0) {
    // A date with no time: the whole day is "today", or "doors" once the
    // organizer's door time has passed.
    const doors = Date.parse(input.doorsOpenAt || '');
    return Number.isFinite(doors) && now >= doors ? 'doors' : 'today';
  }
  const doors = Date.parse(input.doorsOpenAt || '');
  if (Number.isFinite(doors) && now >= doors) return 'doors';
  const days = daysAway(input.startsAt, input.timezone, now);
  if (days <= 0) return 'today';
  if (days <= 7) return 'soon';
  return 'ahead';
}

/**
 * Minutes to get there by road from a straight-line distance — cautious, for
 * a city: roads are ~1.35× the crow's line, 25 km/h door to door, plus ten
 * minutes to park and walk in. Clamped to 10 min – 4 h. Null without a distance.
 */
export function travelMinutes(distanceKm: number | null | undefined): number | null {
  if (distanceKm === null || distanceKm === undefined || !Number.isFinite(distanceKm) || distanceKm < 0) return null;
  const minutes = (distanceKm * 1.35 / 25) * 60 + 10;
  return Math.min(240, Math.max(10, Math.round(minutes / 5) * 5));
}

/**
 * The time to be there by: the organizer's "arrive N minutes early", else the
 * doors, else the start. Null for a date with no time and no door time.
 */
export function arriveBy(input: DayInput): number | null {
  const start = Date.parse(input.startsAt);
  const timed = !untimed(input.startsAt, input.timezone);
  if (timed && input.arriveEarlyMinutes) return start - input.arriveEarlyMinutes * MIN;
  const doors = Date.parse(input.doorsOpenAt || '');
  if (Number.isFinite(doors)) return doors;
  return timed ? start : null;
}

/** When to leave, if a distance is known: arrive-by minus the estimated trip. */
export function leaveBy(input: DayInput): number | null {
  const arrive = arriveBy(input);
  const trip = travelMinutes(input.distanceKm);
  if (arrive === null || trip === null) return null;
  return arrive - trip * MIN;
}

export type Step =
  | { kind: 'ready' }
  | { kind: 'leave'; at: number; arrive: number }
  | { kind: 'leaveNow'; arrive: number }
  | { kind: 'arrive'; arrive: number }
  | { kind: 'doors' }
  | { kind: 'lastEntry'; at: number }
  | { kind: 'live' }
  | { kind: 'after' }
  | { kind: 'cancelled' };

/** The one thing to do now — the card at the top of the page. */
export function nextStep(input: DayInput, now: number): Step {
  const phase = phaseAt(input, now);
  if (phase === 'cancelled') return { kind: 'cancelled' };
  if (phase === 'after') return { kind: 'after' };
  if (phase === 'live') {
    const last = Date.parse(input.lastEntryAt || '');
    // Still outside with last entry coming: that is the thing to know.
    if (Number.isFinite(last) && now < last && last - now <= 90 * MIN) return { kind: 'lastEntry', at: last };
    return { kind: 'live' };
  }
  if (phase === 'doors') {
    const last = Date.parse(input.lastEntryAt || '');
    if (Number.isFinite(last) && now < last && last - now <= 60 * MIN) return { kind: 'lastEntry', at: last };
    return { kind: 'doors' };
  }
  if (phase === 'today') {
    const arrive = arriveBy(input);
    const leave = leaveBy(input);
    if (arrive !== null && leave !== null) {
      // From 15 minutes before the leave time, the advice is "go now".
      return now >= leave - 15 * MIN ? { kind: 'leaveNow', arrive } : { kind: 'leave', at: leave, arrive };
    }
    if (arrive !== null) return { kind: 'arrive', arrive };
    return { kind: 'ready' };
  }
  return { kind: 'ready' };
}

export type PlanItem = {
  key: 'leave' | 'arrive' | 'doors' | 'start' | 'lastEntry' | 'end' | 'schedule';
  at: number;
  /** For schedule items: the organizer's title and stage. */
  title?: string;
  location?: string | null;
  /** True when it is only an estimate (leave). */
  estimate?: boolean;
};

/**
 * The day as a timeline: leave (estimate), arrive by, doors, start, the
 * organizer's schedule, last entry, end — in time order, each once.
 */
export function plan(
  input: DayInput,
  schedule: { startsAt: string | null; title: string; location: string | null }[] = [],
): PlanItem[] {
  const items: PlanItem[] = [];
  const timed = !untimed(input.startsAt, input.timezone);
  const start = Date.parse(input.startsAt);
  const leave = leaveBy(input);
  const arrive = arriveBy(input);
  const doors = Date.parse(input.doorsOpenAt || '');
  const last = Date.parse(input.lastEntryAt || '');
  if (leave !== null) items.push({ key: 'leave', at: leave, estimate: true });
  // "Arrive by" only when it adds something the doors line does not say.
  if (arrive !== null && arrive !== doors && arrive !== start) items.push({ key: 'arrive', at: arrive });
  if (Number.isFinite(doors)) items.push({ key: 'doors', at: doors });
  if (timed) items.push({ key: 'start', at: start });
  for (const s of schedule) {
    const at = Date.parse(s.startsAt || '');
    if (Number.isFinite(at)) items.push({ key: 'schedule', at, title: s.title, location: s.location });
  }
  if (Number.isFinite(last)) items.push({ key: 'lastEntry', at: last });
  if (input.endsAt && Number.isFinite(Date.parse(input.endsAt))) items.push({ key: 'end', at: Date.parse(input.endsAt) });
  return items.sort((a, b) => a.at - b.at);
}

/** The schedule item on now and the one after it, while the event runs. */
export function nowAndNext<T extends { startsAt: string | null; endsAt: string | null }>(
  schedule: T[],
  now: number,
): { now: T | null; next: T | null } {
  const timed = schedule
    .filter((s) => Number.isFinite(Date.parse(s.startsAt || '')))
    .sort((a, b) => Date.parse(a.startsAt as string) - Date.parse(b.startsAt as string));
  let current: T | null = null;
  let next: T | null = null;
  for (let i = 0; i < timed.length; i += 1) {
    const s = timed[i];
    const begin = Date.parse(s.startsAt as string);
    const finish = Date.parse(s.endsAt || '') || Date.parse(timed[i + 1]?.startsAt || '') || begin + H;
    if (begin <= now && now < finish) current = s;
    if (begin > now) { next = s; break; }
  }
  return { now: current, next };
}

/** Straight-line km between two points (haversine). */
export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** The event facts the Event Day page draws from — the fields both sources have. */
export type DayEventFacts = {
  id: string; slug: string; title: string; cancelled: boolean; startsAt: string; endsAt: string | null;
  timezone: string | null; coverUrl: string | null; venue: string | null; city: string | null;
  organizer: { name: string } | null;
};

/**
 * Which copy of the event to believe (2026-12-04 review). Two sources can say
 * when and whether it happens: the Event Day answer (live, or the copy saved on
 * the phone) and My Tickets (also saved on the phone, refreshed on every open).
 *
 *   - A live Event Day answer wins.
 *   - Otherwise the NEWER of the saved Event Day copy and My Tickets decides
 *     the date, the hours and the place — so a show postponed since the page
 *     was saved shows its new date as soon as My Tickets has it.
 *   - "Cancelled" from EITHER source wins: a cancellation is never undone, and
 *     telling someone to leave for a cancelled show is the worst mistake here.
 */
export function pickDayEvent(
  live: DayEventFacts | null,
  saved: { event: DayEventFacts; savedAt: number } | null,
  order: { event: Omit<DayEventFacts, 'organizer'> | null; updatedAt: number } | null,
): DayEventFacts | null {
  const fromOrder = order?.event ? { ...order.event, organizer: null } : null;
  if (live) return { ...live, cancelled: live.cancelled || Boolean(fromOrder?.cancelled) };
  if (saved && fromOrder) {
    const base = order!.updatedAt > saved.savedAt
      ? { ...saved.event, title: fromOrder.title, startsAt: fromOrder.startsAt, endsAt: fromOrder.endsAt, timezone: fromOrder.timezone, venue: fromOrder.venue ?? saved.event.venue, city: fromOrder.city ?? saved.event.city }
      : saved.event;
    return { ...base, cancelled: saved.event.cancelled || fromOrder.cancelled };
  }
  return saved?.event ?? fromOrder;
}

/**
 * The saved guide and programme against the event as it stands NOW
 * (2026-12-04 review) — the same rule the server applies to a live answer
 * (backend dayGuideService fitsDay, utils/dayGuide timeProblem), because a copy
 * saved before a postponement can meet a newer date from My Tickets on a phone
 * with no signal:
 *
 *   cancelled     no guide and no programme — tips for a show that is not on
 *                 would only mislead
 *   doors / last entry outside the event's window (12 h before the start to
 *                 its end) are dropped; the plan falls back to the start time
 *   programme items outside that window (+1 h) are dropped; untimed stay
 */
export function fitToEvent<G extends { doorsOpenAt: string | null; lastEntryAt: string | null }, S extends { startsAt: string | null }>(
  guide: G | null | undefined,
  schedule: S[],
  ev: { startsAt: string; endsAt: string | null; cancelled: boolean },
): { guide: G | null; schedule: S[] } {
  if (ev.cancelled) return { guide: null, schedule: [] };
  const start = Date.parse(ev.startsAt);
  const end = Date.parse(ev.endsAt || '') || start + 24 * 3_600_000;
  if (!Number.isFinite(start)) return { guide: guide ?? null, schedule };
  const earliest = start - 12 * 3_600_000;
  const within = (iso: string | null, from: number, to: number) => {
    if (!iso) return true;
    const t = Date.parse(iso);
    return !Number.isFinite(t) || (t >= from && t <= to);
  };
  let fitted: G | null = guide ?? null;
  if (fitted) {
    const doors = within(fitted.doorsOpenAt, earliest, end) ? fitted.doorsOpenAt : null;
    const lastFrom = doors ? Date.parse(doors) : earliest;
    const last = within(fitted.lastEntryAt, lastFrom, end) ? fitted.lastEntryAt : null;
    if (doors !== fitted.doorsOpenAt || last !== fitted.lastEntryAt) fitted = { ...fitted, doorsOpenAt: doors, lastEntryAt: last };
  }
  return { guide: fitted, schedule: schedule.filter((s) => within(s.startsAt, earliest, end + 3_600_000)) };
}

/**
 * POST AN EVENT FROM THE APP (2026-12-05) — the pure half.
 *
 * Dates here are WALL-CLOCK times at the venue ("YYYY-MM-DDTHH:mm"), never
 * instants: the server turns them into instants with the venue's time zone
 * (backend/utils/appListings.js), so a phone in Cairo posting a Toronto event
 * types Toronto's 7 pm and gets Toronto's 7 pm. Arithmetic is done on a UTC
 * Date standing in for the wall clock, which has no daylight-saving jumps.
 *
 * No React, no native modules: tested in test/listing.test.ts.
 */
import type { ListingStage } from '@/api/types';

export type LocalParts = { date: string; time: string };

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
const pad = (n: number) => String(n).padStart(2, '0');

/** "2026-12-20T19:00" → a UTC Date standing for that wall-clock time, or null. */
export function wallDate(local: string | null | undefined): Date | null {
  const m = LOCAL.exec(String(local ?? ''));
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d, h, mi));
  return dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? dt : null;
}

/** The inverse of wallDate. */
export function toLocal(dt: Date): string {
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}T${pad(dt.getUTCHours())}:${pad(dt.getUTCMinutes())}`;
}

export function joinLocal(date: string, time: string): string {
  return `${date}T${time}`;
}

export function splitLocal(local: string): LocalParts {
  const [date = '', time = ''] = local.split('T');
  return { date, time };
}

export function addMinutes(local: string, minutes: number): string {
  const dt = wallDate(local);
  return dt ? toLocal(new Date(dt.getTime() + minutes * 60_000)) : local;
}

/** Minutes from a to b, both wall-clock. NaN if either is not a time. */
export function minutesBetween(a: string, b: string): number {
  const x = wallDate(a);
  const y = wallDate(b);
  return x && y ? (y.getTime() - x.getTime()) / 60_000 : NaN;
}

/** "Sat, Dec 20" */
export function dayLabel(date: string): string {
  const dt = wallDate(`${date}T00:00`);
  if (!dt) return 'Choose a date';
  return dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** "7:00 PM" */
export function timeLabel(time: string): string {
  const dt = wallDate(`2000-01-01T${time}`);
  if (!dt) return 'Choose a time';
  return dt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
}

/** "Sat, Dec 20 · 7:00 PM – 10:00 PM", or with the end day when it ends on another day. */
export function whenLabel(startLocal: string, endLocal: string): string {
  const s = splitLocal(startLocal);
  const e = splitLocal(endLocal);
  if (s.date === e.date) return `${dayLabel(s.date)} · ${timeLabel(s.time)} – ${timeLabel(e.time)}`;
  return `${dayLabel(s.date)}, ${timeLabel(s.time)} – ${dayLabel(e.date)}, ${timeLabel(e.time)}`;
}

/** The phone's own wall clock now, as a local string. */
export function nowLocal(now = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

/** A first guess: a week from today, 7 pm to 10 pm. */
export function defaultTimes(now = new Date()): { startLocal: string; endLocal: string } {
  const week = addMinutes(nowLocal(now), 7 * 24 * 60);
  const startLocal = joinLocal(splitLocal(week).date, '19:00');
  return { startLocal, endLocal: addMinutes(startLocal, 180) };
}

/** The phone's time zone, the fallback when the venue search gives none. */
export function deviceZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** "America/Toronto" → "Toronto". */
export function zoneCity(zone: string): string {
  const last = zone.split('/').pop() ?? zone;
  return last.replace(/_/g, ' ');
}

/** A month to draw: leading blanks (Sunday first), then each day's "YYYY-MM-DD". */
export function monthGrid(year: number, month0: number): (string | null)[] {
  const first = new Date(Date.UTC(year, month0, 1)).getUTCDay();
  const days = new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
  const cells: (string | null)[] = Array.from({ length: first }, () => null);
  for (let d = 1; d <= days; d += 1) cells.push(`${year}-${pad(month0 + 1)}-${pad(d)}`);
  return cells;
}

/** Every quarter hour of a day, "00:00" … "23:45". */
export const QUARTER_HOURS: string[] = Array.from({ length: 96 }, (_, i) => `${pad(Math.floor(i / 4))}:${pad((i % 4) * 15)}`);

// ─── What is still missing, per step ─────────────────────────────────────────

export type Limits = { title: { min: number; max: number }; description: { min: number; max: number }; maxDaysLong: number };

export const DEFAULT_LIMITS: Limits = { title: { min: 3, max: 120 }, description: { min: 20, max: 3000 }, maxDaysLong: 14 };

export type Draft = {
  title: string;
  category: string | null;
  description: string;
  startLocal: string;
  endLocal: string;
  timezone: string;
  city: string;
  venueName: string;
  venueAddress: string;
  venuePlaceId: string | null;
  venueLat: number | null;
  venueLng: number | null;
};

export type Problems = Partial<Record<keyof Draft, string>>;

export function detailsProblems(d: Draft, limits: Limits = DEFAULT_LIMITS): Problems {
  const p: Problems = {};
  const title = d.title.trim();
  if (title.length < limits.title.min) p.title = 'Give the event a name.';
  else if (title.length > limits.title.max) p.title = `Keep the name under ${limits.title.max} characters.`;
  if (!d.category) p.category = 'Choose what kind of event it is.';
  const about = d.description.trim();
  if (about.length < limits.description.min) {
    p.description = `Say what it is in a sentence or two (${limits.description.min - about.length} more characters).`;
  } else if (about.length > limits.description.max) {
    p.description = `Keep it under ${limits.description.max} characters.`;
  }
  return p;
}

/** `now` is the venue's wall clock now — close enough to the phone's for a one-hour margin the server checks exactly. */
export function whenProblems(d: Draft, limits: Limits = DEFAULT_LIMITS, now = nowLocal()): Problems {
  const p: Problems = {};
  if (!wallDate(d.startLocal)) p.startLocal = 'Choose when it starts.';
  else if (minutesBetween(now, d.startLocal) < 60) p.startLocal = 'It has to start at least an hour from now.';
  else if (minutesBetween(now, d.startLocal) > 365 * 24 * 60) p.startLocal = 'Listings can be up to a year ahead.';
  const length = minutesBetween(d.startLocal, d.endLocal);
  if (!wallDate(d.endLocal)) p.endLocal = 'Choose when it ends.';
  else if (!(length > 0)) p.endLocal = 'It has to end after it starts.';
  else if (length > limits.maxDaysLong * 24 * 60) p.endLocal = `A listing can run for up to ${limits.maxDaysLong} days.`;
  return p;
}

export function whereProblems(d: Draft): Problems {
  return d.city.trim() ? {} : { city: 'Add the city — it is what puts the event in “near me”.' };
}

export const hasProblems = (p: Problems) => Object.keys(p).length > 0;

// ─── The content question (the website's, 2026-12-04) ────────────────────────

export const CONTENT_QUESTIONS = [
  { key: 'alcohol', label: 'Alcohol', ask: 'Is it built around drinking or serving alcohol?' },
  { key: 'gambling', label: 'Gambling', ask: 'Is it built around gambling or betting?' },
  { key: 'adult', label: 'Adult content', ask: 'Is it built around adult or sexual content?' },
  { key: 'drugs', label: 'Drugs', ask: 'Is it built around drugs?' },
] as const;
export type ContentKey = (typeof CONTENT_QUESTIONS)[number]['key'];
export type ContentAnswers = Partial<Record<ContentKey, boolean>>;

export function contentState(a: ContentAnswers): 'unanswered' | 'not_allowed' | 'clean' {
  if (CONTENT_QUESTIONS.some((q) => a[q.key] === true)) return 'not_allowed';
  if (CONTENT_QUESTIONS.some((q) => typeof a[q.key] !== 'boolean')) return 'unanswered';
  return 'clean';
}

// ─── Status, in words ────────────────────────────────────────────────────────

export function stageWords(stage: ListingStage): { label: string; tone: 'muted' | 'highlight' | 'accent' | 'success' | 'dark'; body: string } {
  switch (stage) {
    case 'waiting': return { label: 'Waiting for review', tone: 'highlight', body: 'We check every event before it appears. You will get an email when it is live.' };
    case 'declined': return { label: 'Not approved', tone: 'accent', body: 'Fix what the reviewer asked for and send it again.' };
    case 'live': return { label: 'Live', tone: 'success', body: 'People can find it on Eventsli now.' };
    case 'over': return { label: 'Over', tone: 'muted', body: 'This event has ended.' };
    case 'removed': return { label: 'Taken down', tone: 'muted', body: 'It is no longer on Eventsli.' };
    case 'suspended': return { label: 'Suspended', tone: 'dark', body: 'Eventsli took this listing down. Contact support about it.' };
    case 'moved': return { label: 'Now selling tickets', tone: 'success', body: 'Its ticketed version replaced this listing. Manage it on the website.' };
    default: return { label: 'Draft', tone: 'muted', body: 'Not sent yet. Finish it and send it for review.' };
  }
}

/** A random token tying one venue search to its one details call (Google bills per session). */
export function searchSession(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/** Image types the server accepts for a cover; anything else is sent as JPEG (what the picker compresses to). */
export function coverType(mime: string | null | undefined): string {
  const m = String(mime ?? '').toLowerCase();
  return ['image/jpeg', 'image/png', 'image/webp'].includes(m) ? m : 'image/jpeg';
}

/** The wall clock now in a time zone (the venue's), as a local string; the phone's when the zone is unknown. */
export function nowIn(zone: string, now = new Date()): string {
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(now).map((x) => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
  } catch {
    return nowLocal(now);
  }
}

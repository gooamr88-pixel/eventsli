import { deleteAsync, documentDirectory, readAsStringAsync, readDirectoryAsync, writeAsStringAsync } from 'expo-file-system/legacy';

import type { EventDayData } from '../api/types';

/**
 * THE EVENT DAY PAGE, KEPT ON THE PHONE (2026-12-04) — so the plan, the
 * entrance and the organizer's tips open at the venue with no signal, next to
 * the tickets lib/ticketCache.ts already keeps. One small file per event,
 * stamped with the account; a different account never reads it, and signing
 * out deletes them all.
 */

const PREFIX = 'eventsli-day-';
const VERSION = 1;
const dir = documentDirectory;
const file = (eventId: string) => (dir ? `${dir}${PREFIX}${eventId.replace(/[^a-zA-Z0-9-]/g, '')}.json` : null);

type Packed = { v: number; userId: string; savedAt: number; data: EventDayData };

export function packDay(userId: string, data: EventDayData, savedAt = Date.now()): string {
  return JSON.stringify({ v: VERSION, userId, savedAt, data } satisfies Packed);
}

export function unpackDay(raw: string | null | undefined, userId: string): { data: EventDayData; savedAt: number } | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Partial<Packed>;
    if (p.v !== VERSION || p.userId !== userId || !p.data?.event?.id || typeof p.savedAt !== 'number') return null;
    return { data: p.data, savedAt: p.savedAt };
  } catch {
    return null;
  }
}

/**
 * Save an answer, stamped with when its request was SENT. An older answer
 * never replaces a newer one: the quiet prefetch (lib/dayPrefetch) and the
 * page itself can be in flight at once, and a slow reply asked for before an
 * admin hid the guide or removed a tip must not land last and bring them back
 * (2026-12-04). Returns whether it was written.
 */
export async function saveDay(userId: string, data: EventDayData, askedAt = Date.now()): Promise<boolean> {
  const f = file(data.event.id);
  if (!f) return false;
  const have = await loadDay(userId, data.event.id);
  if (have && have.savedAt > askedAt) return false;
  try {
    await writeAsStringAsync(f, packDay(userId, data, askedAt));
    return true;
  } catch {
    return false;
  }
}

export async function loadDay(userId: string, eventId: string): Promise<{ data: EventDayData; savedAt: number } | null> {
  const f = file(eventId);
  if (!f) return null;
  try {
    return unpackDay(await readAsStringAsync(f), userId);
  } catch {
    return null;
  }
}

/** One event's copy — the server said this account no longer holds a ticket. */
export async function clearDay(eventId: string): Promise<void> {
  const f = file(eventId);
  if (f) await deleteAsync(f, { idempotent: true }).catch(() => undefined);
}

/**
 * Every saved page except those of events this account still holds a ticket
 * for (My Tickets just loaded): a refunded, voided or given-away ticket's page
 * goes even if it is never opened again.
 */
export async function pruneDays(keepEventIds: string[]): Promise<void> {
  if (!dir) return;
  const keep = new Set(keepEventIds.map((id) => `${PREFIX}${id.replace(/[^a-zA-Z0-9-]/g, '')}.json`));
  try {
    const names = await readDirectoryAsync(dir);
    await Promise.all(names.filter((n) => n.startsWith(PREFIX) && !keep.has(n)).map((n) => deleteAsync(`${dir}${n}`, { idempotent: true }).catch(() => undefined)));
  } catch {
    // Nothing saved yet.
  }
}

export async function clearDays(): Promise<void> {
  if (!dir) return;
  try {
    const names = await readDirectoryAsync(dir);
    await Promise.all(names.filter((n) => n.startsWith(PREFIX)).map((n) => deleteAsync(`${dir}${n}`, { idempotent: true }).catch(() => undefined)));
  } catch {
    // Nothing saved yet.
  }
}

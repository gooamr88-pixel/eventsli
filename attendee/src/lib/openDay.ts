import { router } from 'expo-router';

/** Opens the Event Day page for an event the person holds a ticket to (2026-12-04). */
export function openEventDay(eventId: string | null | undefined): void {
  if (eventId) router.push({ pathname: '/day/[eventId]', params: { eventId } });
}

import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';

import { markNotificationOpened } from '../api/endpoints';
import { useSession } from '../auth/session';

/**
 * WHAT A TAP ON A NOTIFICATION DOES — one rule for the lock screen
 * (lib/push.ts) and the inbox (app/notifications.tsx), 2026-12-02.
 *
 * A hand-written notification (kind 'broadcast' or 'offer') carries its
 * action: open an event, My Tickets, the organizer's page, a web link, or the
 * inbox. Automatic notices keep their own routes: tickets go to My Tickets,
 * the rest to their event when it is public.
 *
 * Every tap is reported once (`opened`), so the sender's results can say how
 * many people opened it. Best-effort: a failed report never blocks the tap.
 */
export type Tap = {
  notificationId?: string | null;
  kind?: string | null;
  action?: string | null;
  eventSlug?: string | null;
  organizerSlug?: string | null;
  url?: string | null;
  orderId?: string | null;
};

const TICKET_KINDS = new Set(['tickets_issued', 'ticket_received', 'event_reminder']);

export function reportOpened(notificationId: string | null | undefined) {
  const token = useSession.getState().account?.token;
  if (!token || !notificationId) return;
  markNotificationOpened(token, notificationId).catch(() => undefined);
}

/** Where a tap goes. `fallback` is what to do when nothing more specific applies. */
export function openTap(t: Tap, fallback: 'inbox' | 'none' = 'inbox') {
  reportOpened(t.notificationId);
  switch (t.action) {
    case 'event':
      if (t.eventSlug) { router.push({ pathname: '/event/[slug]', params: { slug: t.eventSlug } }); return; }
      break;
    case 'tickets':
      router.push('/(tabs)/tickets');
      return;
    case 'organizer':
      if (t.organizerSlug) { router.push({ pathname: '/organizer/[slug]', params: { slug: t.organizerSlug } }); return; }
      break;
    case 'url':
      // Only https links are ever saved (services/appBroadcasts.js); checked again here.
      if (t.url && /^https:\/\//i.test(t.url)) { void WebBrowser.openBrowserAsync(t.url); return; }
      break;
    case 'inbox':
      if (fallback === 'inbox') router.push('/notifications');
      return;
    default:
      break;
  }
  // Automatic notices, and any action that could not be followed.
  if (t.kind && TICKET_KINDS.has(t.kind)) {
    if (t.orderId) { router.push({ pathname: '/ticket/[orderId]', params: { orderId: t.orderId } }); return; }
    router.push('/(tabs)/tickets');
    return;
  }
  if (t.eventSlug) { router.push({ pathname: '/event/[slug]', params: { slug: t.eventSlug } }); return; }
  if (fallback === 'inbox') router.push('/notifications');
}

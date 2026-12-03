import { api, request } from './client';
import type {
  AccountDeletionCheck,
  AppNotification, AppSession, Breakdown, Category, CheckoutResult, City, EventCard, EventDetail,
  Hold, NearAnswer, Order, OrganizerPage, Quote, SeatMap, Sponsor,
} from './types';

/**
 * Every call the app makes, named. Screens use these, never a raw path, so the
 * API surface this app depends on is readable in one file.
 */

// ─── Discovery (public) ─────────────────────────────────────────────────────

export type EventQuery = {
  q?: string;
  /** The venue's name only (2026-12-02). */
  venue?: string;
  city?: string;
  country?: string;
  /** Tickets sold here only — the website's "Tickets on sale". */
  onSale?: boolean;
  category?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
  ticketedFirst?: boolean;
  /** Minor units; 0 = free events only. */
  maxPrice?: number;
};

export const listEvents = (query: EventQuery, token?: string | null) =>
  request<EventCard[]>('/public/events', { query: { withPrivate: 'false', ...query }, token });

export const trending = () =>
  api<{ events: EventCard[]; chosen: boolean }>('/public/vip-events');

export const categories = () =>
  api<{ categories: string[]; labelled: Category[] }>('/public/event-categories').then((d) => d.labelled);

export const cities = () => api<{ cities: City[] }>('/public/cities').then((d) => d.cities);

/** Eventsli's own sponsors, the ones the website's homepage shows. */
export const sponsors = () => api<{ sponsors: Sponsor[] }>('/public/sponsors').then((d) => d.sponsors);

export const eventsNear = (lat: number, lng: number) =>
  api<NearAnswer>('/public/events/near', { query: { lat, lng, limit: 24 } });

export const eventBySlug = (slug: string, token?: string | null) =>
  api<EventDetail>(`/public/events/${encodeURIComponent(slug)}`, { token });

export const seatMap = (slug: string, token?: string | null) =>
  api<SeatMap>(`/public/events/${encodeURIComponent(slug)}/seat-map`, { token });

// ─── Holding and paying ─────────────────────────────────────────────────────

export type HoldBody =
  | { seatIds: string[] }
  | { tableId: string }
  | { lines: { tierId: string; quantity: number }[] }
  // Places at open tables (2026-11-29), with any numbered seats elsewhere, in one hold.
  | { tables: { tableId: string; quantity: number }[]; seatIds?: string[] };

export const hold = (slug: string, body: HoldBody, token?: string | null) =>
  api<Hold>(`/public/events/${encodeURIComponent(slug)}/hold`, { method: 'POST', body, token });

export const release = (reservationId: string, reservationToken: string) =>
  api<{ released: boolean }>(`/public/reservations/${reservationId}/release`, { method: 'POST', reservationToken });

export const quote = (reservationId: string) =>
  api<Quote>(`/public/reservations/${reservationId}/quote`);

export const applyPromo = (reservationId: string, reservationToken: string, code: string) =>
  api<{ code: string; discountCents: number; quote: Breakdown }>(`/public/reservations/${reservationId}/promo`, { method: 'POST', body: { code }, reservationToken });

export const removePromo = (reservationId: string, reservationToken: string) =>
  api<{ removed: boolean; quote: Breakdown }>(`/public/reservations/${reservationId}/promo`, { method: 'DELETE', reservationToken });

/** The WHOLE add-on choice for the hold; one left out comes off. */
export const setAddons = (reservationId: string, reservationToken: string, lines: { addonId: string; quantity: number }[]) =>
  api<Breakdown>(`/public/reservations/${reservationId}/addons`, { method: 'PUT', body: { lines }, reservationToken });

export type HolderInput = { key: string; firstName: string; lastName?: string; phone?: string; email?: string };

export type Buyer = {
  name: string;
  email?: string;
  phone?: string;
  acceptTerms: true;
  /** signatureService: a typed name is the accessible alternative to drawing. */
  signature: { method: 'typed'; name: string };
  /** One per HolderSlot, when the quote asks (ticketHolders.save). */
  holders?: HolderInput[];
  /** "Whose guest are you?" (guestOfService.saveChoice). */
  guestOfHostId?: string | null;
};

// ─── Coming soon, organizers ────────────────────────────────────────────────

/** One email, once, when sales open (comingSoonService). */
export const notifyWhenOnSale = (slug: string, email: string, token?: string | null) =>
  api<{ subscribed: boolean }>(`/public/events/${encodeURIComponent(slug)}/notify`, { method: 'POST', body: { email }, token });

export const organizerPage = (slug: string) =>
  api<OrganizerPage>(`/public/organizers/${encodeURIComponent(slug)}`);

export const startCheckout = (reservationId: string, reservationToken: string, buyer: Buyer, token?: string | null) =>
  api<{ checkoutUrl: string; sessionId: string }>(`/public/reservations/${reservationId}/checkout`, {
    method: 'POST', body: buyer, reservationToken, token,
  });

export const claimFree = (reservationId: string, reservationToken: string, buyer: Buyer, token?: string | null) =>
  api<{ orderId: string; ticketCount: number; free: true }>(`/public/reservations/${reservationId}/claim`, {
    method: 'POST', body: buyer, reservationToken, token,
  });

export const checkoutResult = (sessionId: string) =>
  api<CheckoutResult>(`/public/checkout/${encodeURIComponent(sessionId)}`);

// ─── Account ────────────────────────────────────────────────────────────────

const APP = { app: 'attendee' as const };

export const login = (email: string, password: string, deviceName?: string | null) =>
  api<AppSession>('/auth/app/login', { method: 'POST', body: { email, password, deviceName: deviceName || undefined, ...APP } });

export const register = (fullName: string, email: string, password: string) =>
  api<{ verificationRequired: boolean }>('/auth/register', {
    method: 'POST', body: { fullName, email, password, accountType: 'attendee' },
  });

export const verifyEmail = (email: string, code: string) =>
  api<unknown>('/auth/verify-email', { method: 'POST', body: { email, code } });

export const resendVerification = (email: string) =>
  api<unknown>('/auth/resend-verification', { method: 'POST', body: { email } });

export const forgotPassword = (email: string) =>
  api<unknown>('/auth/forgot-password', { method: 'POST', body: { email } });

export const logout = (token: string) => api<unknown>('/auth/logout', { method: 'POST', token });

// ─── Mine (signed in) ───────────────────────────────────────────────────────

export const myTickets = (token: string) => api<Order[]>('/tickets', { token });

/** BRD §10 — a ticket may be passed on once; the old code stops working. */
export const transferTicket = (token: string, ticketId: string, toEmail: string) =>
  api<unknown>(`/tickets/${ticketId}/transfer`, { method: 'POST', body: { toEmail }, token });

/** "I lost the email" — sent to the address on the order, never to one typed here. */
export const resendTickets = (email: string) =>
  api<unknown>('/public/tickets/resend', { method: 'POST', body: { email } });

/**
 * One of my own orders emailed again (2026-12-03), to the order's address.
 * Refused with RESEND_DISABLED when the event's organizer turned it off.
 */
export const resendOrder = (token: string, orderId: string) =>
  api<{ sent: boolean; to: string | null }>(`/tickets/${orderId}/resend`, { method: 'POST', token });

export const savedEvents = (token: string, page = 1) =>
  request<EventCard[]>('/me/saved-events', { token, query: { page, limit: 50 } });

export const savedEventIds = (token: string) =>
  api<{ eventIds: string[] }>('/me/saved-events/ids', { token }).then((d) => d.eventIds);

export const saveEvent = (token: string, eventId: string) =>
  api<{ saved: boolean }>(`/me/saved-events/${eventId}`, { method: 'PUT', token });

export const unsaveEvent = (token: string, eventId: string) =>
  api<{ saved: boolean }>(`/me/saved-events/${eventId}`, { method: 'DELETE', token });

export const notifications = (token: string, page = 1) =>
  request<AppNotification[]>('/me/notifications', { token, query: { page, limit: 50 } });

export const markNotificationsRead = (token: string, body: { ids: string[] } | { all: true }) =>
  api<{ unread: number }>('/me/notifications/read', { method: 'POST', body, token });

/** A tap on a notification (lock screen or inbox) — counted as "opened" for its sender. */
export const markNotificationOpened = (token: string, id: string) =>
  api<{ opened: boolean }>(`/me/notifications/${id}/opened`, { method: 'POST', token });

/** News & offers notifications: off until the person says yes (Apple 4.5.4, 2026-12-02). */
export const notificationSettings = (token: string) =>
  api<{ offers: boolean; offersSince: string | null }>('/me/notification-settings', { token });

export const saveNotificationSettings = (token: string, offers: boolean) =>
  api<{ offers: boolean }>('/me/notification-settings', { method: 'PUT', body: { offers }, token });

export const registerPushDevice = (token: string, pushToken: string, platform: 'ios' | 'android') =>
  api<unknown>('/me/push-devices', { method: 'POST', body: { token: pushToken, platform }, token });

export const removePushDevice = (token: string, pushToken: string) =>
  api<unknown>('/me/push-devices', { method: 'DELETE', body: { token: pushToken }, token });

// ─── Delete my account (Apple 5.1.1(v), 2026-12-04) ─────────────────────────

/** What deleting would do: blockers, upcoming tickets, and what goes and stays. */
export const accountDeletionCheck = (token: string) =>
  api<AccountDeletionCheck>('/me/account-deletion', { token });

/** Emails a 6-digit code to the account's address (any account; the only way for a Google-only one). */
export const sendDeletionCode = (token: string) =>
  api<{ sent: boolean; to: string | null }>('/me/account-deletion/code', { method: 'POST', token });

/**
 * Proves it is you: the password, or the emailed code. Answers a 10-minute
 * token for THIS session, which DELETE /me requires — a signed-in session
 * alone cannot delete the account.
 */
export const verifyDeletion = (token: string, proof: { password: string } | { code: string }) =>
  api<{ verificationToken: string; expiresInMinutes: number }>('/me/account-deletion/verify', { method: 'POST', body: proof, token });

/**
 * Deletes the account. `keepTickets` is the person's yes to going ahead with
 * tickets for upcoming events (they stay valid); without it the server
 * refuses with HAS_UPCOMING_TICKETS and the numbers in `meta.check`.
 * `verificationToken` comes from verifyDeletion, for this session.
 */
export const deleteAccount = (token: string, verificationToken: string, keepTickets: boolean) =>
  api<{ deleted: boolean; signedOut: boolean; ordersKept: number; upcomingTickets: number }>('/me', {
    method: 'DELETE', body: { confirm: 'DELETE', keepTickets, verificationToken }, token,
  });

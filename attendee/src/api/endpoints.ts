import { api, request } from './client';
import type {
  AccountDeletionCheck,
  AppNotification, AppSession, Breakdown, Category, CheckoutResult, City, EventCard, EventDayData, EventDetail,
  Hold, Listing, ListingInput, ListingStart, NearAnswer, Order, OrganizerPage, PlaceDetails, PlaceSuggestion, Quote, SeatMap, Sponsor, TonightFeed,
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
  /**
   * Recommended order (2026-12-05): quality, place, timing and interests,
   * with free listings kept to their share of the top results.
   */
  sort?: 'recommended';
  /** Categories this person likes, most wanted first, comma-separated (≤ 5). */
  prefer?: string;
  /** A point to rank by distance; round it to one decimal: the list is cached per URL. */
  nearLat?: number;
  nearLng?: number;
};

export const listEvents = (query: EventQuery, token?: string | null) =>
  request<EventCard[]>('/public/events', { query: { withPrivate: 'false', ...query }, token });

export const trending = () =>
  api<{ events: EventCard[]; chosen: boolean }>('/public/vip-events');

export const categories = () =>
  api<{ categories: string[]; labelled: Category[] }>('/public/event-categories').then((d) => d.labelled);

/**
 * Upcoming events per category (slug → number), for one city or everywhere —
 * the app shows only categories with something on (2026-12-05). `null` from a
 * server older than `withCounts`: the caller counts what it has loaded.
 */
export const categoryCounts = (city?: string | null, country?: string | null) =>
  api<{ counts?: Record<string, number> }>('/public/event-categories', {
    query: { withCounts: 'true', ...(city ? { city } : {}), ...(country ? { country } : {}) },
  }).then((d) => d.counts ?? null);

export const cities = () => api<{ cities: City[] }>('/public/cities').then((d) => d.cities);

/**
 * The cities with events, and EVERY country with events (2026-12-05: the
 * Country filter is not CA and US only). An older server sends no
 * `countries`; they are then added up from the cities.
 */
export const places = () => api<{ cities: City[]; countries?: { country: string; events: number }[] }>('/public/cities');

/** Eventsli's own sponsors, the ones the website's homepage shows. */
export const sponsors = () => api<{ sponsors: Sponsor[] }>('/public/sponsors').then((d) => d.sponsors);

export const eventsNear = (lat: number, lng: number) =>
  api<NearAnswer>('/public/events/near', { query: { lat, lng, limit: 24 } });

/**
 * TONIGHT (2026-12-04): now, tonight, tomorrow and the weekend, grouped by the
 * server on each event's own clock. A chosen city, or the phone's position
 * ROUNDED to about a kilometre — precise enough for "3 km away", and the same
 * rounded point lets the server's short cache answer neighbours alike.
 */
export const tonight = (where: { city?: string; country?: string; lat?: number; lng?: number }) =>
  api<TonightFeed>('/public/tonight', {
    query: {
      ...(where.city ? { city: where.city, ...(where.country ? { country: where.country } : {}) } : {}),
      ...(!where.city && where.lat !== undefined && where.lng !== undefined
        ? { lat: Math.round(where.lat * 100) / 100, lng: Math.round(where.lng * 100) / 100 }
        : {}),
    },
  });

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
  /** The total this screen showed; the API answers PRICE_CHANGED if it moved (2026-12-05). */
  expectedTotalCents?: number;
};

// ─── Coming soon, organizers ────────────────────────────────────────────────

/** One email, once, when sales open (comingSoonService). */
export const notifyWhenOnSale = (slug: string, email: string, token?: string | null) =>
  api<{ subscribed: boolean }>(`/public/events/${encodeURIComponent(slug)}/notify`, { method: 'POST', body: { email }, token });

/** The content rule (2026-12-04): anyone may report an event that breaks the guidelines. */
export type ReportReason = 'alcohol' | 'gambling' | 'adult' | 'drugs' | 'other';
export const reportEvent = (slug: string, reason: ReportReason, details: string | null, token?: string | null) =>
  api<{ received: boolean; created: boolean }>(`/public/events/${encodeURIComponent(slug)}/report`, { method: 'POST', body: { reason, details }, token });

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

/** The Event Day page for an event I hold a ticket to (2026-12-04). */
export const eventDay = (token: string, eventId: string) =>
  api<EventDayData>(`/tickets/events/${encodeURIComponent(eventId)}/day`, { token });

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

// ─── Paying the organizer directly (2026-12-04) ─────────────────────────────
// The website's offline checkout, in the app (owner: "how can I buy manual?").
// The organizer switches it on per event and lists their methods (Zelle,
// cash, bank transfer…); the seats are reserved until a deadline and the
// tickets are issued once the organizer confirms the money arrived.

export type OfflineMethod = { id: string; kind: string; label: string; requireProof: boolean };

/** `available: false` = card only, exactly as before. */
export type OfflineOptions = {
  card: boolean;
  available: boolean;
  dueAt?: string;
  totalCents?: number;
  currency?: string;
  methods?: OfflineMethod[];
  lines?: { label: string; amountCents: number }[];
};

export type OfflinePayment = {
  id: string;
  status: 'awaiting' | 'paid' | 'expired' | 'cancelled' | 'voided' | 'refunded';
  reference: string;
  amountCents: number;
  currency: string;
  dueAt: string;
  method: { kind?: string; label?: string; instructions?: string | null };
  sentAt: string | null;
  proof: { uploadedAt: string; contentType: string } | null;
  proofRequired: boolean;
  orderId: string | null;
  event: { title: string; slug: string; startsAt: string; timezone: string | null; venueName: string | null; city: string | null } | null;
  organizer: { name: string } | null;
};

/**
 * The server checks the HOLD's own token (x-access-token), not the login.
 * Sending only the login token was refused as "not yours", so the app fell
 * back to card only and the choice never showed (fixed 2026-12-05).
 */
export const offlineOptions = (reservationId: string, reservationToken: string, token?: string | null) =>
  api<OfflineOptions>(`/public/reservations/${reservationId}/offline-options`, { reservationToken, token });

/** Reserve and pay the organizer: the same buyer details as the card checkout, plus the method. */
export const reserveOffline = (reservationId: string, reservationToken: string, buyer: Buyer & { methodId: string }, token?: string | null) =>
  api<OfflinePayment & { accessToken: string }>(`/public/reservations/${reservationId}/offline`, {
    method: 'POST', body: buyer, reservationToken, token,
  });

export const offlinePayment = (id: string, accessToken: string) =>
  api<OfflinePayment>(`/public/offline-payments/${id}`, { query: { token: accessToken } });

/** "I've sent the payment": tells the organizer to check. */
export const markOfflineSent = (id: string, accessToken: string) =>
  api<OfflinePayment>(`/public/offline-payments/${id}/sent`, { method: 'POST', query: { token: accessToken } });

export const cancelOffline = (id: string, accessToken: string) =>
  api<OfflinePayment>(`/public/offline-payments/${id}/cancel`, { method: 'POST', query: { token: accessToken } });

// ─── Post an event from the app (2026-12-05) ────────────────────────────────
// A display-only listing, always reviewed. /me/listings decides everything
// that makes it a listing; the app only sends what was typed.

export const listingStart = (token: string) => api<ListingStart>('/me/listings/start', { token });
export const myListings = (token: string) => api<Listing[]>('/me/listings', { token });
export const listing = (token: string, id: string) => api<Listing>(`/me/listings/${id}`, { token });
export const createListing = (token: string, body: ListingInput) =>
  api<Listing>('/me/listings', { method: 'POST', body, token });
export const updateListing = (token: string, id: string, body: Partial<ListingInput>) =>
  api<Listing>(`/me/listings/${id}`, { method: 'PATCH', body, token });
export type ContentDeclaration = { alcohol: boolean; gambling: boolean; adult: boolean; drugs: boolean };
export const submitListing = (token: string, id: string, declaration: ContentDeclaration) =>
  api<Listing>(`/me/listings/${id}/submit`, { method: 'POST', body: { declaration, acceptTerms: true }, token });
export const withdrawListing = (token: string, id: string) =>
  api<Listing>(`/me/listings/${id}/withdraw`, { method: 'POST', token });
export const takeDownListing = (token: string, id: string) =>
  api<Listing>(`/me/listings/${id}/take-down`, { method: 'POST', token });
/** Sell tickets for a live listing: a ticketed copy, finished on the website (2026-12-05). */
export const convertListing = (token: string, id: string) =>
  api<{ eventId: string; status: string; reused: boolean; continueUrl: string }>(`/me/listings/${id}/convert`, { method: 'POST', token });
export const deleteListing = (token: string, id: string) =>
  api<{ deleted: boolean }>(`/me/listings/${id}`, { method: 'DELETE', token });

/** The host profile: the website's organizer setup (POST /organizer), in four fields. */
export type HostInput = { displayName: string; legalName: string; description: string; country: string };
export const createHost = (token: string, host: HostInput) =>
  api<unknown>('/organizer', { method: 'POST', body: { ...host, acceptPolicies: true }, token });
export const finishHost = (token: string, host: Omit<HostInput, 'country'>) =>
  api<unknown>('/organizer', { method: 'PATCH', body: { ...host, acceptPolicies: true }, token });

/** Venue search (Google Places through our API, hosts only). */
export const placeSuggest = (token: string, q: string, session: string, country?: string) =>
  api<PlaceSuggestion[]>('/places/suggest', { query: { q, session, country }, token });
export const placeDetails = (token: string, placeId: string, session: string) =>
  api<PlaceDetails>(`/places/${encodeURIComponent(placeId)}`, { query: { session }, token });

/** The photo: a signed upload, the bytes, then "use it" (the website's three steps). */
export const coverUploadUrl = (token: string, eventId: string, contentType: string) =>
  api<{ uploadUrl: string; path: string; maxBytes: number }>(`/events/${eventId}/cover-upload`, {
    method: 'POST', body: { contentType }, token,
  });
export const setCover = (token: string, eventId: string, path: string) =>
  api<unknown>(`/events/${eventId}/cover`, { method: 'PUT', body: { path }, token });

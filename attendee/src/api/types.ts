/**
 * The API's shapes, as this app reads them. Each names the backend function
 * that produces it, so a change there has an obvious place to land here.
 */

/** authController.shapeIdentity */
export type User = {
  id: string;
  email: string;
  fullName: string | null;
  role: string;
  accountTypes: string[];
};

/** POST /auth/app/login, /auth/app/token */
export type AppSession = { token: string; expiresAt: string; user: User };

export type Availability = {
  seatsTotal: number | null;
  seatsAvailable: number | null;
  soldOut: boolean;
  sellingFast?: boolean;
} | null;

/** discoveryController.shape (+ fromPriceCents/availability on a listing), or lockedListing. */
export type EventCard = {
  id: string;
  slug: string;
  title: string;
  isPrivate?: boolean;
  blurredCover?: boolean;
  comingSoon: boolean;
  venue: string | null;
  city: string | null;
  venueAddress: string | null;
  venueAddressFull?: string | null;
  country?: string;
  timezone: string | null;
  startsAt: string;
  endsAt: string | null;
  isPast: boolean;
  currency?: string;
  category: string | null;
  categoryLabel: string | null;
  coverUrl: string | null;
  displayOnly: boolean;
  admissionType?: 'reserved' | 'general';
  highlights?: string[];
  venueLocation?: { lat: number; lng: number } | null;
  maxTicketsPerOrder?: number | null;
  organizer: { name: string } | null;
  fromPriceCents: number | null;
  availability: Availability;
  /** GET /public/events/near */
  distanceKm?: number;
  /** GET /me/saved-events */
  savedAt?: string;
  /** With `sort=recommended` (2026-12-05): why it is shown, in the visitor's words. */
  recommended?: { reasons: { code: string; text: string }[]; version?: string };
};

/** discoveryController.publicTier */
export type Tier = {
  id: string;
  name: string;
  description: string | null;
  priceCents: number;
  kind: string;
  free: boolean;
  /** Shown only through an organizer's ?tier= link; never listed. */
  hidden: boolean;
  maxPerOrder: number | null;
  notYetOnSale: boolean;
  salesEnded: boolean;
  onSale: boolean;
  remaining: number | null;
  soldOut: boolean;
  salesStartAt: string | null;
};

/** addonService.listForBuyer — an extra sold with the tickets (a parking pass, a drink). */
export type Addon = {
  id: string; name: string; description: string | null; priceCents: number;
  /** null: no limit. */
  remaining: number | null;
  imageUrl: string | null;
};

/** organizerProfileService.linkFor */
export type OrganizerLink = {
  name: string; slug: string; logoUrl: string | null;
  contact: { email: string | null; phone: string | null; website: string | null };
  social: { key: string; label: string; url: string }[];
};

/** GET /public/events/:slug */
export type EventDetail = EventCard & {
  description: string | null;
  payments: { card: boolean; manual: boolean };
  purchasable: boolean;
  tiers: Tier[];
  organizerProfile?: OrganizerLink | null;
  addons?: Addon[];
  venueDirections?: string | null;
  // eventContentService.publicBundle — what the organizer added to the page.
  gallery?: { id: string; kind: string; url: string; caption: string | null }[];
  schedule?: { id: string; startsAt: string | null; endsAt: string | null; title: string; description: string | null; location: string | null }[];
  sponsors?: { id: string; name: string; logoUrl: string | null; linkUrl: string | null; level: string | null }[];
  policies?: { id: string; kind: string; title: string; body: string }[];
  /** Know before you go + the organizer's tips (2026-12-04); always present on a new API, empty when unfilled. */
  dayGuide?: DayGuide;
};

// ─── Going out: Tonight and the Event Day page (2026-12-04) ────────────────

/** backend/utils/dayGuide.js shapeGuide */
export type DayGuide = {
  doorsOpenAt: string | null;
  lastEntryAt: string | null;
  arriveEarlyMinutes: number | null;
  entrance: { en: string | null; ar: string | null };
  dressCode: { en: string | null; ar: string | null };
  facts: Partial<{
    familyFriendly: boolean; familySeating: boolean; accessible: boolean; prayerArea: boolean;
    food: boolean; smokeFree: boolean; idRequired: boolean; reEntry: boolean; minAge: number;
    parking: 'free' | 'paid' | 'street' | 'none'; bags: 'any' | 'small' | 'none'; payAtStalls: 'cash' | 'card' | 'both';
  }>;
  tips: { text: string | null; textAr: string | null }[];
  updatedAt: string | null;
  empty: boolean;
  /** A doors / last-entry time the event has moved away from was left out (2026-12-04). */
  timesOutdated?: boolean;
};

export type TonightSection = 'soon' | 'tonight' | 'tomorrow' | 'weekend' | 'next';
export type TonightCta = 'tickets' | 'seats' | 'free' | 'soldout' | 'info';

/** GET /public/tonight — a listing card plus where it sits on tonight's clock. */
export type TonightCard = EventCard & {
  distanceKm?: number;
  tonight: {
    section: TonightSection;
    live: boolean;
    ongoing: boolean;
    untimed: boolean;
    startsInMin: number | null;
    cta: TonightCta;
  };
};

export type TonightFeed = {
  now: string;
  scope: { kind: 'near'; radiusKm: number } | { kind: 'city'; city: string; country: string | null } | { kind: 'everywhere' };
  widened: { kind: 'country'; country: string } | { kind: 'radius'; radiusKm: number } | null;
  sections: { key: TonightSection; events: TonightCard[] }[];
  total: number;
};

/** GET /tickets/events/:eventId/day (dayGuideService.dayFor) */
export type EventDayData = {
  event: {
    id: string; slug: string; title: string; cancelled: boolean;
    startsAt: string; endsAt: string | null; timezone: string | null; coverUrl: string | null;
    category: string | null; categoryLabel: string | null;
    venue: string | null; venueAddress: string | null; venueAddressFull?: string | null; venueDirections?: string | null;
    city: string | null; country: string | null;
    venueLocation: { lat: number; lng: number } | null;
    organizer: { name: string } | null;
  };
  guide: DayGuide;
  schedule: { id: string; startsAt: string | null; endsAt: string | null; title: string; location: string | null }[];
  organizerProfile: OrganizerLink | null;
};

/** GET /public/organizers/:slug (organizerProfileService.bySlug) */
export type OrganizerPage = {
  organizer: Omit<OrganizerLink, 'logoUrl'> & {
    logoUrl: string | null; description: string | null; country: string | null; memberSince: string | null;
  };
  stats: { upcoming: number; past: number };
  upcoming: EventCard[];
  past: EventCard[];
};

/** GET /public/event-categories → labelled */
export type Category = { slug: string; label: string; blurb: string | null; imageUrl: string | null };
/** One of Eventsli's own sponsors (Admin › Sponsors), as GET /public/sponsors gives it. */
export type Sponsor = { id: string; name: string; logoUrl: string; linkUrl: string | null; blurb: string | null; size: string | null };

/** GET /public/cities */
export type City = { city: string; country: string; events: number };

/** GET /public/events/near */
export type NearAnswer = {
  places: { city: string; country: string; events: number; distanceKm: number }[];
  nearest: { city: string; country: string; distanceKm: number } | null;
  radiusKm: number;
  events: EventCard[];
};

/** GET /public/events/:slug/seat-map (seatMapController.publicMap) */
export type SeatMap = {
  event: {
    id: string; slug: string; title: string; currency: string;
    purchaseMode: string; admissionType: 'reserved' | 'general';
    maxTicketsPerOrder: number | null; startsAt: string; endsAt: string | null;
  };
  /** `layout` is the organizer's drawing (zones, sections, look, world) — read
   *  only through the website's own readers (src/seating/model.ts). */
  map: { id: string; version: number; layout?: Record<string, unknown> | null } | null;
  tiers: { id: string; name: string; priceCents: number; onSale: boolean; soldOut: boolean; maxPerOrder: number | null; description: string | null; kind: string }[];
  tables: {
    id: string; label: string; seatCount: number; priceCents: number | null;
    status: string; canBookWhole: boolean; isPrivate: boolean;
    /** Private and not unlocked (2026-11-24): drawn, marked Private, not for sale. */
    locked?: boolean;
    /** Percent of the map's world, the table's centre; rotation in degrees. */
    position: { x: number; y: number; rotation: number };
    shape: string;
    categoryId?: string | null;
    /** The table's ticket type: with several on the map, its colour. */
    tierId?: string | null;
    /** OPEN SEATING (2026-11-29): booked by the place — how many, never which
     *  seat. Its seats come without numbers. */
    placesOpen?: boolean;
    /** The smallest booking there (e.g. 2), unless fewer places are left. */
    placesMin?: number;
    placesLeft?: number | null;
    /** What the next places cost, in the order the hold takes them. */
    placePrices?: (number | null)[];
  }[];
  seats: {
    id: string; tableId: string | null; tierId: string | null; section: string | null;
    row: string | null; number: string | number | null; priceCents: number | null;
    /** Where the seat is drawn among its table's seats, 1..n (theatre numbering, 2026-11-28). */
    index?: number | null;
    available: boolean; reason?: string;
  }[];
  hiddenTableCount: number;
  /** Private tables on the map this buyer has not unlocked. */
  lockedTableCount?: number;
  /** The event's table categories: a table in one is painted its colour. */
  categories?: { id: string; name: string; color: string | null }[];
  /** Vendor booths drawn on the seat map — scenery to a buyer. */
  vendorBooths?: { plan: unknown; booths?: Record<string, unknown>; boothTypes?: unknown[] } | null;
};

/** POST /public/events/:slug/hold (seatMapController.shapeHold) */
export type Hold = {
  reservationId: string;
  reservationToken: string;
  expiresAt: string;
  seatCount: number;
  subtotalCents: number;
  currency: string;
  tableLabel: string | null;
};

/** pricingService.publicBreakdown — the money, as the buyer will be charged. */
export type Breakdown = {
  currency: string;
  admits: number;
  lines: { label: string; amountCents: number; addon?: boolean; basis?: unknown }[];
  /** The add-ons this hold already carries. */
  addons?: { addonId: string; name: string; quantity: number; unitPriceCents: number }[];
  totalCents: number;
  expiresAt: string;
  heldForMs: number | null;
  event: {
    slug: string; title: string; venue: string | null; startsAt: string | null;
    timezone: string | null; coverUrl: string | null; city: string | null;
    organizerName: string | null;
  };
};

/** One ticket the hold will issue, for its holder form (ticketHolders.slotsFor). */
export type HolderSlot = { key: string; title: string; place: string | null; tierName: string | null };

/** GET /public/reservations/:id/quote (checkoutController.quote) */
export type Quote = Breakdown & {
  /** "VIP × 2 at EGP 1,600" — presentation only; the total is `totalCents`. */
  tickets?: { key: string; name: string; unitPriceCents: number; quantity: number }[];
  /** Who each ticket is for. `slots` is empty for one ticket or when not asked. */
  holders?: { mode: 'full' | 'required' | 'optional' | 'off'; slots: HolderSlot[] };
  /** "Whose guest are you?" — null when the event does not ask. */
  guestOf?: { mode: 'required' | 'optional'; question: string; hosts: { id: string; name: string; code?: string }[] } | null;
  addonsOffered?: Addon[];
  /** The organizer's policies marked "show at checkout". */
  policies?: { id: string; kind: string; title: string; body: string }[];
};

/** GET /public/checkout/:sessionId */
export type CheckoutResult = {
  status: string;
  sessionStatus?: string | null;
  order: { id: string; ticketCount?: number } | null;
};

/** ticketService.shape */
export type Ticket = {
  id: string;
  status: string;
  attendeeName: string | null;
  tierName: string | null;
  /** ticketService.placeOf — null for general admission. */
  seat: { section: string | null; row: string | null; number: string | number | null } | null;
  table: string | null;
  addons: string[];
  transferred: boolean;
  transferredAway: boolean;
  scannedAt: string | null;
  qr: string | null;
};

/** GET /tickets (ticketController.mine) */
export type Order = {
  orderId: string;
  received?: boolean;
  event: {
    id: string; title: string; slug: string; startsAt: string; endsAt: string | null;
    timezone: string | null; venue: string | null; cancelled: boolean;
    /** Since 2026-11-24; an older API sends neither. */
    city?: string | null; coverUrl?: string | null;
    /** Since 2026-12-05: ranks Home and Explore by the kinds of events booked. */
    category?: string | null;
  } | null;
  currency: string | null;
  totalCents: number | null;
  purchasedAt: string;
  /** Since 2026-12-03: the event's organizer allows emailing these again (an older API sends neither). */
  canResend?: boolean;
  /** Where a resend goes, masked ("fa••••@gmail.com"). */
  resendTo?: string | null;
  tickets: Ticket[];
};

export type NotificationAction = {
  type: 'inbox' | 'event' | 'tickets' | 'organizer' | 'url';
  organizerSlug?: string;
  url?: string;
};

/** GET /me/notifications (meController.shapeNotification) */
export type AppNotification = {
  id: string;
  kind: 'tickets_issued' | 'ticket_received' | 'event_reminder' | 'event_cancelled' | 'event_moved' | 'welcome' | 'broadcast' | 'offer';
  title: string;
  body: string;
  eventId: string | null;
  eventSlug: string | null;
  coverUrl: string | null;
  orderId: string | null;
  /** What a tap on a hand-written one does (2026-12-02); null for automatic notices. */
  action?: NotificationAction | null;
  read: boolean;
  createdAt: string;
};

/** GET /me/account-deletion (backend utils/accountDeletion.js shapeCheck, 2026-12-04). */
export type AccountDeletionCheck = {
  canDelete: boolean;
  blocker: 'ACCOUNT_GONE' | 'STAFF_ACCOUNT' | 'ORGANIZER_ACCOUNT' | 'PARTNER_OWNER' | null;
  blockerMessage: string | null;
  upcomingTickets: number;
  upcomingEvents: number;
  paidOrders: number;
  confirmWord: string;
  /** What goes and what stays, in the server's words: the ones the function enacts. */
  deletes: string[];
  keeps: string[];
  /** How this account proves it is theirs before anything is deleted (2026-12-04). */
  verification?: { hasPassword: boolean; codeTo: string | null; tokenMinutes: number };
};

// ─── Events posted from the app (2026-12-05, /me/listings) ───────────────────

/** Where a listing is, as the person who posted it reads it. */
export type ListingStage = 'draft' | 'waiting' | 'declined' | 'live' | 'over' | 'removed' | 'suspended' | 'moved';

export type Listing = {
  id: string;
  slug: string;
  title: string;
  description: string;
  category: string;
  status: string;
  stage: ListingStage;
  canEdit: boolean;
  canDelete: boolean;
  canSubmit: boolean;
  canTakeDown: boolean;
  /** A live listing may start a ticketed version, finished on the website. */
  canSellTickets?: boolean;
  /** The ticketed version already started, if any. */
  ticketDraft?: { eventId: string; status: string; continueUrl: string } | null;
  rejectionReason: string | null;
  startsAt: string;
  endsAt: string;
  timezone: string;
  /** "YYYY-MM-DDTHH:mm" on the venue's clock. */
  startLocal: string | null;
  endLocal: string | null;
  venueName: string | null;
  venueAddress: string | null;
  city: string | null;
  country: string;
  venuePlaceId: string | null;
  venueLat: number | null;
  venueLng: number | null;
  coverUrl: string | null;
  createdAt: string;
  /** Only on the submit answer: the content check held it for a person. */
  heldForContentCheck?: boolean;
};

/** GET /me/listings/start — what the "Post an event" flow needs first. */
export type ListingStart = {
  host: { displayName: string; country: string; setupComplete: boolean; banned: boolean } | null;
  suggestedName: string;
  /** Countries a host profile may be made in (only when there is none yet). */
  hostCountries: string[];
  counts: { newToday: number; waiting: number; live: number };
  limits: {
    newPerDay: number; waiting: number; live: number; maxDaysLong: number;
    title: { min: number; max: number }; description: { min: number; max: number };
  };
  canCreate: { ok: boolean; message?: string };
  placesEnabled: boolean;
  links: { sellTickets: string; organizerTerms: string; guidelines: string };
};

/** The fields the app sends to create or edit a listing. */
export type ListingInput = {
  title: string;
  description: string;
  category: string;
  timezone: string;
  startLocal: string;
  endLocal: string;
  city: string;
  venueName: string | null;
  venueAddress: string | null;
  venuePlaceId: string | null;
  venueLat: number | null;
  venueLng: number | null;
};

export type PlaceSuggestion = { placeId: string; primary: string; secondary: string };
export type PlaceDetails = {
  placeId: string; name: string; address: string; city: string | null;
  lat: number | null; lng: number | null; timeZone: string | null;
};

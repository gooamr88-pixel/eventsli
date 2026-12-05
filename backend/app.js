const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const logger = require('./utils/logger');
const { sendFail } = require('./utils/responseEnvelope');

// ─── Startup validation ─────────────────────────────────────────────────────
// Fail at boot, loudly, rather than at 2am on the first checkout. A missing
// JWT_SECRET does not surface until someone logs in; a missing STRIPE_SECRET_KEY
// does not surface until someone tries to pay.
const REQUIRED_ENV = [
  'JWT_SECRET', 'QR_JWT_SECRET',
  'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY',
  'IP_HASH_SALT',
];

// Stripe keys are required only when card payments are turned ON. Keyed off the
// operator's INTENT (the flag), so enabling payments without keys fails loudly
// instead of silently staying disabled.
const stripeIntended = /^(1|true|yes|on)$/i.test(String(process.env.PAYMENTS_STRIPE_ENABLED || '').trim());
// Two webhook secrets: card sales are DIRECT charges on organizers' own
// accounts (TECH-AUDIT-LOG T-074), so checkout, refund and dispute events come
// from the Connect endpoint; only the platform's own events (application fees)
// come from the account endpoint. Without the Connect secret no card payment
// would ever be fulfilled by its webhook.
if (stripeIntended) REQUIRED_ENV.push('STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_CONNECT_WEBHOOK_SECRET');

// Every QR image in a ticket email is an absolute link back to this API. Unset,
// the src is relative, no mail client can resolve it, and every buyer gets a
// ticket with a broken image where the code should be — discovered at the door.
// Fatal in production; a laptop is allowed to run without it.
if (process.env.NODE_ENV === 'production') REQUIRED_ENV.push('BACKEND_URL');

const missing = REQUIRED_ENV.filter((key) => !process.env[key]);
if (missing.length > 0) {
  logger.error(`FATAL: missing required environment variables: ${missing.join(', ')}`);
  process.exit(1);
}

// The QR v2 signing key is optional (without it codes stay legacy), but a key
// that is set and unreadable would print tickets no door could verify offline.
try {
  require('./services/qrSigning').assertConfig();
} catch (err) {
  logger.error(`FATAL: ${err.message}`);
  process.exit(1);
}
if (process.env.NODE_ENV === 'production' && !process.env.QR_SIGNING_KEY) {
  logger.warn('QR_SIGNING_KEY is not set: new tickets get legacy codes, which a check-in app with no signal can only match against its event list.');
}

// A reservation shorter than the Stripe Checkout session lets a buyer pay for a
// seat that was already released and resold — two people, one chair. Refuse to
// boot rather than ship that. (Pressing "Pay" also lengthens the hold to cover
// its session — services/checkoutSessions.js — so this is the floor, not the
// whole guarantee.)
//
// `Number.isFinite`, because parseInt('35m') is 35 but parseInt('thirty') is
// NaN, and `NaN < 31` is false: a typo used to pass this check and then fail
// every hold on the NOT NULL `expires_at` (TECH-AUDIT-LOG T-032).
const RESERVATION_TTL = parseInt(process.env.RESERVATION_TTL_MINUTES || '35', 10);
if (!Number.isFinite(RESERVATION_TTL) || RESERVATION_TTL < 31) {
  logger.error(
    `FATAL: RESERVATION_TTL_MINUTES is ${RESERVATION_TTL}. A Stripe Checkout session lasts at ` +
    'least 30 minutes, so the seat hold must outlast it. Set 35 or more.',
  );
  process.exit(1);
}

/**
 * A LIVE Stripe key outside production. Warned about, never blocked.
 *
 * There is no technical difference between a test key and a live one at the
 * point of use, so nothing downstream can tell you that the checkout you just
 * ran on localhost created a real charge on a real card. The only moment that
 * fact is visible is here, at boot, before anyone has taken any money.
 *
 * It is deliberately NOT fatal. Running a live key locally is a legitimate and
 * necessary thing to do — verifying the money path end to end against the real
 * account is the one test that cannot be faked, and `scripts/probe-live-*` and
 * `verify-live-money-path.js` exist precisely to do it. Refusing to boot would
 * break the very workflow this warning is describing.
 *
 * So it says the thing and gets out of the way. The intent is that the line is
 * NOISY: if it scrolls past on every ordinary dev run, that is the signal, not
 * the annoyance.
 */
if (process.env.NODE_ENV !== 'production' && stripeIntended) {
  const live = ['STRIPE_SECRET_KEY', 'STRIPE_PUBLISHABLE_KEY']
    .filter((key) => /^(sk|pk)_live_/.test(String(process.env[key] || '')));
  if (live.length > 0) {
    logger.warn(
      `LIVE Stripe credentials in a NODE_ENV=${process.env.NODE_ENV || 'undefined'} process `
      + `(${live.join(', ')}). Card payments are ENABLED, so any checkout run against this `
      + 'server charges a real card on the live account — there is no test-mode net under it. '
      + 'Intentional for a live money-path check; otherwise switch to sk_test/pk_test keys.',
    );
  }
}

// SMS configuration that would quietly misbehave in production. Warned, never fatal.
for (const w of require('./services/sms/bootCheck').bootWarnings()) logger.warn(`SMS: ${w}`);
for (const w of require('./services/whatsapp/config').bootWarnings()) logger.warn(w);

const app = express();

// Behind nginx every request arrives from 127.0.0.1 with the real client IP in
// X-Forwarded-For. Trust exactly ONE hop — a numeric count, not `true`, so a
// spoofed XFF cannot impersonate an address and dodge the rate limiter.
app.set('trust proxy', 1);

app.use(helmet({
  crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  crossOriginEmbedderPolicy: false,
  hsts: { maxAge: 31536000, includeSubDomains: true, preload: true },
}));

// ─── CORS ───────────────────────────────────────────────────────────────────
const allowedOrigins = String(process.env.FRONTEND_URL || '')
  .split(',')
  .map((o) => o.trim().replace(/\/$/, ''))
  .filter(Boolean);

app.use(cors({
  origin(origin, callback) {
    // No origin: server-to-server, curl, or a same-origin navigation.
    if (!origin || allowedOrigins.includes(origin.replace(/\/$/, ''))) {
      return callback(null, true);
    }
    logger.warn({ origin }, 'CORS rejected an origin');
    return callback(new Error('Not allowed by CORS'));
  },
  credentials: true,
  optionsSuccessStatus: 200,
}));

app.use(compression({ threshold: 1024 }));
app.use(cookieParser());

// ─── Body parsing ───────────────────────────────────────────────────────────
// Stripe signs the RAW bytes. Once express.json() has parsed and re-serialised
// the body the signature no longer verifies, so the buffer is captured here.
app.use(express.json({
  limit: '2mb',
  verify: (req, res, buf) => {
    if (req.originalUrl && (req.originalUrl.startsWith('/api/v1/payments/webhook')
      // Meta signs the raw bytes of a WhatsApp webhook the same way.
      || req.originalUrl.startsWith('/api/v1/webhooks/whatsapp'))) {
      req.rawBody = buf;
    }
  },
}));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// ─── Rate limiting ──────────────────────────────────────────────────────────
// Never off in production, whatever the flag says — the same rule makeLimiter
// applies to every route-level limiter. This one used to honour the flag in
// production, so a DISABLE_RATE_LIMIT copied from a test config into a live
// .env removed the global budget while leaving the login limits in place, and
// nothing said so beyond one boot-time warning.
const RATE_LIMIT_DISABLED = process.env.DISABLE_RATE_LIMIT === 'true'
  && process.env.NODE_ENV !== 'production';
if (process.env.DISABLE_RATE_LIMIT === 'true' && !RATE_LIMIT_DISABLED) {
  logger.warn('DISABLE_RATE_LIMIT is set in production and is being IGNORED.');
}

// An optional shared store so limits are GLOBAL across pm2 cluster workers.
// The default MemoryStore is per-process: with `instances: 'max'` the effective
// limit becomes N× and, worse, non-deterministic — the same client is allowed or
// throttled depending purely on which worker answered.
let redisClient = null;
let RedisStore = null;
if (!RATE_LIMIT_DISABLED && process.env.REDIS_URL) {
  try {
    const IORedis = require('ioredis');
    redisClient = new IORedis(process.env.REDIS_URL, { maxRetriesPerRequest: 2 });
    redisClient.on('error', (e) => logger.error({ err: e.message }, 'Redis (rate-limit) error'));
    ({ RedisStore } = require('rate-limit-redis'));
    logger.info('Rate limiting backed by Redis (shared across workers)');
  } catch (e) {
    // A missing optional dependency must degrade to the in-memory store with a
    // warning, never take the API down.
    redisClient = null;
    RedisStore = null;
    logger.warn(`REDIS_URL is set but the optional deps are unavailable — falling back to the per-process limiter. (${e.message})`);
  }
}
const storeFor = (prefix) => (redisClient && RedisStore
  ? new RedisStore({ sendCommand: (...args) => redisClient.call(...args), prefix: `rl:${prefix}:` })
  : undefined);

// The Next.js server renders public event pages by calling this API from the
// box itself, so every SSR request would collapse onto ONE rate-limit key.
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const skipInternal = (req) => LOOPBACK.has(req.ip);

// Stripe retries a failed webhook with backoff and can burst on a busy event.
// Exempt it: it is authenticated by HMAC signature, not by volume.
const isStripeWebhook = (req) => (req.originalUrl || '').startsWith('/api/v1/payments/webhook');
// SMS provider callbacks: authenticated per request (signature or per-message
// token), and a busy campaign produces one receipt per message from a handful
// of provider IPs. See routes/smsRoutes.js.
const isSmsWebhook = (req) => (req.originalUrl || '').startsWith('/api/v1/sms/webhooks/')
  // WhatsApp (2026-11-28): signed by Meta, one call per message and receipt.
  || (req.originalUrl || '').startsWith('/api/v1/webhooks/whatsapp');

// The door's scans are device-authenticated and share one venue IP. They get a
// per-device limit in routes/scanRoutes.js instead — see utils/gateRoutes.js.
const { isGateScanRequest } = require('./utils/gateRoutes');

if (RATE_LIMIT_DISABLED) {
  logger.warn('Rate limiting is DISABLED. Never run production like this.');
} else {
  app.use('/api', rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 1000,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => skipInternal(req) || isStripeWebhook(req) || isSmsWebhook(req) || isGateScanRequest(req),
    store: storeFor('api'),
    handler: (req, res) => sendFail(res, {
      status: 429, error: 'RATE_LIMITED',
      message: 'Too many requests. Please try again in a few minutes.',
    }),
  }));
}

// ─── Routes ─────────────────────────────────────────────────────────────────
app.use('/api/v1', require('./routes/healthRoutes'));
app.use('/api/v1/auth', require('./routes/authRoutes'));
// Organizer SMS campaigns: mounted before the organizer router so its paths win.
app.use('/api/v1/organizer/sms', require('./routes/organizerSmsRoutes'));
// App notifications an organizer writes to their own buyers (2026-12-02).
app.use('/api/v1/organizer/app-notifications', require('./routes/organizerAppNotificationRoutes'));
// VIP Services with WhatsApp (2026-11-28): the organizer's requests, and
// Meta's signed webhook — routes/vipRoutes.js.
const vipRoutes = require('./routes/vipRoutes');
app.use('/api/v1/organizer/vip', vipRoutes.organizer);
app.use('/api/v1/webhooks', vipRoutes.webhooks);
app.use('/api/v1/organizer', require('./routes/organizerRoutes'));
// Sponsorships (2026-11-20): the organizer's pipeline, the sponsor portal and
// the public "Become a sponsor" page — routes/sponsorshipRoutes.js.
const sponsorshipRoutes = require('./routes/sponsorshipRoutes');
app.use('/api/v1/events/:eventId/sponsorship', sponsorshipRoutes.organizer);
app.use('/api/v1/partner/sponsorships', sponsorshipRoutes.partner);
// A private event's sponsor and vendor pages are behind its password too
// (2026-11-22) — they name its date and venue. services/eventAccess.js.
const eventAccess = require('./services/eventAccess');
const { optionalAuth: optionalAuthForAccess } = require('./middleware/auth');
app.use('/api/v1/public/events/:slug/sponsorship', optionalAuthForAccess, eventAccess.gate(), sponsorshipRoutes.publicRouter);
// Vendors (2026-11-20): applications, booth types, the vendor portal and the
// public vendor page — routes/vendorRoutes.js.
const vendorRoutes = require('./routes/vendorRoutes');
app.use('/api/v1/events/:eventId/vendors', vendorRoutes.organizer);
app.use('/api/v1/partner/vendors', vendorRoutes.vendor);
app.use('/api/v1/public/events/:slug/vendors', optionalAuthForAccess, eventAccess.gate(), vendorRoutes.publicRouter);
app.use('/api/v1/events', require('./routes/eventRoutes'));
// Venue search for the create-event wizard. Proxied rather than called from
// the browser so the Places key stays server-side and the CSP does not have to
// admit Google — see services/placesService.js.
app.use('/api/v1/places', require('./routes/placesRoutes'));
// Eventsli AI — read-only drafts; every write still goes through /events.
// Off unless AI_ENABLED is set and a provider key exists (services/ai/config.js).
app.use('/api/v1/ai', require('./routes/aiRoutes'));
// Book a demo (2026-11-19): its own router, ahead of the general public one.
app.use('/api/v1/public/demo', require('./routes/demoRoutes'));
// VIP Services for every visitor (2026-11-28): routes/vipPublicRoutes.js.
app.use('/api/v1/public/vip', require('./routes/vipPublicRoutes'));
app.use('/api/v1/public', require('./routes/publicRoutes'));
app.use('/api/v1/tickets', require('./routes/ticketRoutes'));
// Events posted from the attendee app (2026-12-05): display-only listings,
// always reviewed. Before /me so its paths are not read as /me's.
app.use('/api/v1/me/listings', require('./routes/appListingRoutes'));
// The attendee app's saved events, inbox and push devices (2026-11-24).
app.use('/api/v1/me', require('./routes/meRoutes'));
app.use('/api/v1/payments', require('./routes/paymentRoutes'));
app.use('/api/v1/scan', require('./routes/scanRoutes'));
// The native check-in app's public configuration (minimum version, store links).
app.use('/api/v1/app', require('./routes/appRoutes'));
// SMS: provider webhooks, the unsubscribe link, a person's own preferences.
app.use('/api/v1/sms', require('./routes/smsRoutes'));
// One guard for all three admin routers — see routes/admin/index.js.
app.use('/api/v1/admin', require('./routes/admin'));

// ─── 404 ────────────────────────────────────────────────────────────────────
app.use((req, res) => sendFail(res, {
  status: 404, error: 'NOT_FOUND',
  message: `No route matches ${req.method} ${req.path}`,
}));

// ─── Error handler ──────────────────────────────────────────────────────────
// Four arguments, or Express does not treat it as an error handler.
app.use((err, req, res, _next) => {
  if (err && err.message === 'Not allowed by CORS') {
    return sendFail(res, { status: 403, error: 'FORBIDDEN', message: 'Origin not allowed.' });
  }
  // The body parser's own refusals are the CLIENT's fault and say so in
  // `err.type`. They used to fall through to a 500, so a malformed JSON body or
  // an oversized poster upload read as an outage (TECH-AUDIT-LOG T-031).
  if (err && err.type === 'entity.too.large') {
    return sendFail(res, {
      status: 413, error: 'VALIDATION_ERROR',
      message: 'That is too large to send. Try a smaller file.',
    });
  }
  if (err && (err.type === 'entity.parse.failed' || err.type === 'encoding.unsupported'
    || err.type === 'charset.unsupported' || err.type === 'request.aborted')) {
    return sendFail(res, {
      status: 400, error: 'VALIDATION_ERROR',
      message: 'That request could not be read. Please try again.',
    });
  }
  logger.error({ err, path: req.path, method: req.method }, 'Unhandled error');
  // Only this path reports: every client error above was answered 4xx and is
  // not ours to fix. `area` lets the money-path alert rule fire on its own.
  const p = req.originalUrl || req.path || '';
  const area = /\/(payments\/webhook|sms\/webhooks|webhooks\/)/.test(p) ? 'webhook'
    : /\/(checkout|reservations|payments|cart)\b/.test(p) ? 'money'
      : 'api';
  require('./utils/monitoring').captureException(err, { tags: { area, method: req.method } });
  // Never leak an internal message to a client: stack traces and driver errors
  // name tables and columns.
  return sendFail(res, {
    status: 500, error: 'INTERNAL_ERROR',
    message: 'Something went wrong on our side. Please try again.',
  });
});

module.exports = app;

/**
 * What may reach Sentry from the API, and what never does
 * (docs/PRODUCTION-READINESS-PLAN.md §2.3). The SECOND layer: the first is
 * `DATA_COLLECTION` below, which stops the SDK collecting most of this at all
 * — Sentry v11 collects user info, cookies, headers, bodies and query strings
 * BY DEFAULT. This layer catches whatever an error message, a breadcrumb or a
 * span happens to carry anyway.
 *
 * Never sent: passwords, tokens and JWTs (QR codes, sessions, email codes),
 * secrets and webhook signatures, cookies, request/response bodies, query
 * strings, email addresses, phone numbers, the user, console output.
 * Kept (owner decision D2, server only): record ids (UUIDs) — money bugs
 * cannot be debugged without the order / event id — and Stripe object ids
 * (cs_…, pi_…), which carry no card data.
 *
 * Pure functions, no SDK import: test/sentryScrub.test.js runs them directly.
 */

const JWT = /eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// "+1 (416) 555-0199", "+962791234567" — a leading + is what makes it a phone
// and not an amount or a date.
const PHONE_INTL = /\+\d[\d\s().-]{6,}\d/g;
// A bare run of 10–15 digits: a phone without its +. (Unix-ms timestamps are
// 13 digits and get masked too; an acceptable loss.)
const PHONE_BARE = /(?<![\w.-])\d{10,15}(?![\w.-])/g;
// Stripe / provider secrets, should one ever be interpolated into a message.
const SECRET = /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{8,}|\bwhsec_[A-Za-z0-9]{8,}|\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/g;
// The query string or fragment of any URL inside a text.
const URL_TAIL = /([a-z][a-z0-9+.-]*:\/\/[^\s?#"'<>]*)[?#][^\s"'<>]*/gi;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * Keys whose values are dropped whole, wherever they appear. Deliberately NOT
 * here: `code` (Postgres / Node error codes such as 23505 or ECONNRESET are
 * what make an error readable; an email code only ever travels in a request
 * BODY, which is never collected) and `params` (route params: slugs and ids).
 */
const SECRET_KEYS = /^(authorization|cookie|cookies|set-cookie|x-api-key|apikey|api_key|password|password_hash|new_password|current_password|token|access_token|refresh_token|id_token|secret|client_secret|signature|stripe-signature|x-hub-signature-256|x-twilio-signature|qr|qr_token|pin|email_code|verification_code|otp|table_password|email|guest_email|attendee_email|buyer_email|phone|guest_phone|phone_e164|sms_e164|attendee_name|guest_name|buyer_name|signer_name|first_name|last_name|full_name|holders|holder|address|body|request_body|query|query_string|http\.query|http\.fragment|url\.query|url\.fragment|http\.request\.body.*|http\.response\.body.*|db\.statement|db\.query\.parameter.*)$/i;

/** Request headers that may be kept (DATA_COLLECTION allows only these too). */
const SAFE_HEADERS = ['user-agent', 'content-type', 'content-length', 'accept', 'x-eventsli-client-version'];

function scrubText(text, { keepIds = true } = {}) {
  let s = String(text)
    .replace(URL_TAIL, '$1')
    .replace(JWT, '[token]')
    .replace(SECRET, '[secret]')
    .replace(EMAIL, '[email]')
    .replace(PHONE_INTL, '[phone]')
    .replace(PHONE_BARE, '[phone]');
  if (!keepIds) s = s.replace(UUID, '[id]');
  return s;
}

function scrubUrl(url, opts) {
  return scrubText(String(url).split(/[?#]/)[0], opts);
}

function scrubDeep(value, opts, depth = 0) {
  if (depth > 8) return '[deep]';
  if (typeof value === 'string') return scrubText(value, opts);
  if (Array.isArray(value)) return value.map((v) => scrubDeep(v, opts, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SECRET_KEYS.test(k)) continue;
      out[k] = scrubDeep(v, opts, depth + 1);
    }
    return out;
  }
  return value;
}

function scrubHeaders(headers) {
  if (!headers || typeof headers !== 'object') return undefined;
  const out = {};
  for (const [k, v] of Object.entries(headers)) {
    if (SAFE_HEADERS.includes(k.toLowerCase())) out[k] = scrubText(v);
  }
  return out;
}

function scrubBreadcrumb(crumb, opts) {
  if (!crumb) return null;
  // Console output can echo anything (and pino writes through its own stream,
  // so nothing useful is lost).
  if (crumb.category === 'console') return null;
  const out = { ...crumb };
  if (out.message) out.message = scrubText(out.message, opts);
  if (out.data) {
    const data = { ...out.data };
    if (typeof data.url === 'string') data.url = scrubUrl(data.url, opts);
    out.data = scrubDeep(data, opts);
  }
  return out;
}

const URL_KEYS = ['url', 'http.url', 'url.full', 'http.target', 'url.path'];

/** Span attributes / data: secret keys dropped, URLs cut at "?", every string scrubbed. */
function scrubAttributes(attrs, opts) {
  const out = {};
  for (const [k, raw] of Object.entries(attrs || {})) {
    if (SECRET_KEYS.test(k)) continue;
    // http.request.header.<name> / http.response.header.<name>: only the
    // allow-listed request headers survive, by name as well as by value.
    const header = k.match(/^http\.(request|response)\.header\.(.+)$/);
    if (header && (header[1] === 'response' || !SAFE_HEADERS.includes(header[2].toLowerCase()))) continue;
    // Sentry v11 streamed spans: a value is either plain or { value, unit }.
    const boxed = raw && typeof raw === 'object' && !Array.isArray(raw) && 'value' in raw;
    const v = boxed ? raw.value : raw;
    const clean = typeof v === 'string'
      ? (URL_KEYS.includes(k) ? scrubUrl(v, opts) : scrubText(v, opts))
      : scrubDeep(v, opts);
    out[k] = boxed ? { ...raw, value: clean } : clean;
  }
  return out;
}

/**
 * A span in either shape: v11's streamed span ({ name, attributes }, the
 * default `traceLifecycle: 'stream'`) or the static one ({ description, data }).
 * The name / description of an HTTP span is "GET https://…?email=…".
 */
function scrubSpan(span, opts) {
  if (!span) return span;
  const out = { ...span };
  if (typeof out.name === 'string') out.name = scrubUrl(out.name, opts);
  if (typeof out.description === 'string') out.description = scrubUrl(out.description, opts);
  if (out.attributes) out.attributes = scrubAttributes(out.attributes, opts);
  if (out.data) out.data = scrubAttributes(out.data, opts);
  return out;
}

/** beforeSend / beforeSendTransaction: returns the event with nothing personal left in it. */
function scrubEvent(event, opts = {}) {
  if (!event) return event;
  const e = { ...event };
  delete e.user;
  if (e.request) {
    const r = { ...e.request };
    delete r.data;
    delete r.cookies;
    delete r.query_string;
    delete r.env;
    if (r.url) r.url = scrubUrl(r.url, opts);
    r.headers = scrubHeaders(r.headers);
    e.request = r;
  }
  if (e.message) e.message = scrubText(e.message, opts);
  if (e.logentry?.message) e.logentry = { ...e.logentry, message: scrubText(e.logentry.message, opts), params: undefined };
  if (e.transaction) e.transaction = scrubUrl(e.transaction, opts);
  if (e.exception?.values) {
    e.exception = {
      ...e.exception,
      values: e.exception.values.map((v) => ({
        ...v,
        value: v.value === undefined ? v.value : scrubText(v.value, opts),
        // Local variables are switched off in DATA_COLLECTION; drop any that slip through.
        stacktrace: v.stacktrace ? {
          ...v.stacktrace,
          frames: (v.stacktrace.frames || []).map((f) => { const { vars, ...rest } = f; return rest; }),
        } : v.stacktrace,
      })),
    };
  }
  if (Array.isArray(e.breadcrumbs)) e.breadcrumbs = e.breadcrumbs.map((b) => scrubBreadcrumb(b, opts)).filter(Boolean);
  if (e.extra) e.extra = scrubDeep(e.extra, opts);
  if (e.contexts) e.contexts = scrubDeep(e.contexts, opts);
  if (e.tags) e.tags = scrubDeep(e.tags, opts);
  if (Array.isArray(e.spans)) e.spans = e.spans.map((s) => scrubSpan(s, opts));
  return e;
}

/**
 * The SDK's own collection switches (Sentry v11 `dataCollection`). Every
 * category is stated, so a changed default in a later SDK cannot turn one on.
 */
const DATA_COLLECTION = Object.freeze({
  userInfo: false,
  cookies: false,
  httpHeaders: { request: { allow: SAFE_HEADERS }, response: false },
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  frameContextLines: 5,
});

module.exports = {
  scrubText, scrubUrl, scrubDeep, scrubHeaders, scrubBreadcrumb, scrubSpan, scrubAttributes, scrubEvent, DATA_COLLECTION, SAFE_HEADERS,
};

/**
 * Readiness: can this API reach its database right now?
 *
 * `/health` deliberately never touches the database (nginx and pm2 use it, and
 * a slow database must not take the API out of rotation). That also means a
 * database outage reads as "healthy" from outside. `/ready` is the check an
 * EXTERNAL uptime monitor watches instead (docs/PRODUCTION-READINESS-PLAN.md §3).
 * Nothing inside the box should route traffic on it.
 *
 * Cheap and safe to expose:
 *   · one tiny indexed read, given at most TIMEOUT_MS;
 *   · the answer is cached for TTL_MS, and concurrent callers share one
 *     in-flight check, so a monitor (or someone hammering the URL) costs at
 *     most one query per TTL_MS;
 *   · the reply never carries the database error, only ok / not ok.
 */
const logger = require('../utils/logger');

const TTL_MS = 10_000;
const TIMEOUT_MS = 2_000;

let cached = null;    // { at, result }
let inFlight = null;  // Promise<result>

function defaultClient() {
  // Lazy: requiring config/supabase throws without its env, and the unit
  // tests pass their own client.
  return require('../config/supabase').supabase;
}

async function probe(client, timeoutMs) {
  const started = Date.now();
  try {
    const { error } = await client
      .from('platform_settings')
      .select('key')
      .limit(1)
      .abortSignal(AbortSignal.timeout(timeoutMs));
    if (error) throw new Error(error.message);
    return { ok: true, latencyMs: Date.now() - started };
  } catch (err) {
    logger.warn({ err: err.message }, 'readiness: database check failed');
    return { ok: false, latencyMs: Date.now() - started };
  }
}

/** → { ok, latencyMs, cached } */
async function check({ client, now = Date.now(), ttlMs = TTL_MS, timeoutMs = TIMEOUT_MS } = {}) {
  if (cached && now - cached.at < ttlMs) return { ...cached.result, cached: true };
  if (!inFlight) {
    inFlight = probe(client || defaultClient(), timeoutMs)
      .then((result) => { cached = { at: Date.now(), result }; return result; })
      .finally(() => { inFlight = null; });
  }
  return { ...(await inFlight), cached: false };
}

/** Tests only. */
function reset() { cached = null; inFlight = null; }

module.exports = { check, reset, TTL_MS, TIMEOUT_MS };

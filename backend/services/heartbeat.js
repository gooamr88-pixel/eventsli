/**
 * Heartbeats to the external uptime monitor (Better Stack, or any service that
 * accepts a GET to a secret URL). The monitor alerts when the pings STOP — so a
 * heartbeat proves something kept happening, which a status page cannot.
 *
 *   HEARTBEAT_URL_SCHEDULER   pinged after each successful seat-hold sweep
 *                             (services/scheduler.js): the background jobs are
 *                             running AND reaching the database.
 *
 * Unset → nothing is sent, and nothing changes. The URL is a secret (anyone
 * holding it can fake "alive"): backend/.env only, never committed, never
 * logged.
 *
 * Never throws, never waits longer than TIMEOUT_MS, and pings a given name at
 * most once per MIN_GAP_MS however often the job runs.
 */
const logger = require('../utils/logger');

const MIN_GAP_MS = 60_000;
const TIMEOUT_MS = 5_000;
const last = new Map();

/** → true if a ping was sent and answered 2xx, false otherwise. */
async function beat(name, {
  url = process.env[`HEARTBEAT_URL_${name}`],
  now = Date.now(),
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!url) return false;
  if (now - (last.get(name) || 0) < MIN_GAP_MS) return false;
  last.set(name, now);
  try {
    const res = await fetchImpl(url, { method: 'GET', signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) logger.warn({ heartbeat: name, status: res.status }, 'heartbeat not accepted');
    return res.ok;
  } catch (err) {
    // The URL itself is never logged: it is the secret.
    logger.warn({ heartbeat: name, err: err.message }, 'heartbeat could not be sent');
    return false;
  }
}

/** Tests only. */
function reset() { last.clear(); }

module.exports = { beat, reset, MIN_GAP_MS, TIMEOUT_MS };

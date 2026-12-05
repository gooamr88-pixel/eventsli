const { supabase } = require('../config/supabase');
const { SETTING_DEFAULTS } = require('../utils/settingsSchema');
const logger = require('../utils/logger');
const { normalizeWeights, TUNING } = require('../utils/ranking');

/**
 * The two admin settings added with ranking and trust (2026-12-05):
 *   discovery.listing_share_pct        how much of the top results listings may take
 *   app_listings.auto_publish_trusted  trusted hosts' clean app listings skip the queue
 * Read from platform_settings with a short cache (the public list is called a lot).
 */

const TTL = 30_000;
const cache = new Map();

async function read(key) {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  const { data, error } = await supabase.from('platform_settings').select('value').eq('key', key).maybeSingle();
  if (error) logger.warn({ err: error.message, key }, 'settings: read failed; using the defaults');
  const value = { ...SETTING_DEFAULTS[key], ...(error ? {} : (data?.value || {})) };
  cache.set(key, { value, until: Date.now() + TTL });
  return value;
}

/** 0.1–1: the most of any top slice free listings may take. */
async function listingShare() {
  const pct = Number((await read('discovery')).listing_share_pct);
  return Number.isFinite(pct) ? Math.max(10, Math.min(100, pct)) / 100 : 0.35;
}

/**
 * The recommended order's settings: weights (fractions summing to 1), the two
 * curves, the listing share, and a short VERSION naming this combination —
 * logged with every impression so a change of weights can be compared on
 * real clicks and purchases (Admin › Discovery).
 */
async function ranking() {
  const d = await read('discovery');
  const weights = normalizeWeights({
    quality: d.weight_quality, location: d.weight_location, timing: d.weight_timing, interest: d.weight_interest,
  });
  const tuning = {
    timingDays: Number(d.timing_days) > 0 ? Number(d.timing_days) : TUNING.timingDays,
    distanceKm: Number(d.distance_km) > 0 ? Number(d.distance_km) : TUNING.distanceKm,
  };
  const share = await listingShare();
  const pct = (v) => Math.round(v * 100);
  const version = `q${pct(weights.quality)}-l${pct(weights.location)}-t${pct(weights.timing)}-i${pct(weights.interest)}-d${tuning.timingDays}-k${tuning.distanceKm}-s${pct(share)}`;
  return { weights, tuning, share, version };
}

async function autoPublishTrusted() {
  return (await read('app_listings')).auto_publish_trusted === true;
}

function clear() { cache.clear(); }

module.exports = { listingShare, autoPublishTrusted, ranking, clear };

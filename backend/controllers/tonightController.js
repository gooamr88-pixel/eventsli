const { supabase } = require('../config/supabase');
const { sendOk } = require('../utils/responseEnvelope');
const { fetchAll } = require('../utils/fetchAll');
const geo = require('../utils/cityCoordinates');
const discovery = require('./discoveryController');
const tonight = require('../services/tonight');
const discoverySettings = require('../services/discoverySettings');
const discoveryMetrics = require('../services/discoveryMetrics');

/**
 * GET /public/tonight — the attendee app's Tonight (Live Guide plan §5).
 *
 *   ?city=Cairo&country=EG   the person's chosen city (widens to the country)
 *   ?lat=…&lng=…             or their approximate position (widens 30→80→250 km)
 *   ?category=music          one category
 *   ?free=true               free events only
 *
 * Public: works with no account and no ticket. Answers the same for everybody
 * asking the same thing, so the 30-second list cache in front of it is safe.
 *
 * One answer, already grouped (services/tonight.js): soon, tonight, tomorrow,
 * weekend, next — each card the same card every listing returns, plus where it
 * sits on the clock, the button it should show and, near me, how far it is.
 */
async function feed(req, res, next) {
  try {
    const now = Date.now();
    const lat = req.query.lat !== undefined ? Number(req.query.lat) : NaN;
    const lng = req.query.lng !== undefined ? Number(req.query.lng) : NaN;
    const city = req.query.city ? String(req.query.city).trim() : '';
    const country = req.query.country ? String(req.query.country).trim().toUpperCase() : null;
    const horizon = new Date(now + 31 * 86_400_000).toISOString();

    // Everything bookable in the next month, public and published — in pages,
    // as /events/near reads it (a single request stops at 1,000 rows silently).
    let rows = await fetchAll(({ from, to }, first) => {
      let q = supabase
        .from('events')
        .select(discovery.SELECT, first ? { count: 'exact' } : undefined)
        .eq('status', 'published')
        .eq('is_private', false)
        // A teaser has no date or price to put on tonight's list yet.
        .eq('coming_soon', false)
        .gte('ends_at', new Date(now).toISOString())
        .lte('starts_at', horizon);
      if (req.query.category) q = q.eq('category', req.query.category);
      return q.order('id').range(from, to);
    }, { what: 'events' });

    // Free only: events whose cheapest ticket a buyer can actually take is
    // free — the same price the card shows (event_from_prices), so a free
    // type that is hidden, off sale or sold out does not make an event "Free".
    if (req.query.free === 'true' && rows.length) {
      const from = await discovery.lowestTierPrices(rows);
      rows = rows.filter((r) => from.get(r.id) === 0);
    }

    const measure = (row) => {
      if (row.venue_lat !== null && row.venue_lat !== undefined && row.venue_lng !== null && row.venue_lng !== undefined) {
        return geo.distanceKm(lat, lng, Number(row.venue_lat), Number(row.venue_lng));
      }
      const known = row.city ? geo.locate(String(row.city).trim(), row.country) : null;
      return known ? geo.distanceKm(lat, lng, known.lat, known.lng) : null;
    };

    // Free listings keep to their share of each section (2026-12-05).
    const tuned = await discoverySettings.ranking();
    const balance = {
      maxShare: tuned.share,
      ctx: { where: { lat, lng, city: city || null, country }, now, weights: tuned.weights, tuning: tuned.tuning },
    };
    const { groups, scope, widened } = tonight.chooseArea(rows, {
      city, country, lat, lng, now, measure, balance,
    });
    if (groups.capReport) discoveryMetrics.recordCap('tonight', groups.capReport);

    // Prices and availability for the cards being sent, and no others.
    const shown = tonight.SECTIONS.flatMap((k) => groups[k]);
    const shownRows = shown.map((p) => p.row);
    const [fromPrices, avail] = await Promise.all([
      discovery.lowestTierPrices(shownRows),
      discovery.listingAvailability(shownRows),
    ]);

    const card = ({ row, place, distance }) => {
      const c = {
        ...discovery.shape(row),
        fromPriceCents: fromPrices.get(row.id) ?? null,
        availability: avail.get(row.id) ?? null,
      };
      return {
        ...c,
        ...(distance !== null && distance !== undefined
          ? { distanceKm: distance < 10 ? Math.round(distance * 10) / 10 : Math.round(distance) }
          : {}),
        tonight: { ...place, cta: tonight.ctaFor(c) },
      };
    };

    return sendOk(res, {
      now: new Date(now).toISOString(),
      scope,
      widened,
      sections: tonight.SECTIONS
        .map((key) => ({ key, events: groups[key].map(card) }))
        .filter((s) => s.events.length > 0),
      total: shown.length,
    });
  } catch (err) { return next(err); }
}

module.exports = { feed };

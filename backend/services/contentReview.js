/**
 * ─────────────────────────────────────────────────────────────────────────────
 * THE CONTENT RULE, APPLIED TO ONE EVENT (owner decision, 2026-12-04).
 *
 * Alcohol-centred, gambling, adult and drug events are not allowed on Eventsli
 * at all. `contentRule.js` holds the word lists; this module gathers everything
 * an event says about itself, runs the three checks, and stores the result on
 * the event (`events.content_screen`):
 *
 *   1. WORDS — contentRule.screenEventText over the title, description,
 *      highlights, venue, ticket types, add-ons, schedule, policies and
 *      sponsors. Deterministic; always runs.
 *   2. VENUE — the admins' restricted-venue list (bars, pubs, clubs, casinos),
 *      matched on Google's place id or the forgiving venue name.
 *   3. AI — when AI is configured, a model reads the same text and says whether
 *      it breaks the rule. Optional: AI off, slow or failing never blocks a
 *      publish, the other two checks stand on their own.
 *
 * Any one of them finding something HOLDS the event for an admin
 * (status pending_review), whatever the require_approval switch says. Nothing
 * here rejects: a person does that, from the approval queue.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * CLEARED FINDINGS STAY CLEARED. An admin who looked at "Gin Blossoms tribute"
 * and approved it should not see it again on every edit. Approval records the
 * findings it cleared (`content_screen.clearedKeys`); a later screen whose
 * findings are all among them passes. A NEW finding holds the event again.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const { supabase } = require('../config/supabase');
const rule = require('./contentRule');
const logger = require('../utils/logger');

/**
 * The AI gets a short, bounded look: this runs inside the organizer's Publish
 * click, after every other check has passed. 8 s for the first provider, one
 * fallback, no busy-retries, and nothing starts after 9 s.
 */
const AI_CLOCK = Object.freeze({ primary: 8_000, fallback: 6_000, total: 12_000, lastStart: 9_000, overloadRetries: 0 });

/** Long free text is cut before it reaches a model: the start of a description says what an event is. */
const AI_MAX_CHARS = 6_000;

// ─── Gathering ─────────────────────────────────────────────────────────────

const EVENT_TEXT = 'id, title, description, highlights, venue_name, venue_place_id, city, category, content_screen, content_cleared_at';

/** Everything the event says about itself, as named fields for the screen. */
async function gather(eventId) {
  const [event, tiers, addons, schedule, policies, sponsors] = await Promise.all([
    supabase.from('events').select(EVENT_TEXT).eq('id', eventId).single(),
    supabase.from('ticket_tiers').select('name, description').eq('event_id', eventId),
    supabase.from('event_addons').select('name, description').eq('event_id', eventId),
    supabase.from('event_schedule').select('title, description').eq('event_id', eventId),
    supabase.from('event_policies').select('title, body').eq('event_id', eventId),
    supabase.from('event_sponsors').select('name').eq('event_id', eventId),
  ]);
  if (event.error) throw new Error(event.error.message);
  const e = event.data;
  // A missing side table (an older database) is no text, not a failure.
  const rows = (r) => (r && !r.error && Array.isArray(r.data) ? r.data : []);
  const pairs = (list, a, b) => list.flatMap((x) => [x[a], x[b]]).filter(Boolean);

  return {
    event: e,
    fields: {
      title: e.title,
      description: e.description,
      highlights: Array.isArray(e.highlights) ? e.highlights : [],
      venue: e.venue_name,
      tickets: pairs(rows(tiers), 'name', 'description'),
      addons: pairs(rows(addons), 'name', 'description'),
      schedule: pairs(rows(schedule), 'title', 'description'),
      policies: pairs(rows(policies), 'title', 'body'),
      sponsors: rows(sponsors).map((s) => s.name).filter(Boolean),
    },
  };
}

// ─── Check 2: the venue list ───────────────────────────────────────────────

async function restrictedVenue(event) {
  const key = rule.venueKey(event.venue_name);
  if (!key && !event.venue_place_id) return null;

  const ors = [];
  if (event.venue_place_id) ors.push(`google_place_id.eq.${event.venue_place_id}`);
  if (key) ors.push(`name_key.eq.${key}`);
  // PostgREST's or() is comma-separated: a key containing a comma or
  // parenthesis would break it, and venueKey has already reduced it to
  // letters, digits and spaces — but the place id is Google's, so it is
  // checked against its documented shape first.
  if (event.venue_place_id && !/^[A-Za-z0-9_-]{1,300}$/.test(event.venue_place_id)) ors.shift();
  if (ors.length === 0) return null;

  const { data, error } = await supabase
    .from('restricted_venues')
    .select('id, name, city, google_place_id, reason')
    .or(ors.join(','))
    .limit(20);
  if (error) {
    logger.warn({ err: error.message, eventId: event.id }, 'content: could not read the restricted venue list');
    return null;
  }
  const city = String(event.city || '').trim().toLowerCase();
  const hit = (data || []).find((v) => (
    (v.google_place_id && v.google_place_id === event.venue_place_id)
    // A name match counts in the venue's own city, or everywhere when the
    // admin left the city blank.
    || (!v.city || String(v.city).trim().toLowerCase() === city)
  ));
  return hit ? { id: hit.id, name: hit.name, reason: hit.reason } : null;
}

// ─── Check 3: the AI reading ───────────────────────────────────────────────

const AI_SYSTEM = `You check event listings for Eventsli, a ticketing platform with a strict content rule:
events and venues built around ALCOHOL, GAMBLING, SEXUAL OR ADULT CONTENT, or DRUGS are not allowed.

Judge what the event is BUILT AROUND, not single words. Examples:
- Not allowed: a wine tasting, an open-bar party, a pub crawl, a beer festival, a night at a bar or nightclub whose draw is drinking, a casino or poker night, a betting party, a strip or adult show, a cannabis event.
- Allowed: a concert, a family show, a gala dinner, a conference, a Ramadan tent, a football watch party with no betting, a "Gin Blossoms" tribute band, a dress code of "cocktail attire".

The listing may be in English or Arabic. Answer only with the JSON asked for. When unsure, say violates=false with confidence "low".`;

function aiRequest(fields) {
  const { s, toStrictJsonSchema, toGeminiSchema } = require('./ai/schema');
  const node = s.object({
    violates: s.boolean({ description: 'true if the event is built around a prohibited thing' }),
    category: s.string({ enum: ['alcohol', 'gambling', 'adult', 'drugs', 'none'] }),
    confidence: s.string({ enum: ['low', 'medium', 'high'] }),
    reason: s.string({ description: 'One short sentence an admin can read' }),
  });
  let text = '';
  for (const [name, value] of Object.entries(fields)) {
    const items = (Array.isArray(value) ? value : [value]).filter((v) => typeof v === 'string' && v.trim());
    if (items.length) text += `${name.toUpperCase()}: ${items.join(' | ')}\n`;
  }
  const { redact } = require('./ai/redact');
  return {
    request: {
      system: AI_SYSTEM,
      // Emails and phone numbers never reach a model (services/ai/redact.js).
      user: `Event listing:\n${redact(text).text.slice(0, AI_MAX_CHARS)}`,
      jsonSchema: toStrictJsonSchema(node),
      geminiSchema: toGeminiSchema(node),
      maxTokens: 300,
    },
    chars: text.length,
  };
}

/** The AI's reading, or null when AI is off or did not answer. Never throws. */
async function aiReading(fields, { cfg, callers } = {}) {
  try {
    const { aiConfig } = require('./ai/config');
    const config = cfg || aiConfig();
    if (!config.enabled || config.order.length === 0) return null;
    const { runProviders } = require('./ai/providerLoop');
    const { request, chars } = aiRequest(fields);
    const { result, meta } = await runProviders({
      request,
      order: config.order,
      clock: AI_CLOCK,
      label: 'content screen',
      inputChars: chars,
      ...(callers ? { callers } : {}),
      accept: (answer) => {
        const j = answer.json || {};
        if (typeof j.violates !== 'boolean') throw Object.assign(new Error('bad answer'), { code: 'AI_BAD_ANSWER' });
        return {
          violates: j.violates,
          category: ['alcohol', 'gambling', 'adult', 'drugs'].includes(j.category) ? j.category : 'none',
          confidence: ['low', 'medium', 'high'].includes(j.confidence) ? j.confidence : 'low',
          reason: String(j.reason || '').slice(0, 300),
        };
      },
    });
    return { ...result, provider: meta.provider };
  } catch (err) {
    // A bug of ours (no code) is a warning with its message; an outage is info.
    if (err.code) logger.info({ code: err.code }, 'content: AI reading unavailable; words and venue checks stand');
    else logger.warn({ err: err.message }, 'content: AI reading failed; words and venue checks stand');
    return null;
  }
}

// ─── The decision ──────────────────────────────────────────────────────────

/** The findings of a screen, as stable keys an approval can clear. */
function findingKeys(screen) {
  const keys = (screen.hits || []).map((h) => `word:${h.label}|${h.field}`);
  if (screen.venue) keys.push(`venue:${screen.venue.id}`);
  if (screen.ai && screen.ai.violates && screen.ai.confidence !== 'low') keys.push(`ai:${screen.ai.category}`);
  return keys;
}

/**
 * Combine the three checks into one stored screen.
 *
 * `previous` is the screen stored on the event; when an admin cleared it
 * (`clearedAt`), findings it cleared do not hold the event again.
 */
function decide({ words, venue, ai, previous = null, clearedAt = null, now = new Date() }) {
  const screen = {
    status: 'clear',
    hits: words.hits,
    venue,
    ai,
    ruleVersion: rule.RULE_VERSION,
    checkedAt: now.toISOString(),
  };
  const keys = findingKeys(screen);
  const cleared = new Set(clearedAt && previous && Array.isArray(previous.clearedKeys) ? previous.clearedKeys : []);
  const fresh = keys.filter((k) => !cleared.has(k));
  screen.status = fresh.length > 0 ? 'review' : 'clear';
  screen.findings = keys;
  // Carried forward so the next screen still knows what was cleared.
  if (cleared.size > 0) screen.clearedKeys = [...cleared];
  return screen;
}

/**
 * Screen an event and store the result. Returns the screen; `screen.status ===
 * 'review'` means the event must wait for an admin.
 *
 * `ai: false` skips the model (used by the audit script, which screens many
 * events and should not spend provider capacity doing it).
 */
async function screenEvent(eventId, { ai = true, store = true, cfg, callers } = {}) {
  const { event, fields } = await gather(eventId);
  const words = rule.screenEventText(fields);
  const [venue, reading] = await Promise.all([
    restrictedVenue(event),
    ai ? aiReading(fields, { cfg, callers }) : Promise.resolve(null),
  ]);
  const screen = decide({
    words, venue, ai: reading, previous: event.content_screen, clearedAt: event.content_cleared_at,
  });
  if (store) {
    const { error } = await supabase.from('events').update({ content_screen: screen }).eq('id', eventId);
    if (error) logger.warn({ err: error.message, eventId }, 'content: could not store the screen');
  }
  return screen;
}

/**
 * An admin approved the event having seen its findings: record them as
 * cleared, so the same findings do not hold it again.
 */
async function clearFindings({ eventId, adminId }) {
  const { data, error } = await supabase.from('events').select('content_screen').eq('id', eventId).single();
  if (error) throw new Error(error.message);
  const screen = data.content_screen;
  if (!screen || !Array.isArray(screen.findings) || screen.findings.length === 0) return;
  const clearedKeys = [...new Set([...(screen.clearedKeys || []), ...screen.findings])];
  const { error: upd } = await supabase.from('events').update({
    content_screen: { ...screen, status: 'clear', clearedKeys },
    content_cleared_at: new Date().toISOString(),
    content_cleared_by: adminId,
  }).eq('id', eventId);
  if (upd) throw new Error(upd.message);
}

/** What admins read: one line per finding, in plain words. */
function describe(screen) {
  if (!screen) return [];
  const lines = (screen.hits || []).map((h) => `${rule.CATEGORIES[h.category] || h.category}: "${h.text}" in the ${h.field}`);
  if (screen.venue) lines.push(`Venue "${screen.venue.name}" is on the restricted list (${screen.venue.reason})`);
  if (screen.ai && screen.ai.violates && screen.ai.confidence !== 'low') {
    lines.push(`AI (${screen.ai.confidence} confidence, ${screen.ai.category}): ${screen.ai.reason}`);
  }
  return lines;
}

module.exports = {
  screenEvent, clearFindings, describe, decide, findingKeys, aiReading, gather, AI_CLOCK,
};

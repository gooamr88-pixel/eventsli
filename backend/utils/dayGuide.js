/**
 * ─────────────────────────────────────────────────────────────────────────────
 * The Event Day guide: what the organizer may store, and how it is shown.
 *
 * Pure (no database), so the rules are pinned by test/dayGuide.test.js.
 *
 * FACTS ARE ANSWERS, NOT WORDS. Each key below is a question the app knows how
 * to show with an icon in English and Arabic. Anything not listed is dropped,
 * and a value of the wrong kind is refused with a message naming the field:
 * a guide is what a family reads before leaving the house, and "minAge: 'ok'"
 * must never reach it.
 *
 * TEXT IS THE ORGANIZER'S, in up to two languages. The entrance, the dress
 * code and each tip carry an English and an Arabic version, either optional;
 * the app shows the reader's language and falls back to the other.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const FACTS = Object.freeze({
  familyFriendly: { kind: 'bool' },
  // Women's or family seating areas (plan §6 "Who it suits").
  familySeating: { kind: 'bool' },
  accessible: { kind: 'bool' },
  prayerArea: { kind: 'bool' },
  food: { kind: 'bool' },
  smokeFree: { kind: 'bool' },
  idRequired: { kind: 'bool' },
  // true = leave and come back; false = no re-entry.
  reEntry: { kind: 'bool' },
  minAge: { kind: 'int', min: 1, max: 25 },
  parking: { kind: 'enum', values: ['free', 'paid', 'street', 'none'] },
  bags: { kind: 'enum', values: ['any', 'small', 'none'] },
  payAtStalls: { kind: 'enum', values: ['cash', 'card', 'both'] },
});

const MAX_TIPS = 8;
const TIP_MAX = 240;
const ENTRANCE_MAX = 160;
const DRESS_MAX = 120;
// Doors can open well before the start (a festival ground) but not a day before.
const DOORS_EARLIEST_MS = 12 * 3_600_000;

class GuideError extends Error {
  constructor(message, field) {
    super(message);
    this.code = 'VALIDATION_ERROR';
    this.status = 400;
    this.field = field;
  }
}

/** One line of the organizer's text: trimmed, inner whitespace folded, or null. */
function cleanText(value, max, field, label) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new GuideError(`${label} must be text.`, field);
  const text = value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  if (text.length > max) throw new GuideError(`${label} can be at most ${max} characters.`, field);
  return text;
}

function cleanFacts(raw) {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new GuideError('The answers must be a list of fields.', 'facts');
  const out = {};
  for (const [key, spec] of Object.entries(FACTS)) {
    const v = raw[key];
    // Not answered is a real answer: the app shows nothing for it.
    if (v === undefined || v === null || v === '') continue;
    if (spec.kind === 'bool') {
      if (typeof v !== 'boolean') throw new GuideError(`"${key}" must be yes or no.`, `facts.${key}`);
      out[key] = v;
    } else if (spec.kind === 'int') {
      const n = Number(v);
      if (!Number.isInteger(n) || n < spec.min || n > spec.max) {
        throw new GuideError(`The age limit must be a whole number from ${spec.min} to ${spec.max}.`, `facts.${key}`);
      }
      out[key] = n;
    } else if (spec.kind === 'enum') {
      if (!spec.values.includes(v)) throw new GuideError(`"${key}" must be one of: ${spec.values.join(', ')}.`, `facts.${key}`);
      out[key] = v;
    }
  }
  return out;
}

function cleanTips(raw) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new GuideError('Tips must be a list.', 'tips');
  const tips = [];
  raw.forEach((tip, i) => {
    const t = typeof tip === 'string' ? { text: tip } : tip;
    if (!t || typeof t !== 'object') throw new GuideError(`Tip ${i + 1} is not valid.`, `tips.${i}`);
    const text = cleanText(t.text, TIP_MAX, `tips.${i}.text`, `Tip ${i + 1}`);
    const textAr = cleanText(t.textAr, TIP_MAX, `tips.${i}.textAr`, `Tip ${i + 1} (Arabic)`);
    // An empty row in the editor is simply not a tip.
    if (text || textAr) tips.push({ text, textAr });
  });
  if (tips.length > MAX_TIPS) throw new GuideError(`Keep it to ${MAX_TIPS} tips. The best ones get read.`, 'tips');
  return tips;
}

function cleanTime(value, field, label) {
  if (value === undefined || value === null || value === '') return null;
  const t = Date.parse(value);
  if (typeof value !== 'string' || !Number.isFinite(t)) throw new GuideError(`${label} is not a valid time.`, field);
  return new Date(t).toISOString();
}

/**
 * The organizer's form → the row to store. Throws GuideError on anything a
 * ticket holder should never be shown. `event` is { startsAt, endsAt }, for
 * the time checks.
 */
/**
 * What is wrong with a doors / last-entry pair against the event's times, or
 * null. One rule for both ends: the form refuses a bad pair, and a STORED pair
 * that the event has since moved away from (it was postponed, or its hours
 * changed after the guide was written) is not shown — see shapeGuide.
 *
 * @returns {null | { field: 'doorsOpenAt' | 'lastEntryAt', message: string }}
 */
function timeProblem(doors, lastEntry, event = {}) {
  const start = Date.parse(event.startsAt);
  const end = Date.parse(event.endsAt || '') || (Number.isFinite(start) ? start + 24 * 3_600_000 : NaN);
  if (doors && Number.isFinite(start)) {
    const d = Date.parse(doors);
    if (d < start - DOORS_EARLIEST_MS) return { field: 'doorsOpenAt', message: 'Doors open more than 12 hours before the start. Check the date.' };
    if (Number.isFinite(end) && d > end) return { field: 'doorsOpenAt', message: 'Doors open after the event ends. Check the time.' };
  }
  if (lastEntry) {
    const l = Date.parse(lastEntry);
    if (doors && l < Date.parse(doors)) return { field: 'lastEntryAt', message: 'Last entry is before the doors open.' };
    if (Number.isFinite(end) && l > end) return { field: 'lastEntryAt', message: 'Last entry is after the event ends.' };
    if (Number.isFinite(start) && l < start - DOORS_EARLIEST_MS) return { field: 'lastEntryAt', message: 'Last entry is long before the event. Check the date.' };
  }
  return null;
}

function readGuideInput(body = {}, event = {}) {
  const doors = cleanTime(body.doorsOpenAt, 'doorsOpenAt', 'Doors open');
  const lastEntry = cleanTime(body.lastEntryAt, 'lastEntryAt', 'Last entry');
  const problem = timeProblem(doors, lastEntry, event);
  if (problem) throw new GuideError(problem.message, problem.field);

  let arrive = null;
  if (body.arriveEarlyMinutes !== undefined && body.arriveEarlyMinutes !== null && body.arriveEarlyMinutes !== '') {
    arrive = Number(body.arriveEarlyMinutes);
    if (!Number.isInteger(arrive) || arrive < 0 || arrive > 240) {
      throw new GuideError('"Arrive early" must be from 0 to 240 minutes.', 'arriveEarlyMinutes');
    }
  }

  return {
    doors_open_at: doors,
    last_entry_at: lastEntry,
    arrive_early_minutes: arrive,
    entrance: cleanText(body.entrance, ENTRANCE_MAX, 'entrance', 'The entrance'),
    entrance_ar: cleanText(body.entranceAr, ENTRANCE_MAX, 'entranceAr', 'The entrance (Arabic)'),
    dress_code: cleanText(body.dressCode, DRESS_MAX, 'dressCode', 'The dress code'),
    dress_code_ar: cleanText(body.dressCodeAr, DRESS_MAX, 'dressCodeAr', 'The dress code (Arabic)'),
    facts: cleanFacts(body.facts),
    tips: cleanTips(body.tips),
  };
}

/** The words of a stored row, named for the content rule's screen. */
function guideWords(row = {}) {
  const tips = Array.isArray(row.tips) ? row.tips : [];
  return {
    entrance: [row.entrance, row.entrance_ar].filter(Boolean),
    dressCode: [row.dress_code, row.dress_code_ar].filter(Boolean),
    tips: tips.flatMap((t) => [t?.text, t?.textAr]).filter(Boolean),
  };
}

/** True when the guide says nothing a reader could use. */
function isEmpty(g) {
  if (!g) return true;
  return !g.doorsOpenAt && !g.lastEntryAt && g.arriveEarlyMinutes === null
    && !g.entrance.en && !g.entrance.ar && !g.dressCode.en && !g.dressCode.ar
    && Object.keys(g.facts).length === 0 && g.tips.length === 0;
}

/**
 * A stored row as the API sends it; a missing row is an empty guide, never null.
 *
 * `event` ({ startsAt, endsAt }) is the event's CURRENT time. A doors or
 * last-entry time that no longer fits it — the event was postponed after the
 * guide was written — is left out and `timesOutdated` says so: a holder is
 * never told "doors at 7 PM" for a night that moved to next week, and the
 * organizer's form asks for the new times.
 *
 * `hidden` is set when an admin took the guide down (2026-12-04 review);
 * dayGuideService decides who still sees the words.
 */
function shapeGuide(row, event = null) {
  const r = row || {};
  let doors = r.doors_open_at || null;
  let lastEntry = r.last_entry_at || null;
  let timesOutdated = false;
  if (event && (doors || lastEntry)) {
    if (doors && timeProblem(doors, null, event)) { doors = null; timesOutdated = true; }
    if (lastEntry && timeProblem(doors, lastEntry, event)) { lastEntry = null; timesOutdated = true; }
  }
  let facts = {};
  try { facts = cleanFacts(r.facts); } catch { facts = {}; }
  const tips = (Array.isArray(r.tips) ? r.tips : [])
    .map((t) => ({ text: typeof t?.text === 'string' ? t.text : null, textAr: typeof t?.textAr === 'string' ? t.textAr : null }))
    .filter((t) => t.text || t.textAr)
    .slice(0, MAX_TIPS);
  const g = {
    doorsOpenAt: doors,
    lastEntryAt: lastEntry,
    arriveEarlyMinutes: Number.isInteger(r.arrive_early_minutes) ? r.arrive_early_minutes : null,
    entrance: { en: r.entrance || null, ar: r.entrance_ar || null },
    dressCode: { en: r.dress_code || null, ar: r.dress_code_ar || null },
    facts,
    tips,
    updatedAt: r.updated_at || null,
  };
  return {
    ...g,
    empty: isEmpty(g),
    timesOutdated,
    hidden: r.hidden_at ? { at: r.hidden_at, reason: r.hidden_reason || null } : null,
  };
}

/**
 * Whether a programme item still belongs to the event's day(s). After a
 * postponement the organizer's schedule may still carry the old date; a plan
 * that says "Doors 7 PM" for Saturday and "Headliner 9 PM" for last Friday is
 * worse than one without the headliner. Untimed items always stay.
 */
function fitsDay(startsAt, event) {
  if (!startsAt) return true;
  const t = Date.parse(startsAt);
  const start = Date.parse(event.starts_at);
  const end = Date.parse(event.ends_at || '') || start + 24 * 3_600_000;
  if (!Number.isFinite(t) || !Number.isFinite(start)) return true;
  return t >= start - 12 * 3_600_000 && t <= end + 3_600_000;
}

module.exports = {
  FACTS, MAX_TIPS, TIP_MAX, ENTRANCE_MAX, DRESS_MAX,
  GuideError, readGuideInput, timeProblem, fitsDay, cleanFacts, cleanTips, shapeGuide, guideWords, isEmpty,
};

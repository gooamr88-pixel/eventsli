/**
 * SPAM SIGNALS (2026-12-05) — what makes an event submission look like spam.
 * Pure: the text checks need nothing, the context checks are handed counts.
 *
 * Not the content rule (alcohol, gambling, adult, drugs — contentRule.js).
 * This is about junk: an advert dressed as an event, the same post ten times,
 * a phone number for a title, a link farm in the description, a new account
 * posting in a burst. Each signal carries points and a reason in words; the
 * total decides the level:
 *
 *   clean        < 30
 *   suspicious   30–59   flagged in the approval queue
 *   likely       ≥ 60    held for a person, whatever the approval switch says
 *
 * Nothing is rejected automatically: a person decides. The signals are there
 * so that person can decide in seconds, and so the queue can be read in order
 * of risk rather than of arrival.
 */

const URL_RE = /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(?:com|net|org|io|co|ly|me|xyz|top|link|click|shop|store)\b/gi;
const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
// 8+ digits with the usual separators: a phone number, not a year or a time.
const PHONE_RE = /(?:\+?\d[\s().-]?){8,}/;
const HANDLE_RE = /\b(?:whats\s?app|telegram|t\.me|wa\.me|snap(?:chat)?|dm\s+(?:me|us)|inbox\s+(?:me|us))\b/i;
const REPEAT_RE = /([!?$*.])\1{3,}|(.)\2{5,}/;

/** Phrases that sell something other than an event. English and Arabic. */
const PHRASES = Object.freeze([
  'click here', 'buy now', 'limited offer', 'free money', 'make money', 'earn money', 'earn $', 'work from home',
  'crypto', 'bitcoin', 'forex', 'investment opportunity', 'guaranteed', 'promo code', 'discount code',
  'followers', 'giveaway', 'loan', 'casino bonus', 'weight loss', 'cheap tickets', 'resale',
  'اربح', 'ربح سريع', 'استثمار', 'عملات رقمية', 'كود خصم', 'تواصل واتساب',
]);

function norm(s) {
  return String(s || '').toLowerCase().normalize('NFKC');
}

/** "Big Book Fair!!" and "big book fair" are the same title. */
function titleKey(s) {
  return norm(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/**
 * Signals in the words themselves.
 * @param {{title?:string, description?:string}} fields
 */
function textSignals({ title = '', description = '' } = {}) {
  const out = [];
  const t = String(title);
  const d = String(description);
  const both = `${t}\n${d}`;

  if ((t.match(URL_RE) || []).length) out.push({ key: 'link_in_title', points: 30, reason: 'A web link in the title' });
  const links = (d.match(URL_RE) || []).length;
  if (links >= 3) out.push({ key: 'many_links', points: 25, reason: `${links} links in the description` });
  else if (links >= 1) out.push({ key: 'link', points: 5, reason: 'A link in the description' });

  if (EMAIL_RE.test(t) || PHONE_RE.test(t)) out.push({ key: 'contact_in_title', points: 30, reason: 'A phone number or email in the title' });
  if (HANDLE_RE.test(both)) out.push({ key: 'contact_off_platform', points: 15, reason: 'Asks people to message on WhatsApp, Telegram or DMs' });

  const letters = t.replace(/[^A-Za-z]/g, '');
  if (letters.length >= 8 && letters.replace(/[^A-Z]/g, '').length / letters.length > 0.7) {
    out.push({ key: 'shouting', points: 10, reason: 'The title is in capitals' });
  }
  if (REPEAT_RE.test(both)) out.push({ key: 'repeated_characters', points: 10, reason: 'Repeated characters ("!!!!", "$$$$")' });

  const lower = norm(both);
  const hits = PHRASES.filter((p) => lower.includes(p));
  if (hits.length) {
    out.push({ key: 'sales_phrases', points: Math.min(40, hits.length * 15), reason: `Sales wording: ${hits.slice(0, 4).map((h) => `“${h}”`).join(', ')}` });
  }

  const words = d.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 20) {
    const distinct = new Set(words.map((w) => w.toLowerCase())).size;
    if (distinct / words.length < 0.3) out.push({ key: 'repetitive_text', points: 15, reason: 'The description repeats itself' });
  }
  return out;
}

/**
 * Signals from what else is going on around the submission.
 * @param {object} c
 * @param {number} [c.sameTitleByHost]      this host's other live/waiting events with the same title near the same date
 * @param {number} [c.sameTextElsewhere]    other hosts' recent events with the same description
 * @param {number} [c.postsLastHour]        events this host created in the last hour
 * @param {number} [c.accountAgeDays]
 * @param {string} [c.trustLevel]
 * @param {boolean} [c.hasLinks]            from the text signals
 */
function contextSignals(c = {}) {
  const out = [];
  if (c.sameTitleByHost > 0) out.push({ key: 'duplicate', points: 35, reason: 'The same event is already posted by this host' });
  if (c.sameTextElsewhere >= 2) out.push({ key: 'copied_text', points: 40, reason: `The same description is on ${c.sameTextElsewhere} other hosts’ events` });
  else if (c.sameTextElsewhere === 1) out.push({ key: 'copied_text', points: 15, reason: 'The same description is on another host’s event' });
  if (c.postsLastHour >= 4) out.push({ key: 'burst', points: 20, reason: `${c.postsLastHour} events created in the last hour` });
  if ((c.accountAgeDays ?? 99) < 1 && c.hasLinks) out.push({ key: 'new_account_links', points: 10, reason: 'A brand-new account posting links' });
  if (c.trustLevel === 'risky') out.push({ key: 'risky_host', points: 15, reason: 'The host’s record is poor (rejections or upheld reports)' });
  return out;
}

function levelFor(score) {
  if (score >= 60) return 'likely';
  if (score >= 30) return 'suspicious';
  return 'clean';
}

/** The stored screen: score, level, each signal with its reason. */
function screen(fields, context = {}, now = new Date()) {
  const text = textSignals(fields);
  const ctx = contextSignals({ ...context, hasLinks: text.some((s) => s.key.includes('link')) });
  const signals = [...text, ...ctx];
  const score = Math.min(100, signals.reduce((sum, s) => sum + s.points, 0));
  return { score, level: levelFor(score), signals, at: now.toISOString(), version: 1 };
}

/** A short fingerprint of a description, for "the same text elsewhere". */
function textKey(description) {
  const key = titleKey(description);
  return key.length >= 40 ? key.slice(0, 200) : null;
}

module.exports = { textSignals, contextSignals, screen, levelFor, titleKey, textKey, PHRASES };

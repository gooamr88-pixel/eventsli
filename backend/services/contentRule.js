/**
 * ─────────────────────────────────────────────────────────────────────────────
 * THE CONTENT RULE (owner decision, 2026-12-04).
 *
 * Events and venues built around alcohol, gambling, sexual or adult content,
 * drugs, or other clearly prohibited activities are NOT ALLOWED ON EVENTSLI AT
 * ALL — not listed, not sold, not promoted, not sponsored. See
 * docs/live-guide-plan.html §10 and the public /guidelines page.
 *
 * This module is the deterministic half of the check: a word screen over what
 * an event says about itself. It is pure (no database, no network) so it runs
 * on every save and in tests. The AI half and the decision live in
 * services/contentReview.js.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT NEVER REJECTS ON ITS OWN. A hit sends the event to a person (the admin
 * approval queue) with the words that matched. Words are a blunt instrument —
 * "wine-red dress code", "Gin Blossoms tribute", "a rum baba stall" — and an
 * organizer refused by a regex has no one to argue with. A person decides.
 *
 * The organizer's own declaration ("alcohol is served or promoted: yes") is the
 * one thing that blocks without review: they told us, so there is nothing to
 * weigh.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * STRONG vs WEAK terms. A strong term is enough on its own ("open bar",
 * "casino night", "vodka"). A weak term is too often innocent alone
 * ("champagne gold", "adults only" for a lecture) and only counts when a second
 * weak term, or any strong one, appears with it.
 *
 * "bar" and "club" alone are deliberately NOT terms: bar mitzvah, candy bar,
 * the bar exam, a football club, a book club. Only the drinking compounds are.
 *
 * Bump RULE_VERSION whenever the lists change in a way that should re-screen
 * events: content_rule_version on the event records which list judged it.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const RULE_VERSION = 1;

/** The four things the rule names. The wording is what admins and organizers read. */
const CATEGORIES = Object.freeze({
  alcohol: 'Alcohol',
  gambling: 'Gambling',
  adult: 'Adult content',
  drugs: 'Drugs',
});

// Latin-script terms are matched on word edges (letters/digits either side end
// the match), case-insensitively. Arabic is matched with letter edges too, but
// allowing the common attached prefixes (ال، و، ب، ف، ل and their combinations),
// because Arabic writes "and the wine" as one word: والنبيذ.
const AR_PREFIX = '(?:و|ف|ب|ل|ك)?(?:ال)?';

/** [category, strength, pattern source, label shown to admins] */
const TERMS = [
  // ── Alcohol ──────────────────────────────────────────────────────────────
  ['alcohol', 'strong', 'alcohol(?:ic)?', 'alcohol'],
  ['alcohol', 'strong', 'beers?', 'beer'],
  ['alcohol', 'strong', 'brew(?:ery|eries|pub|pubs)', 'brewery'],
  ['alcohol', 'strong', 'craft brews?', 'craft brew'],
  ['alcohol', 'strong', 'wines?(?![ -]?(?:red|colou?red|coloured|tone|toned))', 'wine'],
  ['alcohol', 'strong', 'winer(?:y|ies)', 'winery'],
  ['alcohol', 'strong', 'vodka', 'vodka'],
  ['alcohol', 'strong', 'whiske?y', 'whisky'],
  ['alcohol', 'strong', 'tequila', 'tequila'],
  ['alcohol', 'strong', 'liquors?', 'liquor'],
  ['alcohol', 'strong', 'booze', 'booze'],
  ['alcohol', 'strong', 'sangria', 'sangria'],
  ['alcohol', 'strong', 'prosecco', 'prosecco'],
  ['alcohol', 'strong', 'margaritas?', 'margarita'],
  ['alcohol', 'strong', 'mixology', 'mixology'],
  ['alcohol', 'strong', 'cocktails?(?![ -]?(?:dress|attire|wear|ring))', 'cocktail'],
  ['alcohol', 'strong', 'open[ -]bar', 'open bar'],
  ['alcohol', 'strong', 'happy[ -]hours?', 'happy hour'],
  ['alcohol', 'strong', '(?:pub|bar)[ -]crawls?', 'pub crawl'],
  ['alcohol', 'strong', 'pubs?', 'pub'],
  ['alcohol', 'strong', '(?:beach|sports|wine|cocktail|rooftop|lounge|hotel|piano|karaoke|tiki|gin|whisky|whiskey)[ -]bars?', 'bar'],
  ['alcohol', 'strong', 'bottle[ -]service', 'bottle service'],
  ['alcohol', 'strong', 'kegs?', 'keg'],
  ['alcohol', 'strong', 'oktoberfest', 'Oktoberfest'],
  ['alcohol', 'strong', '(?:free|unlimited|bottomless)[ -](?:drinks|booze|bubbly)', 'free drinks'],
  ['alcohol', 'weak', 'champagne', 'champagne'],
  ['alcohol', 'weak', 'gin', 'gin'],
  ['alcohol', 'weak', 'rum', 'rum'],
  ['alcohol', 'weak', 'mojitos?', 'mojito'],
  ['alcohol', 'weak', 'bartenders?', 'bartender'],
  ['alcohol', 'weak', 'drinks? (?:package|deal|menu|included)', 'drinks package'],
  ['alcohol', 'weak', '21\\s?\\+', '21+'],
  // ── Gambling ─────────────────────────────────────────────────────────────
  ['gambling', 'strong', 'casinos?', 'casino'],
  ['gambling', 'strong', 'poker', 'poker'],
  ['gambling', 'strong', 'blackjack', 'blackjack'],
  ['gambling', 'strong', 'roulette', 'roulette'],
  ['gambling', 'strong', 'gambl(?:e|es|ing)', 'gambling'],
  ['gambling', 'strong', 'betting', 'betting'],
  ['gambling', 'strong', 'bookmakers?', 'bookmaker'],
  ['gambling', 'strong', 'slot[ -]machines?', 'slot machines'],
  // ── Adult ────────────────────────────────────────────────────────────────
  ['adult', 'strong', 'strip[ -]?(?:club|tease|pers?|show)s?', 'strip show'],
  ['adult', 'strong', 'adult[ -]entertainment', 'adult entertainment'],
  ['adult', 'strong', 'erotic(?:a)?', 'erotic'],
  ['adult', 'strong', 'xxx', 'XXX'],
  ['adult', 'strong', 'lingerie[ -](?:party|night|show)', 'lingerie party'],
  ['adult', 'weak', 'burlesque', 'burlesque'],
  ['adult', 'weak', 'adults?[ -]only', 'adults only'],
  // ── Drugs ────────────────────────────────────────────────────────────────
  ['drugs', 'strong', 'cannabis', 'cannabis'],
  ['drugs', 'strong', 'marijuana', 'marijuana'],
  ['drugs', 'strong', 'hashish', 'hashish'],
  ['drugs', 'strong', 'cocaine', 'cocaine'],
  ['drugs', 'strong', 'mdma', 'MDMA'],
  ['drugs', 'strong', 'magic[ -]mushrooms?', 'magic mushrooms'],
  ['drugs', 'weak', 'weed', 'weed'],
  ['drugs', 'weak', '420', '420'],
];

/** Arabic terms: [category, strength, word, label]. Matched with optional prefixes. */
const AR_TERMS = [
  ['alcohol', 'strong', 'خمور', 'خمور (alcohol)'],
  ['alcohol', 'strong', 'خمرة', 'خمرة (alcohol)'],
  ['alcohol', 'strong', 'كحول', 'كحول (alcohol)'],
  ['alcohol', 'strong', 'كحوليات', 'كحوليات (alcohol)'],
  ['alcohol', 'strong', 'مشروبات روحية', 'مشروبات روحية (spirits)'],
  ['alcohol', 'strong', 'بيرة', 'بيرة (beer)'],
  ['alcohol', 'strong', 'نبيذ', 'نبيذ (wine)'],
  ['alcohol', 'strong', 'فودكا', 'فودكا (vodka)'],
  ['alcohol', 'strong', 'ويسكي', 'ويسكي (whisky)'],
  ['alcohol', 'strong', 'شمبانيا', 'شمبانيا (champagne)'],
  ['alcohol', 'strong', 'كوكتيل', 'كوكتيل (cocktail)'],
  ['alcohol', 'strong', 'كوكتيلات', 'كوكتيلات (cocktails)'],
  ['gambling', 'strong', 'كازينو', 'كازينو (casino)'],
  ['gambling', 'strong', 'قمار', 'قمار (gambling)'],
  ['gambling', 'strong', 'مراهنات', 'مراهنات (betting)'],
  ['gambling', 'strong', 'بوكر', 'بوكر (poker)'],
  ['adult', 'strong', 'تعري', 'تعري (strip show)'],
  ['drugs', 'strong', 'مخدرات', 'مخدرات (drugs)'],
  ['drugs', 'strong', 'حشيش', 'حشيش (hashish)'],
];

const COMPILED = [
  ...TERMS.map(([category, strength, src, label]) => ({
    category, strength, label,
    re: new RegExp(`(?<![\\p{L}\\p{N}])(?:${src})(?![\\p{L}\\p{N}])`, 'giu'),
  })),
  ...AR_TERMS.map(([category, strength, word, label]) => ({
    category, strength, label,
    re: new RegExp(`(?<![\\p{L}])${AR_PREFIX}${word}(?![\\p{L}])`, 'gu'),
  })),
];

/**
 * Arabic text is normalised before matching, so spelling variants match one
 * word: alef forms (أ إ آ → ا), ta marbuta (ة → ه is NOT done — بيرة/بيره both
 * occur, so both are normalised to ه below), alef maqsura (ى → ي), and the
 * diacritics and tatweel stripped.
 */
function normalise(text) {
  return String(text || '')
    .normalize('NFKC')
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه');
}

// The Arabic patterns are compiled from normalised words, so they match
// normalised text.
for (const t of COMPILED) {
  if (/[؀-ۿ]/.test(t.re.source)) {
    t.re = new RegExp(normalise(t.re.source), t.re.flags);
  }
}

/**
 * Screen what an event says about itself.
 *
 * @param {Object} fields  Named text fields, e.g. { title, description, venue,
 *   highlights: [..], addons: [..], tiers: [..], policies: [..] }. Arrays are
 *   screened item by item; anything not a string or array is ignored.
 * @returns {{ status: 'clear'|'review', hits: Array<{category, label, field, text}>, ruleVersion: number }}
 */
function screenEventText(fields = {}) {
  const hits = [];
  for (const [field, value] of Object.entries(fields)) {
    const items = Array.isArray(value) ? value : [value];
    for (const item of items) {
      if (typeof item !== 'string' || !item.trim()) continue;
      const text = normalise(item);
      for (const t of COMPILED) {
        t.re.lastIndex = 0;
        const m = t.re.exec(text);
        if (m) hits.push({ category: t.category, strength: t.strength, label: t.label, field, text: m[0].trim() });
      }
    }
  }
  // One entry per (label, field): the same word ten times in a description is
  // one finding, not ten.
  const seen = new Set();
  const unique = hits.filter((h) => {
    const k = `${h.label}|${h.field}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const strong = unique.some((h) => h.strength === 'strong');
  const weakLabels = new Set(unique.filter((h) => h.strength === 'weak').map((h) => h.label));
  const status = strong || weakLabels.size >= 2 ? 'review' : 'clear';
  return {
    status,
    hits: status === 'review' ? unique : [],
    ruleVersion: RULE_VERSION,
  };
}

/**
 * The organizer's declaration, as the API receives it.
 *
 * Every answer must be an explicit `false` for the event to be publishable. A
 * missing answer is "not declared", which is a different refusal from "declared
 * yes": the first asks them to answer, the second tells them the event cannot
 * be on Eventsli.
 */
const DECLARATION_KEYS = Object.freeze(['alcohol', 'gambling', 'adult', 'drugs']);

function readDeclaration(raw) {
  if (!raw || typeof raw !== 'object') return { state: 'missing', yes: [] };
  const answers = {};
  for (const k of DECLARATION_KEYS) {
    if (typeof raw[k] !== 'boolean') return { state: 'missing', yes: [] };
    answers[k] = raw[k];
  }
  const yes = DECLARATION_KEYS.filter((k) => answers[k]);
  return { state: yes.length ? 'declared_yes' : 'declared_clean', yes, answers };
}

/**
 * Venue names are compared in a forgiving form: case, accents, punctuation and
 * spacing ignored, and a leading "the" dropped — "The Sol Beach-Bar" and
 * "sol beach bar" are the same place.
 */
function venueKey(name) {
  return normalise(name)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/^the /, '');
}

module.exports = {
  RULE_VERSION,
  CATEGORIES,
  DECLARATION_KEYS,
  screenEventText,
  readDeclaration,
  venueKey,
  normalise,
};

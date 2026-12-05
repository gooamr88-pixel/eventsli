const {
  SUPPORTED_MARKETS, CARD_CAPABLE, DEFAULT_CARD_COUNTRIES, marketFor,
} = require('./markets');

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * What each platform setting is allowed to hold.
 *
 * `PATCH /admin/settings/:key` used to check only that a value EXISTED. So
 * `{"default_pct": 150}` gave every new event a 150% commission, `currencies: {}`
 * refused event creation in every country, and `null` was a 500 — each one a
 * single save away, with nothing between the typo and production.
 *
 * Every key has a shape here, unknown fields are refused rather than stored,
 * and the value that is saved is the normalised one this returns.
 *
 * `SETTING_DEFAULTS` are the values the base schema seeds and the code already
 * falls back to (eventService.defaultFinancials, pricingService). They are shown
 * on the settings page for a key that has never been saved.
 *
 * Pure: no imports beyond the markets table, so it is testable without a database.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const SETTING_DEFAULTS = Object.freeze({
  // fixed_by_currency (2026-11-24): the fixed commission per paid ticket, in
  // each currency's minor units — { USD: 50 } is $0.50. Empty: none.
  commission: { default_pct: 1.5, default_tax_pct: 0, fixed_by_currency: {} },
  payment_fee: { default_pct: 2.9, default_fixed_cents: 30 },
  stripe_cost: { pct: 2.9, fixed_cents: 30 },
  currencies: { allowed: ['CAD', 'USD'], by_country: { CA: 'CAD', US: 'USD' }, card: ['CA', 'US'] },
  manual_invoice: {
    due_days: 7, min_hours_before_event: 24,
    enforce_gate: true, grace_hours: 0, pause_on_receipt: false, reminder_hours_before_due: 48,
  },
  // 2026-11-03, owner: organizers publish immediately; admins are emailed and
  // review afterwards. Set to true to bring back review BEFORE publishing.
  event_publishing: { require_approval: false },
  offline_checkout: { enabled: false, payment_hours: 48, min_hours_before_event: 2 },
  invoice_issuer: {},
  // 2026-12-05: discovery. The most of any top slice of results, and of each
  // Tonight section, that free display-only listings may take while ticketed
  // events are available (utils/ranking.js balanceMix / capListings).
  // The recommended order's weights (any scale; normalised) and two curves:
  // how fast "soon" fades (days) and how fast "near" fades (km). utils/ranking.js.
  discovery: {
    listing_share_pct: 35,
    weight_quality: 30, weight_location: 25, weight_timing: 25, weight_interest: 20,
    timing_days: 21, distance_km: 25,
  },
  // 2026-12-05: app listings. Off: every listing posted from the app waits for
  // an admin. On: a TRUSTED host's listing (trust ≥ 70) whose content and spam
  // screens are clean goes live at once, and admins review it afterwards.
  app_listings: { auto_publish_trusted: false },
});

const percent = { type: 'number', min: 0, max: 100, decimals: 2 };
const cents = { type: 'integer', min: 0, max: 10_000 };

const SCHEMAS = {
  commission: {
    default_pct: { ...percent, label: 'Commission' },
    default_tax_pct: { ...percent, label: 'Tax on commission' },
    // A fixed amount per paid ticket, on top of the percentage, per currency
    // (minor units): the same number means $0.50 in USD and 0.50 EGP in EGP,
    // so one flat figure for every market would be wrong in all but one.
    fixed_by_currency: { type: 'currencyMap', min: 0, max: 1_000_000, optional: true, label: 'Fixed commission per ticket' },
  },
  payment_fee: {
    default_pct: { ...percent, label: 'Payment fee' },
    default_fixed_cents: { ...cents, label: 'Fixed payment fee' },
    default_mode: { type: 'enum', values: ['auto', 'manual'], optional: true, label: 'Payment fee mode' },
  },
  stripe_cost: {
    pct: { ...percent, label: 'Card cost' },
    fixed_cents: { ...cents, label: 'Fixed card cost' },
  },
  manual_invoice: {
    due_days: { type: 'integer', min: 1, max: 90, label: 'Days to pay' },
    min_hours_before_event: { type: 'integer', min: 0, max: 720, label: 'Hours before the event' },
    // The floor the due-date trigger already reads (set_invoice_due_at). It was
    // seeded into the row but refused here, so saving this card dropped it.
    min_hours_from_issue: { type: 'integer', min: 0, max: 168, optional: true, label: 'Hours from issue' },
    // How to pay Eventsli: bank details, e-transfer address. Shown on every
    // invoice email and on the organizer's Commission page — without it an
    // organizer was told to "pay by bank transfer" and never told where.
    payment_instructions: { type: 'text', maxLength: 1000, optional: true, label: 'How organizers pay' },
    // ── Enforcement: when an unpaid invoice closes an event's gate. Read by
    // `scanner_is_locked` in the database, so every door applies the same rule.
    // An admin's per-event decision (keep open / keep closed) outranks these.
    enforce_gate: { type: 'boolean', optional: true, label: 'Overdue invoices switch scanning off' },
    grace_hours: { type: 'integer', min: 0, max: 168, optional: true, label: 'Grace after the due date' },
    pause_on_receipt: { type: 'boolean', optional: true, label: 'A receipt awaiting review keeps scanning on' },
    // 0 = no reminder. Sent once, before the (current) due date.
    reminder_hours_before_due: { type: 'integer', min: 0, max: 336, optional: true, label: 'Reminder before the due date' },
  },
  event_publishing: {
    require_approval: { type: 'boolean', label: 'Review events before they go live' },
  },
  discovery: {
    listing_share_pct: { type: 'integer', min: 10, max: 100, label: 'Most of the top results free listings may take' },
    weight_quality: { type: 'integer', min: 0, max: 100, label: 'Weight: quality' },
    weight_location: { type: 'integer', min: 0, max: 100, label: 'Weight: location' },
    weight_timing: { type: 'integer', min: 0, max: 100, label: 'Weight: timing' },
    weight_interest: { type: 'integer', min: 0, max: 100, label: 'Weight: interests' },
    timing_days: { type: 'integer', min: 1, max: 365, label: 'How fast "soon" fades (days)' },
    distance_km: { type: 'integer', min: 1, max: 1000, label: 'How fast "near" fades (km)' },
  },
  app_listings: {
    auto_publish_trusted: { type: 'boolean', label: 'Trusted hosts’ clean app listings go live without waiting' },
  },
  // Phase 2: buyers reserve online and pay the organizer directly. Off by
  // default; the window is how long a reservation waits for payment, capped
  // at `min_hours_before_event` before the doors.
  offline_checkout: {
    enabled: { type: 'boolean', label: 'Buyers can reserve and pay the organizer offline' },
    payment_hours: { type: 'integer', min: 1, max: 336, label: 'Hours to pay' },
    min_hours_before_event: { type: 'integer', min: 0, max: 168, label: 'Payment due at least this long before the event' },
  },
  // Who issues commission invoices: printed on every invoice, frozen at issue
  // (20261123100000). All optional — an empty field is simply not printed.
  // Each may be saved on its own, but no invoice is issued until all four are
  // set and valid (invoice_billing_check, 20261123110000) — the same minimums.
  invoice_issuer: {
    legal_name: { type: 'text', minLength: 2, maxLength: 160, optional: true, label: 'Legal name' },
    address: { type: 'text', minLength: 10, maxLength: 500, optional: true, label: 'Address' },
    tax_id: { type: 'text', minLength: 3, maxLength: 80, optional: true, label: 'Business / tax number' },
    email: { type: 'text', maxLength: 160, optional: true, format: 'email', label: 'Billing email' },
  },
  currencies: null,   // validated by validateCurrencies — its shape is relational
};

const EDITABLE_SETTINGS = Object.freeze(Object.keys(SCHEMAS));

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function checkField(name, rule, value, errors) {
  if (value === undefined) {
    if (!rule.optional) errors.push(`${rule.label} (${name}) is required.`);
    return undefined;
  }
  if (rule.type === 'boolean') {
    if (typeof value !== 'boolean') errors.push(`${rule.label} must be on or off.`);
    return value;
  }
  if (rule.type === 'text') {
    if (typeof value !== 'string') {
      errors.push(`${rule.label} must be text.`);
      return undefined;
    }
    const text = value.replace(/\r\n?/g, '\n').trim();
    if (text.length > rule.maxLength) errors.push(`${rule.label} can be at most ${rule.maxLength} characters.`);
    if (text && rule.minLength && text.length < rule.minLength) {
      errors.push(`${rule.label} must be at least ${rule.minLength} characters.`);
    }
    if (text && rule.format === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text)) {
      errors.push(`${rule.label} must be an email address.`);
    }
    // Empty is "not set": stored as absent rather than as a blank string.
    return text || undefined;
  }
  if (rule.type === 'currencyMap') {
    if (!isPlainObject(value)) {
      errors.push(`${rule.label} must be a list of currencies and amounts.`);
      return undefined;
    }
    const out = {};
    for (const [code, amount] of Object.entries(value)) {
      const cur = String(code).toUpperCase();
      if (!/^[A-Z]{3}$/.test(cur)) { errors.push(`${rule.label}: "${code}" is not a currency code.`); continue; }
      if (!Number.isInteger(amount) || amount < rule.min || amount > rule.max) {
        errors.push(`${rule.label} for ${cur} must be a whole number of minor units between ${rule.min} and ${rule.max}.`);
        continue;
      }
      if (amount > 0) out[cur] = amount;
    }
    return out;
  }
  if (rule.type === 'enum') {
    if (!rule.values.includes(value)) errors.push(`${rule.label} must be one of: ${rule.values.join(', ')}.`);
    return value;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    errors.push(`${rule.label} (${name}) must be a number.`);
    return undefined;
  }
  if (rule.type === 'integer' && !Number.isInteger(value)) {
    errors.push(`${rule.label} (${name}) must be a whole number.`);
  }
  if (rule.decimals !== undefined && Math.abs(Math.round(value * 10 ** rule.decimals) - value * 10 ** rule.decimals) > 1e-6) {
    errors.push(`${rule.label} (${name}) can have at most ${rule.decimals} decimal places.`);
  }
  if (value < rule.min || value > rule.max) {
    errors.push(`${rule.label} (${name}) must be between ${rule.min} and ${rule.max}.`);
  }
  return value;
}

function validateFields(schema, value) {
  const errors = [];
  if (!isPlainObject(value)) return { errors: ['Send an object with the setting\'s fields.'] };

  const unknown = Object.keys(value).filter((k) => !(k in schema));
  if (unknown.length) errors.push(`Not a field of this setting: ${unknown.join(', ')}.`);

  const clean = {};
  for (const [name, rule] of Object.entries(schema)) {
    const checked = checkField(name, rule, value[name], errors);
    if (checked !== undefined) clean[name] = checked;
  }
  return { errors, clean };
}

/**
 * The markets open for new events. Relational, so it has its own check: every
 * country must be a supported market, its currency must be that market's
 * currency (BRD §07 — never chosen separately), and `allowed` is derived from
 * the countries rather than trusted, so the two cannot disagree.
 *
 * `card` — where card checkout is on — may only name countries that are open
 * AND where Stripe offers accounts. Every other open country sells offline.
 */
function validateCurrencies(value) {
  const errors = [];
  if (!isPlainObject(value)) return { errors: ['Send { by_country: { CA: "CAD", … } }.'] };

  const unknown = Object.keys(value).filter((k) => !['allowed', 'by_country', 'card'].includes(k));
  if (unknown.length) errors.push(`Not a field of this setting: ${unknown.join(', ')}.`);

  const byCountry = value.by_country;
  if (!isPlainObject(byCountry) || Object.keys(byCountry).length === 0) {
    errors.push('Open at least one market — with none, no event can be created anywhere.');
    return { errors };
  }

  const clean = {};
  for (const [country, currency] of Object.entries(byCountry)) {
    const expected = SUPPORTED_MARKETS[country];
    if (!expected) {
      errors.push(`${country} is not a country Eventsli can open.`);
    } else if (currency !== expected) {
      errors.push(`${country} sells in ${expected}; the currency follows the country.`);
    } else {
      clean[country] = currency;
    }
  }

  if (value.allowed !== undefined && !Array.isArray(value.allowed)) {
    errors.push('allowed must be a list of currency codes.');
  }

  // Left out, card keeps the verified default for whichever of those is open.
  let card = DEFAULT_CARD_COUNTRIES.filter((c) => clean[c]);
  if (value.card !== undefined) {
    if (!Array.isArray(value.card)) {
      errors.push('card must be a list of country codes.');
    } else {
      card = [];
      for (const raw of value.card) {
        const country = String(raw).toUpperCase();
        if (!CARD_CAPABLE.includes(country)) {
          errors.push(`${marketFor(country)?.name || country} cannot take card payments: Stripe does not offer accounts there.`);
        } else if (!clean[country]) {
          errors.push(`Open ${marketFor(country).name} before switching its card payments on.`);
        } else if (!card.includes(country)) {
          card.push(country);
        }
      }
      card.sort();
    }
  }

  return {
    errors,
    clean: { allowed: [...new Set(Object.values(clean))].sort(), by_country: clean, card },
  };
}

/** `{ ok: true, value }` with the normalised value, or `{ ok: false, errors }`. */
function validateSetting(key, value) {
  if (!EDITABLE_SETTINGS.includes(key)) {
    return { ok: false, errors: [`Not an editable setting: ${key}.`] };
  }
  const { errors, clean } = key === 'currencies'
    ? validateCurrencies(value)
    : validateFields(SCHEMAS[key], value);
  return errors.length ? { ok: false, errors } : { ok: true, value: clean };
}

module.exports = { EDITABLE_SETTINGS, SETTING_DEFAULTS, validateSetting };

#!/usr/bin/env node
/**
 * ─────────────────────────────────────────────────────────────────────────────
 * LOCAL QA DATA FOR OPEN SEATING (2026-11-30). DEVELOPMENT ONLY.
 *
 *   node scripts/qa-open-seating.js
 *
 * Makes, on the LOCAL database only (it refuses any other):
 *   · a QA organizer account (a fresh email each run), with Stripe's TEST
 *     connected account so a card checkout can run in test mode;
 *   · "Sahara Night (QA)", a published reserved event in Houston (USD):
 *       Premium $300 / Regular $150, a stage, two OPEN tables
 *       ("Premium Table 8" and "Premium Table 9", min 2 guests) and four
 *       numbered round tables (10–13).
 *
 * The organizer's email and password are written to
 * scripts/qa-open-seating.local (git-ignored: *.local), never printed.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const crypto = require('node:crypto');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const url = String(process.env.SUPABASE_URL || '');
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(url)) {
  console.error('qa-open-seating: refusing — SUPABASE_URL is not the local database.');
  process.exit(1);
}
process.env.DISABLE_RATE_LIMIT = 'true';

const { supabase } = require('../config/supabase');
const app = require('../app');

// Stripe's TEST connected account (US) on the platform's test keys.
const TEST_ACCOUNT = 'acct_1UYeucAJG8Jow2C3';

function client(base) {
  let cookie = null;
  return async (method, p, body) => {
    const res = await fetch(`${base}${p}`, {
      method,
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, body: await res.json().catch(() => null) };
  };
}

function must(r, what) {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data;
}

(async () => {
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const stamp = Date.now();
  const email = `qa-open-seating-${stamp}@eventsli-test.invalid`;
  const password = `Qa-${crypto.randomBytes(9).toString('base64url')}-seat`;

  try {
    const call = client(base);
    const reg = await call('POST', '/auth/register', { email, password, fullName: 'QA Organizer' });
    if (reg.status !== 201) throw new Error(`register: ${JSON.stringify(reg.body)}`);
    const profileId = reg.body.data.id;
    must(await supabase.from('profiles').update({ email_verified_at: new Date().toISOString() }).eq('id', profileId), 'verify');
    await call('POST', '/auth/login', { email, password });
    const org = await call('POST', '/organizer', {
      displayName: 'Sahara Events QA', legalName: 'Sahara Events QA LLC', acceptPolicies: true, country: 'US',
      description: 'Local QA organizer for open seating. Created by scripts/qa-open-seating.js.',
    });
    if (org.status !== 201) throw new Error(`organizer: ${JSON.stringify(org.body)}`);
    const organizerId = org.body.data.id;
    // One organizer per Stripe account: earlier QA runs give it back (QA ones only).
    must(await supabase.from('organizers').update({ stripe_account_id: null })
      .eq('stripe_account_id', TEST_ACCOUNT).eq('display_name', 'Sahara Events QA'), 'stripe release');
    must(await supabase.from('organizers').update({
      stripe_account_id: TEST_ACCOUNT, stripe_onboarding_complete: true, stripe_payouts_enabled: true,
    }).eq('id', organizerId), 'stripe');

    const terms = must(await supabase.from('terms_versions').select('id').eq('audience', 'organizer').eq('is_current', true).single(), 'terms');
    const slug = `sahara-qa-${stamp}`;
    const start = new Date(Date.now() + 14 * 86400e3);
    start.setUTCHours(3, 0, 0, 0);
    const ev = must(await supabase.from('events').insert({
      organizer_id: organizerId, slug, title: 'Sahara Night (QA)',
      country: 'US', city: 'Houston', timezone: 'America/Chicago', currency: 'USD',
      venue_name: 'A Golden Tree Banquet', venue_address: '9000 Westheimer Rd',
      starts_at: start.toISOString(), ends_at: new Date(start.getTime() + 5 * 3600e3).toISOString(),
      status: 'published', terms_accepted_id: terms.id,
      admission_type: 'reserved', purchase_mode: 'seat_only', max_tickets_per_order: 10,
      accepts_stripe: true, accepts_manual: false,
      commission_pct: 1.5, commission_tax_pct: 0, event_tax_pct: 0, fee_bearer: 'buyer', payment_fee_mode: 'auto',
      description: 'An evening of music and dinner. Local QA event for open seating.',
    }).select('id, slug').single(), 'event');

    const tiers = must(await supabase.from('ticket_tiers').insert([
      {
        event_id: ev.id, name: 'Premium', price_cents: 30000, quantity: 100, sort_order: 0,
        details: {
          priceUnit: 'person',
          included: [
            { title: 'Price is per person.' },
            { title: 'Includes appetizers & dinner.' },
            { title: 'Seating is first-come, first-served at the table.' },
          ],
          notes: [{ icon: 'info', text: 'All tickets are final sale and non-refundable.' }],
        },
      },
      { event_id: ev.id, name: 'Regular', price_cents: 15000, quantity: 200, sort_order: 1, details: {} },
    ]).select('id, name'), 'tiers');
    const premium = tiers.find((t) => t.name === 'Premium').id;
    const regular = tiers.find((t) => t.name === 'Regular').id;

    const table = (label, x, y, extra) => ({
      label, position: { x, y, rotation: 0 }, ...extra,
    });
    const tables = [
      table('Premium Table 8', 30, 40, { shape: 'rect', seatCount: 8, tierId: premium, placesOpen: true, placesMin: 2 }),
      table('Premium Table 9', 50, 40, { shape: 'rect', seatCount: 8, tierId: premium, placesOpen: true, placesMin: 2 }),
      table('10', 22, 72, { shape: 'round', seatCount: 6, tierId: regular }),
      table('11', 40, 72, { shape: 'round', seatCount: 6, tierId: regular }),
      table('12', 58, 72, { shape: 'round', seatCount: 6, tierId: regular }),
      table('13', 76, 72, { shape: 'round', seatCount: 6, tierId: regular }),
    ];
    const layout = { zones: [{ id: 'stage', kind: 'stage', label: 'Stage', x: 430, y: 40, w: 240, h: 70 }] };
    const saved = must(await supabase.rpc('save_venue_map', {
      p_event_id: ev.id, p_layout: layout, p_tables: tables, p_expected_version: null, p_availability: null, p_actor: profileId,
    }), 'map');
    if (!saved?.ok) throw new Error(`map: ${JSON.stringify(saved)}`);

    const out = path.join(__dirname, 'qa-open-seating.local');
    fs.writeFileSync(out, JSON.stringify({ email, password, eventId: ev.id, slug: ev.slug, organizerId, createdAt: new Date().toISOString() }, null, 2));
    console.log(`qa-open-seating: event ${ev.slug} (${ev.id}) ready; credentials in scripts/qa-open-seating.local`);
  } finally {
    await new Promise((r) => server.close(r));
  }
  process.exit(0);
})().catch((err) => { console.error(`qa-open-seating: ${err.message}`); process.exit(1); });

const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * A DOOR PHONE WITH NO SIGNAL LETS IN A TICKET CANCELLED SINCE ITS LAST SYNC
 * (2026-12-04, owner: alert, don't block).
 *
 * The upload's answer is the server's refusal ('void'), but the person is
 * already inside. Before, that was logged as a plain refusal: no conflict
 * flag, nothing on the door phone, nobody told. Now:
 *
 *   · it is flagged as a conflict, keyed on the phone's scan id (an upload
 *     sent twice writes once and alerts once);
 *   · the answer says so (`conflict`, `letInOffline`) for the door phone;
 *   · the organizer gets ONE email per upload naming every such guest;
 *   · a live refusal, or an offline one the phone also refused, is untouched.
 *
 * No database: the Supabase client is a stub, the email goes to a captured
 * fetch. The SQL (check_in_ticket_v2) is unchanged and has its own tests.
 * ─────────────────────────────────────────────────────────────────────────────
 */
process.env.QR_JWT_SECRET = process.env.QR_JWT_SECRET || 'qr-test-secret-that-is-long-enough';
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'http://127.0.0.1:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'test';

const root = path.join(__dirname, '..');
function stub(rel, exports) {
  const file = require.resolve(path.join(root, rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}

const EVENT = '00000000-0000-4000-8000-000000000010';
const DEVICE = '00000000-0000-4000-8000-000000000020';
const TICKET = '00000000-0000-4000-8000-000000000030';
const TICKET_2 = '00000000-0000-4000-8000-000000000031';

// ── The stub database ────────────────────────────────────────────────────────
const db = { scans: [], rpcAnswer: new Map() };
function from(table) {
  const filters = [];
  const chain = {
    select: () => chain,
    eq: (k, v) => { filters.push([k, v]); return chain; },
    in: () => chain,
    maybeSingle: async () => {
      if (table === 'scan_devices') return { data: { label: 'North door' }, error: null };
      if (table === 'events') {
        return {
          data: {
            id: EVENT, slug: 'oud-night', title: 'Oud Night', listing_type: 'ticketed', starts_at: new Date().toISOString(),
            timezone: 'Africa/Cairo', venue_name: 'Garden Theatre', city: 'Cairo', coming_soon: false,
            organizers: { display_name: 'Nile Nights', profiles: { email: 'owner@example.test' } },
          },
          error: null,
        };
      }
      return { data: null, error: null };
    },
    insert: async (row) => {
      if (table !== 'scans') return { error: null };
      if (row.client_scan_id && db.scans.some((s) => s.client_scan_id === row.client_scan_id)) {
        return { error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
      }
      db.scans.push(row);
      return { error: null };
    },
    then: (ok, ko) => Promise.resolve({ data: [], error: null }).then(ok, ko),
  };
  return chain;
}
const supabase = {
  from,
  rpc: async (name, args) => {
    if (name !== 'check_in_ticket_v2') return { data: null, error: { message: `no rpc ${name}` } };
    const answer = db.rpcAnswer.get(args.p_ticket_id);
    return { data: typeof answer === 'function' ? answer(args) : answer, error: null };
  },
};
stub('config/supabase.js', { supabase });

const scanService = require('../services/scanService');
const { issueQrToken } = require('../services/ticketService');

// ── Captured email ───────────────────────────────────────────────────────────
const sent = [];
const savedFetch = global.fetch;
const savedKey = process.env.BREVO_API_KEY;
process.env.BREVO_API_KEY = 'test-key';
process.env.BREVO_FROM_EMAIL = process.env.BREVO_FROM_EMAIL || 'door@example.test';
global.fetch = async (url, init) => {
  sent.push(JSON.parse(init.body));
  return { ok: true, status: 201, json: async () => ({ messageId: 'm1' }), text: async () => '' };
};
after(() => {
  global.fetch = savedFetch;
  if (savedKey === undefined) delete process.env.BREVO_API_KEY; else process.env.BREVO_API_KEY = savedKey;
});

const VOID_ANSWER = {
  ok: false, result: 'void', message: 'This ticket is no longer valid.',
  ticket_id: TICKET, attendee: 'Sara Ahmed', tier: 'VIP', seat: 'A 12', table: null,
};
const code = (ticketId) => issueQrToken({ ticketId, eventId: EVENT, version: 0 });
const upload = (scans) => scanService.syncBatch({ deviceId: DEVICE, eventId: EVENT, scans });
/** The email is not awaited by the upload: give it a moment. */
const settle = () => new Promise((r) => setTimeout(r, 30));

beforeEach(() => {
  db.scans.length = 0;
  db.rpcAnswer.clear();
  sent.length = 0;
});

test('let in offline, cancelled since: flagged, the phone is told, the organizer is emailed', async () => {
  db.rpcAnswer.set(TICKET, VOID_ANSWER);
  const [r] = await upload([{ qr: code(TICKET), clientScanId: 'scan-1', occurredAt: new Date().toISOString(), method: 'offline', offlineVerdict: 'admitted' }]);
  assert.equal(r.result, 'void');
  assert.equal(r.conflict, true);
  assert.equal(r.letInOffline, true);
  assert.equal('fresh' in r, false, 'internal bookkeeping is not in the answer');

  const flag = db.scans.find((s) => s.conflict);
  assert.ok(flag, 'a conflict is recorded');
  assert.equal(flag.ticket_id, TICKET);
  assert.equal(flag.client_scan_id, 'scan-1');
  assert.equal(flag.method, 'offline');
  assert.match(flag.detail, /let in offline before the phone heard/);

  await settle();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to[0].email, 'owner@example.test');
  assert.match(sent[0].subject, /Door alert: 1 guest let in offline/);
  assert.match(sent[0].htmlContent, /Sara Ahmed \(seat A 12, VIP\)/);
  assert.match(sent[0].htmlContent, /cancelled or refunded/);
  assert.match(sent[0].htmlContent, /North door/);
});

test('the same upload sent twice: one flag, one email', async () => {
  db.rpcAnswer.set(TICKET, VOID_ANSWER);
  const item = { qr: code(TICKET), clientScanId: 'scan-2', occurredAt: new Date().toISOString(), method: 'offline', offlineVerdict: 'admitted' };
  await upload([item]);
  await settle();
  const [again] = await upload([item]);
  await settle();
  assert.equal(again.conflict, true, 'still a conflict for the phone');
  assert.equal(db.scans.filter((s) => s.conflict).length, 1);
  assert.equal(sent.length, 1);
});

test('several in one upload: one email naming each', async () => {
  db.rpcAnswer.set(TICKET, VOID_ANSWER);
  db.rpcAnswer.set(TICKET_2, { ...VOID_ANSWER, ticket_id: TICKET_2, result: 'transferred', attendee: 'Omar', seat: null, tier: null });
  const now = new Date().toISOString();
  await upload([
    { qr: code(TICKET), clientScanId: 'scan-3', occurredAt: now, method: 'offline', offlineVerdict: 'admitted' },
    { qr: code(TICKET_2), clientScanId: 'scan-4', occurredAt: now, method: 'offline', offlineVerdict: 'admitted' },
  ]);
  await settle();
  assert.equal(sent.length, 1);
  assert.match(sent[0].subject, /2 guests/);
  assert.match(sent[0].htmlContent, /Sara Ahmed/);
  assert.match(sent[0].htmlContent, /Omar/);
  assert.match(sent[0].htmlContent, /passed on to someone else/);
});

test('refused by the phone too (not let in): a plain refusal, no flag, no email', async () => {
  db.rpcAnswer.set(TICKET, VOID_ANSWER);
  const [r] = await upload([{ qr: code(TICKET), clientScanId: 'scan-5', occurredAt: new Date().toISOString(), method: 'offline', offlineVerdict: 'held' }]);
  assert.equal(r.result, 'void');
  assert.equal(r.conflict, undefined);
  await settle();
  assert.equal(db.scans.length, 0);
  assert.equal(sent.length, 0);
});

test('a live scan of a cancelled ticket: refused at the door, nothing flagged', async () => {
  db.rpcAnswer.set(TICKET, VOID_ANSWER);
  const r = await scanService.scan({ qr: code(TICKET), deviceId: DEVICE, eventId: EVENT, clientScanId: 'scan-6' });
  assert.equal(r.result, 'void');
  assert.equal(r.conflict, undefined);
  assert.equal(db.scans.length, 0);
});

test('let in at two doors (the database flags it): the organizer is emailed too, once', async () => {
  db.rpcAnswer.set(TICKET, { ok: false, result: 'duplicate', conflict: true, ticket_id: TICKET, attendee: 'Sara Ahmed', seat: 'A 12', tier: 'VIP' });
  await upload([{ qr: code(TICKET), clientScanId: 'scan-7', occurredAt: new Date().toISOString(), method: 'offline', offlineVerdict: 'admitted' }]);
  await settle();
  assert.equal(sent.length, 1);
  assert.match(sent[0].htmlContent, /let in at another door too/);

  // A replay of that upload is not news.
  db.rpcAnswer.set(TICKET, { ok: false, result: 'duplicate', conflict: true, replay: true, ticket_id: TICKET });
  await upload([{ qr: code(TICKET), clientScanId: 'scan-7', occurredAt: new Date().toISOString(), method: 'offline', offlineVerdict: 'admitted' }]);
  await settle();
  assert.equal(sent.length, 1);
});

test('a clean offline admission: no flag, no email', async () => {
  db.rpcAnswer.set(TICKET, { ok: true, result: 'admitted', ticket_id: TICKET, attendee: 'Sara Ahmed' });
  const [r] = await upload([{ qr: code(TICKET), clientScanId: 'scan-8', occurredAt: new Date().toISOString(), method: 'offline', offlineVerdict: 'admitted' }]);
  assert.equal(r.result, 'admitted');
  await settle();
  assert.equal(db.scans.length, 0);
  assert.equal(sent.length, 0);
});

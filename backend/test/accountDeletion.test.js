const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const jwt = require('jsonwebtoken');

/**
 * Delete my account (2026-12-04) — Apple App Review 5.1.1(v).
 *
 * The routes and controllers run against a stand-in database (installed
 * before anything loads; node --test runs each file in its own process), so a
 * test can say what was asked of it as well as what came back. The migration
 * is read as text and held to the promises the confirm screen makes.
 */
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-account-deletion-0123456789';
process.env.DISABLE_RATE_LIMIT = 'true';

const root = path.join(__dirname, '..');
function stub(rel, exports) {
  const file = require.resolve(path.join(root, rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}

// ─── The stand-in database ─────────────────────────────────────────────────
const rpcCalls = [];
const fromCalls = [];
let rpcHandlers = {};
let tableHandlers = {};
function from(table) {
  const op = { table, ops: [] };
  fromCalls.push(op);
  const q = new Proxy({}, {
    get(_, key) {
      if (key === 'then') {
        return (resolve, reject) => Promise.resolve()
          .then(() => (tableHandlers[table] || (() => ({ data: null, error: null })))(op))
          .then(resolve, reject);
      }
      return (...args) => { op.ops.push([key, args]); return q; };
    },
  });
  return q;
}
const did = (op, name) => op.ops.filter(([k]) => k === name).map(([, a]) => a);
const supabase = {
  rpc: async (name, args) => {
    rpcCalls.push({ name, args });
    return (rpcHandlers[name] || (() => ({ data: null, error: null })))(args);
  },
  from,
};
stub('config/supabase.js', { supabase });
stub('controllers/discoveryController.js', { SELECT: '*' });

const USER = '00000000-0000-4000-8000-00000000000a';
const SESSION = '00000000-0000-4000-8000-000000000051';
const ADMIN = '00000000-0000-4000-8000-0000000000ad';
let currentUser = null;
stub('middleware/auth.js', {
  requireAuth: (req, res, next) => { req.user = { ...currentUser }; next(); },
  optionalAuth: (req, res, next) => next(),
});

const cookieCleared = [];
const invalidated = [];
stub('services/sessionService.js', {
  clearCookie: (res) => { cookieCleared.push(true); res.set('X-Cookie-Cleared', '1'); },
  revokeAllForUser: async () => 0,
});
stub('services/rbacService.js', { invalidate: (id) => invalidated.push(id) });
stub('services/auditService.js', { writeAudit: async () => true });
const sentEmails = [];
stub('services/accountDeletionEmails.js', {
  sendAccountDeletionCode: async (msg) => { sentEmails.push(msg); return { sent: true }; },
});

const deletion = require('../utils/accountDeletion');
const verify = require('../services/accountDeletionVerify');
const { hashPassword } = require('../utils/crypto');
const meRoutes = require('../routes/meRoutes');
const adminUserRoutes = require('../routes/admin/userRoutes');

const app = express();
app.use(express.json());
app.use('/me', meRoutes);
app.use('/admin', (req, res, next) => { req.user = { ...currentUser }; next(); }, adminUserRoutes);
app.use((err, req, res, _next) => res.status(500).json({ success: false, error: 'INTERNAL_ERROR', message: err.message }));
const server = app.listen(0);
after(() => server.close());

async function call(method, url, body, prefix = '/me') {
  const res = await fetch(`http://127.0.0.1:${server.address().port}${prefix}${url}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json(), headers: res.headers };
}

const CHECK_OK = { exists: true, blocker: null, upcomingTickets: 0, upcomingEvents: 0, paidOrders: 3 };
const ATTENDEE = { id: USER, email: 'mona@example.com', role: 'attendee', jti: SESSION, access: { fullName: 'Mona', level: 0 } };
const goodToken = () => verify.issueToken({ userId: USER, sessionId: SESSION });

beforeEach(() => {
  rpcCalls.length = 0;
  fromCalls.length = 0;
  rpcHandlers = {};
  tableHandlers = {};
  cookieCleared.length = 0;
  invalidated.length = 0;
  sentEmails.length = 0;
  currentUser = ATTENDEE;
});

// ─── The pure part ─────────────────────────────────────────────────────────

test('the typed confirmation: DELETE in any case, nothing else', () => {
  assert.equal(deletion.confirmed('DELETE'), true);
  assert.equal(deletion.confirmed(' delete '), true);
  assert.equal(deletion.confirmed('DELET'), false);
  assert.equal(deletion.confirmed(true), false);
  assert.equal(deletion.confirmed(undefined), false);
});

test('the database refusals become answers; anything else is a fault', () => {
  assert.equal(deletion.refusalFor({ message: 'HAS_UPCOMING_TICKETS' }).status, 409);
  assert.equal(deletion.refusalFor({ message: 'ORGANIZER_ACCOUNT' }).error, 'ORGANIZER_ACCOUNT');
  assert.match(deletion.refusalFor({ message: 'ORGANIZER_ACCOUNT' }).message, /support/i);
  assert.equal(deletion.refusalFor({ message: 'STAFF_ACCOUNT' }).error, 'STAFF_ACCOUNT');
  assert.equal(deletion.refusalFor({ message: 'PARTNER_OWNER' }).error, 'PARTNER_OWNER');
  assert.equal(deletion.refusalFor({ message: 'ACCOUNT_GONE' }).status, 404);
  assert.equal(deletion.refusalFor({ message: 'relation "profiles" does not exist' }), null);
  assert.equal(deletion.refusalFor({ message: 'NOT_HAS_UPCOMING_TICKETS_X' }), null, 'a code inside a longer word is not that code');
  assert.equal(deletion.refusalFor(null), null);
});

test('the check is shaped for the confirm screen, with what goes and what stays', () => {
  const c = deletion.shapeCheck({ ...CHECK_OK, upcomingTickets: 2, upcomingEvents: 1 });
  assert.equal(c.canDelete, true);
  assert.equal(c.upcomingTickets, 2);
  assert.equal(c.confirmWord, 'DELETE');
  assert.ok(c.deletes.some((l) => /password/i.test(l)));
  assert.ok(c.keeps.some((l) => /orders/i.test(l)));

  const blocked = deletion.shapeCheck({ ...CHECK_OK, blocker: 'ORGANIZER_ACCOUNT' });
  assert.equal(blocked.canDelete, false);
  assert.match(blocked.blockerMessage, /organizer/i);

  assert.equal(deletion.shapeCheck({ ...CHECK_OK, blocker: 'SOMETHING_NEW' }).canDelete, true, 'an unknown blocker name is not trusted');
  assert.equal(deletion.shapeCheck({ exists: false }).canDelete, false);
  assert.equal(deletion.shapeCheck(null).blocker, 'ACCOUNT_GONE');
  assert.equal(deletion.shapeCheck({ ...CHECK_OK, upcomingTickets: -4 }).upcomingTickets, 0);
});

test('the kept list says the checkout phone stays, and the deleted list is about the account', () => {
  assert.ok(deletion.KEEPS.some((l) => /name, email and phone used at checkout/.test(l)));
  assert.ok(deletion.DELETES.some((l) => /account.s name, phone number and password/.test(l)));
});

test('a deleted account is recognised by its erased address, nothing looser', () => {
  assert.equal(deletion.isErasedEmail(`erased-${USER}@erased.invalid`), true);
  assert.equal(deletion.isErasedEmail('erased-me@erased.invalid'), false);
  assert.equal(deletion.isErasedEmail('mona@example.com'), false);
  assert.equal(deletion.isErasedEmail(null), false);
  assert.equal(deletion.maskEmail('mona@example.com'), 'mo••@example.com');
});

// ─── Proving it is you ─────────────────────────────────────────────────────

test('the verification token is bound to the account AND the session, and expires', () => {
  const t = goodToken();
  assert.equal(verify.tokenValid(t, { userId: USER, sessionId: SESSION }), true);
  assert.equal(verify.tokenValid(t, { userId: USER, sessionId: 'another-session' }), false, 'carried to another session');
  assert.equal(verify.tokenValid(t, { userId: ADMIN, sessionId: SESSION }), false, 'another account');
  assert.equal(verify.tokenValid(t, { userId: USER, sessionId: null }), false);
  // A session JWT (no typ) signed with the same secret is not a verification.
  const sessionJwt = jwt.sign({ sub: USER, jti: SESSION }, process.env.JWT_SECRET, { algorithm: 'HS256' });
  assert.equal(verify.tokenValid(sessionJwt, { userId: USER, sessionId: SESSION }), false);
  const expired = jwt.sign({ typ: verify.TOKEN_TYPE, uid: USER, sid: SESSION, exp: Math.floor(Date.now() / 1000) - 5 }, process.env.JWT_SECRET);
  assert.equal(verify.tokenValid(expired, { userId: USER, sessionId: SESSION }), false);
  const forged = jwt.sign({ typ: verify.TOKEN_TYPE, uid: USER, sid: SESSION }, 'not-our-secret');
  assert.equal(verify.tokenValid(forged, { userId: USER, sessionId: SESSION }), false);
});

test('GET /me/account-deletion: the session user only, and which proof to ask for', async () => {
  rpcHandlers.account_deletion_check = () => ({ data: { ...CHECK_OK, upcomingTickets: 1 }, error: null });
  tableHandlers.profiles = () => ({ data: { password_hash: null }, error: null });
  const { status, json } = await call('GET', '/account-deletion');
  assert.equal(status, 200);
  assert.equal(json.data.upcomingTickets, 1);
  assert.deepEqual(json.data.verification, { hasPassword: false, codeTo: 'mo••@example.com', tokenMinutes: 10 });
  assert.deepEqual(rpcCalls, [{ name: 'account_deletion_check', args: { p_user: USER } }]);
  assert.equal(JSON.stringify(json).includes('password_hash'), false);
});

test('the right password gives a token for this session; a wrong one does not, and is not a 401', async () => {
  const hash = await hashPassword('correct horse battery staple');
  tableHandlers.profiles = () => ({ data: { password_hash: hash }, error: null });

  const wrong = await call('POST', '/account-deletion/verify', { password: 'nope nope nope' });
  assert.equal(wrong.status, 400, 'a 401 would sign the app out');
  assert.equal(wrong.json.error, 'WRONG_PASSWORD');

  const right = await call('POST', '/account-deletion/verify', { password: 'correct horse battery staple' });
  assert.equal(right.status, 200);
  assert.equal(verify.tokenValid(right.json.data.verificationToken, { userId: USER, sessionId: SESSION }), true);
});

test('a Google-only account has no password to check, and is told to use a code', async () => {
  tableHandlers.profiles = () => ({ data: { password_hash: null }, error: null });
  const { status, json } = await call('POST', '/account-deletion/verify', { password: 'anything at all' });
  assert.equal(status, 400);
  assert.equal(json.error, 'NO_PASSWORD');
  assert.match(json.message, /code/);
});

test('exactly one proof: not both, not neither', async () => {
  for (const body of [{}, { password: 'x', code: '123456' }, { password: '' }]) {
    const { status } = await call('POST', '/account-deletion/verify', body);
    assert.equal(status, 400, JSON.stringify(body));
  }
});

test('the emailed code: only its hash is stored and checked; the email carries it', async () => {
  tableHandlers.account_deletion_codes = () => ({ data: null, error: null });
  const sent = await call('POST', '/account-deletion/code');
  assert.equal(sent.status, 200);
  assert.deepEqual(sent.json.data, { sent: true, to: 'mo••@example.com' });
  assert.equal(sentEmails.length, 1);
  const { code, to } = sentEmails[0];
  assert.equal(to, 'mona@example.com');
  assert.match(code, /^\d{6}$/);
  const insert = fromCalls.flatMap((c) => did(c, 'insert')).map(([row]) => row)[0];
  assert.equal(insert.user_id, USER);
  assert.equal(insert.code_hash, verify.hashCode(USER, code));
  assert.equal(JSON.stringify(insert).includes(code), false, 'the code itself is never stored');

  rpcHandlers.verify_account_deletion_code = ({ p_code_hash }) => ({
    data: p_code_hash === verify.hashCode(USER, code) ? { ok: true } : { ok: false, error: 'INVALID_CODE', remaining: 4 },
    error: null,
  });
  const wrong = await call('POST', '/account-deletion/verify', { code: '000000' === code ? '111111' : '000000' });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.json.meta.remaining, 4);
  const right = await call('POST', '/account-deletion/verify', { code: `${code.slice(0, 3)} ${code.slice(3)}` });
  assert.equal(right.status, 200);
  assert.ok(right.json.data.verificationToken);
});

test('a deletion code is not a sign-up code: different keys for the same digits', () => {
  const { hashCode: signupHash } = require('../services/emailCodes');
  assert.notEqual(verify.hashCode(USER, '123456'), signupHash({ userId: USER, code: '123456' }));
});

test('asking again within a minute is refused, and nothing new is sent', async () => {
  tableHandlers.account_deletion_codes = (op) => (did(op, 'select').length
    ? { data: { created_at: new Date().toISOString() }, error: null }
    : { data: null, error: null });
  const { status, json } = await call('POST', '/account-deletion/code');
  assert.equal(status, 429);
  assert.equal(json.error, 'CODE_COOLDOWN');
  assert.equal(sentEmails.length, 0);
});

// ─── DELETE /me ────────────────────────────────────────────────────────────

test('DELETE /me without the typed word changes nothing', async () => {
  for (const body of [undefined, {}, { confirm: 'yes', verificationToken: goodToken() }, { confirm: true, verificationToken: goodToken() }]) {
    const { status, json } = await call('DELETE', '', body);
    assert.equal(status, 400, JSON.stringify(body));
    assert.equal(json.error, 'VALIDATION_ERROR');
  }
  assert.equal(rpcCalls.length, 0);
});

test('A SIGNED-IN SESSION ALONE CANNOT DELETE: no proof, a stale one, or one from elsewhere is refused', async () => {
  const noToken = await call('DELETE', '', { confirm: 'DELETE' });
  assert.equal(noToken.status, 400);

  const otherSession = verify.issueToken({ userId: USER, sessionId: 'some-other-session' });
  const sessionJwt = jwt.sign({ sub: USER, jti: SESSION }, process.env.JWT_SECRET, { algorithm: 'HS256' });
  for (const t of [otherSession, sessionJwt, 'x'.repeat(40)]) {
    const { status, json } = await call('DELETE', '', { confirm: 'DELETE', verificationToken: t });
    assert.equal(status, 403);
    assert.equal(json.error, 'VERIFICATION_REQUIRED');
  }
  assert.equal(rpcCalls.length, 0, 'the database was never asked');
  assert.equal(cookieCleared.length, 0);
});

test('keepTickets must be a real boolean, never the string "true"', async () => {
  const { status } = await call('DELETE', '', { confirm: 'DELETE', keepTickets: 'true', verificationToken: goodToken() });
  assert.equal(status, 400);
  assert.equal(rpcCalls.length, 0);
});

test('a verified deletion: the session user, signed out here too, with what was kept', async () => {
  rpcHandlers.delete_user_account = () => ({ data: { deleted: true, ordersKept: 3, upcomingTickets: 0, sessionsEnded: 2 }, error: null });
  const { status, json, headers } = await call('DELETE', '', { confirm: 'DELETE', verificationToken: goodToken() });
  assert.equal(status, 200);
  assert.deepEqual(json.data, { deleted: true, signedOut: true, ordersKept: 3, upcomingTickets: 0 });
  assert.deepEqual(rpcCalls, [{ name: 'delete_user_account', args: { p_user: USER, p_allow_upcoming: false } }]);
  assert.equal(headers.get('x-cookie-cleared'), '1');
  assert.deepEqual(invalidated, [USER]);
});

test('upcoming tickets: refused with the numbers, then allowed once the person says so', async () => {
  rpcHandlers.delete_user_account = ({ p_allow_upcoming }) => (p_allow_upcoming
    ? { data: { deleted: true, ordersKept: 1, upcomingTickets: 2 }, error: null }
    : { data: null, error: { message: 'HAS_UPCOMING_TICKETS', code: 'P0001' } });
  rpcHandlers.account_deletion_check = () => ({ data: { ...CHECK_OK, upcomingTickets: 2, upcomingEvents: 1 }, error: null });

  const first = await call('DELETE', '', { confirm: 'DELETE', verificationToken: goodToken() });
  assert.equal(first.status, 409);
  assert.equal(first.json.error, 'HAS_UPCOMING_TICKETS');
  assert.equal(first.json.meta.check.upcomingTickets, 2);
  assert.equal(cookieCleared.length, 0, 'not signed out by a refusal');

  const second = await call('DELETE', '', { confirm: 'DELETE', keepTickets: true, verificationToken: goodToken() });
  assert.equal(second.status, 200);
  assert.equal(second.json.data.upcomingTickets, 2);
  assert.equal(rpcCalls.at(-1).args.p_allow_upcoming, true);
});

test('an organizer is refused with a reason, and stays signed in', async () => {
  rpcHandlers.delete_user_account = () => ({ data: null, error: { message: 'ORGANIZER_ACCOUNT' } });
  const { status, json } = await call('DELETE', '', { confirm: 'DELETE', keepTickets: true, verificationToken: goodToken() });
  assert.equal(status, 409);
  assert.equal(json.error, 'ORGANIZER_ACCOUNT');
  assert.equal(cookieCleared.length, 0);
});

test('a database fault is a 500, not a pretend success', async () => {
  rpcHandlers.delete_user_account = () => ({ data: null, error: { message: 'could not connect' } });
  const { status, json } = await call('DELETE', '', { confirm: 'DELETE', verificationToken: goodToken() });
  assert.equal(status, 500);
  assert.equal(json.success, false);
  assert.equal(cookieCleared.length, 0);
});

// ─── Support, for a suspended account ──────────────────────────────────────

const ADMIN_USER = { id: ADMIN, email: 'admin@eventsli.com', role: 'admin', jti: 'admin-session', access: { level: 2, isAdmin: true } };
const TARGET = '00000000-0000-4000-8000-0000000000bb';

test('support deletes a suspended account: reason and DELETE required, the admin is the actor', async () => {
  currentUser = ADMIN_USER;
  tableHandlers.profiles = () => ({ data: { id: TARGET, email: 'sami@example.com', role: 'attendee' }, error: null });
  rpcHandlers.delete_user_account = () => ({ data: { deleted: true, ordersKept: 2, upcomingTickets: 1 }, error: null });

  const noReason = await call('POST', `/users/${TARGET}/delete-account`, { confirm: 'DELETE' }, '/admin');
  assert.equal(noReason.status, 400);
  const noWord = await call('POST', `/users/${TARGET}/delete-account`, { reason: 'Emailed from the account address on 4 Dec' }, '/admin');
  assert.equal(noWord.status, 400);
  assert.equal(rpcCalls.length, 0);

  const ok = await call('POST', `/users/${TARGET}/delete-account`, { reason: 'Emailed from the account address on 4 Dec', confirm: 'DELETE' }, '/admin');
  assert.equal(ok.status, 200);
  assert.equal(ok.json.data.isDeleted, true);
  assert.deepEqual(rpcCalls, [{
    name: 'delete_user_account',
    args: { p_user: TARGET, p_allow_upcoming: true, p_actor: ADMIN, p_reason: 'Emailed from the account address on 4 Dec' },
  }]);
});

test('support cannot delete an admin from here, or an already-deleted account', async () => {
  currentUser = ADMIN_USER;
  tableHandlers.profiles = () => ({ data: { id: TARGET, email: 'boss@eventsli.com', role: 'super_admin' }, error: null });
  const superior = await call('POST', `/users/${TARGET}/delete-account`, { reason: 'Asked by email, confirmed', confirm: 'DELETE' }, '/admin');
  assert.equal(superior.status, 403);

  tableHandlers.profiles = () => ({ data: { id: TARGET, email: `erased-${TARGET}@erased.invalid`, role: 'attendee' }, error: null });
  const gone = await call('POST', `/users/${TARGET}/delete-account`, { reason: 'Asked by email, confirmed', confirm: 'DELETE' }, '/admin');
  assert.equal(gone.status, 409);
  assert.equal(gone.json.error, 'ACCOUNT_DELETED');
  assert.equal(rpcCalls.length, 0);
});

test('a deleted account cannot be unblocked, blocked or given a role', async () => {
  currentUser = ADMIN_USER;
  tableHandlers.profiles = () => ({ data: { id: TARGET, email: `erased-${TARGET}@erased.invalid`, role: 'attendee', is_blocked: true }, error: null });
  for (const [method, url, body] of [
    ['POST', `/users/${TARGET}/unblock`, {}],
    ['POST', `/users/${TARGET}/block`, { reason: 'testing a deleted one' }],
    ['PATCH', `/users/${TARGET}/role`, { role: 'organizer' }],
  ]) {
    const { status, json } = await call(method, url, body, '/admin');
    assert.equal(status, 409, url);
    assert.equal(json.error, 'ACCOUNT_DELETED', url);
  }
  assert.equal(fromCalls.some((c) => did(c, 'update').length), false, 'nothing written');
});

test('the admin list shows a deleted account as Deleted, not Blocked, and filters it on its own', async () => {
  currentUser = ADMIN_USER;
  tableHandlers.profiles = () => ({
    data: [
      { id: TARGET, email: `erased-${TARGET}@erased.invalid`, full_name: null, role: 'attendee', is_blocked: true },
      { id: USER, email: 'mona@example.com', full_name: 'Mona', role: 'attendee', is_blocked: true },
    ],
    error: null, count: 2,
  });
  const { status, json } = await call('GET', '/users', undefined, '/admin');
  assert.equal(status, 200);
  assert.deepEqual(json.data.map((u) => [u.isDeleted, u.isBlocked]), [[true, false], [false, true]]);

  fromCalls.length = 0;
  await call('GET', '/users?blocked=deleted', undefined, '/admin');
  assert.deepEqual(did(fromCalls[0], 'like'), [['email', 'erased-%@erased.invalid']]);
  fromCalls.length = 0;
  await call('GET', '/users?blocked=true', undefined, '/admin');
  assert.deepEqual(did(fromCalls[0], 'not'), [['email', 'like', 'erased-%@erased.invalid']], 'Blocked = suspended, not deleted');
});

// ─── The migration keeps the promises on the confirm screen ────────────────

const migrations = path.join(root, '..', 'supabase', 'migrations');
const file = fs.readdirSync(migrations).find((f) => /_account_deletion\.sql$/.test(f));
const sql = fs.readFileSync(path.join(migrations, file), 'utf8');
const fnBody = sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION delete_user_account'));

test('the migration comes after the ticket-resend one', () => {
  assert.ok(file > '20270101090000', file);
});

test('money and consent records are never deleted', () => {
  for (const t of ['orders', 'tickets', 'order_items', 'payment_audit', 'ledger_entries', 'invoices', 'invoice_payments',
    'terms_acceptances', 'purchase_signatures', 'sms_consent_log', 'sms_consents', 'profiles', 'sessions', 'scans', 'event_staff',
    'admin_audit', 'offline_payments', 'credit_notes', 'reservations']) {
    assert.doesNotMatch(fnBody, new RegExp(`DELETE FROM ${t}\\b`, 'i'), t);
  }
  assert.doesNotMatch(fnBody, /UPDATE (orders|order_items)[\s\S]{0,200}?_cents/i, 'no amount is written');
});

test('orders are detached with a buyer still named, and the profile is emptied', () => {
  assert.match(fnBody, /UPDATE orders[\s\S]*?guest_email = COALESCE\(guest_email, v_profile\.email\)[\s\S]*?user_id\s*= NULL/);
  for (const col of ['full_name = NULL', 'phone = NULL', 'password_hash = NULL', 'deleted_at = now()', 'is_blocked = true']) {
    assert.ok(fnBody.includes(col), col);
  }
  assert.match(fnBody, /email = 'erased-' \|\| id::text \|\| '@erased\.invalid'/);
});

test('signed out everywhere, push devices and codes gone, SMS consent withdrawn', () => {
  assert.match(fnBody, /UPDATE sessions[\s\S]*?revoked_at/);
  assert.match(fnBody, /DELETE FROM push_devices WHERE user_id = p_user/);
  assert.match(fnBody, /DELETE FROM account_deletion_codes WHERE user_id = p_user/);
  assert.match(fnBody, /UPDATE sms_consents[\s\S]*?status = 'opted_out'/);
  // Consents on the account's own +E.164 number count, even without the account.
  assert.match(fnBody, /phone_e164 = '\+' \|\| regexp_replace\(v_profile\.phone, '\[\^0-9\]', '', 'g'\)/);
});

test('the audit row names who did it: the owner, or support with a reason', () => {
  assert.match(fnBody, /INSERT INTO admin_audit[\s\S]*?COALESCE\(p_actor, p_user\)/);
  assert.match(fnBody, /'by', CASE WHEN p_actor IS NULL OR p_actor = p_user THEN 'owner' ELSE 'support' END/);
});

test('refuses organizers, admins and partner owners, and upcoming tickets unless allowed', () => {
  for (const code of ['STAFF_ACCOUNT', 'ORGANIZER_ACCOUNT', 'PARTNER_OWNER', 'HAS_UPCOMING_TICKETS', 'ACCOUNT_GONE']) {
    assert.ok(sql.includes(code), code);
  }
  assert.match(fnBody, /FOR UPDATE/);
});

test('only the API can call the functions or read the codes', () => {
  assert.match(sql, /REVOKE ALL ON FUNCTION delete_user_account\(UUID, BOOLEAN, UUID, TEXT\) FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /REVOKE ALL ON FUNCTION account_deletion_check\(UUID\) FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /REVOKE ALL ON FUNCTION verify_account_deletion_code\(UUID, TEXT, INT\) FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /ALTER TABLE account_deletion_codes ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /REVOKE ALL ON account_deletion_codes FROM PUBLIC, anon, authenticated/);
});

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { randomUUID } = require('node:crypto');

require('../helpers/testEnv');
const { supabase } = require('../../config/supabase');
const app = require('../../app');
const logs = require('../../services/logService');

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * ADMIN › LOGS (owner, 2026-11-29: "download / delete / archive all logs in
 * all platform professionally"), against the real database.
 *
 * Old entries are planted with a unique action / reason so the assertions
 * only ever count this suite's rows, and the cut-offs (300+ days) are far
 * older than anything else in a development database.
 * ─────────────────────────────────────────────────────────────────────────────
 */
let server; let baseUrl;
const stamp = Date.now();
const TAG = `test.logs.${stamp}`;
const PASSWORD = 'a-perfectly-long-passphrase';
const ids = { profiles: [], archives: [] };
const daysAgo = (n) => new Date(Date.now() - n * 86_400_000).toISOString();

function client() {
  let cookie = null;
  return async function call(method, path, body, { raw = false } = {}) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    if (raw) return { status: res.status, headers: res.headers, buffer: Buffer.from(await res.arrayBuffer()) };
    return { status: res.status, body: await res.json().catch(() => null) };
  };
}

async function signUp(call, label, role) {
  const email = `logs-${label}-${stamp}@eventsli-test.invalid`;
  const reg = await call('POST', '/auth/register', { email, password: PASSWORD, fullName: `Logs ${label}` });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  ids.profiles.push(reg.body.data.id);
  await supabase.from('profiles').update({ role, email_verified_at: new Date().toISOString() }).eq('id', reg.body.data.id);
  await call('POST', '/auth/login', { email, password: PASSWORD });
  return reg.body.data.id;
}

/** Plants `n` admin-audit entries `age` days old. */
async function plantAudit(n, age, action = TAG) {
  const rows = Array.from({ length: n }, (_, i) => ({
    action, target_type: 'test', payload: { i, note: i === 0 ? '=HYPERLINK("http://x")' : 'ok' }, created_at: daysAgo(age + i / 1000),
  }));
  const { error } = await supabase.from('admin_audit').insert(rows);
  assert.ifError(error);
}

const countAudit = async (action = TAG) => (await supabase.from('admin_audit')
  .select('id', { count: 'exact', head: true }).eq('action', action)).count;

before(async () => {
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
  ids.admin = client();
  ids.adminId = await signUp(ids.admin, 'admin', 'admin');
  ids.boss = client();
  ids.bossId = await signUp(ids.boss, 'super', 'super_admin');
});

after(async () => {
  await supabase.from('admin_audit').delete().like('action', `${TAG}%`);
  await supabase.from('log_retention_rules').delete().eq('log_key', 'admin_audit');
  const { data: mine } = await supabase.from('log_archives').select('id').in('created_by', ids.profiles);
  const all = [...ids.archives, ...(mine || []).map((a) => a.id)];
  if (all.length) await supabase.from('log_archives').delete().in('id', all);
  await supabase.from('admin_audit').delete().in('actor_id', ids.profiles);
  for (const id of ids.profiles) {
    await supabase.from('sessions').delete().eq('user_id', id);
    await supabase.from('terms_acceptances').delete().eq('user_id', id);
    await supabase.from('profiles').delete().eq('id', id);
  }
  await new Promise((r) => server.close(r));
});

test('the overview names every log, with its rule, size and protection', async () => {
  const r = await ids.admin('GET', '/admin/logs');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const keys = r.body.data.map((l) => l.key);
  assert.deepEqual(keys.sort(), [...logs.KEYS].sort());
  const pay = r.body.data.find((l) => l.key === 'payment_audit');
  assert.equal(pay.protected, true);
  assert.equal(pay.minDays, 2555);
  assert.ok(pay.keepNote);
  const audit = r.body.data.find((l) => l.key === 'admin_audit');
  assert.equal(audit.protected, false);
  assert.ok(audit.entries > 0);
});

test('an admin can download; only a super admin can archive or delete', async () => {
  await plantAudit(3, 500);
  const csv = await ids.admin('GET', `/admin/logs/admin_audit/download?format=csv&to=${encodeURIComponent(daysAgo(400))}`, null, { raw: true });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.match(csv.headers.get('content-disposition'), /attachment; filename="eventsli-admin-audit-start-to-/);
  const text = csv.buffer.toString('utf8');
  assert.ok(text.includes(TAG));
  assert.ok(text.includes(`"{""i"":0,""note"":""=HYPERLINK(\\""http://x\\"")""}"`) || text.includes('HYPERLINK'), 'payload exported');

  const json = await ids.admin('GET', `/admin/logs/admin_audit/download?format=json&to=${encodeURIComponent(daysAgo(400))}`, null, { raw: true });
  const parsed = JSON.parse(json.buffer.toString('utf8'));
  assert.equal(parsed.filter((e) => e.action === TAG).length, 3);

  const { count: logged } = await supabase.from('admin_audit').select('id', { count: 'exact', head: true })
    .eq('actor_id', ids.adminId).eq('action', 'logs.downloaded');
  assert.equal(logged, 2, 'each download is on the audit log');

  const refused = await ids.admin('POST', '/admin/logs/admin_audit/archive', { days: 400, reason: 'Routine yearly archive', confirm: 'ARCHIVE' });
  assert.equal(refused.status, 403);
  const refusedDelete = await ids.admin('POST', '/admin/logs/admin_audit/delete', { days: 400, reason: 'Routine yearly clean-up', confirm: 'DELETE' });
  assert.equal(refusedDelete.status, 403);
});

test('archive: one checksummed file, the entries gone, the file readable as JSONL, CSV and JSON', async () => {
  // A logs.* entry is never archived, however old.
  await plantAudit(1, 500, `logs.${TAG}`);
  const before = await countAudit();
  assert.ok(before >= 3);

  const preview = await ids.boss('GET', '/admin/logs/admin_audit/preview?days=400');
  assert.equal(preview.status, 200);
  assert.ok(preview.body.data.entries >= before);

  const wrong = await ids.boss('POST', '/admin/logs/admin_audit/archive', { days: 400, reason: 'Routine yearly archive', confirm: 'archive' });
  assert.equal(wrong.status, 400, 'the typed word must match');

  const r = await ids.boss('POST', '/admin/logs/admin_audit/archive', { days: 400, reason: 'Routine yearly archive', confirm: 'ARCHIVE' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(r.body.data.archived >= before);
  assert.equal(r.body.data.files, 1);
  ids.archives.push(...r.body.data.archives);
  assert.equal(await countAudit(), 0, 'archived entries left the table');
  assert.equal(await countAudit(`logs.${TAG}`), 1, 'the record of clearing stays');

  const list = await ids.admin('GET', '/admin/log-archives?log=admin_audit');
  const file = list.body.data.find((a) => a.id === r.body.data.archives[0]);
  assert.ok(file);
  assert.equal(file.createdBy.email, `logs-super-${stamp}@eventsli-test.invalid`);
  assert.equal(file.reason, 'Routine yearly archive');

  const gz = await ids.admin('GET', `/admin/log-archives/${file.id}/download`, null, { raw: true });
  assert.equal(gz.status, 200);
  assert.equal(crypto.createHash('sha256').update(gz.buffer).digest('hex'), file.sha256);
  assert.equal(gz.headers.get('x-checksum-sha256'), file.sha256);
  const lines = zlib.gunzipSync(gz.buffer).toString('utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.filter((e) => e.action === TAG).length, before);

  const csv = await ids.admin('GET', `/admin/log-archives/${file.id}/download?format=csv`, null, { raw: true });
  assert.ok(csv.buffer.toString('utf8').includes(TAG));
  const json = await ids.admin('GET', `/admin/log-archives/${file.id}/download?format=json`, null, { raw: true });
  assert.ok(Array.isArray(JSON.parse(json.buffer.toString('utf8'))));

  const { data: audit } = await supabase.from('admin_audit').select('payload')
    .eq('actor_id', ids.bossId).eq('action', 'logs.archived').single();
  assert.equal(audit.payload.reason, 'Routine yearly archive');
});

test('the database archives nothing unless the file holds exactly what is removed', async () => {
  await plantAudit(2, 600);
  const body = zlib.gzipSync(Buffer.from('{}\n'));
  const sha = crypto.createHash('sha256').update(body).digest('hex');
  const base = {
    p_log: 'admin_audit', p_before: daysAgo(550), p_upto: null, p_content_b64: body.toString('base64'),
    p_first: daysAgo(600), p_last: daysAgo(600), p_reason: 'Atomicity check run', p_actor: ids.bossId, p_automatic: false,
  };
  const changed = await supabase.rpc('log_archive', { ...base, p_expected: 999999, p_sha256: sha });
  assert.match(changed.error.message, /LOG_CHANGED/);
  const tampered = await supabase.rpc('log_archive', { ...base, p_expected: 2, p_sha256: '0'.repeat(64) });
  assert.match(tampered.error.message, /CHECKSUM_MISMATCH/);
  assert.equal(await countAudit(), 2, 'both refusals rolled back');
});

test('delete: gone for good, recorded; too-recent cut-offs refused', async () => {
  const tooRecent = await ids.boss('POST', '/admin/logs/scans/delete', { days: 5, reason: 'Clearing door scans', confirm: 'DELETE' });
  assert.equal(tooRecent.status, 400);
  assert.equal(tooRecent.body.error, 'TOO_RECENT');

  const r = await ids.boss('POST', '/admin/logs/admin_audit/delete', { days: 550, reason: 'Clearing test entries', confirm: 'DELETE' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(r.body.data.deleted >= 2);
  assert.equal(await countAudit(), 0);
  const { count } = await supabase.from('admin_audit').select('id', { count: 'exact', head: true })
    .eq('actor_id', ids.bossId).eq('action', 'logs.deleted');
  assert.equal(count, 1);
});

test('protected logs: never deleted; archived only past 7 years, through the append-only guard', async () => {
  const del = await ids.boss('POST', '/admin/logs/payment_audit/delete', { days: 3000, reason: 'Clearing old payments', confirm: 'DELETE' });
  assert.equal(del.status, 403);
  assert.equal(del.body.error, 'PROTECTED');
  const early = await ids.boss('POST', '/admin/logs/payment_audit/archive', { days: 365, reason: 'Archiving payments early', confirm: 'ARCHIVE' });
  assert.equal(early.status, 400);
  assert.equal(early.body.error, 'TOO_RECENT');

  // Direct deletes are still refused by the trigger.
  const { error: planted } = await supabase.from('payment_audit').insert({
    action: TAG, event_id: randomUUID(), organizer_id: randomUUID(), actor_role: 'system', created_at: daysAgo(2700),
  });
  assert.ifError(planted);
  const direct = await supabase.from('payment_audit').delete().eq('action', TAG);
  assert.ok(direct.error, 'payment_audit stays append-only outside an archive');

  const r = await ids.boss('POST', '/admin/logs/payment_audit/archive', { days: 2555, reason: 'Past the 7-year retention', confirm: 'ARCHIVE' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(r.body.data.archived >= 1);
  ids.archives.push(...r.body.data.archives);
  const { count } = await supabase.from('payment_audit').select('id', { count: 'exact', head: true }).eq('action', TAG);
  assert.equal(count, 0);
});

test('automatic archiving: a rule, run by the daily job, recorded as automatic', async () => {
  const low = await ids.boss('PUT', '/admin/logs/scans/rule', { days: 7 });
  assert.equal(low.status, 400, 'below the log minimum');
  const set = await ids.boss('PUT', '/admin/logs/admin_audit/rule', { days: 450 });
  assert.equal(set.status, 200, JSON.stringify(set.body));

  await plantAudit(2, 700);
  const results = await logs.runRules();
  const mine = results.find((x) => x.log === 'admin_audit');
  assert.ok(mine.archived >= 2, JSON.stringify(results));
  ids.archives.push(...mine.archives);
  assert.equal(await countAudit(), 0);
  const { data: file } = await supabase.from('log_archives').select('automatic, reason').eq('id', mine.archives[0]).single();
  assert.equal(file.automatic, true);

  const off = await ids.boss('PUT', '/admin/logs/admin_audit/rule', { days: null });
  assert.equal(off.status, 200);
  const { count } = await supabase.from('log_retention_rules').select('log_key', { count: 'exact', head: true }).eq('log_key', 'admin_audit');
  assert.equal(count, 0);
});

test('a large archive is split into files, entries sharing a time never split across two', async () => {
  // 25 entries; the 9th–12th share one timestamp, straddling a 10-entry chunk.
  const t0 = Date.now() - 800 * 86_400_000;
  const rows = Array.from({ length: 25 }, (_, i) => ({
    action: TAG, target_type: 'test', payload: { i },
    created_at: new Date(t0 + (i >= 8 && i <= 11 ? 8 : i) * 1000).toISOString(),
  }));
  assert.ifError((await supabase.from('admin_audit').insert(rows)).error);

  const result = await logs.archive('admin_audit', { days: 790, reason: 'Chunking check run', actorId: ids.bossId, chunkSize: 10 });
  ids.archives.push(...result.archives);
  assert.equal(result.archived, 25);
  assert.equal(result.files, 3);
  assert.equal(await countAudit(), 0);

  const seen = [];
  for (const id of result.archives) {
    // eslint-disable-next-line no-await-in-loop
    const file = await logs.archiveFile(id);
    const entries = zlib.gunzipSync(file.buffer).toString('utf8').trim().split('\n').map((l) => JSON.parse(l));
    seen.push(entries.map((e) => e.payload.i));
  }
  assert.deepEqual(seen.flat().sort((a, b) => a - b), Array.from({ length: 25 }, (_, i) => i), 'every entry, once');
  assert.ok(seen.some((f) => [8, 9, 10, 11].every((i) => f.includes(i))), 'the tied entries are in one file');
});

test('everything as one ZIP, with a README', async () => {
  const r = await ids.admin('GET', `/admin/logs/download-all?format=csv&from=${encodeURIComponent(daysAgo(1))}`, null, { raw: true });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/zip');
  assert.equal(r.buffer.subarray(0, 2).toString('latin1'), 'PK');
  assert.ok(r.buffer.includes(Buffer.from('README.txt')));
  assert.ok(r.buffer.includes(Buffer.from('payment-audit.csv')));
});

test('an archive file is deleted only by a super admin, with a reason, and recorded', async () => {
  const id = ids.archives[0];
  const admin = await ids.admin('DELETE', `/admin/log-archives/${id}`, { reason: 'No longer needed now', confirm: 'DELETE' });
  assert.equal(admin.status, 403);
  const r = await ids.boss('DELETE', `/admin/log-archives/${id}`, { reason: 'No longer needed now', confirm: 'DELETE' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const { count } = await supabase.from('log_archives').select('id', { count: 'exact', head: true }).eq('id', id);
  assert.equal(count, 0);
  const { count: logged } = await supabase.from('admin_audit').select('id', { count: 'exact', head: true })
    .eq('actor_id', ids.bossId).eq('action', 'logs.archive_deleted');
  assert.equal(logged, 1);
});

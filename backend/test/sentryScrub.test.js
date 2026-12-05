/**
 * utils/sentryScrub.js, rule by rule. The real-SDK proof is
 * test/sentryEndToEnd.test.js; these pin each rule so a change shows exactly
 * which one moved.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const s = require('../utils/sentryScrub');

const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJl';
const ID = '3f2b8c1e-9a4d-4e2f-b6a1-0c9d8e7f6a5b';

test('text: emails, JWTs, phones, Stripe secrets and URL queries are masked', () => {
  const out = s.scrubText(`mail sara@example.org tok ${JWT} tel +1 (416) 555-0199 bare 4165550199 key sk_live_abcdefgh12345 hook whsec_abcdefgh123 url https://x.io/a?email=sara@example.org#frag`);
  assert.ok(!out.includes('sara@example.org'));
  assert.ok(!out.includes(JWT));
  assert.ok(!out.includes('555-0199') && !out.includes('4165550199'));
  assert.ok(!out.includes('sk_live_') && !out.includes('whsec_'));
  assert.ok(out.includes('https://x.io/a') && !out.includes('?email'));
});

test('text: amounts, dates, error codes and record ids survive (server keeps ids, D2)', () => {
  const t = `order ${ID} failed 23505 ECONNRESET at 2026-12-05T02:40:33Z total 125.50 qty 12`;
  assert.equal(s.scrubText(t), t);
});

test('text: ids are masked when keepIds is false (the apps and the browser)', () => {
  assert.equal(s.scrubText(`order ${ID}`, { keepIds: false }), 'order [id]');
});

test('deep: secret and personal keys are dropped whole, other keys kept', () => {
  const out = s.scrubDeep({
    orderId: ID, code: '23505', password: 'x', guest_email: 'a@b.co', holders: [{ name: 'A' }],
    nested: { authorization: 'Bearer abc', table_password: 'p', status: 'failed' },
  });
  assert.deepEqual(out, { orderId: ID, code: '23505', nested: { status: 'failed' } });
});

test('headers: only the allow-list survives', () => {
  assert.deepEqual(
    s.scrubHeaders({ 'User-Agent': 'ua', cookie: 'c', authorization: 'a', 'x-forwarded-for': '1.2.3.4', 'content-type': 'application/json' }),
    { 'User-Agent': 'ua', 'content-type': 'application/json' },
  );
});

test('event: user, body, cookies, query, local variables and console crumbs are removed', () => {
  const out = s.scrubEvent({
    user: { id: 'u', email: 'a@b.co', ip_address: '1.2.3.4' },
    request: { url: 'https://eventsli.com/api/v1/x?email=a@b.co', data: { password: 'x' }, cookies: { s: 1 }, query_string: 'q=1', headers: { cookie: 'c', accept: '*/*' } },
    message: 'for a@b.co',
    exception: { values: [{ value: `bad ${JWT}`, stacktrace: { frames: [{ filename: 'a.js', vars: { email: 'a@b.co' } }] } }] },
    breadcrumbs: [{ category: 'console', message: 'a@b.co' }, { category: 'http', data: { url: 'https://api.x/y?token=t', method: 'GET' } }],
    extra: { guest_phone: '+15550001111', orderId: ID },
    tags: { area: 'money' },
  });
  assert.equal(out.user, undefined);
  assert.equal(out.request.data, undefined);
  assert.equal(out.request.cookies, undefined);
  assert.equal(out.request.query_string, undefined);
  assert.equal(out.request.url, 'https://eventsli.com/api/v1/x');
  assert.deepEqual(out.request.headers, { accept: '*/*' });
  assert.equal(out.message, 'for [email]');
  assert.equal(out.exception.values[0].value, 'bad [token]');
  assert.equal(out.exception.values[0].stacktrace.frames[0].vars, undefined);
  assert.equal(out.breadcrumbs.length, 1);
  assert.equal(out.breadcrumbs[0].data.url, 'https://api.x/y');
  assert.deepEqual(out.extra, { orderId: ID });
  assert.deepEqual(out.tags, { area: 'money' });
});

test('span: both shapes — streamed {name, attributes} and static {description, data}', () => {
  const streamed = s.scrubSpan({
    name: 'GET https://x.supabase.co/rest/v1/profiles?email=eq.a@b.co',
    attributes: {
      'url.full': { value: 'https://x.supabase.co/rest/v1/profiles?email=eq.a@b.co', type: 'string' },
      'http.request.header.authorization': { value: ['[Filtered]'], type: 'array' },
      'http.request.header.user-agent': { value: ['node'], type: 'array' },
      'http.response.header.set-cookie': { value: ['s=1'], type: 'array' },
      'db.statement': 'select * from profiles where email = $1',
      'sentry.status.message': { value: 'no row for a@b.co', type: 'string' },
    },
  });
  assert.equal(streamed.name, 'GET https://x.supabase.co/rest/v1/profiles');
  assert.equal(streamed.attributes['url.full'].value, 'https://x.supabase.co/rest/v1/profiles');
  assert.equal(streamed.attributes['http.request.header.authorization'], undefined);
  assert.deepEqual(streamed.attributes['http.request.header.user-agent'].value, ['node']);
  assert.equal(streamed.attributes['http.response.header.set-cookie'], undefined);
  assert.equal(streamed.attributes['db.statement'], undefined);
  assert.equal(streamed.attributes['sentry.status.message'].value, 'no row for [email]');

  const stat = s.scrubSpan({ description: 'POST https://api.brevo.com/v3/smtp/email?x=1', data: { url: 'https://a/b?c=d', 'http.query': 'c=d' } });
  assert.equal(stat.description, 'POST https://api.brevo.com/v3/smtp/email');
  assert.deepEqual(stat.data, { url: 'https://a/b' });
});

test('the SDK collection switches stay off (a changed SDK default cannot turn one on)', () => {
  const d = s.DATA_COLLECTION;
  assert.equal(d.userInfo, false);
  assert.equal(d.cookies, false);
  assert.equal(d.urlQueryParams, false);
  assert.deepEqual(d.httpBodies, []);
  assert.equal(d.httpHeaders.response, false);
  assert.equal(d.databaseQueryData, false);
  assert.equal(d.stackFrameVariables, false);
  assert.ok(Object.isFrozen(d));
});

/**
 * The real Sentry SDK, with the API's real options (instrument.js), and a
 * transport that captures what WOULD be sent instead of sending it.
 *
 * A request carrying everything personal we can think of hits an Express route
 * that throws an error which itself mentions an email, a JWT and a Stripe key.
 * The test then reads the outgoing envelope and fails on any of it.
 *
 * Runs in its own process (node --test isolates files), so initialising Sentry
 * here touches no other test.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

// instrument.js FIRST, with no DSN: it must not start (and must not send to
// the real Sentry). The DSN is set only for the client this test creates.
delete process.env.SENTRY_DSN;
const instrument = require('../instrument');
assert.equal(instrument.started, false, 'no DSN → Sentry is not started');
const { options } = instrument;

process.env.SENTRY_DSN = 'https://public@o0.ingest.sentry.io/0';
process.env.SENTRY_ENVIRONMENT = 'test';
process.env.SENTRY_TRACES_SAMPLE_RATE = '1';

const Sentry = require('@sentry/node');
const { createTransport } = require('@sentry/core');

const sent = [];
// The API's real options, with a transport that captures instead of sending.
Sentry.init({
  ...options(),
  transport: (opts) => createTransport(opts, async (req) => {
    sent.push(typeof req.body === 'string' ? req.body : Buffer.from(req.body).toString('utf8'));
    return { statusCode: 200 };
  }),
});

// Express AFTER init, as in server.js.
const express = require('express');
const monitoring = require('../utils/monitoring');

const EMAIL = 'layla.haddad@example.com';
const PHONE = '+962791234567';
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlLXNlY3JldA';
const STRIPE = 'sk_live_51AbCdEfGhIjKlMnOp';
const NAME = 'Layla Haddad';
const ORDER_ID = '3f2b8c1e-9a4d-4e2f-b6a1-0c9d8e7f6a5b';

test('nothing personal or secret leaves the API in an error report', async () => {
  const app = express();
  app.use(express.json());
  app.post('/api/v1/checkout/:id', (req, res, next) => {
    next(new Error(`checkout failed for ${EMAIL} token=${JWT} key=${STRIPE} order ${ORDER_ID}`));
  });
  // The same reporting call app.js makes on its 500 path.
  app.use((err, req, res, _next) => {
    monitoring.captureException(err, { tags: { area: 'money' }, extra: { orderId: ORDER_ID, guest_email: EMAIL } });
    res.status(500).json({ error: 'INTERNAL_ERROR' });
  });
  const server = app.listen(0);
  try {
    const port = server.address().port;
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/checkout/${ORDER_ID}?email=${encodeURIComponent(EMAIL)}&q=${encodeURIComponent(NAME)}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: `es_session=${JWT}; theme=dark`,
        authorization: `Bearer ${JWT}`,
        'x-forwarded-for': '203.0.113.9',
      },
      body: JSON.stringify({ guest_name: NAME, guest_email: EMAIL, guest_phone: PHONE, password: 'hunter2-hunter2', holders: [{ name: NAME }] }),
    });
    assert.equal(res.status, 500);
  } finally {
    server.close();
  }
  await Sentry.flush(3000);

  const all = sent.join('\n');
  assert.ok(all.length > 0, 'the SDK produced something to send');
  assert.match(all, /checkout failed for/, 'the error itself is reported');
  assert.match(all, /"area":"money"/, 'with its area tag');
  assert.ok(all.includes(ORDER_ID), 'record ids are kept on the server (D2)');

  for (const [label, needle] of Object.entries({
    email: EMAIL, phone: PHONE, jwt: JWT, stripeKey: STRIPE, name: NAME, password: 'hunter2',
    cookie: 'es_session', ip: '203.0.113.9', query: 'q=Layla',
  })) {
    assert.ok(!all.includes(needle), `${label} must not be sent (found "${needle}")`);
  }
  assert.ok(!/layla/i.test(all), 'no part of the name, anywhere');
  for (const header of ['authorization', 'cookie', 'x-forwarded-for']) {
    assert.ok(!all.includes(`http.request.header.${header}`), `header ${header} is not sent, even by name`);
  }
  assert.match(all, /"type":"event"/, 'an error event, not only spans');
});

test('a refusal answered 4xx by our handler produces no error report', async () => {
  sent.length = 0;
  const app = express();
  app.use(express.json());
  app.post('/x', (req, res) => res.json({ ok: true }));
  // app.js answers body-parser failures 400 before its reporting line.
  app.use((err, req, res, _next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'VALIDATION_ERROR' });
    monitoring.captureException(err);
    return res.status(500).end();
  });
  const server = app.listen(0);
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/x`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{not json',
    });
    assert.equal(res.status, 400);
  } finally {
    server.close();
  }
  await Sentry.flush(3000);
  assert.ok(!sent.join('\n').includes('"type":"event"'), 'no error event for a client mistake');
});

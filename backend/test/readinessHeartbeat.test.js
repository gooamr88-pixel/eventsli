/**
 * /ready and the scheduler heartbeat (docs/PRODUCTION-READINESS-PLAN.md §3).
 * No database and no network: fake clients and a fake fetch.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const readiness = require('../services/readiness');
const heartbeat = require('../services/heartbeat');

/** A stand-in for the supabase query chain used by readiness.probe. */
function fakeClient({ error = null, delayMs = 0, hang = false } = {}) {
  const calls = { n: 0 };
  const client = {
    calls,
    from() {
      calls.n += 1;
      const chain = {
        select: () => chain,
        limit: () => chain,
        abortSignal: (signal) => new Promise((resolve, reject) => {
          if (hang) {
            signal.addEventListener('abort', () => reject(new Error('aborted')));
            return;
          }
          setTimeout(() => resolve({ data: [], error }), delayMs);
        }),
      };
      return chain;
    },
  };
  return client;
}

test('ready: ok when the database answers', async () => {
  readiness.reset();
  const r = await readiness.check({ client: fakeClient() });
  assert.equal(r.ok, true);
  assert.equal(r.cached, false);
});

test('ready: not ok on a database error, and the error text is not returned', async () => {
  readiness.reset();
  const r = await readiness.check({ client: fakeClient({ error: { message: 'relation "secret_table" does not exist' } }) });
  assert.equal(r.ok, false);
  assert.ok(!JSON.stringify(r).includes('secret_table'));
});

test('ready: a database that hangs is "not ok" after the timeout, not a hung request', async () => {
  readiness.reset();
  const started = Date.now();
  const r = await readiness.check({ client: fakeClient({ hang: true }), timeoutMs: 50 });
  assert.equal(r.ok, false);
  assert.ok(Date.now() - started < 1000);
});

test('ready: cached for the TTL, and concurrent callers share one query', async () => {
  readiness.reset();
  const client = fakeClient({ delayMs: 20 });
  const [a, b, c] = await Promise.all([1, 2, 3].map(() => readiness.check({ client })));
  assert.equal(client.calls.n, 1, 'three concurrent checks, one query');
  assert.ok(a.ok && b.ok && c.ok);
  const again = await readiness.check({ client });
  assert.equal(again.cached, true);
  assert.equal(client.calls.n, 1);
  const later = await readiness.check({ client, now: Date.now() + readiness.TTL_MS + 1 });
  assert.equal(later.cached, false);
  assert.equal(client.calls.n, 2);
});

test('/ready route: 200 with ready, 503 without the reason', async () => {
  const express = require('express');
  // The route requires services/readiness, already in the module cache: prime it.
  readiness.reset();
  await readiness.check({ client: fakeClient({ error: { message: 'password authentication failed for user postgres' } }) });
  const app = express();
  app.use(require('../routes/healthRoutes'));
  const server = app.listen(0);
  try {
    const port = server.address().port;
    const res = await fetch(`http://127.0.0.1:${port}/ready`);
    assert.equal(res.status, 503);
    const text = await res.text();
    assert.match(text, /not_ready/);
    assert.ok(!/password|postgres/.test(text), 'no database detail leaks');
    assert.equal(res.headers.get('cache-control'), 'no-store');

    readiness.reset();
    await readiness.check({ client: fakeClient() });
    const ok = await fetch(`http://127.0.0.1:${port}/ready`);
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).data.status, 'ready');
  } finally {
    server.close();
    readiness.reset();
  }
});

test('heartbeat: nothing is sent without a URL', async () => {
  heartbeat.reset();
  let called = false;
  const sent = await heartbeat.beat('X', { url: '', fetchImpl: async () => { called = true; return { ok: true }; } });
  assert.equal(sent, false);
  assert.equal(called, false);
});

test('heartbeat: at most one ping per minute per name', async () => {
  heartbeat.reset();
  let n = 0;
  const fetchImpl = async () => { n += 1; return { ok: true, status: 200 }; };
  const t0 = 1_000_000;
  assert.equal(await heartbeat.beat('S', { url: 'https://hb.example/x', now: t0, fetchImpl }), true);
  assert.equal(await heartbeat.beat('S', { url: 'https://hb.example/x', now: t0 + 30_000, fetchImpl }), false);
  assert.equal(await heartbeat.beat('S', { url: 'https://hb.example/x', now: t0 + heartbeat.MIN_GAP_MS, fetchImpl }), true);
  assert.equal(n, 2);
});

test('heartbeat: a failing monitor never throws, and the secret URL is not logged', async () => {
  heartbeat.reset();
  const logger = require('../utils/logger');
  const seen = [];
  const original = logger.warn;
  logger.warn = (...args) => { seen.push(JSON.stringify(args)); };
  try {
    const sent = await heartbeat.beat('S', {
      url: 'https://hb.example/SECRET-TOKEN',
      fetchImpl: async () => { throw new Error('getaddrinfo ENOTFOUND hb.example'); },
    });
    assert.equal(sent, false);
    assert.ok(seen.length > 0);
    assert.ok(!seen.join('').includes('SECRET-TOKEN'));
  } finally {
    logger.warn = original;
    heartbeat.reset();
  }
});

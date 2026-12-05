/**
 * The website's Sentry privacy rules (src/sentry/*).
 *
 * 1. The website's scrubber is a copy of backend/utils/sentryScrub.js; the two
 *    must never drift, so both run on the same inputs here.
 * 2. Browser reports remove record ids (owner decision D2); server ones keep them.
 * 3. No Session Replay is ever configured, and the browser goes through our tunnel.
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import * as web from '../src/sentry/scrub.js';
import { browserOptions, serverOptions, TUNNEL_PATH } from '../src/sentry/options.js';

const require = createRequire(import.meta.url);
const api = require('../../backend/utils/sentryScrub.js');

const ID = '3f2b8c1e-9a4d-4e2f-b6a1-0c9d8e7f6a5b';
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJl';
const SAMPLE_EVENT = {
  user: { email: 'a@b.co' },
  request: { url: `https://eventsli.com/e/x?ref=${ID}`, data: { p: 1 }, cookies: { s: 1 }, headers: { cookie: 'c', accept: '*/*' } },
  message: `failed for sara@example.org order ${ID} +1 416 555 0199`,
  exception: { values: [{ value: `bad ${JWT}`, stacktrace: { frames: [{ filename: 'a.js', vars: { x: 1 } }] } }] },
  breadcrumbs: [{ category: 'console', message: 'x' }, { category: 'fetch', data: { url: 'https://api/x?q=Sara' } }],
  extra: { guest_email: 'a@b.co', orderId: ID },
  tags: { area: 'boundary' },
};

describe('the website and the API scrub identically', () => {
  const texts = [
    `mail sara@example.org tok ${JWT} tel +962791234567 key sk_live_abcdefgh12345 url https://x.io/a?b=c`,
    `order ${ID} failed 23505 at 2026-12-05T02:40:33Z total 125.50`,
  ];
  for (const keepIds of [true, false]) {
    it(`text, keepIds=${keepIds}`, () => {
      for (const t of texts) expect(web.scrubText(t, { keepIds })).toBe(api.scrubText(t, { keepIds }));
    });
    it(`whole event, keepIds=${keepIds}`, () => {
      expect(web.scrubEvent(structuredClone(SAMPLE_EVENT), { keepIds })).toEqual(api.scrubEvent(structuredClone(SAMPLE_EVENT), { keepIds }));
    });
  }
  it('collection switches', () => {
    expect(web.DATA_COLLECTION).toEqual(api.DATA_COLLECTION);
    expect(web.SAFE_HEADERS).toEqual(api.SAFE_HEADERS);
  });
});

describe('browser options', () => {
  const opts = browserOptions('https://public@o0.ingest.sentry.io/1');

  it('removes record ids and personal data before sending', () => {
    const out = opts.beforeSend(structuredClone(SAMPLE_EVENT));
    const all = JSON.stringify(out);
    expect(all).not.toContain(ID);
    expect(all).not.toContain('sara@example.org');
    expect(all).not.toContain('555');
    expect(all).not.toContain(JWT);
    expect(out.user).toBeUndefined();
    expect(out.request.data).toBeUndefined();
  });

  it('sends through our own origin, never straight to Sentry', () => {
    expect(opts.tunnel).toEqual({ path: TUNNEL_PATH });
  });

  it('never records sessions (no Replay), and samples traces', () => {
    expect(opts.integrations).toBeUndefined();
    expect(JSON.stringify(opts)).not.toMatch(/replay/i);
    expect(opts.replaysSessionSampleRate).toBeUndefined();
    expect(opts.replaysOnErrorSampleRate).toBeUndefined();
    expect(opts.tracesSampleRate).toBe(0.1);
  });
});

describe('server options', () => {
  const fakeSentry = { serveTunnelIntegration: (o) => ({ name: 'ServeTunnel', o }) };

  it('keeps record ids (D2) but nothing personal', () => {
    const opts = serverOptions(fakeSentry, { SENTRY_DSN: 'x', NEXT_RUNTIME: 'nodejs' });
    const all = JSON.stringify(opts.beforeSend(structuredClone(SAMPLE_EVENT)));
    expect(all).toContain(ID);
    expect(all).not.toContain('sara@example.org');
  });

  it('serves the browser tunnel on the node runtime only, at the same path', () => {
    expect(serverOptions(fakeSentry, { NEXT_RUNTIME: 'nodejs' }).integrations).toEqual([{ name: 'ServeTunnel', o: { path: TUNNEL_PATH } }]);
    expect(serverOptions(fakeSentry, { NEXT_RUNTIME: 'edge' }).integrations).toEqual([]);
  });
});

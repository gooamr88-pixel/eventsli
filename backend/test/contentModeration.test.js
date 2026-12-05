const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

/**
 * The moderation queue (content rule, 2026-12-04): reports become one CASE per
 * event with a clear status. The grouping is pure, so its rules are tested
 * without a database.
 */
const root = path.join(__dirname, '..');
function stub(rel, exports) {
  const file = require.resolve(path.join(root, rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}
const writes = [];
stub('config/supabase.js', {
  supabase: {
    from: (table) => ({
      update: (row) => {
        writes.push({ table, row });
        const chain = { eq: () => chain, select: async () => ({ data: [{ id: 'r1' }, { id: 'r2' }], error: null }) };
        return chain;
      },
    }),
  },
});

const { toCases, decide, reporterKey } = require('../services/contentModeration');

const event = (status = 'published') => ({ id: 'e1', slug: 'party', title: 'Party', status, organizers: { id: 'o1', display_name: 'Org' } });
const report = (o) => ({
  event_id: 'e1', reporter_id: null, reason: 'alcohol', details: null, status: 'open',
  resolution: null, resolution_action: null, resolved_at: null, resolver: null, events: event(), ...o,
});

test('several reports on one event are one case, counted by reason', () => {
  const [c, ...rest] = toCases([
    report({ id: 'r1', created_at: '2026-12-04T10:00:00Z' }),
    report({ id: 'r2', created_at: '2026-12-04T11:00:00Z', reason: 'other' }),
    report({ id: 'r3', created_at: '2026-12-04T12:00:00Z' }),
  ]);
  assert.equal(rest.length, 0);
  assert.equal(c.status, 'open');
  assert.equal(c.openCount, 3);
  assert.deepEqual(c.reasons, { alcohol: 2, other: 1 });
  assert.equal(c.firstReportedAt, '2026-12-04T10:00:00Z');
  assert.equal(c.lastReportedAt, '2026-12-04T12:00:00Z');
  assert.equal(c.lastDecision, null);
});

test('a decided case takes the latest decision, with who and how', () => {
  const [c] = toCases([
    report({
      id: 'r1', created_at: '2026-12-01T10:00:00Z', status: 'upheld', resolution_action: 'rejected',
      resolved_at: '2026-12-02T09:00:00Z', resolution: 'Open bar party.', resolver: { id: 'a1', full_name: 'Admin One' },
    }),
  ]);
  assert.equal(c.status, 'upheld');
  assert.deepEqual(c.lastDecision, {
    status: 'upheld', action: 'rejected', at: '2026-12-02T09:00:00Z', by: { id: 'a1', name: 'Admin One' }, note: 'Open bar party.',
  });
});

test('a new report on a dismissed event opens the case again, history kept', () => {
  const [c] = toCases([
    report({ id: 'r1', created_at: '2026-12-01T10:00:00Z', status: 'dismissed', resolved_at: '2026-12-01T12:00:00Z', resolution: 'A band name.' }),
    report({ id: 'r2', created_at: '2026-12-03T10:00:00Z' }),
  ]);
  assert.equal(c.status, 'open');
  assert.equal(c.openCount, 1);
  assert.equal(c.totalCount, 2);
  assert.equal(c.lastDecision.status, 'dismissed');
});

test('reporters stay anonymous: only whether they were signed in', () => {
  const [c] = toCases([report({ id: 'r1', created_at: '2026-12-04T10:00:00Z', reporter_id: 'user-123' })]);
  assert.equal(c.reports[0].fromAccount, true);
  assert.equal(JSON.stringify(c).includes('user-123'), false);
  assert.notEqual(reporterKey({ userId: 'user-123' }), reporterKey({ userId: 'user-124' }));
  assert.equal(reporterKey({ userId: 'user-123' }).includes('user-123'), false);
});

test('deciding writes only the reports, never the event', async () => {
  writes.length = 0;
  const out = await decide({ eventId: 'e1', decision: 'upheld', action: 'suspended', note: ' Casino night. ', adminId: 'a1' });
  assert.deepEqual(out.reportIds, ['r1', 'r2']);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].table, 'content_reports');
  assert.equal(writes[0].row.status, 'upheld');
  assert.equal(writes[0].row.resolution_action, 'suspended');
  assert.equal(writes[0].row.resolution, 'Casino night.');
});

test('an upheld decision must say how the event was dealt with; dismiss carries no action', async () => {
  await assert.rejects(decide({ eventId: 'e1', decision: 'upheld', adminId: 'a1' }), { code: 'VALIDATION_ERROR' });
  writes.length = 0;
  await decide({ eventId: 'e1', decision: 'dismissed', action: 'rejected', note: 'Fine.', adminId: 'a1' });
  assert.equal(writes[0].row.resolution_action, null);
});

// ── Telling a real problem from a campaign (2026-12-04) ─────────────────────
const { signals } = require('../services/contentModeration');
const at = (min) => new Date(Date.UTC(2026, 11, 4, 10, min)).toISOString();
const raw = (o) => ({ reporter_key: 'k', reporter_id: null, reporter: null, created_at: at(0), ...o });

test('signals count distinct people, signed-in and organizer accounts, without naming them', () => {
  const s = signals([
    raw({ reporter_key: 'a', reporter_id: 'u1', reporter: { organizers: [{ id: 'rival-org' }] }, created_at: at(0) }),
    raw({ reporter_key: 'a', reporter_id: 'u1', reporter: { organizers: [{ id: 'rival-org' }] }, created_at: at(200) }),
    raw({ reporter_key: 'b', reporter_id: 'u2', reporter: { organizers: [] }, created_at: at(300) }),
    raw({ reporter_key: 'c', created_at: at(400) }),
  ], 'event-org');
  assert.deepEqual(s, { people: 3, signedIn: 2, organizers: 1, ownOrganizer: false, burst: false });
});

test('five reports inside one hour is a burst; spread over a day is not', () => {
  const burst = signals([0, 10, 20, 30, 59].map((m, i) => raw({ reporter_key: `k${i}`, created_at: at(m) })), null);
  assert.equal(burst.burst, true);
  const spread = signals([0, 70, 140, 210, 280].map((m, i) => raw({ reporter_key: `k${i}`, created_at: at(m) })), null);
  assert.equal(spread.burst, false);
});

test('a report from the event’s own organizer is shown as such, not as a rival', () => {
  const s = signals([raw({ reporter_key: 'own', reporter_id: 'u9', reporter: { organizers: [{ id: 'event-org' }] } })], 'event-org');
  assert.equal(s.ownOrganizer, true);
  assert.equal(s.organizers, 0);
});

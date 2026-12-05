const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

/**
 * Report flooding (content rule, 2026-12-04): one person (account, or address
 * when signed out) files at most DAILY_REPORT_LIMIT reports a day across all
 * events. Past it, nothing is written. The database is replaced before the
 * service loads.
 */
const root = path.join(__dirname, '..');
function stub(rel, exports) {
  const file = require.resolve(path.join(root, rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}
let todayCount = 0;
const inserted = [];
stub('config/supabase.js', {
  supabase: {
    from: (table) => {
      const chain = {
        select: (_cols, opts) => {
          if (opts?.head) {
            const c = { eq: () => c, gte: async () => ({ count: todayCount, error: null }) };
            return c;
          }
          return chain;
        },
        eq: () => chain,
        maybeSingle: async () => ({ data: { id: 'e1', status: 'published' }, error: null }),
        insert: (row) => {
          inserted.push({ table, row });
          return { select: () => ({ single: async () => ({ data: { id: 'r1' }, error: null }) }) };
        },
      };
      return chain;
    },
  },
});

const { fileReport, DAILY_REPORT_LIMIT } = require('../services/contentModeration');

test('under the daily limit the report is filed', async () => {
  todayCount = DAILY_REPORT_LIMIT - 1;
  inserted.length = 0;
  const out = await fileReport({ slug: 'party', reason: 'alcohol', userId: 'u1' });
  assert.equal(out.created, true);
  assert.equal(inserted.length, 1);
  assert.equal(inserted[0].row.reporter_key.includes('u1'), false, 'the stored key does not name the reporter');
});

test('at the daily limit nothing is written and the reporter is told to wait', async () => {
  todayCount = DAILY_REPORT_LIMIT;
  inserted.length = 0;
  await assert.rejects(fileReport({ slug: 'party', reason: 'alcohol', ip: '203.0.113.9' }), { code: 'RATE_LIMITED' });
  assert.equal(inserted.length, 0);
});

test('an unknown reason is refused before anything is read or written', async () => {
  inserted.length = 0;
  await assert.rejects(fileReport({ slug: 'party', reason: 'competitor' }), { code: 'VALIDATION_ERROR' });
  assert.equal(inserted.length, 0);
});

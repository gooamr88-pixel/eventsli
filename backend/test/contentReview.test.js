const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

/**
 * The content rule (owner, 2026-12-04), applied to one event: words, the
 * restricted-venue list and an optional AI reading combine into one screen,
 * and any finding an admin has not already cleared holds the event.
 *
 * The database is replaced before the service loads (node --test runs each
 * file in its own process).
 */
const root = path.join(__dirname, '..');
function stub(rel, exports) {
  const file = require.resolve(path.join(root, rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}
stub('config/supabase.js', { supabase: { from: () => { throw new Error('no database in this test'); } } });
stub('utils/logger.js', { info() {}, warn() {}, error() {}, debug() {} });

const { decide, describe, findingKeys, aiReading } = require('../services/contentReview');
const { screenEventText } = require('../services/contentRule');

const clean = { status: 'clear', hits: [] };
const NOW = new Date('2026-12-04T10:00:00Z');

test('nothing found: the event is clear', () => {
  const s = decide({ words: clean, venue: null, ai: null, now: NOW });
  assert.equal(s.status, 'clear');
  assert.deepEqual(s.findings, []);
  assert.equal(s.checkedAt, NOW.toISOString());
});

test('a word finding holds the event', () => {
  const s = decide({ words: screenEventText({ title: 'Open bar night' }), venue: null, ai: null });
  assert.equal(s.status, 'review');
  assert.deepEqual(s.findings, ['word:open bar|title']);
});

test('a restricted venue holds the event on its own', () => {
  const s = decide({ words: clean, venue: { id: 'v1', name: 'Sol Beach Bar', reason: 'alcohol' }, ai: null });
  assert.equal(s.status, 'review');
  assert.deepEqual(s.findings, ['venue:v1']);
});

test('the AI holds the event only when it is at least fairly sure', () => {
  const sure = decide({ words: clean, venue: null, ai: { violates: true, category: 'alcohol', confidence: 'medium', reason: 'A wine tasting.' } });
  assert.equal(sure.status, 'review');
  const unsure = decide({ words: clean, venue: null, ai: { violates: true, category: 'alcohol', confidence: 'low', reason: 'Maybe.' } });
  assert.equal(unsure.status, 'clear');
  const fine = decide({ words: clean, venue: null, ai: { violates: false, category: 'none', confidence: 'high', reason: 'A concert.' } });
  assert.equal(fine.status, 'clear');
});

test('findings an admin cleared do not hold the event again', () => {
  const words = screenEventText({ title: 'Gin night tribute', description: 'Rum and gin cover band' });
  const first = decide({ words, venue: null, ai: null });
  assert.equal(first.status, 'review');

  // The admin approved it: its findings are recorded as cleared.
  const previous = { ...first, clearedKeys: first.findings };
  const again = decide({ words, venue: null, ai: null, previous, clearedAt: '2026-12-04T11:00:00Z' });
  assert.equal(again.status, 'clear');
  assert.deepEqual(again.clearedKeys, first.findings, 'carried forward for the next screen');
});

test('a NEW finding after clearing holds the event again', () => {
  const previous = { clearedKeys: ['word:gin|title'] };
  const s = decide({
    words: screenEventText({ title: 'Gin night', description: 'Open bar until midnight' }),
    venue: null, ai: null, previous, clearedAt: '2026-12-04T11:00:00Z',
  });
  assert.equal(s.status, 'review');
});

test('cleared keys only count when the clearing was recorded', () => {
  const words = screenEventText({ title: 'Open bar night' });
  const s = decide({ words, venue: null, ai: null, previous: { clearedKeys: ['word:open bar|title'] }, clearedAt: null });
  assert.equal(s.status, 'review');
});

test('describe() says what was found in plain words', () => {
  const s = decide({
    words: screenEventText({ title: 'Casino night' }),
    venue: { id: 'v1', name: 'Sol Beach Bar', reason: 'alcohol' },
    ai: { violates: true, category: 'gambling', confidence: 'high', reason: 'A casino night.' },
  });
  assert.deepEqual(describe(s), [
    'Gambling: "Casino" in the title',
    'Venue "Sol Beach Bar" is on the restricted list (alcohol)',
    'AI (high confidence, gambling): A casino night.',
  ]);
  assert.deepEqual(describe(null), []);
  assert.equal(findingKeys(s).length, 3);
});

// ─── The AI reading ────────────────────────────────────────────────────────

const cfg = { enabled: true, order: ['fake'] };

test('AI off: no reading, and no call is made', async () => {
  let called = false;
  const out = await aiReading({ title: 'x' }, { cfg: { enabled: false, order: [] }, callers: { fake: async () => { called = true; } } });
  assert.equal(out, null);
  assert.equal(called, false);
});

test('a provider answer is read and bounded', async () => {
  let seen;
  const callers = {
    fake: async (req) => {
      seen = req;
      return { json: { violates: true, category: 'alcohol', confidence: 'high', reason: 'Wine tasting.' }, model: 'm', usage: {} };
    },
  };
  const out = await aiReading({ title: 'Wine tasting', description: 'x'.repeat(10_000) }, { cfg, callers });
  assert.deepEqual(out, { violates: true, category: 'alcohol', confidence: 'high', reason: 'Wine tasting.', provider: 'fake' });
  assert.ok(seen.user.length < 6_200, 'long text is cut before it reaches the model');
  assert.match(seen.system, /ALCOHOL, GAMBLING/);
});

test('an unknown category or confidence is made safe', async () => {
  const callers = { fake: async () => ({ json: { violates: true, category: 'weapons', confidence: 'certain', reason: 'r' }, model: 'm', usage: {} }) };
  const out = await aiReading({ title: 'x' }, { cfg, callers });
  assert.equal(out.category, 'none');
  assert.equal(out.confidence, 'low');
});

test('a failing provider never blocks: the reading is just absent', async () => {
  const callers = { fake: async () => { throw Object.assign(new Error('down'), { code: 'AI_UPSTREAM', status: 500 }); } };
  assert.equal(await aiReading({ title: 'x' }, { cfg, callers }), null);
});

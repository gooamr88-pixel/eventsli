const { test } = require('node:test');
const assert = require('node:assert/strict');

// The Event Day guide (2026-12-04): answers are whitelisted, text is the
// organizer's in English and/or Arabic, and the content rule reads every word.
const { readGuideInput, shapeGuide, guideWords, MAX_TIPS } = require('../utils/dayGuide');
const { screenEventText } = require('../services/contentRule');

const EVENT = { startsAt: '2026-12-10T19:00:00Z', endsAt: '2026-12-10T23:00:00Z' };

test('a full form is stored as clean answers and two-language text', () => {
  const row = readGuideInput({
    doorsOpenAt: '2026-12-10T18:00:00Z',
    lastEntryAt: '2026-12-10T21:00:00Z',
    arriveEarlyMinutes: 30,
    entrance: '  Gate B,   north side ',
    entranceAr: 'البوابة ب',
    facts: { familyFriendly: true, prayerArea: true, parking: 'free', minAge: '12', unknown: 'x' },
    tips: [{ text: 'Parking fills by 7', textAr: 'الموقف يمتلئ قبل ٧' }, { text: '' }, 'Bring a jacket'],
  }, EVENT);
  assert.equal(row.entrance, 'Gate B, north side');
  assert.deepEqual(row.facts, { familyFriendly: true, prayerArea: true, minAge: 12, parking: 'free' });
  assert.deepEqual(row.tips, [
    { text: 'Parking fills by 7', textAr: 'الموقف يمتلئ قبل ٧' },
    { text: 'Bring a jacket', textAr: null },
  ]);
});

test('an Arabic-only tip is a tip', () => {
  const row = readGuideInput({ tips: [{ textAr: 'تعالوا بدري' }] }, EVENT);
  assert.deepEqual(row.tips, [{ text: null, textAr: 'تعالوا بدري' }]);
});

test('wrong kinds are refused with the field named', () => {
  const field = (body) => { try { readGuideInput(body, EVENT); return null; } catch (e) { return e.field; } };
  assert.equal(field({ facts: { prayerArea: 'yes' } }), 'facts.prayerArea');
  assert.equal(field({ facts: { minAge: 40 } }), 'facts.minAge');
  assert.equal(field({ facts: { parking: 'valet' } }), 'facts.parking');
  assert.equal(field({ tips: Array.from({ length: MAX_TIPS + 1 }, (_, i) => `tip ${i}`) }), 'tips');
  assert.equal(field({ tips: ['x'.repeat(241)] }), 'tips.0.text');
  assert.equal(field({ arriveEarlyMinutes: 500 }), 'arriveEarlyMinutes');
});

test('times must make sense for the event', () => {
  const field = (body) => { try { readGuideInput(body, EVENT); return null; } catch (e) { return e.field; } };
  assert.equal(field({ doorsOpenAt: '2026-12-09T18:00:00Z' }), 'doorsOpenAt');
  assert.equal(field({ doorsOpenAt: '2026-12-11T01:00:00Z' }), 'doorsOpenAt');
  assert.equal(field({ doorsOpenAt: '2026-12-10T18:00:00Z', lastEntryAt: '2026-12-10T17:00:00Z' }), 'lastEntryAt');
  assert.equal(field({ doorsOpenAt: 'tomorrow' }), 'doorsOpenAt');
  assert.equal(field({ doorsOpenAt: '2026-12-10T18:30:00Z', lastEntryAt: '2026-12-10T22:00:00Z' }), null);
});

test('no row is an empty guide, never null', () => {
  const g = shapeGuide(null);
  assert.equal(g.empty, true);
  assert.deepEqual(g.tips, []);
  assert.deepEqual(g.entrance, { en: null, ar: null });
});

test('a stored row with a stray answer still shapes cleanly', () => {
  const g = shapeGuide({ facts: { food: true, parking: 'valet' }, tips: [{ text: 'Hi' }, null] });
  assert.deepEqual(g.facts, {});
  assert.deepEqual(g.tips, [{ text: 'Hi', textAr: null }]);
  assert.equal(g.empty, false);
});

test('the content rule reads every word of the guide, in both languages', () => {
  const words = (body) => screenEventText(guideWords(readGuideInput(body, EVENT))).status;
  assert.equal(words({ tips: ['Open bar all night at the back'] }), 'review');
  assert.equal(words({ entrance: 'Through the pub crawl entrance' }), 'review');
  assert.equal(words({ tips: ['Arrive early, parking fills fast', 'Prayer area on level 2'] }), 'clear');
});

// ── 2026-12-04 final review ─────────────────────────────────────────────────

test('a stored doors / last-entry time the event moved away from is left out, and said', () => {
  const { shapeGuide } = require('../utils/dayGuide');
  const row = { doors_open_at: '2026-12-10T17:00:00Z', last_entry_at: '2026-12-10T20:00:00Z', tips: [], facts: {} };
  const same = shapeGuide(row, { startsAt: '2026-12-10T18:00:00Z', endsAt: '2026-12-10T23:00:00Z' });
  assert.equal(same.doorsOpenAt, row.doors_open_at);
  assert.equal(same.timesOutdated, false);
  // Postponed a week.
  const moved = shapeGuide(row, { startsAt: '2026-12-17T18:00:00Z', endsAt: '2026-12-17T23:00:00Z' });
  assert.equal(moved.doorsOpenAt, null);
  assert.equal(moved.lastEntryAt, null);
  assert.equal(moved.timesOutdated, true);
  // Shortened: doors still fit, last entry is now after the end.
  const shorter = shapeGuide(row, { startsAt: '2026-12-10T18:00:00Z', endsAt: '2026-12-10T19:30:00Z' });
  assert.equal(shorter.doorsOpenAt, row.doors_open_at);
  assert.equal(shorter.lastEntryAt, null);
  // No event given (older callers): stored as is.
  assert.equal(shapeGuide(row).doorsOpenAt, row.doors_open_at);
});

test('a hidden guide carries when and why; a shown one says null', () => {
  const { shapeGuide } = require('../utils/dayGuide');
  assert.deepEqual(shapeGuide({ hidden_at: '2026-12-04T10:00:00Z', hidden_reason: 'Misleading', tips: [] }).hidden, { at: '2026-12-04T10:00:00Z', reason: 'Misleading' });
  assert.equal(shapeGuide({ tips: [] }).hidden, null);
  assert.equal(shapeGuide(null).hidden, null);
});

test('timeProblem is the one rule the form and the read share', () => {
  const { timeProblem } = require('../utils/dayGuide');
  const ev = { startsAt: '2026-12-10T18:00:00Z', endsAt: '2026-12-10T23:00:00Z' };
  assert.equal(timeProblem('2026-12-10T17:00:00Z', '2026-12-10T20:00:00Z', ev), null);
  assert.equal(timeProblem('2026-12-10T05:00:00Z', null, ev).field, 'doorsOpenAt');
  assert.equal(timeProblem(null, '2026-12-11T01:00:00Z', ev).field, 'lastEntryAt');
  assert.equal(timeProblem('2026-12-10T19:00:00Z', '2026-12-10T18:30:00Z', ev).field, 'lastEntryAt');
});

test('a programme item from before a postponement is not on the day', () => {
  const { fitsDay } = require('../utils/dayGuide');
  const ev = { starts_at: '2026-12-17T18:00:00Z', ends_at: '2026-12-17T23:00:00Z' };
  assert.equal(fitsDay('2026-12-17T19:00:00Z', ev), true);
  assert.equal(fitsDay('2026-12-10T19:00:00Z', ev), false);
  assert.equal(fitsDay(null, ev), true);
  assert.equal(fitsDay('2026-12-17T23:45:00Z', ev), true, 'an encore just after the end stays');
});

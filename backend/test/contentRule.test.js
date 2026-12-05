const { test } = require('node:test');
const assert = require('node:assert/strict');

// The content rule (owner, 2026-12-04): alcohol-centred, gambling, adult and
// drug events are not allowed on Eventsli at all. These tests pin the word
// screen, which is the half of the check that runs with no network.
const {
  screenEventText, readDeclaration, venueKey, DECLARATION_KEYS, RULE_VERSION,
} = require('../services/contentRule');

const status = (title, extra = {}) => screenEventText({ title, ...extra }).status;

test('drinking events go to review', () => {
  for (const t of [
    'Open bar all night', 'Craft beer festival', 'Wine tasting evening', 'Happy hour mixer',
    'Pub crawl downtown', 'Sunset at Sol Beach Bar', 'Cocktail masterclass', 'Oktoberfest party',
    'Bottomless drinks brunch', 'Vodka night', 'Rooftop bar launch',
  ]) assert.equal(status(t), 'review', t);
});

test('gambling, adult and drug events go to review', () => {
  for (const t of ['Poker tournament', 'Casino night gala', 'Strip club tour', 'Cannabis expo', 'Sports betting watch party']) {
    assert.equal(status(t), 'review', t);
  }
});

test('innocent uses of nearby words stay clear', () => {
  // The cost of a false positive is an organizer waiting on a person, so the
  // common innocent phrasings must pass untouched.
  for (const t of [
    'Bar mitzvah celebration', 'Candy bar for the kids', 'Book club meetup', 'Football club awards night',
    'Wine-red dress code gala', 'Cocktail dress required', 'Valentine concert', 'Public lecture',
    'Psychedelic rock night', 'Gin Blossoms tribute', 'Ramadan iftar at the tent', 'Family magic show',
  ]) assert.equal(status(t), 'clear', t);
});

test('one weak word is not enough, two are', () => {
  assert.equal(status('Champagne gold theme'), 'clear');
  assert.equal(status('Lecture, adults only'), 'clear');
  assert.equal(status('Champagne toast, adults only'), 'review');
  assert.equal(status('420 seats left'), 'clear');
});

test('a single strong word decides even with weak ones absent', () => {
  const r = screenEventText({ title: 'Jazz evening', description: 'Free entry. Open bar until 10.' });
  assert.equal(r.status, 'review');
  assert.deepEqual(r.hits.map((h) => [h.label, h.field]), [['open bar', 'description']]);
});

test('Arabic is screened, with attached prefixes and spelling variants', () => {
  assert.equal(status('سهرة مع الخمور'), 'review');
  assert.equal(status('حفلة والبيره مجانا'), 'review');
  assert.equal(status('حفلة والبيرة مجانا'), 'review');
  assert.equal(status('ليلة كازينو'), 'review');
  assert.equal(status('إفطار رمضان في الخيمة'), 'clear');
  assert.equal(status('حفل عائلي في الأوبرا'), 'clear');
});

test('every field is screened, including lists', () => {
  const r = screenEventText({
    title: 'Summer concert',
    highlights: ['Free parking', 'Drinks package included', 'Rum punch'],
    addons: ['VIP lounge'],
  });
  assert.equal(r.status, 'review');
  assert.ok(r.hits.every((h) => h.field === 'highlights'));
});

test('a clear result carries no hits and the rule version', () => {
  const r = screenEventText({ title: 'Kids theatre', description: 'A fun afternoon.' });
  assert.deepEqual(r, { status: 'clear', hits: [], ruleVersion: RULE_VERSION });
});

test('the same word repeated is one finding per field', () => {
  const r = screenEventText({ description: 'beer beer beer beer' });
  assert.equal(r.hits.length, 1);
});

test('declaration: every answer must be an explicit boolean', () => {
  const clean = Object.fromEntries(DECLARATION_KEYS.map((k) => [k, false]));
  assert.equal(readDeclaration(clean).state, 'declared_clean');
  assert.equal(readDeclaration({ ...clean, alcohol: true }).state, 'declared_yes');
  assert.deepEqual(readDeclaration({ ...clean, alcohol: true, gambling: true }).yes, ['alcohol', 'gambling']);
  assert.equal(readDeclaration({ ...clean, drugs: undefined }).state, 'missing');
  assert.equal(readDeclaration({ ...clean, adult: 'false' }).state, 'missing');
  assert.equal(readDeclaration(null).state, 'missing');
});

test('venue names compare in a forgiving form', () => {
  assert.equal(venueKey('The Sol Beach-Bar'), venueKey('sol  beach bar'));
  assert.equal(venueKey('Café Riche'), venueKey('cafe riche'));
  assert.notEqual(venueKey('Sol Beach Bar'), venueKey('Sol Beach'));
});

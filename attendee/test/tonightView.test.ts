import type { TonightCard, TonightFeed } from '../src/api/types';
import { translate } from '../src/lib/i18n';
import {
  bandPick, bandTitle, ctaLabel, filtered, priceLabel, quickFilters, scarcity, whenLabel, whereLabel,
} from '../src/lib/tonightView';

// Tonight's cards (2026-12-04): when, where, how much — in English and Arabic,
// with scarcity only from real stock.

const card = (over: Partial<TonightCard> = {}, place: Partial<TonightCard['tonight']> = {}): TonightCard => ({
  id: 'e1', slug: 'e1', title: 'Stand-up night', comingSoon: false, venue: 'Cairo Jazz Hall', city: 'Cairo',
  venueAddress: null, timezone: 'Africa/Cairo', startsAt: '2026-12-10T19:00:00Z', endsAt: null, isPast: false,
  category: 'comedy', categoryLabel: 'Comedy', coverUrl: null, displayOnly: false, organizer: null,
  fromPriceCents: 25000, currency: 'EGP', availability: null, admissionType: 'general',
  tonight: { section: 'tonight', live: false, ongoing: false, untimed: false, startsInMin: null, cta: 'tickets', ...place },
  ...over,
});

test('when: on now, minutes away, the time, tomorrow, a day', () => {
  expect(whenLabel(card({}, { section: 'soon', live: true }), 'en')).toBe('On now');
  expect(whenLabel(card({}, { section: 'soon', startsInMin: 40 }), 'en')).toBe('In 40 min');
  expect(whenLabel(card({}, { section: 'soon', startsInMin: 40 }), 'ar')).toBe('بعد 40 دقيقة');
  expect(whenLabel(card(), 'en')).toBe('9:00 PM');
  expect(whenLabel(card({}, { section: 'tomorrow' }), 'en')).toBe('Tomorrow · 9:00 PM');
  // A date with no time entered says the day, never "12:00 AM".
  expect(whenLabel(card({ startsAt: '2026-12-09T22:00:00Z' }), 'en')).toBe('Today');
  expect(whenLabel(card({}, { section: 'weekend' }), 'en')).toBe('Thu, Dec 10 · 9:00 PM');
});

test('Arabic times keep Latin digits', () => {
  expect(whenLabel(card(), 'ar')).toMatch(/^9:00\s?م$/);
});

test('how much', () => {
  expect(priceLabel(card(), 'en')).toBe('From EGP 250');
  expect(priceLabel(card({ fromPriceCents: 0 }), 'en')).toBe('Free');
  expect(priceLabel(card({ fromPriceCents: 0 }), 'ar')).toBe('مجاني');
  expect(priceLabel(card({ displayOnly: true }), 'en')).toBe('');
});

test('scarcity only from real stock', () => {
  expect(scarcity(card(), 'en')).toBeNull();
  expect(scarcity(card({ availability: { seatsTotal: 100, seatsAvailable: 12, soldOut: false, sellingFast: true } }), 'en')).toBe('12 left');
  expect(scarcity(card({ availability: { seatsTotal: 500, seatsAvailable: 90, soldOut: false, sellingFast: true } }), 'en')).toBe('Selling fast');
  expect(scarcity(card({ availability: { seatsTotal: null, seatsAvailable: null, soldOut: false } }), 'en')).toBeNull();
  expect(scarcity(card({ availability: { seatsTotal: 10, seatsAvailable: 0, soldOut: true } }), 'en')).toBeNull();
});

test('where, with distance only when measured', () => {
  expect(whereLabel(card(), 'en')).toBe('Cairo Jazz Hall · Cairo');
  expect(whereLabel(card({ distanceKm: 3.4 }), 'ar')).toBe('Cairo Jazz Hall · Cairo · 3.4 كم');
});

test('the button matches the event', () => {
  expect(ctaLabel(card(), 'en')).toBe('Get tickets');
  expect(ctaLabel(card({}, { cta: 'free' }), 'ar')).toBe('احصل على تذكرة مجانية');
});

const feed = (sections: TonightFeed['sections']): TonightFeed => ({
  now: '2026-12-10T16:00:00Z', scope: { kind: 'city', city: 'Cairo', country: 'EG' }, widened: null, sections, total: 0,
});

test('quick filters come from what is on, busiest first', () => {
  const f = feed([{ key: 'tonight', events: [
    card({ id: 'a' }), card({ id: 'b', fromPriceCents: 0, category: 'music', categoryLabel: 'Music' }), card({ id: 'c' }),
  ] }]);
  const q = quickFilters(f);
  expect(q.free).toBe(true);
  expect(q.categories.map((c) => c.slug)).toEqual(['comedy', 'music']);
  expect(filtered(f, { kind: 'free' })[0].events.map((e) => e.id)).toEqual(['b']);
  expect(filtered(f, { kind: 'category', slug: 'film' })).toEqual([]);
});

test('Home\'s band picks the most immediate', () => {
  expect(bandPick(feed([{ key: 'tomorrow', events: [card({ id: 't' })] }]))?.title).toBe('tomorrowIn');
  expect(bandPick(feed([{ key: 'soon', events: [card({ id: 's' })] }, { key: 'tomorrow', events: [card({ id: 't' })] }]))?.events.map((e) => e.id)).toEqual(['s', 't']);
  expect(bandPick(feed([]))).toBeNull();
});

test('every English phrase has an Arabic one', () => {
  // translate falls back to English: a missing Arabic phrase would show English mid-screen.
  for (const k of ['tonight', 'sec_soon', 'step_leave', 'knowBefore', 'fromOrganizer'] as const) {
    expect(translate('ar', k)).not.toBe(translate('en', k));
  }
});

// 2026-12-05 (owner): "Coming up in Everywhere" read wrong.
test('the band heading names a place only when one is chosen', () => {
  const everywhere: TonightFeed = { ...feed([]), scope: { kind: 'everywhere' } };
  const near: TonightFeed = { ...feed([]), scope: { kind: 'near', radiusKm: 50 } };
  expect(bandTitle('comingUpIn', everywhere, 'en')).toBe('Coming up');
  expect(bandTitle('tonightIn', everywhere, 'en')).toBe('Tonight');
  expect(bandTitle('tomorrowIn', everywhere, 'en')).toBe('Tomorrow');
  expect(bandTitle('comingUpIn', everywhere, 'en', 'Toronto')).toBe('Coming up in Toronto');
  expect(bandTitle('comingUpIn', feed([]), 'en')).toBe('Coming up in Cairo');
  expect(bandTitle('comingUpIn', near, 'en')).toBe('Coming up near you');
  expect(bandTitle('comingUpIn', everywhere, 'ar')).toBe('قريبًا');
});

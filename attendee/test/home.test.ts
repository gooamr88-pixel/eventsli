import type { Category, City, EventCard } from '../src/api/types';
import { listedTime } from '../src/lib/format';
import { categoriesWithEvents, categoryCountMap, citiesWithEvents, comingUp, countriesWithEvents, feedWithout, oncePerPage } from '../src/lib/home';

/** Home, poster-first (2026-11-28): what it shows, decided from the events. */
const ev = (id: string, startsAt: string, category: string | null = null, extra: Partial<EventCard> = {}) =>
  ({ id, startsAt, category, isPast: false, ...extra }) as EventCard;
const cat = (slug: string): Category => ({ slug, label: slug, blurb: null, imageUrl: null });

describe('categoriesWithEvents', () => {
  it('keeps only categories with something on, busiest first', () => {
    const out = categoriesWithEvents([cat('bazar'), cat('music'), cat('holiday')], [
      ev('1', '2026-12-01', 'music'), ev('2', '2026-12-02', 'holiday'), ev('3', '2026-12-03', 'holiday'),
    ]);
    expect(out.map((c) => [c.slug, c.count])).toEqual([['holiday', 2], ['music', 1]]);
  });

  // 2026-12-05 (owner): empty categories are hidden, never shown as a stand-in.
  it('shows no category at all when none has events', () => {
    expect(categoriesWithEvents([cat('a'), cat('b')], [])).toEqual([]);
  });

  it('uses the server count when there is one, and drops zeros', () => {
    const counts = categoryCountMap({ music: 3, bazar: 0 }, [ev('1', '2026-12-01', 'holiday')]);
    expect(categoriesWithEvents([cat('bazar'), cat('music'), cat('holiday')], counts).map((c) => [c.slug, c.count])).toEqual([['music', 3]]);
  });

  it('counts the loaded events when the server sends no count, past ones left out', () => {
    const counts = categoryCountMap(null, [ev('1', '2026-12-01', 'music'), ev('2', '2026-11-01', 'bazar', { isPast: true })]);
    expect([...counts.entries()]).toEqual([['music', 1]]);
  });
});

describe('countriesWithEvents', () => {
  it('takes every country the server lists, busiest first — not just CA and US', () => {
    expect(countriesWithEvents({ cities: [], countries: [{ country: 'CA', events: 2 }, { country: 'AU', events: 3 }, { country: 'EG', events: 0 }] }))
      .toEqual([{ country: 'AU', events: 3 }, { country: 'CA', events: 2 }]);
  });

  it('adds them up from the cities on an older server', () => {
    const cities: City[] = [{ city: 'Sydney', country: 'AU', events: 1 }, { city: 'Detroit', country: 'US', events: 2 }, { city: 'Cairo', country: 'EG', events: 1 }];
    expect(countriesWithEvents({ cities }).map((c) => c.country)).toEqual(['US', 'AU', 'EG']);
  });
});

describe('each event once on Home', () => {
  it('keeps an event where it first appears and drops it lower down', () => {
    const [hero, band, popular, near] = oncePerPage(
      [ev('a', ''), ev('b', '')],
      [ev('b', ''), ev('c', '')],
      [ev('a', ''), ev('c', ''), ev('d', ''), ev('d', '')],
      [ev('d', ''), ev('e', '')],
    );
    expect([hero, band, popular, near].map((l) => l.map((e) => e.id))).toEqual([['a', 'b'], ['c'], ['d'], ['e']]);
  });

  it('takes the banner events out of the Tonight feed before it picks', () => {
    const feed = { sections: [{ key: 'next', events: [ev('a', ''), ev('b', '')] }] };
    expect(feedWithout(feed, new Set(['a']))!.sections[0].events.map((e) => e.id)).toEqual(['b']);
  });
});

describe('comingUp', () => {
  const all = [ev('c', '2026-12-31'), ev('a', '2026-12-04'), ev('b', '2026-12-16'), ev('p', '2026-11-01', null, { isPast: true })];

  it('is soonest first, never past, and skips what Trending already shows', () => {
    expect(comingUp(all, [ev('b', '2026-12-16')]).map((e) => e.id)).toEqual(['a', 'c']);
  });

  it('shows everything rather than one lonely row', () => {
    expect(comingUp(all, [ev('a', ''), ev('b', '')]).map((e) => e.id)).toEqual(['a', 'b', 'c']);
  });

  it('never repeats an event', () => {
    expect(comingUp([ev('a', '2026-12-04'), ev('a', '2026-12-04'), ev('b', '2026-12-05')], []).map((e) => e.id)).toEqual(['a', 'b']);
  });
});

it('lists cities with events, busiest first', () => {
  const cities: City[] = [{ city: 'Detroit', country: 'US', events: 1 }, { city: 'Mississauga', country: 'CA', events: 2 }, { city: 'Nowhere', country: 'CA', events: 0 }];
  expect(citiesWithEvents(cities).map((c) => c.city)).toEqual(['Mississauga', 'Detroit']);
});

it('leaves out a midnight that only means "no time was entered"', () => {
  expect(listedTime('2026-12-04T05:00:00Z', 'America/New_York')).toBe('');
  expect(listedTime('2026-12-04T01:00:00Z', 'America/New_York')).toBe('8:00 PM');
});

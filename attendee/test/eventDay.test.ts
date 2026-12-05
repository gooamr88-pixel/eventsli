import {
  arriveBy, daysAway, leaveBy, nextStep, nowAndNext, phaseAt, plan, travelMinutes, type DayInput,
} from '../src/lib/eventDay';

// The Event Day page's clock (2026-12-04): it changes as the day goes on, on
// the EVENT's clock, and a leave-by time is only ever an honest estimate.

const TZ = 'Africa/Cairo';
// Thu 10 Dec 2026, 20:00 Cairo (UTC+2) → 18:00Z. Doors 19:00, ends 23:00.
const SHOW: DayInput = {
  startsAt: '2026-12-10T18:00:00Z',
  endsAt: '2026-12-10T21:00:00Z',
  timezone: TZ,
  doorsOpenAt: '2026-12-10T17:00:00Z',
  lastEntryAt: '2026-12-10T19:30:00Z',
  arriveEarlyMinutes: 30,
};
const at = (iso: string) => Date.parse(iso);

test('the page moves through the day', () => {
  expect(phaseAt(SHOW, at('2026-11-20T10:00:00Z'))).toBe('ahead');
  expect(phaseAt(SHOW, at('2026-12-06T10:00:00Z'))).toBe('soon');
  expect(phaseAt(SHOW, at('2026-12-10T08:00:00Z'))).toBe('today');
  expect(phaseAt(SHOW, at('2026-12-10T17:10:00Z'))).toBe('doors');
  expect(phaseAt(SHOW, at('2026-12-10T18:30:00Z'))).toBe('live');
  expect(phaseAt(SHOW, at('2026-12-10T21:01:00Z'))).toBe('after');
  expect(phaseAt({ ...SHOW, cancelled: true }, at('2026-12-10T18:30:00Z'))).toBe('cancelled');
});

test('"today" is the event\'s today, not the phone\'s', () => {
  // 23:30 Wednesday in Toronto is already Thursday 06:30 in Cairo.
  expect(daysAway(SHOW.startsAt, TZ, at('2026-12-10T04:30:00Z'))).toBe(0);
  expect(phaseAt(SHOW, at('2026-12-10T04:30:00Z'))).toBe('today');
});

test('a date with no time is "today" all day, never live at midnight', () => {
  const dateOnly: DayInput = { startsAt: '2026-12-09T22:00:00Z', endsAt: null, timezone: TZ };
  expect(phaseAt(dateOnly, at('2026-12-10T09:00:00Z'))).toBe('today');
  expect(phaseAt(dateOnly, at('2026-12-10T21:59:00Z'))).toBe('today');
  expect(phaseAt(dateOnly, at('2026-12-10T22:01:00Z'))).toBe('after');
  expect(arriveBy(dateOnly)).toBeNull();
});

test('arrive by: the organizer\'s advice, else the doors, else the start', () => {
  expect(new Date(arriveBy(SHOW)!).toISOString()).toBe('2026-12-10T17:30:00.000Z');
  expect(new Date(arriveBy({ ...SHOW, arriveEarlyMinutes: null })!).toISOString()).toBe('2026-12-10T17:00:00.000Z');
  expect(new Date(arriveBy({ ...SHOW, arriveEarlyMinutes: null, doorsOpenAt: null })!).toISOString()).toBe('2026-12-10T18:00:00.000Z');
});

test('travel is a cautious estimate, and none without a distance', () => {
  expect(travelMinutes(null)).toBeNull();
  expect(travelMinutes(0)).toBe(10);
  expect(travelMinutes(12)).toBe(50); // 12 × 1.35 / 25 h ≈ 39 min + 10
  expect(travelMinutes(1000)).toBe(240);
  expect(leaveBy(SHOW)).toBeNull();
  expect(new Date(leaveBy({ ...SHOW, distanceKm: 12 })!).toISOString()).toBe('2026-12-10T16:40:00.000Z');
});

test('what to do now follows the clock', () => {
  const near = { ...SHOW, distanceKm: 12 };
  expect(nextStep(near, at('2026-12-06T10:00:00Z')).kind).toBe('ready');
  expect(nextStep(near, at('2026-12-10T12:00:00Z'))).toMatchObject({ kind: 'leave' });
  expect(nextStep(near, at('2026-12-10T16:30:00Z'))).toMatchObject({ kind: 'leaveNow' });
  expect(nextStep(SHOW, at('2026-12-10T12:00:00Z'))).toMatchObject({ kind: 'arrive' });
  expect(nextStep(SHOW, at('2026-12-10T17:05:00Z')).kind).toBe('doors');
  // Live, with last entry within the hour and a half: that is what matters.
  expect(nextStep(SHOW, at('2026-12-10T18:10:00Z'))).toMatchObject({ kind: 'lastEntry' });
  expect(nextStep(SHOW, at('2026-12-10T19:40:00Z')).kind).toBe('live');
  expect(nextStep(SHOW, at('2026-12-11T00:00:00Z')).kind).toBe('after');
});

test('the plan is the day in order', () => {
  const items = plan({ ...SHOW, distanceKm: 12 }, [
    { startsAt: '2026-12-10T18:30:00Z', title: 'Main set', location: 'Hall A' },
    { startsAt: null, title: 'Untimed', location: null },
  ]);
  expect(items.map((i) => i.key)).toEqual(['leave', 'doors', 'arrive', 'start', 'schedule', 'lastEntry', 'end']);
  expect(items[0].estimate).toBe(true);
});

test('now and next from the schedule', () => {
  const s = [
    { id: 'a', startsAt: '2026-12-10T18:00:00Z', endsAt: null },
    { id: 'b', startsAt: '2026-12-10T19:00:00Z', endsAt: '2026-12-10T20:00:00Z' },
  ];
  expect(nowAndNext(s, at('2026-12-10T18:20:00Z'))).toEqual({ now: s[0], next: s[1] });
  expect(nowAndNext(s, at('2026-12-10T19:30:00Z'))).toEqual({ now: s[1], next: null });
});

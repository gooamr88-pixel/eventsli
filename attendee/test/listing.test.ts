import {
  addMinutes, contentState, coverType, defaultTimes, detailsProblems, hasProblems, minutesBetween, monthGrid,
  QUARTER_HOURS, stageWords, timeLabel, whenLabel, whenProblems, whereProblems, type Draft,
} from '../src/lib/listing';

/** Post an event from the app (2026-12-05): the wall-clock helpers and the step checks. */
const draft = (over: Partial<Draft> = {}): Draft => ({
  title: 'Community book swap',
  category: 'community',
  description: 'Bring a book, take a book. Tea and good company.',
  startLocal: '2026-12-20T19:00',
  endLocal: '2026-12-20T22:00',
  timezone: 'America/Toronto',
  city: 'Toronto',
  venueName: '',
  venueAddress: '',
  venuePlaceId: null,
  venueLat: null,
  venueLng: null,
  ...over,
});

test('wall-clock arithmetic crosses midnight and month ends', () => {
  expect(addMinutes('2026-12-31T22:00', 180)).toBe('2027-01-01T01:00');
  expect(minutesBetween('2026-12-20T19:00', '2026-12-21T01:30')).toBe(390);
  expect(Number.isNaN(minutesBetween('nope', '2026-12-21T01:30'))).toBe(true);
});

test('labels read like the rest of the app', () => {
  expect(timeLabel('19:00')).toBe('7:00 PM');
  expect(whenLabel('2026-12-20T19:00', '2026-12-20T22:00')).toBe('Sun, Dec 20 · 7:00 PM – 10:00 PM');
  expect(whenLabel('2026-12-20T19:00', '2026-12-21T02:00')).toBe('Sun, Dec 20, 7:00 PM – Mon, Dec 21, 2:00 AM');
});

test('the default is a week out, 7 to 10 pm', () => {
  const d = defaultTimes(new Date(2026, 11, 5, 14, 0));
  expect(d).toEqual({ startLocal: '2026-12-12T19:00', endLocal: '2026-12-12T22:00' });
});

test('a month grid starts on the right weekday', () => {
  const dec = monthGrid(2026, 11);                       // 1 Dec 2026 is a Tuesday
  expect(dec.slice(0, 3)).toEqual([null, null, '2026-12-01']);
  expect(dec.filter(Boolean)).toHaveLength(31);
  expect(QUARTER_HOURS).toHaveLength(96);
  expect(QUARTER_HOURS[77]).toBe('19:15');
});

test('details: name, kind and a real description', () => {
  expect(hasProblems(detailsProblems(draft()))).toBe(false);
  const p = detailsProblems(draft({ title: 'a', category: null, description: 'short' }));
  expect(Object.keys(p).sort()).toEqual(['category', 'description', 'title']);
  expect(p.description).toMatch(/15 more characters/);
});

test('when: an hour ahead at least, ends after it starts, 14 days at most', () => {
  const now = '2026-12-05T12:00';
  expect(hasProblems(whenProblems(draft(), undefined, now))).toBe(false);
  expect(whenProblems(draft({ startLocal: '2026-12-05T12:30', endLocal: '2026-12-05T14:00' }), undefined, now).startLocal).toMatch(/hour/);
  expect(whenProblems(draft({ endLocal: '2026-12-20T18:00' }), undefined, now).endLocal).toMatch(/after/);
  expect(whenProblems(draft({ endLocal: '2027-01-05T19:00' }), undefined, now).endLocal).toMatch(/14 days/);
});

test('where: the city is the one thing required', () => {
  expect(whereProblems(draft())).toEqual({});
  expect(whereProblems(draft({ city: '  ' })).city).toMatch(/near me/);
});

test('the content question: every part answered, and any yes stops it', () => {
  expect(contentState({})).toBe('unanswered');
  expect(contentState({ alcohol: false, gambling: false, adult: false })).toBe('unanswered');
  expect(contentState({ alcohol: false, gambling: false, adult: false, drugs: false })).toBe('clean');
  expect(contentState({ alcohol: true })).toBe('not_allowed');
});

test('status words', () => {
  expect(stageWords('waiting').label).toBe('Waiting for review');
  expect(stageWords('declined').label).toBe('Not approved');
  expect(stageWords('live').tone).toBe('success');
});

test('a cover the server would refuse goes as JPEG', () => {
  expect(coverType('image/png')).toBe('image/png');
  expect(coverType('image/heic')).toBe('image/jpeg');
  expect(coverType(undefined)).toBe('image/jpeg');
});

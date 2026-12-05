import { readFileSync } from 'fs';
import { join } from 'path';

import type { DayGuide, EventDayData } from '../src/api/types';
import { packDay, unpackDay } from '../src/lib/dayCache';
import { CHOICES, FACT_KEYS, factLines, pickText, pickTip, YES_NO } from '../src/lib/guideFacts';
import { translate } from '../src/lib/i18n';
import { arabicFont, arabicFonts } from '../src/ui/theme';

jest.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'file:///docs/',
  readAsStringAsync: jest.fn(),
  writeAsStringAsync: jest.fn(),
  readDirectoryAsync: jest.fn(async () => []),
  deleteAsync: jest.fn(async () => undefined),
}));

/**
 * The Event Day guide in the app (2026-12-04): the same facts as the API, in
 * both languages, and the saved copy only ever read back by its own account.
 */

// The server's list, read from its source so the two can never drift apart.
const backend = readFileSync(join(__dirname, '..', '..', 'backend', 'utils', 'dayGuide.js'), 'utf8');
const factsBlock = backend.slice(backend.indexOf('const FACTS'), backend.indexOf('});', backend.indexOf('const FACTS')));
const serverKeys = [...factsBlock.matchAll(/^\s+(\w+): \{ kind:/gm)].map((m) => m[1]);

test('the app knows every fact the API sends, and no others', () => {
  expect(serverKeys.length).toBeGreaterThan(5);
  expect([...FACT_KEYS].sort()).toEqual([...serverKeys].sort());
});

test('every choice the API allows has words in both languages', () => {
  for (const c of CHOICES) {
    const line = factsBlock.split('\n').find((l) => l.includes(`${c.key}:`))!;
    const values = [...line.slice(line.indexOf('values')).matchAll(/'(\w+)'/g)].map((m) => m[1]);
    expect(Object.keys(c.options).sort()).toEqual(values.sort());
    for (const w of Object.values(c.options)) { expect(w.en).toBeTruthy(); expect(w.ar).toMatch(/[؀-ۿ]/); }
  }
  for (const q of YES_NO) { expect(q.yes.en).toBeTruthy(); expect(q.yes.ar).toMatch(/[؀-ۿ]/); }
});

test('reads the answers as lines: age first, unanswered says nothing, a useless "no" is left out', () => {
  const facts: DayGuide['facts'] = { minAge: 16, prayerArea: false, reEntry: false, familySeating: true, parking: 'paid' };
  const en = factLines(facts, 'en');
  expect(en.map((l) => l.text)).toEqual(['Ages 16+ only', 'Family & women’s seating', 'No re-entry', 'Paid parking']);
  expect(en[0].warn).toBe(true);
  expect(en.find((l) => l.key === 'reEntry')?.warn).toBe(true);
  expect(factLines(facts, 'ar')[0].text).toContain('16+');
  expect(factLines({}, 'en')).toEqual([]);
  expect(factLines(undefined, 'ar')).toEqual([]);
});

test('the organizer\'s words in the reader\'s language, else the other one', () => {
  expect(pickText({ en: 'Smart casual', ar: 'أنيق' }, 'ar')).toBe('أنيق');
  expect(pickText({ en: 'Smart casual', ar: null }, 'ar')).toBe('Smart casual');
  expect(pickText({ en: null, ar: 'أنيق' }, 'en')).toBe('أنيق');
  expect(pickText(undefined, 'en')).toBeNull();
  expect(pickTip({ text: 'Gate B is quicker', textAr: null }, 'ar')).toBe('Gate B is quicker');
});

test('every English line on the new screens has an Arabic one', () => {
  const i18n = readFileSync(join(__dirname, '..', 'src', 'lib', 'i18n.ts'), 'utf8');
  const keys = [...i18n.slice(i18n.indexOf('const en'), i18n.indexOf('const ar')).matchAll(/^\s{2}(\w+):/gm)].map((m) => m[1]);
  expect(keys.length).toBeGreaterThan(30);
  for (const k of keys) {
     
    const ar = translate('ar', k as any);
    expect([k, ar]).not.toEqual([k, k]);
     
    expect([k, ar === translate('en', k as any) && /[a-z]/i.test(ar)]).toEqual([k, false]);
  }
});

test('the Arabic face matches the weight of the Inter one it stands in for, and is loaded at launch', () => {
  expect(arabicFont('Inter_700Bold')).toBe(arabicFonts.bold);
  expect(arabicFont('Inter_400Regular')).toBe(arabicFonts.regular);
  const layout = readFileSync(join(__dirname, '..', 'src', 'app', '_layout.tsx'), 'utf8');
  for (const name of Object.values(arabicFonts)) expect(layout).toContain(name);
});

const day = { event: { id: 'e1' }, guide: null, schedule: [] } as unknown as EventDayData;

test('the saved Event Day page goes back only to the account that saved it', () => {
  const raw = packDay('user-a', day, 500);
  expect(unpackDay(raw, 'user-a')).toEqual({ data: day, savedAt: 500 });
  expect(unpackDay(raw, 'user-b')).toBeNull();
  expect(unpackDay(null, 'user-a')).toBeNull();
  expect(unpackDay('{broken', 'user-a')).toBeNull();
  expect(unpackDay(JSON.stringify({ v: 0, userId: 'user-a', savedAt: 1, data: day }), 'user-a')).toBeNull();
});

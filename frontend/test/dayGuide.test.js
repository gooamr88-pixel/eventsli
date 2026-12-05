import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  FACT_KEYS, YES_NO_FACTS, CHOICE_FACTS, factLines, pick, pickTip, toBody, toForm,
} from '../src/app/lib/dayGuide';

// The Event Day guide's form (2026-12-04). Its answers must be the ones the
// API accepts (backend/utils/dayGuide.js FACTS) — anything else is refused on
// save — and every answer reads in English and Arabic.
describe('event day guide', () => {
  it('asks exactly the answers the API stores', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../../backend/utils/dayGuide.js'), 'utf8');
    const block = src.slice(src.indexOf('const FACTS'), src.indexOf('});', src.indexOf('const FACTS')));
    const apiKeys = [...block.matchAll(/^\s{2}(\w+): \{/gm)].map((m) => m[1]).sort();
    expect([...FACT_KEYS].sort()).toEqual(apiKeys);
    for (const f of CHOICE_FACTS) {
      const line = block.split('\n').find((l) => l.includes(`${f.key}:`));
      for (const o of f.options) expect(line).toContain(`'${o.value}'`);
    }
  });

  it('every answer has English and Arabic', () => {
    for (const f of YES_NO_FACTS) {
      expect(f.yes.en && f.yes.ar).toBeTruthy();
      if (f.no) expect(f.no.en && f.no.ar).toBeTruthy();
    }
    for (const f of CHOICE_FACTS) for (const o of f.options) expect(o.en && o.ar).toBeTruthy();
  });

  it('reads answers as lines and says nothing for "not said"', () => {
    const facts = { familyFriendly: true, prayerArea: false, reEntry: false, minAge: 16, parking: 'free' };
    expect(factLines(facts, 'en').map((l) => l.text)).toEqual([
      'Family-friendly', 'No re-entry', 'Ages 16+ only', 'Free parking',
    ]);
    expect(factLines(facts, 'ar')[0].text).toBe('مناسب للعائلات');
    expect(factLines({}, 'en')).toEqual([]);
  });

  it('falls back to the other language', () => {
    expect(pick({ en: 'Gate B', ar: null }, 'ar')).toBe('Gate B');
    expect(pick({ en: null, ar: 'البوابة ب' }, 'en')).toBe('البوابة ب');
    expect(pickTip({ text: null, textAr: 'تعالوا بدري' }, 'en')).toBe('تعالوا بدري');
  });

  it('round-trips the form and drops empty rows and blanks', () => {
    const guide = {
      doorsOpenAt: '2026-12-10T18:00:00Z', lastEntryAt: null, arriveEarlyMinutes: 30,
      entrance: { en: 'Gate B', ar: null }, dressCode: { en: null, ar: null },
      facts: { food: true }, tips: [{ text: 'Come early', textAr: null }],
    };
    const form = toForm(guide);
    form.tips.push({ text: '  ', textAr: '' });
    form.facts.parking = null;
    expect(toBody(form)).toEqual({
      doorsOpenAt: '2026-12-10T18:00:00Z', lastEntryAt: null, arriveEarlyMinutes: 30,
      entrance: 'Gate B', entranceAr: null, dressCode: null, dressCodeAr: null,
      facts: { food: true }, tips: [{ text: 'Come early', textAr: null }],
    });
  });
});

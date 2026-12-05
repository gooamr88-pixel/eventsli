import type { DayGuide } from '../api/types';
import type { IconName } from '../ui/Icon';
import type { Lang } from './i18n';

/**
 * "Know before you go" as lines a ticket holder reads, in English or Arabic
 * (2026-12-04). The organizer answers yes / no / not said on the dashboard
 * (frontend lib/dayGuide.js, the same words); the keys are the API's
 * (backend/utils/dayGuide.js FACTS) — test/guideFacts.test.ts pins both.
 *
 * Unanswered says nothing. A "no" is shown only where it changes plans (no
 * re-entry, no food on sale), never "no prayer area".
 */

type Words = { en: string; ar: string };
type YesNo = { key: keyof DayGuide['facts']; icon: IconName; yes: Words; no: Words | null };

export const YES_NO: YesNo[] = [
  { key: 'familyFriendly', icon: 'users', yes: { en: 'Family-friendly', ar: 'مناسب للعائلات' }, no: { en: 'Not aimed at families', ar: 'غير موجّه للعائلات' } },
  { key: 'familySeating', icon: 'users', yes: { en: 'Family & women’s seating', ar: 'أماكن للعائلات والسيدات' }, no: null },
  { key: 'accessible', icon: 'user', yes: { en: 'Wheelchair accessible', ar: 'مهيأ للكراسي المتحركة' }, no: { en: 'Not wheelchair accessible', ar: 'غير مهيأ للكراسي المتحركة' } },
  { key: 'prayerArea', icon: 'sparkle', yes: { en: 'Prayer area on site', ar: 'يوجد مصلى' }, no: null },
  { key: 'food', icon: 'cart', yes: { en: 'Food available', ar: 'يتوفر طعام' }, no: { en: 'No food on sale', ar: 'لا يُباع طعام' } },
  { key: 'smokeFree', icon: 'ban', yes: { en: 'Smoke-free', ar: 'ممنوع التدخين' }, no: { en: 'Smoking area available', ar: 'توجد منطقة للتدخين' } },
  { key: 'idRequired', icon: 'card', yes: { en: 'Bring photo ID', ar: 'أحضر بطاقة هوية' }, no: null },
  { key: 'reEntry', icon: 'refresh', yes: { en: 'You can leave and come back', ar: 'يمكنك الخروج والعودة' }, no: { en: 'No re-entry', ar: 'لا يُسمح بالعودة بعد الخروج' } },
];

type Choice = { key: 'parking' | 'bags' | 'payAtStalls'; icon: IconName; options: Record<string, Words> };

export const CHOICES: Choice[] = [
  {
    key: 'parking', icon: 'pin', options: {
      free: { en: 'Free parking', ar: 'موقف سيارات مجاني' },
      paid: { en: 'Paid parking', ar: 'موقف سيارات مدفوع' },
      street: { en: 'Street parking only', ar: 'وقوف في الشارع فقط' },
      none: { en: 'No parking. Take a taxi or ride', ar: 'لا يوجد موقف، استخدم تاكسي' },
    },
  },
  {
    key: 'bags', icon: 'briefcase', options: {
      any: { en: 'Bags allowed', ar: 'مسموح بالحقائب' },
      small: { en: 'Small bags only', ar: 'حقائب صغيرة فقط' },
      none: { en: 'No bags', ar: 'ممنوع الحقائب' },
    },
  },
  {
    key: 'payAtStalls', icon: 'cash', options: {
      cash: { en: 'Cash only on site', ar: 'الدفع نقدًا فقط' },
      card: { en: 'Card only on site', ar: 'الدفع بالبطاقة فقط' },
      both: { en: 'Cash and card on site', ar: 'نقدًا أو بالبطاقة' },
    },
  },
];

export const FACT_KEYS = [...YES_NO.map((f) => f.key), ...CHOICES.map((f) => f.key), 'minAge'];

export type FactLine = { key: string; icon: IconName; text: string; warn?: boolean };

export function factLines(facts: DayGuide['facts'] | undefined, lang: Lang): FactLine[] {
  const f = facts ?? {};
  const out: FactLine[] = [];
  if (typeof f.minAge === 'number') {
    out.push({ key: 'minAge', icon: 'alert', text: lang === 'ar' ? `للأعمار ${f.minAge}+ فقط` : `Ages ${f.minAge}+ only`, warn: true });
  }
  for (const q of YES_NO) {
    const v = f[q.key];
    if (v === true) out.push({ key: q.key, icon: q.icon, text: q.yes[lang], warn: q.key === 'idRequired' });
    else if (v === false && q.no) out.push({ key: q.key, icon: q.key === 'reEntry' ? 'ban' : q.icon, text: q.no[lang], warn: q.key === 'reEntry' });
  }
  for (const c of CHOICES) {
    const v = f[c.key];
    const words = typeof v === 'string' ? c.options[v] : undefined;
    if (words) out.push({ key: c.key, icon: c.icon, text: words[lang] });
  }
  return out;
}

/** The organizer's words in the reader's language, else the other one. */
export function pickText(pair: { en: string | null; ar: string | null } | undefined, lang: Lang): string | null {
  if (!pair) return null;
  return lang === 'ar' ? (pair.ar || pair.en) : (pair.en || pair.ar);
}

export function pickTip(tip: { text: string | null; textAr: string | null }, lang: Lang): string | null {
  return lang === 'ar' ? (tip.textAr || tip.text) : (tip.text || tip.textAr);
}

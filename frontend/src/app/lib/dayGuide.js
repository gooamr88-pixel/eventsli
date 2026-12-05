/**
 * ─────────────────────────────────────────────────────────────────────────────
 * The Event Day guide's answers, as the organizer's form asks them and as a
 * ticket holder reads them — in English and Arabic (2026-12-04).
 *
 * The keys and values MUST match backend/utils/dayGuide.js FACTS: the API
 * refuses anything else. The attendee app carries the same words in
 * attendee/src/lib/i18n.ts; test/dayGuide.test.js pins that the keys agree.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/** Yes/no answers. `yes`/`no` are what a reader sees for each answer. */
export const YES_NO_FACTS = [
  { key: 'familyFriendly', ask: 'Family-friendly', yes: { en: 'Family-friendly', ar: 'مناسب للعائلات' }, no: { en: 'Not aimed at families', ar: 'غير موجّه للعائلات' } },
  { key: 'familySeating', ask: "Family or women's seating area", yes: { en: "Family & women's seating", ar: 'أماكن للعائلات والسيدات' }, no: null },
  { key: 'accessible', ask: 'Wheelchair accessible', yes: { en: 'Wheelchair accessible', ar: 'مهيأ للكراسي المتحركة' }, no: { en: 'Not wheelchair accessible', ar: 'غير مهيأ للكراسي المتحركة' } },
  { key: 'prayerArea', ask: 'Prayer area', yes: { en: 'Prayer area on site', ar: 'يوجد مصلى' }, no: null },
  { key: 'food', ask: 'Food available', yes: { en: 'Food available', ar: 'يتوفر طعام' }, no: { en: 'No food on sale', ar: 'لا يُباع طعام' } },
  { key: 'smokeFree', ask: 'Smoke-free', yes: { en: 'Smoke-free', ar: 'ممنوع التدخين' }, no: { en: 'Smoking area available', ar: 'توجد منطقة للتدخين' } },
  { key: 'idRequired', ask: 'Photo ID checked at the door', yes: { en: 'Bring photo ID', ar: 'أحضر بطاقة هوية' }, no: null },
  { key: 'reEntry', ask: 'Re-entry allowed', yes: { en: 'You can leave and come back', ar: 'يمكنك الخروج والعودة' }, no: { en: 'No re-entry', ar: 'لا يُسمح بالعودة بعد الخروج' } },
];

/** One-of answers. */
export const CHOICE_FACTS = [
  {
    key: 'parking',
    ask: 'Parking',
    options: [
      { value: 'free', en: 'Free parking', ar: 'موقف سيارات مجاني' },
      { value: 'paid', en: 'Paid parking', ar: 'موقف سيارات مدفوع' },
      { value: 'street', en: 'Street parking only', ar: 'وقوف في الشارع فقط' },
      { value: 'none', en: 'No parking. Take a taxi or ride', ar: 'لا يوجد موقف، استخدم تاكسي' },
    ],
  },
  {
    key: 'bags',
    ask: 'Bags',
    options: [
      { value: 'any', en: 'Bags allowed', ar: 'مسموح بالحقائب' },
      { value: 'small', en: 'Small bags only', ar: 'حقائب صغيرة فقط' },
      { value: 'none', en: 'No bags', ar: 'ممنوع الحقائب' },
    ],
  },
  {
    key: 'payAtStalls',
    ask: 'Paying on site',
    options: [
      { value: 'cash', en: 'Cash only on site', ar: 'الدفع نقدًا فقط' },
      { value: 'card', en: 'Card only on site', ar: 'الدفع بالبطاقة فقط' },
      { value: 'both', en: 'Cash and card on site', ar: 'نقدًا أو بالبطاقة' },
    ],
  },
];

export const FACT_KEYS = [...YES_NO_FACTS.map((f) => f.key), ...CHOICE_FACTS.map((f) => f.key), 'minAge'];

export const MAX_TIPS = 8;
export const TIP_MAX = 240;

/**
 * The guide's facts as lines a reader sees, in one language. Unanswered ones
 * say nothing; a "no" with nothing worth saying (no prayer area) is left out.
 */
export function factLines(facts = {}, lang = 'en') {
  const out = [];
  for (const f of YES_NO_FACTS) {
    const v = facts[f.key];
    if (v === true) out.push({ key: f.key, text: f.yes[lang] });
    else if (v === false && f.no) out.push({ key: f.key, text: f.no[lang] });
  }
  if (Number.isInteger(facts.minAge)) {
    out.push({ key: 'minAge', text: lang === 'ar' ? `العمر ${facts.minAge}+ فقط` : `Ages ${facts.minAge}+ only` });
  }
  for (const f of CHOICE_FACTS) {
    const o = f.options.find((x) => x.value === facts[f.key]);
    if (o) out.push({ key: f.key, text: o[lang] });
  }
  return out;
}

/** The text in the reader's language, else the other one. */
export function pick(pair, lang = 'en') {
  if (!pair) return null;
  return lang === 'ar' ? (pair.ar || pair.en || null) : (pair.en || pair.ar || null);
}

export function pickTip(tip, lang = 'en') {
  return lang === 'ar' ? (tip.textAr || tip.text) : (tip.text || tip.textAr);
}

/** The form's state from the API's guide. */
export function toForm(guide) {
  const g = guide || {};
  return {
    doorsOpenAt: g.doorsOpenAt || null,
    lastEntryAt: g.lastEntryAt || null,
    arriveEarlyMinutes: Number.isInteger(g.arriveEarlyMinutes) ? g.arriveEarlyMinutes : null,
    entrance: g.entrance?.en || '',
    entranceAr: g.entrance?.ar || '',
    dressCode: g.dressCode?.en || '',
    dressCodeAr: g.dressCode?.ar || '',
    facts: { ...(g.facts || {}) },
    tips: (g.tips || []).map((t) => ({ text: t.text || '', textAr: t.textAr || '' })),
  };
}

/** The form → the API's PUT body. Empty strings are "not set". */
export function toBody(form) {
  const s = (v) => (String(v || '').trim() ? String(v).trim() : null);
  const facts = {};
  for (const [k, v] of Object.entries(form.facts || {})) {
    if (v === null || v === undefined || v === '') continue;
    facts[k] = v;
  }
  return {
    doorsOpenAt: form.doorsOpenAt || null,
    lastEntryAt: form.lastEntryAt || null,
    arriveEarlyMinutes: form.arriveEarlyMinutes ?? null,
    entrance: s(form.entrance),
    entranceAr: s(form.entranceAr),
    dressCode: s(form.dressCode),
    dressCodeAr: s(form.dressCodeAr),
    facts,
    tips: (form.tips || [])
      .map((t) => ({ text: s(t.text), textAr: s(t.textAr) }))
      .filter((t) => t.text || t.textAr),
  };
}

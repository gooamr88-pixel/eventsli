import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * ENGLISH AND ARABIC, for Tonight and the Event Day page (2026-12-04).
 *
 * The rest of the app is still English and left-to-right (lib/ltr.ts, owner
 * 2026-11-08), so the WHOLE app is not flipped by the phone's language: a
 * half-translated mirror image is what "the direction of the app is terrible"
 * was. Instead the screens built for the going-out guide carry their own
 * words in both languages and lay themselves out right-to-left when Arabic is
 * chosen (`useT().rtl`), with an Arabic typeface (ui/Text `rtl`).
 *
 * THE CHOICE IS THE PERSON'S. English until they pick Arabic — on Tonight,
 * on the Event Day page or in Settings — and remembered on the phone. A phone
 * set to Arabic is offered it once ("اعرض بالعربية"), never switched silently.
 *
 * Times and numbers keep Latin digits in Arabic ("8:00 م"), as Egyptian apps
 * and tickets print them; prices keep the currency code ("EGP 250").
 * ─────────────────────────────────────────────────────────────────────────────
 */

export type Lang = 'en' | 'ar';
const KEY = 'eventsli.app.lang';

type LangState = {
  lang: Lang;
  loaded: boolean;
  load: () => Promise<void>;
  set: (lang: Lang) => void;
};

export const useLang = create<LangState>((set, get) => ({
  lang: 'en',
  loaded: false,
  async load() {
    if (get().loaded) return;
    try {
      const v = await SecureStore.getItemAsync(KEY);
      set({ lang: v === 'ar' ? 'ar' : 'en', loaded: true });
    } catch {
      set({ loaded: true });
    }
  },
  set(lang) {
    set({ lang });
    void SecureStore.setItemAsync(KEY, lang).catch(() => undefined);
  },
}));

/** Whether the phone itself is set to Arabic — for the one-time offer. */
export function phoneIsArabic(): boolean {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale.toLowerCase().startsWith('ar');
  } catch {
    return false;
  }
}

export { hasArabic } from './script';

// ─── The words ──────────────────────────────────────────────────────────────

const en = {
  // Tonight
  tonight: 'Tonight',
  tonightNearYou: 'Tonight near you',
  tonightIn: 'Tonight in {city}',
  tomorrowIn: 'Tomorrow in {city}',
  comingUpIn: 'Coming up in {city}',
  // Home's band with no place chosen, or around the phone (2026-12-05: "Coming
  // up in Everywhere" read wrong).
  comingUp: 'Coming up',
  tomorrowNearYou: 'Tomorrow near you',
  comingUpNearYou: 'Coming up near you',
  tonightLede: 'What’s on now, tonight and this weekend. Book in a tap.',
  seeAll: 'See all',
  all: 'All',
  free: 'Free',
  sec_soon: 'Happening now & soon',
  sec_tonight: 'Later tonight',
  sec_tomorrow: 'Tomorrow',
  sec_weekend: 'This weekend',
  sec_next: 'Coming up',
  onNow: 'On now',
  onToday: 'On today',
  inMin: 'In {n} min',
  inHours: 'In {h} h {m} min',
  today: 'Today',
  tomorrow: 'Tomorrow',
  allDay: 'All day',
  km: '{n} km',
  fromPrice: 'From {price}',
  sellingFast: 'Selling fast',
  left: '{n} left',
  cta_tickets: 'Get tickets',
  cta_seats: 'Choose seats',
  cta_free: 'Get free ticket',
  cta_soldout: 'Sold out',
  cta_info: 'Details',
  widenedCountry: 'Quiet in {city} tonight, so here’s what’s on across {country}.',
  widenedRadius: 'Not much close by, so we looked within {n} km.',
  emptyTitle: 'Nothing on tonight yet',
  emptyBody: 'New events are added every day. Try another city or see everything coming up.',
  browseAll: 'Browse all events',
  changeCity: 'Change city',
  everywhere: 'Everywhere',
  nearYou: 'Near you',
  showInArabic: 'اعرض بالعربية',
  language: 'Language',
  couldNotLoad: 'Couldn’t load. Pull to try again.',
  tryAgain: 'Try again',

  // Event Day
  eventDay: 'Event day',
  yourEventDay: 'Your event day',
  ph_ahead: 'Coming up',
  ph_soon: 'This week',
  ph_today: 'Today',
  ph_doors: 'Doors are open',
  ph_live: 'Happening now',
  ph_after: 'Thanks for coming',
  ph_cancelled: 'Cancelled',
  inDays: 'In {n} days',
  inOneDay: 'Tomorrow',
  startsAt: 'Starts at {time}',
  startsIn: 'Starts in {d}',
  doorsAt: 'Doors open at {time}',
  endsAround: 'Ends around {time}',
  nextStep: 'What to do now',
  step_ready: 'You’re all set. Your tickets open on this phone with no signal, and staff scan them at the door.',
  step_leave: 'Leave around {time} to arrive by {arrive}.',
  step_leaveNow: 'Time to head out. Aim to arrive by {arrive}.',
  step_arrive: 'Plan to arrive by {arrive}.',
  step_doors: 'Doors are open. Have your QR ready{gate}.',
  step_gate: ' at {gate}',
  step_live: 'Enjoy it! Your QR still works if you step out{reentry}.',
  step_live_noreentry: 'Enjoy it! Note: there’s no re-entry once you leave.',
  step_lastEntry: 'Last entry is at {time}. Don’t be late.',
  step_after: 'Hope it was a great night. See what {organizer} has next.',
  step_cancelled: 'This event has been cancelled. Check your email for what happens next, or message the organizer.',
  leaveEstimate: 'Estimate from your distance ({km}). Check traffic in Maps.',
  showQr: 'Show my QR',
  showTickets: 'Show my tickets',
  ticketsN: '{n} tickets',
  ticketOne: '1 ticket',
  yourTickets: 'Your tickets',
  seatLine: 'Section {section} · Row {row} · Seat {seat}',
  table: 'Table {t}',
  seat: 'Seat {s}',
  generalAdmission: 'General admission',
  plan: 'Your plan',
  pl_leave: 'Leave home',
  pl_arrive: 'Arrive by',
  pl_doors: 'Doors open',
  pl_start: 'Starts',
  pl_lastEntry: 'Last entry',
  pl_end: 'Ends',
  gettingThere: 'Getting there',
  directions: 'Directions',
  copyAddress: 'Copy address',
  copied: 'Copied',
  entrance: 'Entrance',
  knowBefore: 'Know before you go',
  dressCode: 'Dress code: {d}',
  minAge: 'Ages {n}+ only',
  fromOrganizer: 'From the organizer',
  tipsBy: 'Tips from {name}',
  messageOrganizer: 'Message the organizer',
  organizerPage: 'More from {name}',
  schedule: 'Schedule',
  nowOn: 'Now',
  upNext: 'Up next',
  findTonight: 'Find something for tonight',
  // The Event Day page always says how fresh it is (2026-12-04): a copy
  // saved on the phone must never pass for the latest word.
  updatedLive: 'Last updated {ago}.',
  updatedChecking: 'Saved on this phone, last updated {ago}. Checking for changes…',
  offlineCopy: 'No connection. Showing the copy saved on this phone, last updated {ago}.',
  agoNow: 'just now',
  agoMin: '{n} min ago',
  agoHours: '{n} h ago',
  noGuide: 'The organizer hasn’t added tips yet. Check back closer to the day.',
  openEventPage: 'Event page',
  addToCalendar: 'Add to calendar',
  eventDayGuide: 'Event day guide',
  eventDayHint: 'When to leave, how to get in, and tips from the organizer',
  openEventDay: 'Open your event day',
  todayOpenDay: 'It’s today! Open your plan',
} as const;

export type Key = keyof typeof en;

const ar: Record<Key, string> = {
  tonight: 'الليلة',
  tonightNearYou: 'الليلة بالقرب منك',
  tonightIn: 'الليلة في {city}',
  tomorrowIn: 'غدًا في {city}',
  comingUpIn: 'قريبًا في {city}',
  comingUp: 'قريبًا',
  tomorrowNearYou: 'غدًا بالقرب منك',
  comingUpNearYou: 'قريبًا بالقرب منك',
  tonightLede: 'ما يحدث الآن والليلة وفي عطلة نهاية الأسبوع. احجز بلمسة.',
  seeAll: 'عرض الكل',
  all: 'الكل',
  free: 'مجاني',
  sec_soon: 'الآن وقريبًا',
  sec_tonight: 'لاحقًا الليلة',
  sec_tomorrow: 'غدًا',
  sec_weekend: 'عطلة نهاية الأسبوع',
  sec_next: 'قريبًا',
  onNow: 'يحدث الآن',
  onToday: 'مستمر اليوم',
  inMin: 'بعد {n} دقيقة',
  inHours: 'بعد {h} س {m} د',
  today: 'اليوم',
  tomorrow: 'غدًا',
  allDay: 'طوال اليوم',
  km: '{n} كم',
  fromPrice: 'من {price}',
  sellingFast: 'يُباع بسرعة',
  left: 'متبقٍ {n}',
  cta_tickets: 'احجز تذاكرك',
  cta_seats: 'اختر مقاعدك',
  cta_free: 'احصل على تذكرة مجانية',
  cta_soldout: 'نفدت التذاكر',
  cta_info: 'التفاصيل',
  widenedCountry: 'الليلة هادئة في {city}، فإليك ما يحدث في {country}.',
  widenedRadius: 'لا يوجد الكثير بالقرب منك، فبحثنا في نطاق {n} كم.',
  emptyTitle: 'لا توجد فعاليات الليلة بعد',
  emptyBody: 'تُضاف فعاليات جديدة كل يوم. جرّب مدينة أخرى أو تصفّح كل الفعاليات القادمة.',
  browseAll: 'تصفّح كل الفعاليات',
  changeCity: 'غيّر المدينة',
  everywhere: 'كل المدن',
  nearYou: 'بالقرب منك',
  showInArabic: 'Show in English',
  language: 'اللغة',
  couldNotLoad: 'تعذّر التحميل. اسحب للمحاولة مرة أخرى.',
  tryAgain: 'حاول مرة أخرى',

  eventDay: 'يوم الفعالية',
  yourEventDay: 'يوم فعاليتك',
  ph_ahead: 'قادمة',
  ph_soon: 'هذا الأسبوع',
  ph_today: 'اليوم',
  ph_doors: 'الأبواب مفتوحة',
  ph_live: 'يحدث الآن',
  ph_after: 'شكرًا لحضورك',
  ph_cancelled: 'أُلغيت',
  inDays: 'بعد {n} أيام',
  inOneDay: 'غدًا',
  startsAt: 'تبدأ الساعة {time}',
  startsIn: 'تبدأ بعد {d}',
  doorsAt: 'تُفتح الأبواب الساعة {time}',
  endsAround: 'تنتهي نحو {time}',
  nextStep: 'ماذا تفعل الآن',
  step_ready: 'كل شيء جاهز. تذاكرك تفتح على هاتفك بدون إنترنت، ويمسحها الفريق عند الباب.',
  step_leave: 'اخرج نحو الساعة {time} لتصل قبل {arrive}.',
  step_leaveNow: 'حان وقت الخروج. حاول أن تصل قبل {arrive}.',
  step_arrive: 'خطّط للوصول قبل {arrive}.',
  step_doors: 'الأبواب مفتوحة. جهّز رمز QR{gate}.',
  step_gate: ' عند {gate}',
  step_live: 'استمتع! رمزك يظل صالحًا إذا خرجت{reentry}.',
  step_live_noreentry: 'استمتع! تنبيه: لا يُسمح بالعودة بعد الخروج.',
  step_lastEntry: 'آخر دخول الساعة {time}. لا تتأخر.',
  step_after: 'نتمنى أنها كانت ليلة رائعة. شاهد ما يقدّمه {organizer} قريبًا.',
  step_cancelled: 'أُلغيت هذه الفعالية. تحقّق من بريدك لمعرفة ما سيحدث بعد ذلك، أو راسل المنظِّم.',
  leaveEstimate: 'تقدير حسب المسافة ({km}). تحقّق من الزحام في الخرائط.',
  showQr: 'اعرض رمز QR',
  showTickets: 'اعرض تذاكري',
  ticketsN: '{n} تذاكر',
  ticketOne: 'تذكرة واحدة',
  yourTickets: 'تذاكرك',
  seatLine: 'القسم {section} · الصف {row} · المقعد {seat}',
  table: 'طاولة {t}',
  seat: 'مقعد {s}',
  generalAdmission: 'دخول عام',
  plan: 'خطتك',
  pl_leave: 'الخروج من البيت',
  pl_arrive: 'الوصول قبل',
  pl_doors: 'فتح الأبواب',
  pl_start: 'البداية',
  pl_lastEntry: 'آخر دخول',
  pl_end: 'النهاية',
  gettingThere: 'الوصول إلى المكان',
  directions: 'الاتجاهات',
  copyAddress: 'نسخ العنوان',
  copied: 'تم النسخ',
  entrance: 'المدخل',
  knowBefore: 'قبل أن تذهب',
  dressCode: 'الزي: {d}',
  minAge: 'للأعمار {n}+ فقط',
  fromOrganizer: 'من المنظِّم',
  tipsBy: 'نصائح من {name}',
  messageOrganizer: 'راسل المنظِّم',
  organizerPage: 'المزيد من {name}',
  schedule: 'البرنامج',
  nowOn: 'الآن',
  upNext: 'التالي',
  findTonight: 'ابحث عن فعالية الليلة',
  updatedLive: 'آخر تحديث {ago}.',
  updatedChecking: 'محفوظ على هذا الهاتف، آخر تحديث {ago}. جارٍ التحقق من التغييرات…',
  offlineCopy: 'لا يوجد اتصال. نعرض النسخة المحفوظة على هذا الهاتف، آخر تحديث {ago}.',
  agoNow: 'الآن',
  agoMin: 'قبل {n} دقيقة',
  agoHours: 'قبل {n} ساعة',
  noGuide: 'لم يضف المنظِّم نصائح بعد. عُد إلينا قبل الموعد.',
  openEventPage: 'صفحة الفعالية',
  addToCalendar: 'أضف إلى التقويم',
  eventDayGuide: 'دليل يوم الفعالية',
  eventDayHint: 'متى تخرج، كيف تدخل، ونصائح المنظِّم',
  openEventDay: 'افتح يوم فعاليتك',
  todayOpenDay: 'اليوم موعدك! افتح خطتك',
};

const DICT: Record<Lang, Record<Key, string>> = { en, ar };

/** One phrase in a language, with {placeholders} filled. */
export function translate(lang: Lang, key: Key, vars?: Record<string, string | number>): string {
  const raw = DICT[lang][key] ?? en[key];
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (_, k: string) => (vars[k] === undefined ? '' : String(vars[k])));
}

/** The words, direction and formatting for the chosen language. */
export function useT() {
  const lang = useLang((s) => s.lang);
  return tools(lang);
}

export function tools(lang: Lang) {
  const rtl = lang === 'ar';
  return {
    lang,
    rtl,
    t: (key: Key, vars?: Record<string, string | number>) => translate(lang, key, vars),
    /** A row that reads in the language's direction. */
    row: (rtl ? 'row-reverse' : 'row') as 'row' | 'row-reverse',
    /** Text that starts at the language's start. */
    start: (rtl ? 'right' : 'left') as 'left' | 'right',
    /** "Forward" chevron. */
    forward: (rtl ? 'chevronLeft' : 'chevronRight') as 'chevronLeft' | 'chevronRight',
  };
}

// ─── Times on the event's clock ─────────────────────────────────────────────

const locale = (lang: Lang) => (lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US');

function fmt(iso: string | number | null | undefined, opts: Intl.DateTimeFormatOptions, lang: Lang, timeZone?: string | null): string {
  if (iso === null || iso === undefined || iso === '') return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return d.toLocaleString(locale(lang), { ...opts, ...(timeZone ? { timeZone } : {}) }).replace(/[  ]/g, ' ');
  } catch {
    try {
      return d.toLocaleString(locale(lang), opts).replace(/[  ]/g, ' ');
    } catch {
      return '';
    }
  }
}

/** "8:00 PM" / "8:00 م" where the event is. */
export function clock(iso: string | number | null | undefined, timeZone: string | null | undefined, lang: Lang): string {
  return fmt(iso, { hour: 'numeric', minute: '2-digit' }, lang, timeZone);
}

/**
 * How long ago the page was fetched, on the PHONE's clock (not the event's):
 * "just now", "12 min ago", "3 h ago", then the day and time ("Wed 7:30 PM").
 */
export function updatedAgo(at: number, lang: Lang, now = Date.now()): string {
  const min = Math.floor(Math.max(0, now - at) / 60_000);
  if (min < 1) return translate(lang, 'agoNow');
  if (min < 60) return translate(lang, 'agoMin', { n: min });
  if (min < 24 * 60) return translate(lang, 'agoHours', { n: Math.floor(min / 60) });
  return fmt(at, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }, lang);
}

/** Exactly midnight on the event's clock — "no time was entered". */
export function isUntimed(iso: string | null | undefined, timeZone: string | null | undefined): boolean {
  if (!iso) return true;
  return fmt(iso, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }, 'en', timeZone) === '00:00';
}

/** "Fri, Dec 5" / "الجمعة، ٥ ديسمبر" (Latin digits). */
export function shortDay(iso: string | null | undefined, timeZone: string | null | undefined, lang: Lang): string {
  return fmt(iso, { weekday: 'short', month: 'short', day: 'numeric' }, lang, timeZone);
}

/** "Thu · 6:05 PM" — the clock line at the top of Tonight, on the phone's own clock. */
export function nowLine(now: number, lang: Lang): string {
  return `${fmt(now, { weekday: 'short' }, lang)} · ${fmt(now, { hour: 'numeric', minute: '2-digit' }, lang)}`;
}

/** "2 d 4 h" / "3 h 20 min" / "12 min" until something. */
export function span(ms: number, lang: Lang): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  const m = min % 60;
  const u = lang === 'ar' ? { d: 'ي', h: 'س', m: 'د' } : { d: 'd', h: 'h', m: 'min' };
  if (d > 0) return `${d} ${u.d} ${h} ${u.h}`;
  if (h > 0) return `${h} ${u.h} ${m} ${u.m}`;
  return `${m} ${u.m}`;
}

/** "EG" → "Egypt" / "مصر". The code itself where the engine has no names. */
export function countryLabel(code: string | null | undefined, lang: Lang): string {
  if (!code) return '';
  try {
    const Names = (Intl as unknown as { DisplayNames?: new (l: string[], o: { type: 'region' }) => { of: (c: string) => string | undefined } }).DisplayNames;
    return (Names ? new Names([lang], { type: 'region' }).of(code.toUpperCase()) : null) ?? code;
  } catch {
    return code;
  }
}

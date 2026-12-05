'use client';

import { useEffect, useMemo, useState } from 'react';
import NavIcon from '../../../../components/shell/NavIcon';
import { Loading, ErrorNotice, Notice } from '../../../../components/Feedback';
import FormError from '../../../../components/forms/FormError';
import { useToast } from '../../../../components/ui/Toast';
import { get, put } from '../../../../utils/apiClient';
import { toIso, toLocalInput, formatEventTime } from '../../../../lib/eventTime';
import {
  YES_NO_FACTS, CHOICE_FACTS, MAX_TIPS, TIP_MAX, factLines, pick, pickTip, toForm, toBody,
} from '../../../../lib/dayGuide';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * EVENT DAY GUIDE — what ticket holders need on the day, from the organizer
 * (2026-12-04, Live Guide plan §6 "Know before you go").
 *
 * It feeds the attendee app's Event Day page (and the event page's "Good to
 * know"): doors, last entry, when to arrive, the entrance, what to expect and
 * the organizer's own tips — the questions that otherwise arrive by phone and
 * WhatsApp on the afternoon of the show.
 *
 * ANSWERS, NOT ESSAYS. Most of the form is yes / no / not said: an answer
 * shows with an icon and in Arabic too without being written twice. Only the
 * entrance, the dress code and the tips are the organizer's words, each with
 * an optional Arabic version; the app shows the reader's language and falls
 * back to the other.
 *
 * Saved on a button, as one guide. The API checks every word against the
 * content rule and says which word, if any, it will not publish.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const ARRIVE = [null, 15, 30, 45, 60, 90, 120];

export default function GuideEditor({ eventId }) {
  const toast = useToast();
  const [loaded, setLoaded] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [form, setForm] = useState(null);
  const [saved, setSaved] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [previewLang, setPreviewLang] = useState('en');
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await get(`/events/${eventId}/day-guide`, { cache: 'no-store' });
        if (cancelled) return;
        setLoaded(data);
        const f = toForm(data.guide);
        setForm(f);
        setSaved(JSON.stringify(toBody(f)));
        setLoadError(null);
      } catch (err) {
        if (!cancelled) setLoadError(err);
      }
    })();
    return () => { cancelled = true; };
  }, [eventId, version]);

  const tz = loaded?.event?.timezone || undefined;
  const dirty = form && saved !== JSON.stringify(toBody(form));

  // Leaving with unsaved words loses them; the browser asks first.
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  if (loadError) return <ErrorNotice error={loadError} onRetry={() => setVersion((v) => v + 1)} />;
  if (!form) return <Loading variant="card" label="Loading the event day guide" />;

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const setFact = (key, value) => setForm((f) => ({ ...f, facts: { ...f.facts, [key]: value } }));
  const setTip = (i, patch) => setForm((f) => ({ ...f, tips: f.tips.map((t, j) => (j === i ? { ...t, ...patch } : t)) }));
  const moveTip = (i, by) => setForm((f) => {
    const tips = [...f.tips];
    const j = i + by;
    if (j < 0 || j >= tips.length) return f;
    [tips[i], tips[j]] = [tips[j], tips[i]];
    return { ...f, tips };
  });

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const data = await put(`/events/${eventId}/day-guide`, toBody(form));
      setLoaded((l) => ({ ...l, guide: data.guide }));
      const f = toForm(data.guide);
      setForm(f);
      setSaved(JSON.stringify(toBody(f)));
      toast.success(data.guide?.hidden ? 'Saved. It stays hidden until Eventsli shows it again.' : 'Saved. Ticket holders see it in the app now.');
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  }

  const start = loaded?.event?.startsAt;
  // Set by an admin (2026-12-04 review), and read from the last load or save.
  const hidden = loaded?.guide?.hidden || null;
  const timesOutdated = Boolean(loaded?.guide?.timesOutdated);
  return (
    <div className="es-guide">
      <div className="fx-stack fx-min0">
        <section className="es-dcard">
          <Head icon="sparkle" title="Event day guide"
            lede="What your ticket holders see in the Eventsli app on the day: when to come, how to get in, what to expect, and your tips. Everything here is optional. Fill in what people usually ask you." />
          {hidden ? (
            <Notice tone="danger" title="Eventsli has hidden this guide">
              <p>Ticket holders and visitors don’t see it until Eventsli shows it again.{hidden.reason ? <> Reason: <strong>{hidden.reason}</strong></> : null}</p>
              <p>Correct what’s wrong and save, then contact Eventsli support to have it checked and shown again.</p>
            </Notice>
          ) : null}
          {timesOutdated ? (
            <Notice tone="warning" title="Your event’s time changed">
              <p>The doors-open or last-entry time you set no longer fits the event’s new date or hours, so ticket holders don’t see it. Set the time again below and save.</p>
            </Notice>
          ) : null}
          <Notice tone="neutral" title="Answer once, in both languages">
            <p>Yes/no answers appear in English and Arabic automatically. For your own words, add an Arabic version if your guests read Arabic. If you don’t, everyone sees the English.</p>
          </Notice>
        </section>

        {/* ── Timing ── */}
        <section className="es-dcard" aria-labelledby="g-time">
          <Head id="g-time" icon="clock" title="Timing" lede={start ? `The event starts ${formatEventTime(start, tz)} (venue time).` : null} />
          <div className="es-guide__grid">
            <label className="fx-stack fx-stack--sm">
              <span className="text-sm font-semibold">Doors open</span>
              <input className="es-input" type="datetime-local"
                value={form.doorsOpenAt ? toLocalInput(form.doorsOpenAt, tz) : ''}
                onChange={(e) => set({ doorsOpenAt: instant(e.target.value, tz) })} />
            </label>
            <label className="fx-stack fx-stack--sm">
              <span className="text-sm font-semibold">Last entry <span className="text-subtle font-normal">(optional)</span></span>
              <input className="es-input" type="datetime-local"
                value={form.lastEntryAt ? toLocalInput(form.lastEntryAt, tz) : ''}
                onChange={(e) => set({ lastEntryAt: instant(e.target.value, tz) })} />
            </label>
            <label className="fx-stack fx-stack--sm">
              <span className="text-sm font-semibold">Ask guests to arrive</span>
              <select className="es-input" value={form.arriveEarlyMinutes ?? ''}
                onChange={(e) => set({ arriveEarlyMinutes: e.target.value === '' ? null : Number(e.target.value) })}>
                {ARRIVE.map((m) => (
                  <option key={String(m)} value={m ?? ''}>{m === null ? 'No advice' : `${m} minutes before the start`}</option>
                ))}
              </select>
            </label>
          </div>
          <p className="text-sm text-subtle">The app uses these to tell each guest when to arrive and when doors open. With your “arrive” advice and their distance, it suggests when to leave.</p>
        </section>

        {/* ── Getting in ── */}
        <section className="es-dcard" aria-labelledby="g-entry">
          <Head id="g-entry" icon="door" title="Getting in" lede="Where to go when they arrive, and what to wear." />
          <Pair label="Entrance" max={160} hint="e.g. Gate B, the north side by the fountain"
            en={form.entrance} ar={form.entranceAr}
            onEn={(v) => set({ entrance: v })} onAr={(v) => set({ entranceAr: v })} />
          <Pair label="Dress code" max={120} hint="e.g. Smart casual"
            en={form.dressCode} ar={form.dressCodeAr}
            onEn={(v) => set({ dressCode: v })} onAr={(v) => set({ dressCodeAr: v })} />
        </section>

        {/* ── Know before you go ── */}
        <section className="es-dcard" aria-labelledby="g-know">
          <Head id="g-know" icon="info" title="Know before you go" lede="Leave anything you’re not sure of as “Not said”. Nothing is shown for it." />
          <ul className="es-guide__facts">
            {YES_NO_FACTS.map((f) => (
              <li key={f.key} className="es-guide__fact">
                <span className="text-sm text-ink">{f.ask}</span>
                <Triple name={f.key} value={form.facts[f.key]} onChange={(v) => setFact(f.key, v)} />
              </li>
            ))}
            <li className="es-guide__fact">
              <span className="text-sm text-ink">Minimum age</span>
              <select className="es-input es-input--sm es-guide__select" value={form.facts.minAge ?? ''}
                onChange={(e) => setFact('minAge', e.target.value === '' ? null : Number(e.target.value))}>
                <option value="">All ages / not said</option>
                {[3, 6, 12, 14, 16, 18, 21].map((a) => <option key={a} value={a}>{a}+</option>)}
              </select>
            </li>
            {CHOICE_FACTS.map((f) => (
              <li key={f.key} className="es-guide__fact">
                <span className="text-sm text-ink">{f.ask}</span>
                <select className="es-input es-input--sm es-guide__select" value={form.facts[f.key] ?? ''}
                  onChange={(e) => setFact(f.key, e.target.value || null)}>
                  <option value="">Not said</option>
                  {f.options.map((o) => <option key={o.value} value={o.value}>{o.en}</option>)}
                </select>
              </li>
            ))}
          </ul>
        </section>

        {/* ── Tips ── */}
        <section className="es-dcard" aria-labelledby="g-tips">
          <Head id="g-tips" icon="bulb" title="Your tips"
            lede="Short, practical, from you. “Parking fills by 7. Use the north lot.” “The show starts on time. Doors close at 8:15.”"
            aside={<span className="es-ovchip">{form.tips.length} / {MAX_TIPS}</span>} />
          {form.tips.length === 0 ? (
            <p className="text-sm text-subtle">No tips yet. One or two good ones beat a long list.</p>
          ) : (
            <ol className="fx-stack fx-stack--sm">
              {form.tips.map((t, i) => (
                 
                <li key={i} className="es-guide__tip">
                  <span className="es-guide__num" aria-hidden="true">{i + 1}</span>
                  <div className="fx-stack fx-stack--sm fx-min0 flex-1">
                    <textarea className="es-input" rows={2} maxLength={TIP_MAX} placeholder="Your tip in English"
                      aria-label={`Tip ${i + 1} in English`} value={t.text} onChange={(e) => setTip(i, { text: e.target.value })} />
                    <textarea className="es-input" rows={2} maxLength={TIP_MAX} placeholder="النصيحة بالعربية (اختياري)" dir="rtl" lang="ar"
                      aria-label={`Tip ${i + 1} in Arabic (optional)`} value={t.textAr} onChange={(e) => setTip(i, { textAr: e.target.value })} />
                  </div>
                  <div className="es-guide__rowctl">
                    <button type="button" className="es-iconbtn" aria-label={`Move tip ${i + 1} up`} disabled={i === 0} onClick={() => moveTip(i, -1)}><NavIcon name="chevronUp" size={18} /></button>
                    <button type="button" className="es-iconbtn" aria-label={`Move tip ${i + 1} down`} disabled={i === form.tips.length - 1} onClick={() => moveTip(i, 1)}><NavIcon name="chevronDown" size={18} /></button>
                    <button type="button" className="es-iconbtn" aria-label={`Remove tip ${i + 1}`} onClick={() => set({ tips: form.tips.filter((_, j) => j !== i) })}><NavIcon name="trash" size={18} /></button>
                  </div>
                </li>
              ))}
            </ol>
          )}
          <button type="button" className="es-btn es-btn--secondary self-start" disabled={form.tips.length >= MAX_TIPS}
            onClick={() => set({ tips: [...form.tips, { text: '', textAr: '' }] })}>
            <NavIcon name="plus" size={18} />Add a tip
          </button>
          <p className="text-xs text-subtle">Tips follow the <a className="text-accent" href="/guidelines" target="_blank" rel="noreferrer">Eventsli guidelines</a>. Nothing about alcohol, gambling, adult content or drugs.</p>
        </section>

        <div className="es-dcard es-pb__bar">
          <span className="es-dform__saved es-pb__note">
            <NavIcon name={dirty ? 'pencil' : 'check'} size={16} />
            {dirty ? 'You have unsaved changes.' : 'Everything is saved.'}
          </span>
          <FormError error={error} />
          <button type="button" className="es-btn es-btn--primary" onClick={save} disabled={saving || !dirty}>
            <NavIcon name="tick" size={18} />{saving ? 'Saving…' : 'Save guide'}
          </button>
        </div>
      </div>

      <aside className="es-guide__side" aria-label="Preview">
        <Preview form={form} tz={tz} start={start} lang={previewLang} onLang={setPreviewLang} />
      </aside>
    </div>
  );
}

/** '7:30 PM' / '7:30 م' on the venue's clock (Latin digits, as the app shows them). */
function clock(iso, tz, lang) {
  if (!iso) return null;
  try {
    return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz }).format(new Date(iso));
  } catch {
    return formatEventTime(iso, tz, { date: false });
  }
}

function instant(value, tz) {
  if (!value) return null;
  const iso = toIso(value, tz);
  return typeof iso === 'string' && iso.endsWith('Z') ? iso : null;
}

function Head({ id, icon, title, lede, aside }) {
  return (
    <div className="es-dcard__head">
      <div className="es-ovcard__head">
        <span className="es-ovcard__glyph" aria-hidden="true"><NavIcon name={icon} size={22} /></span>
        <div className="fx-min0">
          <h2 id={id} className="es-dcard__title">{title}</h2>
          {lede && <p className="es-ovcard__desc">{lede}</p>}
        </div>
      </div>
      {aside}
    </div>
  );
}

/** One piece of the organizer's text, in English and (optionally) Arabic. */
function Pair({ label, hint, max, en, ar, onEn, onAr }) {
  return (
    <div className="es-guide__pair">
      <label className="fx-stack fx-stack--sm">
        <span className="text-sm font-semibold">{label}</span>
        <input className="es-input" maxLength={max} placeholder={hint} value={en} onChange={(e) => onEn(e.target.value)} />
      </label>
      <label className="fx-stack fx-stack--sm">
        <span className="text-sm font-semibold">{label} in Arabic <span className="text-subtle font-normal">(optional)</span></span>
        <input className="es-input" maxLength={max} dir="rtl" lang="ar" value={ar} onChange={(e) => onAr(e.target.value)} />
      </label>
    </div>
  );
}

/** Yes / No / Not said, as one radio group. */
function Triple({ name, value, onChange }) {
  const options = [[true, 'Yes'], [false, 'No'], [null, 'Not said']];
  return (
    <div role="radiogroup" aria-label={name} className="es-guide__triple">
      {options.map(([v, label]) => {
        const on = (value ?? null) === v;
        return (
          <button key={label} type="button" role="radio" aria-checked={on}
            className="es-guide__opt" data-on={on ? 'true' : undefined} onClick={() => onChange(v)}>
            {label}
          </button>
        );
      })}
    </div>
  );
}

/** How the guide reads on a ticket holder's phone, in either language. */
function Preview({ form, tz, start, lang, onLang }) {
  const body = useMemo(() => toBody(form), [form]);
  const facts = factLines(body.facts, lang);
  const ar = lang === 'ar';
  const t = (en, arText) => (ar ? arText : en);
  const time = (iso) => clock(iso, tz, lang);
  const arriveAt = body.arriveEarlyMinutes && start ? new Date(Date.parse(start) - body.arriveEarlyMinutes * 60_000).toISOString() : null;
  const entrance = pick({ en: body.entrance, ar: body.entranceAr }, lang);
  const dress = pick({ en: body.dressCode, ar: body.dressCodeAr }, lang);
  const empty = !body.doorsOpenAt && !arriveAt && !entrance && !dress && facts.length === 0 && body.tips.length === 0;

  return (
    <div className="es-guide__phone-wrap">
      <div className="fx-row items-center justify-between gap-2">
        <span className="text-sm font-semibold">In the app</span>
        <div className="es-guide__triple" role="radiogroup" aria-label="Preview language">
          {[['en', 'English'], ['ar', 'العربية']].map(([k, label]) => (
            <button key={k} type="button" role="radio" aria-checked={lang === k} className="es-guide__opt"
              data-on={lang === k ? 'true' : undefined} onClick={() => onLang(k)}>{label}</button>
          ))}
        </div>
      </div>
      <div className="es-guide__phone" dir={ar ? 'rtl' : 'ltr'} lang={lang}>
        <p className="es-guide__kicker">{t('KNOW BEFORE YOU GO', 'قبل أن تذهب')}</p>
        {empty ? (
          <p className="text-sm text-subtle">{t('Your answers appear here as you fill them in.', 'تظهر إجاباتك هنا أثناء الكتابة.')}</p>
        ) : (
          <>
            {(body.doorsOpenAt || arriveAt || body.lastEntryAt) && (
              <div className="es-guide__times">
                {body.doorsOpenAt && <Stat label={t('Doors', 'فتح الأبواب')} value={time(body.doorsOpenAt)} />}
                {arriveAt && <Stat label={t('Arrive by', 'الوصول قبل')} value={time(arriveAt)} />}
                {body.lastEntryAt && <Stat label={t('Last entry', 'آخر دخول')} value={time(body.lastEntryAt)} />}
              </div>
            )}
            {entrance && <Line icon="door" text={entrance} />}
            {dress && <Line icon="user" text={`${t('Dress code', 'الزي')}: ${dress}`} />}
            {facts.map((f) => <Line key={f.key} icon="check" text={f.text} />)}
            {body.tips.length > 0 && (
              <>
                <p className="es-guide__kicker">{t('FROM THE ORGANIZER', 'من المنظِّم')}</p>
                {body.tips.map((tip, i) => (
                   
                  <p key={i} className="es-guide__ptip">{pickTip(tip, lang)}</p>
                ))}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Stat({ label, value }) {
  return (
    <div className="es-guide__stat">
      <span className="es-guide__statv">{value}</span>
      <span className="es-guide__statl">{label}</span>
    </div>
  );
}

function Line({ icon, text }) {
  return (
    <p className="es-guide__line"><NavIcon name={icon} size={16} /><span>{text}</span></p>
  );
}

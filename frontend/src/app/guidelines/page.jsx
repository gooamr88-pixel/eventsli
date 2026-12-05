/**
 * Content guidelines — the public statement of the content rule.
 *
 * Owner decision, 2026-12-04: events and venues built around alcohol,
 * gambling, sexual or adult content, drugs, or other clearly prohibited
 * activities are not allowed on Eventsli at all. Not listed, not sold, not
 * promoted, not sponsored. The plan is docs/live-guide-plan.html §10.
 *
 * Written from what the software does:
 *   - the organizer's confirmation is the checkbox in
 *     organizer/events/[id]/ReviewActions.jsx (POST /events/:id/content-declaration);
 *   - the automatic check is backend/services/contentReview.js (words in
 *     English and Arabic, the restricted-venue list and, when on, an AI reading);
 *   - "Report this event" is ReportEvent.jsx on every event page
 *     (POST /public/events/:slug/report).
 * When any of those change, this page changes in the same commit and UPDATED moves.
 */
import Link from 'next/link';
import PageHeader from '../components/marketing/PageHeader';
import { CONTACT_EMAIL } from '../lib/siteRoutes';

export const metadata = {
  title: 'Content guidelines',
  description: 'What events can be on Eventsli, what cannot, and how we check.',
};

const UPDATED = '4 December 2026';

const NOT_ALLOWED = [
  ['Alcohol', 'Events whose draw is drinking: wine or beer tastings, brewery and wine festivals, open-bar parties, pub crawls, happy hours, bottle service, and events held at bars, pubs or nightclubs.'],
  ['Gambling', 'Casino nights, poker or card tournaments for money, betting parties, and anything built around wagers.'],
  ['Sexual or adult content', 'Strip shows, adult entertainment, and events sold on sexual content.'],
  ['Drugs', 'Events about or promoting cannabis or any other drug.'],
  ['Anything else clearly prohibited', 'Events that are illegal where they take place, or that promote hatred or violence.'],
];

const ALLOWED = [
  'Concerts, festivals, comedy, theatre, sport and family shows, even in a hall that has a bar, as long as the listing is about the event and not the drinks.',
  'Galas, weddings, Ramadan tents, iftars and suhoors, Christmas and New Year parties, conferences and community gatherings.',
  'A dress code that says “cocktail attire”, or a band with a drink in its name. We judge what an event is built around, not single words.',
];

const linkClass = 'text-accent underline';

function Rows({ rows }) {
  return (
    <dl className="fx-stack fx-stack--sm">
      {rows.map(([what, why]) => (
        <div key={what} className="border-t border-border-base pt-3 first:border-0 first:pt-0">
          <dt className="text-ink">{what}</dt>
          <dd className="max-w-[62ch] text-sm text-muted">{why}</dd>
        </div>
      ))}
    </dl>
  );
}

function Section({ id, title, children }) {
  return (
    <section id={id} className="fx-stack fx-stack--sm" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="text-lg">{title}</h2>
      {children}
    </section>
  );
}

export default function GuidelinesPage() {
  const mail = <a href={`mailto:${CONTACT_EMAIL}`} className={linkClass}>{CONTACT_EMAIL}</a>;
  return (
    <main className="es-mk">
      <PageHeader
        eyebrow="Legal"
        title="Content guidelines"
        lede="Eventsli is a place for going out that anyone, and any family, can trust. Here is what can be on it and what cannot."
      />
      <div className="fx-section fx-section--sm">
      <article className="es-mk-doc fx-stack">
        <p className="text-sm text-subtle">Last updated {UPDATED}</p>

        <section aria-labelledby="rule-h" className="fx-stack fx-stack--sm rounded-lg border border-border-base bg-surface p-4">
          <h2 id="rule-h" className="text-lg">The rule</h2>
          <p className="max-w-[62ch] text-muted">
            Events and venues built around <strong className="text-ink">alcohol, gambling, sexual or adult content, or drugs</strong> are
            not allowed on Eventsli. They can’t be listed, sold, promoted or sponsored here, in any country.
          </p>
        </section>

        <Section id="not-allowed" title="Not allowed">
          <Rows rows={NOT_ALLOWED} />
        </Section>

        <Section id="allowed" title="Allowed">
          <ul className="max-w-[62ch] list-disc fx-stack fx-stack--sm gap-1 pl-5 text-muted">
            {ALLOWED.map((a) => <li key={a}>{a}</li>)}
          </ul>
        </Section>

        <Section id="sponsors" title="Sponsors, add-ons and pictures">
          <p className="max-w-[62ch] text-muted">
            The same rule covers everything that comes with an event: sponsors and their logos, add-ons sold with a
            ticket, the cover picture, the description and the schedule. A drinks package or an alcohol brand as a
            sponsor is not allowed, even on an event that is otherwise fine.
          </p>
        </Section>

        <Section id="how" title="How we check">
          <ul className="max-w-[62ch] list-disc fx-stack fx-stack--sm gap-1 pl-5 text-muted">
            <li><strong className="text-ink">Organizers confirm it.</strong> Before an event can go live, its organizer confirms it is not built around any of the things above.</li>
            <li><strong className="text-ink">We check every event.</strong> When an event is published, and when a live event’s description changes, it is checked automatically in English and Arabic. If something looks like it may break the rule, a person on our team reviews it before it goes live. Most checks take less than a day.</li>
            <li><strong className="text-ink">We keep a list of venues</strong> such as bars, pubs, clubs and casinos. Events there can’t be listed.</li>
            <li><strong className="text-ink">You can tell us.</strong> Every event page has a “Report this event” link. Reports are private: the organizer is not told who reported.</li>
          </ul>
        </Section>

        <Section id="breaks" title="If an event breaks the rule">
          <p className="max-w-[62ch] text-muted">
            We take it down and email the organizer why. If it had sold tickets, it is handled like any cancelled event
            under our <Link href="/terms" className={linkClass}>ticket terms</Link>. Organizers who break the rule again may
            lose their account, as the <Link href="/terms/organizer" className={linkClass}>organizer agreement</Link> allows.
          </p>
        </Section>

        <Section id="questions" title="Not sure?">
          <p className="max-w-[62ch] text-muted">
            Ask us before you publish: {mail}, or our <Link href="/contact" className={linkClass}>contact page</Link>. We would
            rather answer a question than take an event down.
          </p>
        </Section>
      </article>
      </div>
    </main>
  );
}

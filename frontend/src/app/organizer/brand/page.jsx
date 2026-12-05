import NavIcon from '../../components/shell/NavIcon';
import { PageHeader, Panel } from '../../components/ui/Page';
import { BADGES, LOGOS, LOGO_RULES, KIT_ZIP } from '../../components/brand/logoFiles';

export const metadata = {
  title: 'Logos & badges',
  robots: { index: false, follow: false },
};

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * Organizer › Logos & badges (owner, 2026-12-05: "maybe they need it before
 * even creating the event with us").
 *
 * The same files the event's cover screen offers (components/brand/
 * logoFiles.js), on a page of their own in the sidebar's top group, so an
 * organizer can put Eventsli on a poster, a flyer or a post before any event
 * exists. Plain `download` links to static files: no request, no event, no
 * profile needed, and they work from any device.
 *
 *   Web address badges   the logo beside WWW.EVENTSLI.COM, light and dark,
 *                        shown large (scripts/brandBadges.js)
 *   Logos                every logo, transparent PNG and SVG
 *   How to use it        the cover rules, and the whole kit as one zip
 * ─────────────────────────────────────────────────────────────────────────────
 */

function Downloads({ file, primary = false }) {
  return (
    <span className="es-logokit__links">
      <a href={file.png} download className={`es-btn ${primary ? 'es-btn--primary' : 'es-btn--secondary'} es-btn--sm`}>
        <NavIcon name="download" size={16} />{primary ? 'Download PNG' : 'PNG'}<span className="sr-only"> — {file.title}</span>
      </a>
      <a href={file.svg} download className="es-logokit__svg">
        SVG<span className="sr-only"> — {file.title}</span>
      </a>
    </span>
  );
}

export default function OrganizerBrandPage() {
  return (
    <div className="fx-stack">
      <PageHeader
        eyebrow="Your account"
        icon="image"
        title="Logos & badges"
        lede="Put Eventsli on your posters, flyers and social posts. Download them any time, even before you create your first event."
        actions={(
          <a href={KIT_ZIP} download className="es-btn es-btn--primary">
            <NavIcon name="download" size={18} />Download everything (.zip)
          </a>
        )}
      />

      <Panel icon="link" title="Web address badges" description="Our logo with www.eventsli.com, so people know where to get tickets.">
        <ul className="es-brandkit-badges" aria-label="Web address badges">
          {BADGES.map((b) => (
            <li key={b.key} className="es-brandkit-badge">
              <span className="es-brandkit-badge__stage">
                {/* Our own static file; next/image adds nothing to an SVG. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={b.preview} alt={`${b.title}: the Eventsli logo beside www.eventsli.com`} loading="lazy" />
              </span>
              <span className="es-brandkit-badge__foot">
                <span className="fx-min0">
                  <span className="es-logokit__name">{b.title}</span>
                  <span className="es-logokit__use">{b.use}</span>
                </span>
                <Downloads file={b} primary />
              </span>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel icon="image" title="Logos" description="Transparent backgrounds. PNG for Canva, Photoshop and phone apps; SVG for designers and print.">
        <ul className="es-logokit__files" aria-label="Eventsli logo files">
          {LOGOS.map((f) => (
            <li key={f.key} className="es-logokit__file">
              <span className={`es-logokit__preview es-logokit__preview--${f.tone}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={f.preview} alt="" loading="lazy" />
              </span>
              <span className="es-logokit__name">{f.title}</span>
              <span className="es-logokit__use">{f.use}</span>
              <Downloads file={f} />
            </li>
          ))}
        </ul>
      </Panel>

      <Panel icon="info" title="Using our logo" description="Every event cover on Eventsli must include our logo, designed into the picture.">
        <ul className="es-logokit__rules">
          {LOGO_RULES.map((r) => (
            <li key={r}><span aria-hidden="true"><NavIcon name="tick" size={14} /></span>{r}</li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}

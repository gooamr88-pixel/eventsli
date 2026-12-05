/**
 * ─────────────────────────────────────────────────────────────────────────────
 * The Eventsli files organizers download, and the rules for using them — one
 * list, read by the event's cover screen (organizer/events/[id]/LogoKit.jsx)
 * and by Organizer › Logos & badges (organizer/brand), so the two can never
 * offer different files.
 *
 * Every file is in /public/brand: the logos copied from the official kit by
 * scripts/brandDownloads.js, the web address badges drawn by
 * scripts/brandBadges.js (owner, 2026-12-05). Never redrawn by hand.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/** The logo beside "WWW.EVENTSLI.COM" in a rounded box (owner's samples, 2026-12-05). */
export const BADGES = [
  {
    key: 'badge-light',
    title: 'Light badge',
    use: 'For white and light designs: the bottom of a poster, a flyer, a ticket.',
    tone: 'soft',
    preview: '/brand/eventsli-badge-light.svg',
    png: '/brand/eventsli-badge-light.png',
    svg: '/brand/eventsli-badge-light.svg',
  },
  {
    key: 'badge-dark',
    title: 'Dark badge',
    use: 'For photos and dark designs. Stands out on any picture.',
    tone: 'soft',
    preview: '/brand/eventsli-badge-dark.svg',
    png: '/brand/eventsli-badge-dark.png',
    svg: '/brand/eventsli-badge-dark.svg',
  },
];

export const LOGOS = [
  {
    key: 'white',
    title: 'White logo',
    use: 'For photos and dark covers — the one most covers need.',
    tone: 'dark',
    preview: '/brand/eventsli-logo-white-no-tagline.svg',
    png: '/brand/eventsli-logo-white-no-tagline.png',
    svg: '/brand/eventsli-logo-white-no-tagline.svg',
  },
  {
    key: 'white-tagline',
    title: 'White logo with tagline',
    use: 'For dark designs with room for “Discover – Book – Enjoy”.',
    tone: 'dark',
    preview: '/brand/eventsli-logo-white.svg',
    png: '/brand/eventsli-logo-white.png',
    svg: '/brand/eventsli-logo-white.svg',
  },
  {
    key: 'colour',
    title: 'Full-colour logo',
    use: 'For white and light covers.',
    tone: 'light',
    preview: '/brand/eventsli-logo-full-colour-no-tagline.svg',
    png: '/brand/eventsli-logo-full-colour-no-tagline.png',
    svg: '/brand/eventsli-logo-full-colour-no-tagline.svg',
  },
  {
    key: 'mark',
    title: 'E mark',
    use: 'For small corners, where the full logo would be too small to read.',
    tone: 'light',
    preview: '/brand/eventsli-mark.svg',
    png: '/brand/eventsli-mark.png',
    svg: '/brand/eventsli-mark.svg',
  },
  {
    key: 'black',
    title: 'Black logo',
    use: 'For one-colour printing only.',
    tone: 'light',
    preview: '/brand/eventsli-logo-black.svg',
    png: '/brand/eventsli-logo-black.png',
    svg: '/brand/eventsli-logo-black.svg',
  },
];

export const LOGO_RULES = [
  'Place it in a corner, at least a sixth of the cover’s width, so it can be read on a phone.',
  'Leave clear space around it as wide as the yellow ticket — no text or faces inside it.',
  'White logo on photos and dark designs, full-colour on light ones. On a busy photo, put it on a solid patch.',
  'Don’t stretch, rotate, recolour it or add shadows or outlines.',
];

export const KIT_ZIP = '/brand/eventsli-logo-kit.zip';

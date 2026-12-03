/**
 * The Eventsli palette, from the website's tokens (frontend/src/app/globals.css)
 * so the door app and the site are one brand.
 *
 * WHITE, YELLOW AND CORAL since 2026-11-15 (the approved brand sheet). The
 * accent is the website's text-safe coral #D61F2C — the sheet's #FF414B carries
 * white at only 3.44:1 — and the sheet's exact coral and yellow are kept for
 * graphics. Yellow is never text on a light ground. The status colours are the
 * site's, tuned for text on white.
 */
export const colors = {
  coral50: '#fff1f2',
  coral100: '#ffe0e2',
  coral200: '#ffc2c6',
  coral300: '#ff949a',
  coral500: '#ff414b',
  coral600: '#d61f2c',
  coral700: '#b5121e',
  coral800: '#8f0e18',
  sun100: '#fff3c4',
  sun200: '#ffe58a',
  sun300: '#ffd94d',
  sun400: '#ffcc00',
  night: '#111018',
  night800: '#1b1a24',

  accent: '#d61f2c',
  accentPressed: '#b5121e',
  onAccent: '#ffffff',
  // The sheet's yellow, as a FILL with near-black on it (12.5:1).
  highlight: '#ffcc00',
  onHighlight: '#111018',

  // WHITE, as every frame of the app mockup is (2026-11-24: the grey ground,
  // boxed cards and borders read as "crowded" and "cheap"). Soft grey only
  // fills the quiet controls — the search box, an unchosen chip, a stepper.
  bg: '#ffffff',
  bgSunken: '#f5f5f5',
  surface: '#ffffff',
  border: '#eaeaea',
  field: '#f4f4f6',
  fieldBorder: '#f4f4f6',
  // The pale coral behind an accent icon or chip (was the mint wash).
  wash: '#fff1f2',
  borderStrong: '#b8b8c0',
  // Words on a dark ground (the camera, the event cover): the pale yellow.
  onDark: '#ffe58a',
  onDarkMuted: '#c9c8d6',

  text: '#111018',
  muted: '#4a4a55',
  subtle: '#60606b',
  // A hint like "Name, email or ticket number" is information, so it meets the
  // text contrast too (test/contrast.test.ts).
  placeholder: '#5f5f6a',

  success: '#166534',
  successSoft: '#e7f6ec',
  successStrong: '#22a35a',
  warning: '#92400e',
  // The mockup's orange rating figure, deepened to pass as text on white (5.0:1).
  amber: '#b45309',
  warningSoft: '#fdf3e2',
  warningStrong: '#d97706',
  danger: '#b91c1c',
  dangerSoft: '#fdecec',
  dangerStrong: '#dc2626',
  hold: '#60606b',
  holdSoft: '#f1f1f3',
  // The answer icons: a strong glyph on a soft halo.
  successHalo: '#e3f5e9',
  warningGlyph: '#c2610c',
  warningHalo: '#fdeccf',
  dangerGlyph: '#d42c2c',
  dangerHalo: '#fde3e3',
  offline: '#f59e0b',

  camera: '#000000',
  overlay: 'rgba(17, 16, 24, 0.72)',
  white: '#ffffff',
} as const;

/**
 * ONE FAMILY, INTER, for every word in the app (2026-12-02, owner: "UX-UI
 * very terrible, fonts are bad" — headings too heavy, text too small, two
 * families looking mixed; chose Inter). Inter is drawn for phone screens and
 * stays clear at small sizes.
 *
 * Headings are BOLD (700), never ExtraBold or Black: Urbanist 900 (11-24)
 * and then 800 (11-28) both read as shouting. Use these names, never a font
 * string — a name that is not loaded falls back to the system font silently.
 */
export const fonts = {
  display: 'Inter_700Bold',
  displayBold: 'Inter_700Bold',
  displayBlack: 'Inter_800ExtraBold',
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
  mono: 'Menlo',
} as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 8, md: 12, lg: 16, xl: 20, pill: 999 } as const;

/**
 * The type scale, all Inter (2026-12-02). Reading sizes went up one step —
 * body 16, small 15, caption 13 — the owner found the old 15/14/12 hard to
 * read; no reading text is set below 12 (a date badge's month, 11, is the one exception). Line heights are about 1.4–1.5
 * for reading and 1.2–1.3 for headings; large sizes are tracked in slightly,
 * as Inter is meant to be.
 */
export const type = {
  caption: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 18 },
  small: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 21 },
  body: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 24 },
  label: { fontFamily: fonts.semibold, fontSize: 16, lineHeight: 22 },
  // A centred header, a card's own title.
  title: { fontFamily: fonts.display, fontSize: 20, lineHeight: 26, letterSpacing: -0.3 },
  // A SECTION of a page ("Popular Events", "About", "Tickets") — always with
  // the yellow bar (ui/bits Section). A step above a card title and well
  // above the 16pt content under it, so the page's parts stand apart
  // (2026-12-02, owner: "make headings differentiation").
  section: { fontFamily: fonts.display, fontSize: 22, lineHeight: 28, letterSpacing: -0.5 },
  // An event's name on its page and on the Trending banner.
  heading: { fontFamily: fonts.display, fontSize: 24, lineHeight: 30, letterSpacing: -0.4 },
  // The kicker over a section ("NEAR YOU"), coral, spaced capitals.
  overline: { fontFamily: fonts.semibold, fontSize: 12, lineHeight: 16, letterSpacing: 1.2 },
  // A tab's own title: Explore.
  screenTitle: { fontFamily: fonts.display, fontSize: 28, lineHeight: 34, letterSpacing: -0.6 },
  display: { fontFamily: fonts.display, fontSize: 30, lineHeight: 36, letterSpacing: -0.6 },
  hero: { fontFamily: fonts.display, fontSize: 32, lineHeight: 38, letterSpacing: -0.7 },
} as const;

/**
 * The brand's gradients: the night stage (welcome, empty covers, the ticket
 * stub) and the sunset (the Trending glow, the confirmation).
 */
export const gradients = {
  night: ['#111018', '#2a0c1c', '#5c1020'],
  sunset: ['#d61f2c', '#ff414b', '#ff8a3d'],
  sun: ['#ffcc00', '#ffd94d'],
  scrim: ['rgba(17,16,24,0)', 'rgba(17,16,24,0.55)', 'rgba(17,16,24,0.92)'],
} as const;

/** One timing for every press and reveal, so the app moves as one thing. */
export const motion = { press: 0.97, fast: 160, normal: 260 } as const;

export const shadow = {
  card: {
    shadowColor: '#111018',
    shadowOpacity: 0.05,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 1,
  },
  raised: {
    shadowColor: '#111018',
    shadowOpacity: 0.1,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
  // The floating bars: Select Tickets, Continue, the seat selection.
  float: {
    shadowColor: '#111018',
    shadowOpacity: 0.12,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: -4 },
    elevation: 12,
  },
} as const;

/**
 * The shell's icons, drawn as strokes in `currentColor`.
 *
 * `currentColor` is the point: an icon takes the colour of the text beside it,
 * so the active item's icon turns accent with its label and a disabled one
 * fades with it — there is no second colour to keep in step.
 *
 * Always `aria-hidden`. Every icon here sits next to a text label that says
 * the same thing; an icon that is also announced is read twice.
 */
const PATHS = {
  home: ['M3 10.5 12 3l9 7.5', 'M5 9.5V21h14V9.5', 'M10 21v-6h4v6'],
  calendar: ['M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5v12A1.5 1.5 0 0 1 18.5 20h-13A1.5 1.5 0 0 1 4 18.5z', 'M4 9.5h16', 'M8.5 3v4', 'M15.5 3v4'],
  info: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 11v5', 'M12 7.5h.01'],
  ticket: ['M3 8.5A2.5 2.5 0 0 0 5.5 6h13A2.5 2.5 0 0 0 21 8.5v1.6a2 2 0 0 0 0 3.8v1.6a2.5 2.5 0 0 0-2.5 2.5h-13A2.5 2.5 0 0 0 3 15.5v-1.6a2 2 0 0 0 0-3.8z', 'M14 6.5v11'],
  map: ['M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2z', 'M9 4v14', 'M15 6v14'],
  layers: ['M12 3 3 8l9 5 9-5-9-5z', 'M3 13l9 5 9-5', 'M3 17.5 12 22l9-4.5'],
  tag: ['M3 12V4h8l10 10-8 8L3 12z', 'M7.5 8h.01'],
  qr: ['M4 4h6v6H4z', 'M14 4h6v6h-6z', 'M4 14h6v6H4z', 'M14 14h2v2h-2z', 'M18 18h2v2h-2z', 'M18 14h2', 'M14 18v2'],
  receipt: ['M6 3h12v18l-3-2-3 2-3-2-3 2V3z', 'M9 8h6', 'M9 12h6', 'M9 16h3'],
  cash: ['M3 7h18v10H3z', 'M12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z', 'M6 10v4', 'M18 10v4'],
  percent: ['M19 5 5 19', 'M7 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', 'M17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z'],
  users: ['M9.5 11.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M2.5 20.5v-.8a7 7 0 0 1 14 0v.8', 'M16.5 4.2a4 4 0 0 1 0 7.6', 'M21.5 20.5v-.8a6 6 0 0 0-3.6-5.5'],
  shield: ['M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6l-8-3z', 'M9 12l2 2 4-4'],
  scan: ['M4 8V5a1 1 0 0 1 1-1h3', 'M16 4h3a1 1 0 0 1 1 1v3', 'M20 16v3a1 1 0 0 1-1 1h-3', 'M8 20H5a1 1 0 0 1-1-1v-3', 'M4 12h16'],
  bank: ['M3 10 12 4l9 6', 'M5 10v8', 'M9.5 10v8', 'M14.5 10v8', 'M19 10v8', 'M3 21h18'],
  user: ['M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z', 'M4 21v-1a8 8 0 0 1 16 0v1'],
  chart: ['M4 20V10', 'M10 20V4', 'M16 20v-7', 'M22 20H2'],
  check: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M8.2 12.2l2.6 2.6 5-5.6'],
  tick: ['M5 12.5l4.5 4.5L19 7.5'],
  alert: ['M12 3 2.5 20h19L12 3z', 'M12 10v4.5', 'M12 17.5h.01'],
  arrow: ['M4.5 12h14', 'M13 6.5l5.5 5.5-5.5 5.5'],
  /**
   * Direction, as a chevron rather than a text glyph.
   *
   * `↑` and `↓` typed into a button are a font-dependent glyph at a different
   * weight and baseline on every platform — the same argument `close` already
   * makes against `×`. The reorder arrows on every content list used those, so
   * they were the one pair of controls in the product not drawn on this grid.
   */
  chevronUp: ['M6.5 14.5 12 9l5.5 5.5'],
  chevronDown: ['M6.5 9.5 12 15l5.5-5.5'],
  chevronLeft: ['M14.5 6.5 9 12l5.5 5.5'],
  chevronRight: ['M9.5 6.5 15 12l-5.5 5.5'],
  /**
   * A picture. "Page & branding" in the organizer's sidebar asked for `image`,
   * which did not exist — so it fell through to `info` and sat directly under
   * Overview, which really is `info`. Two adjacent items, one glyph.
   */
  image: ['M3 5.5h18v13H3z', 'M3 15l5-4.5 4 3.5 3.5-3 5.5 5', 'M8.5 9.5h.01'],
  // Added for the storefront's search bar. The only magnifier in the app: the
  // header's search affordance and the hero's field are the same idea and must
  // not be two different glyphs.
  search: ['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'M17 17l4 4'],
  play: ['M8.5 5.6a1 1 0 0 1 1.52-.85l9 6.4a1 1 0 0 1 0 1.7l-9 6.4a1 1 0 0 1-1.52-.85z'],
  heart: ['M12 20.3c-1.1-.8-8-5.3-8-10.3A4.7 4.7 0 0 1 12 7.2 4.7 4.7 0 0 1 20 10c0 5-6.9 9.5-8 10.3z'],
  star: ['M12 3.6l2.66 5.4 5.96.87-4.31 4.2 1.02 5.93L12 17.2l-5.33 2.8 1.02-5.93L3.38 9.87l5.96-.87z'],
  // Delete. Distinct from `alert`, which is a warning triangle — using that for
  // a bin makes every destructive control look like a validation message.
  // The "near me" control. A crosshair rather than a map pin: a pin marks
  // a place somebody already chose, a crosshair is the act of finding out
  // where they are, which is what the button does.
  locate: ['M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z', 'M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17z', 'M12 1.5v2.5', 'M12 20v2.5', 'M1.5 12H4', 'M20 12h2.5'],
  // Dismiss. A cross drawn on the same grid as the rest, not a multiplication
  // sign in a text node — that is a font-dependent glyph at a different weight
  // on every platform.
  close: ['M6.5 6.5l11 11', 'M17.5 6.5l-11 11'],
  trash: ['M4 7h16', 'M9.5 7V5.4A1.4 1.4 0 0 1 10.9 4h2.2a1.4 1.4 0 0 1 1.4 1.4V7', 'M6.4 7l.9 12.2a1.5 1.5 0 0 0 1.5 1.4h6.4a1.5 1.5 0 0 0 1.5-1.4L17.6 7', 'M10.2 11v6', 'M13.8 11v6'],
  external: ['M14 4h6v6', 'M20 4l-9 9', 'M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5'],
  pin: ['M12 21.5c4.2-4.2 6.5-7.6 6.5-11a6.5 6.5 0 0 0-13 0c0 3.4 2.3 6.8 6.5 11z', 'M12 13a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z'],
  clock: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 7v5l3 2'],
  sparkle: ['M12 3.2l1.9 5.5 5.5 1.9-5.5 1.9-1.9 5.5-1.9-5.5L4.6 10.6l5.5-1.9z', 'M18.5 16.5l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z'],
  briefcase: ['M3 8h18v12H3z', 'M8 8V5h8v3', 'M3 13h18'],
  settings: ['M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 3h-4l-.5 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6A7 7 0 0 0 5 12c0 .4 0 .8.1 1.2l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2L10 21h4l.5-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z'],
  list: ['M9 6h12', 'M9 12h12', 'M9 18h12', 'M4 6h.01', 'M4 12h.01', 'M4 18h.01'],
  menu: ['M4 7.5h16', 'M4 12h16', 'M4 16.5h11'],
  plus: ['M12 5v14', 'M5 12h14'],
  archive: ['M3 4h18v4H3z', 'M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8', 'M10 12h4'],
  undo: ['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'],
  ban: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M5.6 5.6l12.8 12.8'],
  mail: ['M3 6h18v12H3z', 'M3 7l9 6 9-6'],
  // Book a demo's contact line (2026-11-19).
  phone: ['M6.5 3.5h3l1.5 4.5-2 1.25a11 11 0 0 0 5.75 5.75l1.25-2 4.5 1.5v3a2 2 0 0 1-2 2A15.5 15.5 0 0 1 4.5 5.5a2 2 0 0 1 2-2z'],
  card: ['M3 6h18v12H3z', 'M3 10h18', 'M7 15h4'],
  pause: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M10 9.5v5', 'M14 9.5v5'],
  lock: ['M6 10.5h12a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8.5a1 1 0 0 1 1-1z', 'M8 10.5V7a4 4 0 0 1 8 0v3.5', 'M12 14.5v3'],
  monitor: ['M3 4.5h18v11H3z', 'M8 20h8', 'M12 15.5V20'],
  laptop: ['M5 5.5h14v9.5H5z', 'M2.5 18.5h19'],
  key: ['M7.5 20.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M10.3 13.7 20 4', 'M17 7l2.5 2.5', 'M14.5 9.5l2 2'],
  crown: ['M3.5 8l4.5 4 4-6 4 6 4.5-4-2 9.5h-13z', 'M5.5 21h13'],
  target: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'],
  bulb: ['M9.5 18h5', 'M10.5 21h3', 'M12 3a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.3 1.1 2.1v.1h5v-.1c0-.8.4-1.6 1.1-2.1A6 6 0 0 0 12 3z'],
  cart: ['M3 4h2.5l2.2 11h10.6l2-8H6.6', 'M9.5 20.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2z', 'M17 20.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2z'],
  tablet: ['M6.5 3h11A1.5 1.5 0 0 1 19 4.5v15a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19.5v-15A1.5 1.5 0 0 1 6.5 3z', 'M11 17.5h2'],
  pencil: ['M4 20h4L19 9l-4-4L4 16v4z', 'M13.5 6.5l4 4'],
  eye: ['M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'],
  exit: ['M15 4h4v16h-4', 'M10 16l-4-4 4-4', 'M6 12h10'],
  globe: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M3 12h18', 'M12 3a14 14 0 0 1 0 18', 'M12 3a14 14 0 0 0 0 18'],
  copy: ['M8 8h12v12H8z', 'M4 16V4h12'],
  download: ['M12 3v12', 'M7 10l5 5 5-5', 'M4 21h16'],
  trend: ['M3 17l6-6 4 4 8-8', 'M15 7h6v6'],
  money: ['M12 3v18', 'M17 7.5C17 5.6 14.8 4.5 12 4.5S7 5.6 7 7.5 9.2 10.5 12 11s5 1.6 5 3.5-2.2 3-5 3-5-1.1-5-3'],
  door: ['M5 21V4a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v17', 'M3 21h18', 'M14.5 12h.01'],
  chat: ['M20 11.5a7.5 7.5 0 0 1-11 6.6L4 19.5l1.4-4.3A7.5 7.5 0 1 1 20 11.5z'],
  arrowUpRight: ['M7 17 17 7', 'M8 7h9v9'],
  arrowUp: ['M12 19V5', 'M6 11l6-6 6 6'],
  kebab: ['M11 5.5a1 1 0 1 0 2 0 1 1 0 1 0-2 0', 'M11 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0', 'M11 18.5a1 1 0 1 0 2 0 1 1 0 1 0-2 0'],
  pointer: ['M5 3.5l13 6.2-5.6 1.7-1.8 5.6z', 'M12.4 11.4l5.1 5.1'],
  send: ['M21 3 10.5 13.5', 'M21 3l-6.5 18-4-7.5-7.5-4z'],
  refresh: ['M20 12a8 8 0 1 1-2.3-5.6', 'M20 4v4.5h-4.5'],
  pulse: ['M3 12h4l2.5-6 4 12 2.5-6H21'],
  fileText: ['M6 3h8l4 4v14H6z', 'M14 3v4h4', 'M9 12h6', 'M9 16h6'],
  grid: ['M4 4h7v7H4z', 'M13 4h7v7h-7z', 'M4 13h7v7H4z', 'M13 13h7v7h-7z'],
  sort: ['M7 4v16', 'M4 7l3-3 3 3', 'M17 20V4', 'M14 17l3 3 3-3'],
  filter: ['M4 5h16l-6 7.5V19l-4-2v-4.5z'],
  printer: ['M7 9V3.5h10V9', 'M7 17H4.5A1.5 1.5 0 0 1 3 15.5v-5A1.5 1.5 0 0 1 4.5 9h15a1.5 1.5 0 0 1 1.5 1.5v5a1.5 1.5 0 0 1-1.5 1.5H17', 'M7 14h10v6.5H7z'],
  building: ['M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16', 'M15 10h4a1 1 0 0 1 1 1v10', 'M3 21h18', 'M8 8h3', 'M8 12h3', 'M8 16h3'],
  link: ['M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1', 'M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1'],
  flag: ['M5 21V4', 'M5 4h12l-2.5 4 2.5 4H5'],
  share: ['M18 3.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z', 'M6 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z', 'M18 15.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z', 'M8.2 10.8l7.6-4.1', 'M8.2 13.2l7.6 4.1'],
  bell: ['M6 9.5a6 6 0 1 1 12 0c0 4.5 2 6 2 6H4s2-1.5 2-6z', 'M10 19a2 2 0 0 0 4 0'],
  help: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6', 'M12 17h.01'],
  arrowDown: ['M12 5v14', 'M6 13l6 6 6-6'],
  calendarPlus: ['M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5v12A1.5 1.5 0 0 1 18.5 20h-13A1.5 1.5 0 0 1 4 18.5z', 'M4 9.5h16', 'M8.5 3v4', 'M15.5 3v4', 'M12 12.5v5', 'M9.5 15h5'],
  coins: ['M9 9.5c3.3 0 6-1.1 6-2.5S12.3 4.5 9 4.5 3 5.6 3 7s2.7 2.5 6 2.5z', 'M3 7v4c0 1.4 2.7 2.5 6 2.5', 'M3 11v4c0 1.4 2.7 2.5 6 2.5', 'M15 14.5c3.3 0 6-1.1 6-2.5s-2.7-2.5-6-2.5-6 1.1-6 2.5 2.7 2.5 6 2.5z', 'M9 12v4.5c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5V12'],
  // Event kinds, for the storefront's category chips (2026-11-15).
  music: ['M9 18V5.5l11-2.5v13', 'M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0z', 'M20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z'],
  tent: ['M12 3 2.5 20h19L12 3z', 'M12 3v17', 'M8.5 20 12 13.5l3.5 6.5', 'M12 3 10.5 1.5'],
  ship: ['M3 18c1.5 1.3 3 1.3 4.5 0s3-1.3 4.5 0 3 1.3 4.5 0 3-1.3 4.5 0', 'M4.5 15 3 11h18l-2.5 4', 'M6 11V7.5h9l3 3.5', 'M9.5 7.5V4.5h3v3'],
  masks: ['M3.5 4h8.5v6.5a4.25 4.25 0 0 1-8.5 0V4z', 'M12 8.5h8.5V15a4.25 4.25 0 0 1-8.5 0', 'M6 7.5h.01', 'M9.5 7.5h.01', 'M14.5 12h.01', 'M18 12h.01', 'M6.2 11a2 2 0 0 0 3.1 0', 'M14.7 16.2a2 2 0 0 1 3.1 0'],
  mic: ['M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3z', 'M5.5 11a6.5 6.5 0 0 0 13 0', 'M12 17.5V21', 'M8.5 21h7'],
  film: ['M4 4h16v16H4z', 'M8 4v16', 'M16 4v16', 'M4 8.5h4', 'M4 15.5h4', 'M16 8.5h4', 'M16 15.5h4'],
  ball: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M3.6 9.2c3 1 5 3.8 5.3 11.3', 'M20.4 9.2c-3 1-5 3.8-5.3 11.3', 'M7.6 4.2C8.8 6.1 10.3 7 12 7s3.2-.9 4.4-2.8'],
  food: ['M7 3v18', 'M4.5 3v5a2.5 2.5 0 0 0 5 0V3', 'M17 21V3c-2.2 0-3.5 2.8-3.5 6.5V13H17'],
  dots: ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'],
  // The host tools strip.
  handshake: ['M2.5 11.5 7 7l4 1.5L14 7l7.5 4.5', 'M2.5 11.5l6 6a2 2 0 0 0 2.8 0l.7-.7', 'M21.5 11.5l-6 6a2 2 0 0 1-2.8 0', 'M9.5 14l2 2', 'M12 12l2.5 2.5', 'M14 7l-4 4a1.5 1.5 0 0 0 2.1 2.1L15 10.5'],
  store: ['M4 9 5.5 4h13L20 9', 'M4 9a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0', 'M5 10v10h14V10', 'M10 20v-5h4v5'],
  // The seating map's toolbar and inspector (2026-11-21).
  redo: ['M15 14l5-5-5-5', 'M20 9H9.5a5.5 5.5 0 0 0 0 11H13'],
  hand: ['M8 12.5V6a1.5 1.5 0 0 1 3 0v5', 'M11 10.5V4.5a1.5 1.5 0 0 1 3 0v6', 'M14 10.5V6a1.5 1.5 0 0 1 3 0v7.5a6.5 6.5 0 0 1-6.5 6.5h-.6a6 6 0 0 1-4.6-2.2L3.6 14.2a1.5 1.5 0 0 1 2.3-1.9L8 14.5'],
  minus: ['M5 12h14'],
  expand: ['M4 9V4h5', 'M15 4h5v5', 'M20 15v5h-5', 'M9 20H4v-5'],
  rotate: ['M20 11a8 8 0 1 0-2.3 5.7', 'M20 4v7h-7'],
  magnet: ['M5 4h4v8a3 3 0 0 0 6 0V4h4v8a7 7 0 0 1-14 0z', 'M5 8h4', 'M15 8h4'],
  arc: ['M3 18A12 12 0 0 1 21 18', 'M3 16v4', 'M21 16v4'],
  multi: ['M4 4h6v6H4z', 'M14 14h6v6h-6z', 'M14 4h6v6h-6z', 'M7 14v6', 'M4 17h6'],
};

/**
 * @param {object} props
 * @param {string} [props.className]  for a caller that needs to tone one icon
 *   differently from the text beside it — the empty half of a star rating is
 *   the case this was added for. Everything else should let `currentColor` do
 *   its job.
 * @param {boolean} [props.filled]  paint the shape as well as stroke it. Only
 *   meaningful for the closed shapes (star, heart, play); on an open path like
 *   `arrow` it fills the area the stroke encloses, which is not a thing anyone
 *   wants.
 */
export default function NavIcon({ name, size = 20, className = '', filled = false }) {
  const paths = PATHS[name] || PATHS.info;
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths.map((d) => <path key={d} d={d} />)}
    </svg>
  );
}

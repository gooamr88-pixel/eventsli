#!/usr/bin/env node
/**
 * The attendee app's icons, drawn from the website's logo (owner, 2026-12-02:
 * "App logo use our yellow logo").
 *
 *   node scripts/appIcons.js        (from attendee/)
 *
 * The yellow E ticket — the same paths as the site's logo, read out of
 * frontend/src/app/components/brand/markPath.js — on the brand's near-black,
 * as the website's home-screen icon (frontend/src/app/apple-icon.png). The
 * scanner brackets the icons had until then were the check-in app's look.
 *
 * Writes assets/images/:
 *   icon.png                     1024  iOS + default; no alpha (App Store rule)
 *   android-icon-foreground.png  1024  the card inside Android's safe circle
 *   android-icon-monochrome.png  1024  white card, the E cut out (themed icons)
 *   splash-icon.png              1024  the icon as a rounded tile, for the white splash
 *   notification-icon.png          96  white card on clear, Android's status bar
 *   favicon.png                    48  the web build
 *
 * Needs Google Chrome installed (headless, to draw the SVG) and pngjs.
 * An icon changes with a new store build, never over the air.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { PNG } = require('pngjs');

const APP = path.join(__dirname, '..');
const OUT = path.join(APP, 'assets', 'images');
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'eventsli-icons-'));
const CHROME = process.env.CHROME_PATH || (process.platform === 'win32'
  ? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
  : process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');

const src = fs.readFileSync(path.join(APP, '..', 'frontend', 'src', 'app', 'components', 'brand', 'markPath.js'), 'utf8');
const get = (name) => {
  const m = src.match(new RegExp(`export const ${name} = '([^']+)';`));
  if (!m) throw new Error(`appIcons: no ${name} in markPath.js`);
  return m[1];
};
const FRAME = get('MARK_FRAME');
const INITIAL = get('MARK_INITIAL');
const YELLOW = '#FFCC00';
const INK = '#111018';

/** The card spans x 0..119 and y -98..19 in the mark's own units; centred at `scale`. */
function mark(size, scale, mono = false) {
  const tx = size / 2 - (119 * scale) / 2;
  const ty = size / 2 + 39.5 * scale;
  const body = mono
    ? `<path d="${FRAME} ${INITIAL}" fill="#FFFFFF" fill-rule="evenodd"/>`
    : `<path d="${FRAME}" fill="${YELLOW}"/><path d="${INITIAL}" fill="${INK}"/>`;
  return `<g transform="translate(${tx.toFixed(2)} ${ty.toFixed(2)}) scale(${scale})">${body}</g>`;
}

const JOBS = [
  { file: 'icon.png', size: 1024, opaque: true, svg: (s) => `<rect width="${s}" height="${s}" fill="${INK}"/>${mark(s, 5.1)}` },
  // Android's safe zone is a circle 66% of the canvas: the card's corners stay inside it.
  { file: 'android-icon-foreground.png', size: 1024, svg: (s) => mark(s, 3.6) },
  { file: 'android-icon-monochrome.png', size: 1024, svg: (s) => mark(s, 3.6, true) },
  { file: 'splash-icon.png', size: 1024, svg: (s) => `<rect width="${s}" height="${s}" rx="225" fill="${INK}"/>${mark(s, 5.1)}` },
  // Android's status bar draws only the white shape (2026-12-02); without it the app icon shows as a white square.
  { file: 'notification-icon.png', size: 96, svg: (s) => mark(s, 0.66, true) },
  { file: 'favicon.png', size: 48, svg: (s) => `<rect width="${s}" height="${s}" rx="10" fill="${INK}"/>${mark(s, 0.25)}` },
];

for (const job of JOBS) {
  const html = path.join(WORK, job.file.replace('.png', '.html'));
  const shot = path.join(WORK, job.file);
  fs.writeFileSync(html, '<!doctype html><html><head><style>html,body{margin:0;background:transparent}svg{display:block}</style></head><body>'
    + `<svg xmlns="http://www.w3.org/2000/svg" width="${job.size}" height="${job.size}" viewBox="0 0 ${job.size} ${job.size}">${job.svg(job.size)}</svg></body></html>`);
  execFileSync(CHROME, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
    '--default-background-color=00000000', `--window-size=${job.size},${job.size}`, `--screenshot=${shot}`,
    `file:///${html.split(path.sep).join('/')}`,
  ], { stdio: 'ignore' });
  const png = PNG.sync.read(fs.readFileSync(shot));
  if (png.width !== job.size || png.height !== job.size) throw new Error(`${job.file}: drew ${png.width}x${png.height}`);
  fs.writeFileSync(path.join(OUT, job.file), PNG.sync.write(png, { colorType: job.opaque ? 2 : 6 }));
  console.log(`wrote assets/images/${job.file}`);
}
fs.rmSync(WORK, { recursive: true, force: true });

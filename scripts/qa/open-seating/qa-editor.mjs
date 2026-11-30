// Organizer QA: the map editor's Open seating switch — enable, save, reload, disable.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { launch } from './cdp.mjs';

const require = createRequire('D:/Projects/eventsli/backend/package.json');
const { Client } = require('pg');
const OUT = 'D:/Projects/eventsli/docs/qa/open-seating';
const qa = JSON.parse(fs.readFileSync('D:/Projects/eventsli/backend/scripts/qa-open-seating.local', 'utf8'));
const SITE = 'http://localhost:3001';
const API = 'http://localhost:5001/api/v1';
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const db = new Client({ connectionString: 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' });
await db.connect();
const row = async () => (await db.query(
  `select t.places_open, t.places_min from tables t join venue_maps vm on vm.id = t.venue_map_id where vm.event_id = $1 and t.label = '10'`, [qa.eventId],
)).rows[0];

const page = await launch({ port: 9336 });

async function openEditor() {
  await page.goto(`${SITE}/organizer/events/${qa.eventId}/map`, { wait: 'svg' });
  await page.waitFor(`[...document.querySelectorAll('[aria-label]')].some((e) => /^Table 10, 6 seats/.test(e.getAttribute('aria-label')))`, 45000);
  await sleep(2500);
}
async function selectTable10() {
  await page.click('[aria-label]', /^Table 10, 6 seats/);
  await page.waitFor(`[...document.querySelectorAll('.es-insp__toggle')].some((b) => /Open seating/.test(b.textContent))`, 15000);
}
async function expandOpenSeating() {
  const open = await page.eval(`[...document.querySelectorAll('.es-insp__toggle')].find((b) => /Open seating/.test(b.textContent)).getAttribute('aria-expanded')`);
  if (open !== 'true') await page.click('.es-insp__toggle', /Open seating/);
}
const switchState = () => page.eval(`(() => {
  const lab = [...document.querySelectorAll('label')].find((l) => l.textContent.trim() === 'Sell places, not seats');
  return lab ? document.getElementById(lab.htmlFor).getAttribute('aria-checked') : null;
})()`);
const flip = () => page.eval(`(() => {
  const lab = [...document.querySelectorAll('label')].find((l) => l.textContent.trim() === 'Sell places, not seats');
  document.getElementById(lab.htmlFor).click();
  return true;
})()`);
async function save() {
  await page.click('button', /Save map/);
  await page.waitFor(`![...document.querySelectorAll('button')].some((b) => /Saving…/.test(b.textContent))`, 30000);
  await sleep(1500);
}

try {
  await page.viewport(1440, 1000);
  await page.goto(`${SITE}/`, { wait: 'body' });
  const login = await page.eval(`fetch(${JSON.stringify(`${API}/auth/login`)}, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: ${JSON.stringify(qa.email)}, password: ${JSON.stringify(qa.password)} }) }).then((r) => r.status)`);
  check('organizer signs in', login === 200, String(login));

  await openEditor();
  await page.shot(`${OUT}/08-editor-map.png`);
  const labels = await page.eval(`[...document.querySelectorAll('svg text')].map((t) => t.textContent).join(' | ')`);
  check('editor marks the open tables "Open seating"', (labels.match(/Open seating/g) || []).length >= 2, labels.slice(0, 160));

  // Enable on table 10, smallest booking 3, save.
  await selectTable10();
  await expandOpenSeating();
  check('table 10 starts with numbered seats', (await switchState()) === 'false');
  await flip();
  await page.waitFor(`[...document.querySelectorAll('label')].some((l) => /Smallest booking/.test(l.textContent))`);
  await page.eval(`(() => {
    const lab = [...document.querySelectorAll('label')].find((l) => /Smallest booking/.test(l.textContent));
    const input = document.getElementById(lab.htmlFor) || lab.closest('.es-field, .es-frow, div').querySelector('input');
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    set.call(input, '3');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('blur', { bubbles: true }));
    input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  })()`);
  await sleep(600);
  await page.shot(`${OUT}/09-editor-open-seating-on.png`);
  const panel = await page.eval(`document.querySelector('.es-insp')?.innerText || document.body.innerText`);
  check('the section explains it (places, not sold whole)', /places, each at its own ticket type/.test(panel), '');
  await save();
  const r1 = await row();
  check('saved: table 10 is open, minimum 3', r1?.places_open === true && Number(r1?.places_min) === 3, JSON.stringify(r1));

  // Reload: the setting is still there.
  await openEditor();
  const reloaded = await page.eval(`[...document.querySelectorAll('svg text')].filter((t) => /Open seating/.test(t.textContent)).length`);
  await selectTable10();
  await expandOpenSeating();
  const minAfter = await page.eval(`(() => {
    const lab = [...document.querySelectorAll('label')].find((l) => /Smallest booking/.test(l.textContent));
    return (document.getElementById(lab.htmlFor) || lab.closest('div').querySelector('input')).value;
  })()`);
  await page.shot(`${OUT}/10-editor-after-reload.png`);
  check('after reload: switch on, minimum 3, three tables marked open', (await switchState()) === 'true' && minAfter === '3' && reloaded >= 3, `${await switchState()} / ${minAfter} / ${reloaded}`);

  // The buyer's map sees it at once.
  const map = await (await fetch(`${API}/public/events/${qa.slug}/seat-map`)).json();
  const t10 = map.data.tables.find((t) => t.label === '10');
  const numbered = map.data.seats.filter((s) => s.tableId === t10.id && s.number !== null).length;
  check('buyer map: table 10 now booked by the place, numbers withheld', t10.placesOpen === true && t10.placesMin === 3 && numbered === 0, JSON.stringify({ placesOpen: t10.placesOpen, placesMin: t10.placesMin, numbered }));

  // Disable, save, reload.
  await flip();
  await sleep(400);
  await save();
  const r2 = await row();
  check('saved off: table 10 back to numbered seats', r2?.places_open === false, JSON.stringify(r2));
  await openEditor();
  await selectTable10();
  await expandOpenSeating();
  await page.shot(`${OUT}/11-editor-switched-off.png`);
  check('after reload: switch off', (await switchState()) === 'false');
  const map2 = await (await fetch(`${API}/public/events/${qa.slug}/seat-map`)).json();
  const t10b = map2.data.tables.find((t) => t.label === '10');
  check('buyer map: table 10 has numbered seats again', !t10b.placesOpen && map2.data.seats.filter((s) => s.tableId === t10b.id && s.number !== null).length === 6);

  check('no page errors', page.logs.filter((l) => /EXCEPTION/.test(l)).length === 0, page.logs.slice(0, 4).join(' ;; '));
} catch (err) {
  check('run finished', false, err.message);
  console.log(`PAGE LOGS: ${page.logs.join(' ;; ')}`);
  try { await page.shot(`${OUT}/zz-editor-failure.png`); } catch { /* ignore */ }
} finally {
  fs.writeFileSync(`${OUT}/editor-results.json`, JSON.stringify(results, null, 2));
  await page.close();
  await db.end();
}

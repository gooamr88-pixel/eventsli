// Buyer QA: the seat page on desktop and phone, the open-table card, the basket, checkout.
import fs from 'node:fs';
import { launch } from './cdp.mjs';

const OUT = 'D:/Projects/eventsli/docs/qa/open-seating';
fs.mkdirSync(OUT, { recursive: true });
const qa = JSON.parse(fs.readFileSync('D:/Projects/eventsli/backend/scripts/qa-open-seating.local', 'utf8'));
const SITE = 'http://localhost:3001';
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); };

const page = await launch({ port: 9333 });
try {
  // ── Desktop ──
  await page.viewport(1440, 1000);
  await page.goto(`${SITE}/e/${qa.slug}/seats`, { wait: 'svg' });
  await page.waitFor(`[...document.querySelectorAll('[aria-label]')].some((e) => /Choose table Premium Table 9/.test(e.getAttribute('aria-label')))`, 30000);
  await page.shot(`${OUT}/01-desktop-seat-map.png`);
  const leftLabel = await page.eval(`[...document.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label')).find((l) => /Choose table Premium Table 9/.test(l))`);
  check('open table says how many places are left', /8 places left/.test(leftLabel), leftLabel);
  const numbersAtOpen = await page.eval(`[...document.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label')).filter((l) => /^Seat .*table Premium Table/.test(l)).length`);
  check('no chair at an open table is offered as a seat', numbersAtOpen === 0, `${numbersAtOpen} seat buttons`);

  await page.click('[aria-label]', /^Choose table Premium Table 9/);
  await page.waitFor(`document.querySelector('[role="dialog"]')`);
  await page.shot(`${OUT}/02-desktop-open-table-card.png`);
  const card = await page.eval(`document.querySelector('[role="dialog"]').innerText`);
  check('card names the table and its type', /Premium Table 9/.test(card) && /Premium · open seating/i.test(card), card.split('\n').slice(0, 3).join(' | '));
  check('card shows Min 2, places left, sit anywhere', /Min 2/.test(card) && /8 places left/.test(card) && /Sit anywhere/.test(card));
  check('card shows the ticket type inclusions', /Includes appetizers & dinner/.test(card));
  const startQty = await page.eval(`document.querySelector('[role="dialog"] output').textContent`);
  check('Guests stepper starts at the minimum (2)', startQty === '2', startQty);
  const fewerDisabled = await page.eval(`document.querySelector('[role="dialog"] [aria-label="One fewer"]').disabled`);
  check('cannot go below the minimum', fewerDisabled === true);
  await page.click('[role="dialog"] button', /One more/);
  await page.click('[role="dialog"] button', /Add places/);
  await page.waitFor(`!document.querySelector('[role="dialog"]')`);

  // A numbered seat at an ordinary table.
  await page.click('[aria-label]', /^Seat 1, table 10/);
  await page.shot(`${OUT}/03-desktop-basket-mixed.png`);
  const basket = await page.eval(`document.querySelector('.es-basket')?.innerText || ''`);
  check('basket lists the open-table places', /Premium Table 9/.test(basket) && /3 places · open seating/.test(basket), basket.replace(/\n/g, ' | ').slice(0, 160));
  check('basket lists the numbered seat', /10 · seat 1/i.test(basket));
  check('basket total = 3 × $300 + $150', /\$1,050\.00/.test(basket));

  // Change → the card opens on 3 with Update; set 2.
  await page.click('.es-basket__edit', /Change/);
  await page.waitFor(`document.querySelector('[role="dialog"]')`);
  const changeQty = await page.eval(`document.querySelector('[role="dialog"] output').textContent`);
  const changeBtn = await page.eval(`document.querySelector('.es-tdx__add').innerText`);
  check('Change reopens the card on the chosen number with Update', changeQty === '3' && /Update places/.test(changeBtn), `${changeQty} / ${changeBtn.replace(/\n/g, ' ')}`);
  await page.click('[role="dialog"] button', /One fewer/);
  await page.click('[role="dialog"] button', /Update places/);
  await page.waitFor(`!document.querySelector('[role="dialog"]')`);
  const basket2 = await page.eval(`document.querySelector('.es-basket')?.innerText || ''`);
  check('Update changes the places to 2', /2 places · open seating/.test(basket2) && /\$750\.00/.test(basket2));

  // Remove from the basket, then add back.
  await page.click('.es-basket__x', /Remove Premium Table 9/);
  const basket3 = await page.eval(`document.querySelector('.es-basket')?.innerText || ''`);
  check('Remove takes the places out', !/Premium Table 9/.test(basket3));
  await page.click('[aria-label]', /^Choose table Premium Table 9/);
  await page.waitFor(`document.querySelector('[role="dialog"]')`);
  await page.click('[role="dialog"] button', /Add places/);
  await page.waitFor(`!document.querySelector('[role="dialog"]')`);

  // Continue to checkout: one hold with both.
  await page.click('.es-basket__go', /Proceed to checkout/);
  await page.waitFor(`location.pathname.startsWith('/checkout/')`, 30000);
  await page.waitFor(`/Admits/.test(document.body.innerText)`, 30000);
  await page.shot(`${OUT}/04a-desktop-hold.png`);
  const held = await page.text();
  check('one hold for both: admits 3 (2 places + 1 seat)', /Admits 3 people/.test(held), (held.match(/Admits \d+ people/) || [''])[0]);
  await page.click('button', /Proceed to checkout/);
  await page.waitFor(`/Premium/.test(document.body.innerText)`, 30000);
  await page.shot(`${OUT}/04-desktop-checkout.png`, { full: true });
  const checkout = await page.text();
  check('checkout names the open table, no seat there', /Premium · Table Premium Table 9/.test(checkout) && !/Premium Table 9[^\n]*Seat/.test(checkout));
  check('checkout keeps the numbered seat elsewhere', /Regular/.test(checkout));
  fs.writeFileSync(`${OUT}/checkout-url.txt`, await page.eval('location.href'));

  // ── Phone ──
  // Phone width; clicks rather than emulated touch (headless touch taps do not reach the map).
  await page.viewport(390, 844, false);
  await page.goto(`${SITE}/e/${qa.slug}/seats`, { wait: 'svg' });
  await page.waitFor(`[...document.querySelectorAll('[aria-label]')].some((e) => /table Premium Table 9/i.test(e.getAttribute('aria-label')))`, 30000);
  await page.shot(`${OUT}/05-phone-seat-map.png`);
  // The desktop hold is in this browser's cart: the page starts with it.
  const restored = await page.eval(`document.querySelector('.es-seatpage__bar')?.innerText || ''`);
  check('cart restores the mixed booking (places + seat)', /Premium Table 9/.test(restored) && /2 places/.test(restored) && /10 · seat 1/i.test(restored), restored.replace(/\n/g, ' | ').slice(0, 200));
  await new Promise((r) => setTimeout(r, 3000)); // let the map finish loading
  await page.click('[aria-label]', /^Choose table Premium Table 8/);
  await page.waitFor(`document.querySelector('[role="dialog"]')`);
  await page.shot(`${OUT}/06-phone-open-table-card.png`);
  await page.click('[role="dialog"] button', /Add places/);
  await page.waitFor(`!document.querySelector('[role="dialog"]')`);
  await page.eval('window.scrollTo(0, document.body.scrollHeight)');
  await new Promise((r) => setTimeout(r, 500));
  await page.shot(`${OUT}/07-phone-selection-bar.png`);
  const bar = await page.eval(`document.querySelector('.es-seatpage__bar')?.innerText || ''`);
  check('phone bar lists each table’s places with Change', /Premium Table 8/.test(bar) && /Premium Table 9/.test(bar) && /Change/.test(bar), bar.replace(/\n/g, ' | ').slice(0, 220));
  check('phone bar total = 4 × $300 + $150', /\$1,350\.00/.test(bar));

  check('no page errors', page.logs.filter((l) => /EXCEPTION/.test(l)).length === 0, page.logs.slice(0, 5).join(' ;; '));
} catch (err) {
  check('run finished', false, err.message);
  console.log(`PAGE LOGS: ${page.logs.join(' ;; ')}`);
  try { await page.shot(`${OUT}/zz-buyer-failure.png`); } catch { /* ignore */ }
} finally {
  fs.writeFileSync(`${OUT}/buyer-results.json`, JSON.stringify(results, null, 2));
  await page.close();
}

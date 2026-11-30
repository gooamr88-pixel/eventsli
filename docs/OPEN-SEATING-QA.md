# Open Seating — pre-deployment QA report (2026-11-30)

Nothing is committed, migrated or deployed. The open-tables feature itself is committed (a7ec368). Everything below the "Fixed during QA" line is uncommitted.

---

## Round 2 (2026-11-30): production status, a clean re-run, a Stripe payment, device prep, file map

### Production migration status — not run: the owner must run it

This PC has no SSH key or credentials for the server (see `docs/PRODUCTION-ROLLOUT.md`), so the status is **unknown**.

The committed checker (`origin/main`, a7ec368) already looks for all four new migrations. Run this on the VPS, in the repository folder. It only reads: `git fetch` changes no files, and the checker uses a READ ONLY transaction that is rolled back.

```bash
git fetch origin
git show origin/main:backend/scripts/migration-gap.js > backend/scripts/migration-gap.check.js
cd backend && node scripts/migration-gap.check.js; rm scripts/migration-gap.check.js
```

The output ends with `MISSING (n), in apply order:` and lists them, or says nothing is missing.

- Expected missing, if production is as of the last deploy: `20261224090000_log_management`, `20261225090000_offline_archive_delete`, `20261226090000_offline_net_once`, `20261227090000_open_tables`, plus anything older that it lists.
- **If it stops with "current transaction is aborted"**, production has no `schema_migrations` table. That is a flaw in the committed checker, found today and fixed in the uncommitted `backend/scripts/migration-gap.js` (a savepoint). Commit that first, or run the fixed file the same way.

### Backend suites on a cleaned local database

Cleaned first, local only: **1,047** published events left behind by test runs (organizers with `@eventsli-test.invalid` emails) were archived, and expired holds were released. 10 real local events remain published.

| Suite | Result | Classification |
|---|---|---|
| Backend unit | **889 / 890** | 1 pre-existing failure: `venueStudio` "venue size (layout.world)". It already failed before this work, from the uncommitted `venueStudio.js` change at the start of the session |
| Backend integration | **673 / 674, 0 failures** | 1 skipped: "blurred cover" needs local Storage, which doesn't run on this PC |
| Frontend | 1507 / 1507 (+2 new) | — |
| Attendee app | 85 / 85 | — |

There are **no regressions**. The earlier `nearbyEvents` failure is gone; it was leftover data, as diagnosed.

### Stripe test checkout: places + numbered seats — 16/16

Script: `scripts/qa/open-seating/qa-stripe-mixed.mjs`. It refuses anything but an `sk_test_` key. Run against a backend with card payments on in test mode: launch entry `backend-stripe-test`, with placeholder webhook secrets.
- **Hold:** 2 places at Premium Table 9 + seat 1 at table 10, one reservation of 3 tickets.
- **Quote:** "Premium · Table Premium Table 9 × 2" and "Regular × 1". Holder slots name the table only.
- **Payment:** paid on Stripe's Sandbox page (screenshots 12a and 12) with Stripe's published test card. The page showed "3 admissions", $772.71.
- **Order:** `paid`, channel `stripe`, `direct` charge, 3 tickets, subtotal $750, commission $11.25 (1.5%).
- **Stripe:** the PaymentIntent `succeeded` for **77271** cents (= the order total). Application fee **1125** (= the commission).
- **Inventory:** the 3 seats are `sold`. Premium Table 9 went from **8 to 6** places left; seat 1 at table 10 is taken.
- **Tickets:** 2 × "Premium Table 9" with **no seat** (Lina, Azeez), and 1 × "Table 10 · Seat 1" (Omar). Each carries its holder's name. No seat number appears anywhere in the open-table tickets.
- The success page (screenshot 13) shows the same thing. The details are in `docs/qa/open-seating/stripe-mixed-order.json` (test-mode IDs).

Found on the success page and fixed (uncommitted):
- **Every named ticket printed "Name:" twice.** This predates open seating: `PrintableTicket` printed the name and also took it from `ticketFacts`. Covered by `test/printableTicket.test.jsx`.

Seen but not a product problem:
- **QR images were blank in this local setup only.** The API sends `Cross-Origin-Resource-Policy: same-origin`, and locally the site (3001) and API (5001) are different origins. In production both are `eventsli.com`. The QR endpoint itself returned a valid PNG for each ticket.

### Android real-device test — ready, steps written

See `docs/ANDROID-OPEN-SEATING-DEVICE-TEST.md`.
- Store and preview builds point at production, which doesn't have open seating yet. So the phone uses a **development build** against this PC's backend over Wi-Fi (192.168.1.2:5001).
- There's no Android SDK on this PC. If the phone has no development build, the owner runs `npx eas-cli build --profile development --platform android`. Nothing native changed in this work.
- The guide covers the commands, firewall rules and `.env.local`, plus 15 numbered checks, including real touch on an open table and a 4242 payment.

### Which files belong to this feature (uncommitted, against a7ec368)

**Open seating: QA fixes and the app flow** (one commit):
- website:
  - `frontend/src/app/hooks/useReservation.js`, which sent places without the numbered seats
  - `frontend/src/app/e/[slug]/seats/SeatPicker.jsx` and `SelectionBar.jsx`, for the phone bar's place rows
  - `frontend/src/app/organizer/events/[id]/map/TablePanel.jsx` (wording)
  - `frontend/test/holdHeaders.test.jsx`
- backend:
  - `backend/controllers/checkoutController.js` and `backend/services/ticketHolders.js`, which named a seat at open tables. `ticketHolders.js` also carries the general-admission order fix.
  - `backend/test/integration/openTables.test.js` (+5 tests, archives its leftovers)
  - `backend/test/integration/ticketHolders.test.js`
- app:
  - `attendee/src/api/endpoints.ts`, `attendee/src/api/types.ts`
  - `attendee/src/app/event/[slug]/seats.tsx`
  - `attendee/src/seating/{model.ts, SeatMapView.tsx, SeatList.tsx}`
  - new `places.ts` and `PlacesSheet.tsx`
  - new `attendee/test/openSeating.test.tsx`

**Separate fixes found during QA** (better as their own commits):
- `backend/scripts/migration-gap.js`: the savepoint, so a missing `schema_migrations` table doesn't abort the check
- `frontend/src/app/checkout/PrintableTicket.jsx` and new `frontend/test/printableTicket.test.jsx`: the name printed twice

**QA tooling and evidence** (commit if you want them kept):
- `backend/scripts/qa-open-seating.js` (local only; its credentials go in a git-ignored `.local` file)
- `scripts/qa/open-seating/*.mjs`
- `docs/OPEN-SEATING-QA.md`, `docs/ANDROID-OPEN-SEATING-DEVICE-TEST.md`
- `docs/qa/open-seating/*` (15 screenshots and 4 result files)

**Not this feature. Leave out:**
- `.claude/launch.json`: my local `backend-stripe-test` entry; saving it also reformatted the file
- `presentation/Eventsli_Platform_Book.pdf`, `presentation/Eventsli_Platform_Book_AR.pdf`, `presentation/Eventsli_3D_Showtime.mp4`, `presentation/archive/`: yours, changed outside this work
- `backend/services/venueStudio.js` was modified at the start of the session and later committed by you. Its unit test still fails, which is the pre-existing failure above.

---

## 1. Browser QA — done, with screenshots

Method: a local "Sahara Night (QA)" event made by `backend/scripts/qa-open-seating.js`.
- It runs on the local database only, and refuses anything else.
- The QA organizer's login is in `backend/scripts/qa-open-seating.local`, which is git-ignored.
- The event has two open tables (min 2) and four numbered tables.

The scripts drove the Chromium that Playwright already had on this PC, headless, over the DevTools protocol. They are in `scripts/qa/open-seating/`, need no new packages, and leave your own browser pane alone.

Screenshots are in `docs/qa/open-seating/`:

| File | What it shows |
|---|---|
| `01-desktop-seat-map.png` | Buyer map: open tables say "8 left" and draw no chair numbers |
| `02-desktop-open-table-card.png` | The card: Premium · open seating, Min 2 · 8 places left · Sit anywhere, inclusions, $300 per person, Guests from 2, Add places $600 |
| `03-desktop-basket-mixed.png` | Basket: Premium Table 9 · 3 places (with Change) + table 10 · seat 1; $1,050 |
| `04a-desktop-hold.png` | One hold for both: "Admits 3 people" |
| `04-desktop-checkout.png` | Checkout: "Premium · Table Premium Table 9", no seat at the open table |
| `05-phone-seat-map.png` | Phone width: map, and the cart restoring the mixed booking |
| `06-phone-open-table-card.png` | Phone: the card as a bottom sheet with a sticky Add bar |
| `07-phone-selection-bar.png` | Phone bar: each table's places with Change and ×, plus the seat; $1,350 |
| `08-editor-map.png` | Map editor: open tables marked "Open seating" |
| `09-editor-open-seating-on.png` | Inspector: Open seating on, smallest booking 3, explanation |
| `10-editor-after-reload.png` | After save and reload: still on, min 3 |
| `11-editor-switched-off.png` | Switched off, saved, reloaded: off |

Results: buyer 20/20 (`buyer-results.json`) and editor 11/11 (`editor-results.json`).

Covered:
- Guests stepper floor
- places left
- ticket details
- basket Change and Remove
- update quantity
- mixed hold
- checkout naming
- cart restore at phone width
- editor enable, save, reload, disable
- the buyer's map following the editor

Not covered in the browser:
- **Real touch taps.** Headless touch emulation does not reach the map's tap handling, and this was true for ordinary seats too. The phone pass therefore clicked at 390 px width. Touch uses the map's existing tap path, which this change does not alter.
- **Paying on Stripe's own page.** Not automated; Stripe's hosted page is not ours to script. Issuing tickets for places is covered by the database tests below, which take the same trigger every payment path uses.

### Fixed during QA (uncommitted)

1. **A mixed booking silently lost its numbered seats.** `frontend/src/app/hooks/useReservation.js` sent only `tables` when places were chosen, so "2 places + seat 1" held only the 2 places. It now sends both, and there is a regression test in `test/holdHeaders.test.jsx`.
2. **The phone's selection bar listed only seats.** Places now have their own rows there, with Change and ×.
3. **Seat-number leaks at checkout and in the holder-name forms.** Both now name only the table at an open table (`checkoutController.ticketLines`, `ticketHolders.placeLabel`).
4. Editor wording: "1 seat is already booked and keeps its number".

## 2. Booking integrity — done

`backend/test/integration/openTables.test.js` passes 12/12 on the local database. It covers:
- the minimum booking size, and taking the last places when fewer than the minimum are left
- a 6-way race for the last places: exactly one buyer wins, and the table is never over-held
- expired holds
- buyer cancellation
- cart restore, and replacing a hold
- void and refund, including the ticket-void path used by Stripe refunds and disputes
- no seat number in the seat-map data, the checkout, the holder forms, the cart, the ticket or the door list

Emails are built from the ticket, which has no seat at an open table.

## 3. Attendee app — done (not run on a device)

Buyers choose a number of places, never seats:
- `src/seating/places.ts` holds the rules
- `src/seating/PlacesSheet.tsx` is a Guests stepper starting at the minimum, with places left, price per person and Remove
- the seat screen sends places and seats in one hold
- the map shows "N left" and no chair numbers
- the list view shows each open table as a row

Numbered-seat booking is unchanged. Event-wide places mode also works in the app now, because tables at a `table_places` event use the same sheet.

Checks:
- `tsc` and lint are clean
- jest passes 85/85, including `test/openSeating.test.tsx`
- `expo export --platform android` produced the Hermes bundle

## 4. Regression

- **ticketHolders failure, fixed.** `hold_general` stores general-admission lines by ticket-type ID, which is random, so the holder forms came out in random type order and the test failed about half the time. The forms now follow the event's ticket-type order. The test passed 5 runs in a row, 11/11 each.
- **Full suites (2026-11-30, after every fix above):**

  | Suite | Result | Note |
  |---|---|---|
  | Frontend (vitest) | 1507 / 1507 | |
  | Attendee app (jest) | 85 / 85 | |
  | Backend unit | 889 / 890 | The 1 failure is `venueStudio` "venue size", which predates this work |
  | Backend integration | 672 / 674 | 1 skipped, 1 failure: `nearbyEvents` "a wider radius…" (explained below) |

  The `nearbyEvents` failure is caused by local test data, not code. More than 24 published events left behind by older suites (app-test, offline-test, addons) sit at 0 km from Toronto, which fills the nearby list. The open-seating suite also left some, because a sale pins an event in the ledger. It now archives them, and its 16 local leftovers were archived. The other suites still leak.

- **Existing booking types:** unaffected. These suites pass:
  - tablePlaces 6/6
  - cart, private tables, seat numbering, seating integrity, seat concurrency
  - fulfilment, Stripe webhook, offline checkout, manual payments, check-in

  Together that is 30 suites.

## 5. Deployment preparation

Production migration status has not been checked from here, because this PC cannot reach the production database. Run this read-only check on the VPS:

    node backend/scripts/migration-gap.js

The checker now knows about `20261224…`, `20261225…`, `20261226…` and `20261227…`.

Safe sequence, after approval:
1. Run the check above and note which migrations are missing.
2. Back up the database, using Supabase's point-in-time recovery or `pg_dump`.
3. Apply each missing migration on its own, in order:
   1. `20261224090000_log_management.sql`
   2. `20261225090000_offline_archive_delete.sql`
   3. `20261226090000_offline_net_once.sql`
   4. `20261227090000_open_tables.sql`

   Each one only adds things or uses `CREATE OR REPLACE`, so the code now running keeps working after each step.
4. Run the check again. It should report no gaps.
5. Deploy the backend, then the frontend.
6. Release the attendee app through EAS after a real-device test.

## Remaining blockers

1. **Your approval to commit and deploy.** The fixes above are uncommitted.
2. **The production migration check** (step 1 above) has to be run on the VPS.
3. **A device test of the attendee app**, including real touch on an open table.
4. **One real Stripe test payment** of a mixed booking, made by hand on Stripe's test page.
5. Not a blocker: the older test suites that leave published events in the local database (they break `nearbyEvents` locally).
6. The working tree also has changes that aren't part of this work (`presentation/*.pdf`, `presentation/Eventsli_3D_Showtime.mp4`, `presentation/archive/`). Keep them out of this commit.

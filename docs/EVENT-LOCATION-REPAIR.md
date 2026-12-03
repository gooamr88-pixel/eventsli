# Repair: five live listings saved in the wrong time zone / market

Found 2026-12-02 while redoing the app's city picker. Read this through before
running anything. Every step below **only reports** until you add `--apply` or
run the `UPDATE`.

## What is wrong

All five are **listings** (info only, no tickets sold on Eventsli) from the
organizer account **GENERAL**. None had a start time entered (they start at
midnight), so the **dates people see are right**. What is off is the real
moment behind them: the countdown, reminders and "has it ended yet" run hours
early or late (about 16 hours for Sydney).

| Event | Venue city | Saved as | Should be |
|---|---|---|---|
| Omar Alabdallat · `304d9a71-85a9-44ae-b1d9-c6c1ece97cfd` | Duluth, GA | CA · CAD · America/New_York | **US · USD** · America/New_York (zone already right) |
| Hussam Alrassam NYE · `423eb8a7-4fc5-42fa-b78b-98fa2d79ddd4` | Detroit, MI | CA · CAD · America/Toronto | **US · USD · America/Detroit** |
| Elissa · `0b8401b7-2893-4508-b06d-501e2d3dc63b` | Highland, CA (Yaamava') | CA · CAD · America/Toronto | **US · USD · America/Los_Angeles** |
| Hamza Al Mhamdawi · `7a46e51c-9950-4b61-9545-a88410f18b0d` | Sydney (Doltone House) | CA · CAD · America/Toronto | **AU · AUD · Australia/Sydney** |
| DJ Sam NYE · `13031242-1bf3-4945-887a-455e77e42bd5` | Southfield, MI | US · USD · America/Los_Angeles | US · USD · **America/Detroit** |

**Why:** the event form starts every event in the organizer's own country
(GENERAL is Canadian), and "CA" for California reads like Canada.

## Step 1 — time zones (keeps the clock time, moves the real moment)

On the server, in `backend/` (its `.env` points at the live database).
Run each line **without** `--apply` first and read what it prints:

```bash
node scripts/fix-event-timezones.js --event 423eb8a7-4fc5-42fa-b78b-98fa2d79ddd4 --zone America/Detroit
node scripts/fix-event-timezones.js --event 0b8401b7-2893-4508-b06d-501e2d3dc63b --zone America/Los_Angeles
node scripts/fix-event-timezones.js --event 7a46e51c-9950-4b61-9545-a88410f18b0d --zone Australia/Sydney
node scripts/fix-event-timezones.js --event 13031242-1bf3-4945-887a-455e77e42bd5 --zone America/Detroit
```

If each report says midnight stays midnight on the same date, run the same
four lines again with `--apply` on the end.

## Step 2 — market country and currency (listings only)

The admin editor will not move an event between currencies, so this is SQL
(Supabase → SQL editor). The `listing_type` and `country` checks make it a
no-op on anything that is not exactly one of these listings:

```sql
update events set country = 'US', currency = 'USD'
 where id in ('304d9a71-85a9-44ae-b1d9-c6c1ece97cfd',
              '423eb8a7-4fc5-42fa-b78b-98fa2d79ddd4',
              '0b8401b7-2893-4508-b06d-501e2d3dc63b')
   and listing_type = 'display_only' and country = 'CA';

update events set country = 'AU', currency = 'AUD'
 where id = '7a46e51c-9950-4b61-9545-a88410f18b0d'
   and listing_type = 'display_only' and country = 'CA';
```

Each should report `UPDATE 3` and `UPDATE 1`. If the Australia line errors
(AUD or AU not set up as a market on the live database), leave that one
event as it is; Step 1 already fixed its time. After this, the country filter
on Explore and the website finds these events under the right country.

## Already fixed in the app (uncommitted)

The attendee app's city picker no longer prints the market as the city's
country ("Sydney, Canada"); it shows how many events each city has.

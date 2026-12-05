# Post an event from the attendee app

Built 2026-12-05. Nothing has been applied to a database and nothing is deployed.

## What it is

A person in the attendee app can post an event that is **shown for information only (display-only)**: it gets a page, it shows up in listings and in "near me", and **no tickets are sold**. To sell tickets, the app sends them to `eventsli.com/organizer/events/new`.

Where to find it: **Profile › Your Eventsli › Post an event**.

## The flow

1. **What are you posting?** Choose "An event to show" (continues in the app) or "An event with tickets" (opens the website).
2. **Who's hosting?** This step appears only the first time. It asks for a host name (shown on the event), the person's full name (kept private), a line about the host, the country, and agreement to the organizer agreement. It creates a normal organizer profile through the existing `POST /organizer`, because anyone may be an organizer (BRD §15).
3. **About the event:** name, kind of event, and a description (20 to 3,000 characters).
4. **Where is it?** Search for the venue (Google Places, the same as the website), or type it in. Only the city is required. Picking a venue also sets the event's time zone.
5. **When is it?** A start and an end on the venue's clock. The date and time pickers are drawn in plain JavaScript, so this step needs no new native module.
6. **Photo (optional):** a 4:5 crop from the photo library, uploaded with the website's three-step upload. The listing is saved as a draft before this step.
7. **Check and send:** a preview, the content question (the same four answers the website asks: alcohol, gambling, adult content, drugs), and agreement to the organizer terms. Then **Send for review**.
8. **Sent for review:** an email follows when the event is live.

The **Your events** screen lists every event posted from the app with its status: Draft, Waiting for review, Not approved (with the reviewer's reason), Live, Over or Taken down. The actions available depend on the status: Continue/Edit, Withdraw, Delete, Take down, View. A live event is edited on the website, where changes to live events already go through review.

## Review: the content rules are the same as for dashboard events

`POST /me/listings/:id/submit` runs the same steps as a dashboard event:

- it stores the content declaration, and refuses any "yes" with `CONTENT_NOT_ALLOWED`;
- it records acceptance of the organizer terms;
- it runs every dashboard publish check (`submissionService.blockersFor`);
- it runs the content screen (`contentReview.screenEvent`: the word list, the restricted venues and the optional AI), and any findings show in the approval queue.

**One difference, decided on purpose:** an app event waits for an admin, whatever the "require approval" switch says. The one exception is off by default: see [DISCOVERY-QUALITY.md](DISCOVERY-QUALITY.md) (trusted hosts). Dashboard events can be published first and reviewed afterwards, but app events come from anyone with the app. Admins get an email for every app event: the existing content-hold email when the screen found something, otherwise a new "Listing to review" email. The approval queue labels these events **From the app**.

## Limits (`backend/utils/appListings.js`)

| Limit | Value |
|---|---|
| New events per account in any 24 hours | 5 |
| Waiting for review at once | 3 |
| Live at once | 10 |
| Earliest start | 1 hour from now |
| Furthest ahead | 1 year |
| Longest event | 14 days |
| Name | 3–120 characters |
| Description | 20–3,000 characters |
| Writes per account per hour (rate limiter) | 60 |

Other rules:

- A banned host cannot post.
- The app's endpoints act only on events the app created (`created_via = 'app'`).
- The database keeps an app event display-only for good (`events_app_listing_display_only`). If someone tries to switch it to ticketed on the website, they get a clear 409 telling them to create a new event.

## What changed

- **Migration** `supabase/migrations/20270105090000_app_listings.sql` adds `events.created_via`, the display-only CHECK and an index. It is registered in `scripts/migration-gap.js`.
- **Backend:**
  - `routes/appListingRoutes.js` (mounted at `/api/v1/me/listings`)
  - `controllers/appListingController.js`
  - `utils/appListings.js`
  - `eventPublishing.notifyAppListing`
  - `emailService.sendAppListingForReview`
  - `fromApp` in the approval queue
  - the 409 message in `eventController.update`
- **Website:** a "From the app" pill in `admin/Approvals.jsx`.
- **App:**
  - `app/host/index.tsx` and `app/host/new.tsx`
  - `ui/host/*` and `ui/DateTimeSheets.tsx`
  - `lib/listing.ts` and `lib/coverPicker.ts`
  - the API calls and types
  - the Profile row
  - the event page now says "Listed for information. No tickets are sold here." for any display-only event
- **New dependency** `expo-image-picker` in the app, configured in `app.json` with no camera or microphone permission.
- **Tests:**
  - `backend/test/appListings.test.js` (11 tests)
  - `attendee/test/listing.test.ts` (10 tests)

## Before it goes live (in this order)

1. Apply the migrations that are still pending on production, including `20270103090000_content_rule.sql`, because submitting reads the content declaration. Then apply `20270105090000_app_listings.sql` and `20270106090000_discovery_quality.sql` ([DISCOVERY-QUALITY.md](DISCOVERY-QUALITY.md)). All of these must be in place **before** the backend: the approval queue reads `created_via`, and every public event list reads `trust_score` and `spam_screen`.
2. Deploy the backend and the website.
3. Ship the app:
   - An **over-the-air update** brings the whole flow except the photo step, which then says "add a photo on eventsli.com". That happens because the guarded import finds no picker inside older builds.
   - A **new store build** includes the photo picker.

   Don't send the update before step 2. Until the backend is deployed, the "Post an event" screens get a 404.

## Not done or not checked

- None of this has been run against a database: the migration is not applied, and there are no integration tests.
- The screens have not been rendered or run on a phone.
- If someone edits an app event on the website and submits it there, the website's normal flow applies (publish first, review afterwards, when approval is off). The app's limits only cover what the app does.

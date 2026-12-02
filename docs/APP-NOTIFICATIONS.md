# App notifications sent by hand

Built 2026-12-02 (owner: "from where can I send notifications manually to
users?" → admin + organizer). Before this, the Eventsli app only received
automatic notifications (tickets ready, a ticket transferred, the reminder
before an event, an event cancelled or moved, welcome).

## Where

| Who | Page | Can reach |
|---|---|---|
| Eventsli admin | **Admin › Messaging › App notifications** (`/admin/notifications`) | everyone with the app · an event's ticket holders · people who saved an event · both · ticket holders of events in a city |
| Organizer | **Organizer › Your account › App notifications** (`/organizer/notifications`) | ticket holders of one of **their** events · everyone who bought tickets from them |

Organizers can send **3 per rolling 24 hours** (`ORGANIZER_DAILY_LIMIT` in
`backend/services/appBroadcasts.js`). Cancelled ones and ones that failed on
our side don't count. The limit is checked again after saving, so two sends at
the same moment can't make a fourth. Admins have no limit; every admin send
and cancel is written to the audit log (`app_notification.send` /
`.cancel`).

## How a send works

1. Write a **title** (≤ 65 characters) and a **message** (≤ 240).
2. Choose **who gets it**. The page counts them before sending: "240 people ·
   180 with the app on their phone".
3. Optionally choose an **event a tap opens**. For event audiences it is that
   event; otherwise a tap opens the app's notifications.
4. **Send now**, or **schedule** up to 30 days ahead. A time that has already
   passed is refused, never sent at once. A scheduled one can be cancelled
   until it goes out.
5. Each person gets an **inbox row** in the app (kind `broadcast`) and a
   **push** on every phone they are signed in on. It is written once per
   person, even if two runs race (`dedupe_key = broadcast:<id>`, and the row
   is claimed `scheduled → sending` before sending).
6. The history shows status, how many people it reached and how many phones
   (only pushes Expo accepted). If the inbox could not be written (the
   migration missing, notifications switched off on the server), it says
   **Failed**, never "Sent · 0 reached".

People without the app on a phone still get the inbox row; they see it when
they next open the app.

## Code

| Part | File |
|---|---|
| Table `app_broadcasts`; inbox kind `broadcast` | `supabase/migrations/20261228090000_app_broadcasts.sql` |
| Audiences, checks, send, schedule, limit | `backend/services/appBroadcasts.js` |
| Delivery (inbox + push, with `eventSlug` in the push data) | `backend/services/attendeeNotifications.js` → `deliver()` |
| API | `backend/controllers/appBroadcastController.js`; `routes/admin/appNotificationRoutes.js` (`/api/v1/admin/app-notifications`); `routes/organizerAppNotificationRoutes.js` (`/api/v1/organizer/app-notifications`) |
| Scheduled sends | `backend/services/scheduler.js` job `app-broadcasts`, every minute |
| Website page (both scopes) | `frontend/src/app/components/appNotifications/` |
| App: tap opens the event | `attendee/src/lib/push.ts` (`eventSlug`); inbox icon in `src/app/notifications.tsx` |
| Tests | `backend/test/appBroadcasts.test.js` |

## Going live

1. **Apply the migration** `20261228090000_app_broadcasts.sql` in Supabase
   **before** deploying the server. Without it the pages fail to load, and the
   inbox refuses the new kind.
2. Deploy: `deploy-eventsli` on the server.
3. The app needs **no new build** to receive these. A tap that opens the
   event (rather than the inbox) needs this round's app code, so it comes with
   the next app update.
4. Try it: Admin › App notifications → "Ticket holders of an event" → an
   event you hold a ticket for → send to yourself.

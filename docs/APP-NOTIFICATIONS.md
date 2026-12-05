# App notifications sent by hand

Built 2026-12-02. First round: "from where can I send notifications manually
to users?" → admin + organizer. Second round, same day: "too basic" →
results, test send, the offers opt-in, templates and tap actions, and more
audiences. Before this the Eventsli app only got automatic notifications
(tickets ready, a ticket transferred, the reminder before an event, an event
cancelled or moved, welcome).

## Where

| Who | Page |
|---|---|
| Eventsli admin | **Admin › Messaging › App notifications** (`/admin/notifications`) |
| Organizer | **Organizer › Your account › App notifications** (`/organizer/notifications`) |

## Two kinds — and Apple's rule

| Kind | Goes to | Who can be in the audience |
|---|---|---|
| **Event update**: doors, times, entry, a change | everyone in the audience | the people of **one event**: its ticket holders (and, admin, its savers). Only while the event is on, or up to 48 hours after it ends. After that, an "update" would be a promotion to past buyers, so it must be news & offers. Checked when it's written and again when it goes out. |
| **News & offers**: promotions, new events | only people who said **yes to news & offers in the app**, **at most one a day each** across every sender | any audience below |

Apple's App Review Guideline 4.5.4: push for promotion only with the person's
explicit yes in the app, and a way to turn it off. The yes is
`profiles.offers_push_opt_in` (with the time it was given), set by:

- **Settings › News & offers** in the app (on/off any time), and
- a card at the top of the app's **Notifications** screen ("Yes, turn on"),
  shown until they say yes.

Notices about a person's own tickets need no yes.

## Audiences

| Admin | Organizer (their own events only) |
|---|---|
| Ticket holders of an event | Ticket holders of one event |
| People who saved an event | Your upcoming ticket holders |
| Ticket holders and savers of an event | People who came before (past events) |
| Everyone with upcoming tickets | People who saved your events |
| Ticket holders of a category | Everyone who bought from you |
| Ticket holders in a city | |
| Everyone with the app | |

Before sending, the page counts: "240 people · 180 on a phone now", or for
offers "150 of 240 said yes to news & offers · 120 on a phone now".

## Composing

- **Templates**: update (Doors open, See you tomorrow, Change of plans,
  Entry & parking) and offer (Last tickets, New event, Early bird, This
  weekend). They fill in the chosen event's name, day, time and venue, in the
  event's own time zone, and stay editable.
- **Title** ≤ 65 characters, **message** ≤ 240, with a lock-screen preview.
- **When someone taps it**: open an event, My Tickets, the organizer's page
  (an organizer: their own; an admin: the chosen event's organizer), a web
  link (admin only, https only), or the app's notifications.
- **Send me a test**: to the sender's own phones (signed in to the app with
  the same account). Marked "Test ·", pushed AND written to the sender's own
  in-app Notifications (2026-12-05; it used to be push-only and looked lost),
  not counted, not capped. If no phone takes it, the inbox copy is removed.
- **Reaching nobody**: "Send now" is refused when nobody would get it (an
  event with no ticket holders, or news & offers to people who have not
  turned them on), and the page says why before Send. A scheduled one is
  allowed (the audience may grow); if it still reaches nobody the history
  says "Reached nobody", not "Sent".
- What a tap opens is checked when it goes out: an event no longer published
  opens the app's notifications instead.
- **Send now**, or **schedule** up to 30 days ahead. A time already gone is
  refused. A scheduled one can be cancelled until it goes out.

## Limits

- Organizers: **3 in any 24 hours, counted by when they go out** (2026-12-03:
  it used to count when they were written, so three scheduled for next week
  blocked tonight's update). Cancelled ones and ones that reached nobody don't
  count; one that reached people and then stopped does. A new one is saved
  **held**, re-checked, and only then released to be sent, so two sends at
  once can't make a fourth (before, the sender could pick it up in the moment
  before the re-check cancelled it). When it's full right now, the page still
  lets you schedule one for later.
- **A send cut off part way** (some people reached) stays "Sending" and is
  finished by the resume below; it is never marked Failed while people still
  wait, because sending it again by hand would reach the first ones twice. If
  it gives up after three tries, the history says **Partly sent** with how
  many got it.
- Every person: at most **one news & offers notification a day**, from all
  senders together. The database enforces it (one `offer-day:<date>` inbox
  key per person per day), so two offers sent at the same moment can't both
  reach someone.
- **A send cut off by a restart** (for example a deploy mid-send) is resumed
  by the scheduler after 30 minutes. Nobody already reached gets it twice, and
  it is marked failed after three tries.
- Admin sends and cancels are written to the audit log.

## Results (history)

**Who "ticket holders" are** (2026-12-03): the people going. Whoever a ticket
was transferred to gets event updates (by the verified account on their
address); a buyer who gave every ticket away no longer does. The same rule
serves the automatic notices (reminder, cancelled, moved):
`attendeeNotifications.holdersOfEvents`.

**"Send me a test"** says why it failed: switched off on the server, the
phone's registration expired, the push setup for that kind of phone not
finished (for example Android before Firebase), or the push service
unreachable.

For each sent notification: **Got it** (inbox rows written), **Phones** (pushes
Expo accepted, less the ones Apple or Google refused afterwards: the
`push-receipts` job reads Expo's receipts every 5 minutes, retires phones whose
app was deleted, and adds refusals to `app_broadcasts.push_failed`), **Opened** (tapped on the lock screen or in the inbox; the app
reports it, `user_notifications.opened_at`) and **Open rate**. Offers also show
how many were **skipped** (no yes, or already had one today). A send whose inbox
could not be written shows **Failed**, never "Sent · 0".

## Code

| Part | File |
|---|---|
| Database (one migration) | `supabase/migrations/20261228090000_app_broadcasts.sql`: `app_broadcasts`; `user_notifications.broadcast_id`, `.opened_at`, kinds `broadcast` and `offer`; `profiles.offers_push_opt_in(_at)` |
| Rules, sending, results, test | `backend/services/appBroadcasts.js` |
| Audiences, opt-in, daily cap | `backend/services/appBroadcastAudiences.js` |
| Delivery (inbox + push) | `backend/services/attendeeNotifications.js` → `deliver()` |
| API | `backend/controllers/appBroadcastController.js`; `routes/admin/appNotificationRoutes.js`; `routes/organizerAppNotificationRoutes.js`; shared rules `routes/appNotificationRules.js` |
| The app's side | `GET/PUT /me/notification-settings`, `POST /me/notifications/:id/opened`, inbox `action` (`controllers/meController.js`) |
| Scheduled sends | scheduler job `app-broadcasts`, every minute |
| Website | `frontend/src/app/components/appNotifications/` (console, event picker, tap actions, history, templates) |
| App | `attendee/src/lib/notificationActions.ts` (one tap rule for lock screen and inbox), `src/app/settings.tsx` (News & offers), `src/app/notifications.tsx` (opt-in card) |
| Tests | `backend/test/appBroadcasts.test.js` |

## Going live

1. **Apply the migrations** in Supabase **before** deploying the server, in
   order: `20261228090000_app_broadcasts.sql`, then
   `20261229090000_app_broadcasts_resume.sql` (resuming cut-off sends), then
   `20261230090000_app_broadcasts_catch_up.sql` (2026-12-03: production had
   run the FIRST version of the first file, whose table lacks `kind`,
   `action`, `audience_size` and `skipped`; this adds them, and is safe to run
   anywhere), then `20261231090000_app_notifications_review.sql` (2026-12-03:
   the `held` status, `push_failed`, the `push_receipts` table). The server
   code that saves organizer notifications as `held` must not run before
   this one. The
   app's notifications list reads the new columns, so without them that list
   fails.
2. Deploy: commit, push, `deploy-eventsli`.
3. The app's part (News & offers setting, tap actions, "opened") is ordinary
   app code: it ships with the next app update. Until then old app versions
   still receive and show every notification; their taps open the
   notifications screen, and opens are not counted.
4. Try it: sign in to the app on your phone → Admin › App notifications →
   write one → **Send me a test**.
5. Android phones need Firebase set up once: `docs/ANDROID-PUSH.md`.

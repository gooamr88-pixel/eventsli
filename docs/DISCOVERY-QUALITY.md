# Ranking, trust, spam checks and listing → tickets

Built 2026-12-05. Nothing has been applied to a database and nothing is deployed.

This covers four things:

1. A recommended order for event lists, so better and more relevant events are shown first.
2. A way for a host to turn a free listing into a ticketed event, reviewed separately.
3. A host trust score and an automatic spam check, so admin review can scale.
4. A limit on free listings, so they cannot crowd out ticketed events in search results or in Tonight.

## 1. Recommended order (`backend/utils/ranking.js`)

Each upcoming event gets four scores between 0 and 1. The weighted total decides the order.

| Part | Weight | What it measures |
|---|---|---|
| Quality | 0.30 | cover photo, a real description, a venue, highlights, logo, the host's trust; multiplied by 0.7 if the spam check says "possible spam" and 0.3 if it says "likely spam" |
| Location | 0.25 | distance to a point (25 km scores 0.5), or the same city (1), or the same country (0.4) |
| Timing | 0.25 | sooner scores higher (one week out ≈ 0.72, one month ≈ 0.24); an event that is on now scores 0.85 |
| Interests | 0.20 | the categories this person books and saves, the first one counting most |

When a request has no location, or no interests, that part is left out and its weight is shared among the others. Nothing is guessed.

**How to ask for it:** `GET /public/events?sort=recommended`, with these optional parameters:

- `prefer=music,comedy` (up to 5 categories)
- `nearLat` / `nearLng` (round to one decimal)
- `nearCity` / `nearCountry`

The `city` and `country` filters also count as a location. Everything goes in the URL because this list is public and cached per URL for 30 seconds. The server never learns who is asking.

The server reads up to 400 upcoming events that match the filters, ranks them, then splits them into pages. Events further out than those 400 only appear in the default date order.

**Where it is used:**

- The app: Home's Popular list and Explore. `prefer` is built on the phone from the person's tickets (each counts twice) and saved events (`attendee/src/lib/interests.ts`). Tickets now include the event's category.
- The website (owner, 2026-12-05):
  - The homepage has a **Recommended for you** section above the event feed. The feed itself stays in date order.
  - `/events` has a visible **Recommended | Date** switch. Browsing opens in Date order and a search opens in Recommended order; the visitor's choice is kept in the URL.
  - For signed-in visitors, `GET /me/interests` gives the kinds of events they book and save. The homepage sends them as `prefer` and keeps them in an `es_prefer` cookie (category slugs only), so `/events` can use them too.

**Reasons.** With `sort=recommended`, every card carries `recommended.reasons`: at most two of *"3.2 km from you"*, *"In Toronto"*, *"You like music"*, *"Starts soon"*, *"On now"* and *"This week"*. They are shown under the card on the homepage, on `/events`, and in the app's Home and Explore. Quality and host trust are never given as reasons.

**Tuning.** Admin › Settings › *Free listings in discovery* holds:

- the four weights (any scale; only their proportions count);
- how fast "soon" fades, in days (default 21);
- the distance at which "near" counts half, in km (default 25).

Each combination of weights has a version name, for example `q30-l25-t25-i20-d21-k25-s35`. The version is logged with every impression, so Admin › Discovery can compare versions on real clicks and purchases.

## Engagement and watching the cap (`services/discoveryMetrics.js`, Admin › Discovery)

**What is logged** (`discovery_events`, kept 180 days):

- **impression:** a list showed an event;
- **click:** the event was opened from the list;
- **purchase:** an order was completed within a day of opening the event from that list.

Each row records the list (homepage recommended, homepage feed, `/events`, search, app Home, app Explore), the order (recommended or date), the event's place in the list, and whether the event is a free listing, a free ticketed event or a paid one. For impressions, the **server** works out the event's score and its four parts with the weights in force, so scores and host trust never reach a browser.

**Privacy:** the only id is a random one made by the browser or the app and renewed every 30 days. There is no account, IP address or location in the log. Browsers that send Do Not Track or Global Privacy Control send nothing. **Consider mentioning this in the privacy policy.**

**Watching the cap:**

- Every recommended list and every Tonight answer counts the free listings in its first places with and without the cap. The counts are added to `discovery_cap_stats` every 10 minutes. An answer served from the 30-second cache counts once.
- "Interested in free events" means a visitor who opened a free listing or a free ticketed event at least once in the period.
- Admin › Discovery compares how often those visitors open free events in Recommended order against Date order. It flags a drop of 20% or more, once there are 300 impressions of each.
- It also flags when the free events they open sit past place 12 on average, and when the cap changes more than half of the answers.

**Admin › Discovery** shows:

- those readings in plain sentences;
- each list in each order: shown, opened, bought;
- free vs paid events, for visitors interested in free events and for everyone else;
- each version of the weights and how it did;
- for each part of the score, its average over everything shown and over what was opened. A part that is clearly higher for opened events is one people respond to.

## 4. Free vs ticketed balance

- **Lists:** `balanceMix` keeps the ranked order, but while ticketed events are still waiting to be placed, free listings may take at most **35%** of every top slice of the results. The first listing is always allowed. When the ticketed events run out, the remaining listings follow. Nothing is hidden.
- **Tonight:** `capListings` limits free listings in each section to the larger of 35% of the section's places and the places ticketed events cannot fill. When listings have to be dropped, the best-made ones are kept, and the section stays in time order.
- **Settings:** Admin › Settings › *Free listings in discovery* changes the 35% (10–100).

## 3. Trust and spam

**Host trust** (`utils/trustScore.js`, `services/trustService.js`) is a score from 0 to 100.

- A new host starts at 30. A banned host is 0.
- Points are added for: published events, paid orders, Stripe-verified payouts, and account age.
- Points are taken off for: rejections (recent ones count more), events Eventsli took down, and upheld reports.
- Levels: **risky** below 20, **new** below 50, **established** below 70, **trusted** from 70.
- Every point comes with a reason a reviewer can read.
- The score is recalculated on every submission and once a day by the scheduler (`trust-scores`), for hosts active in the last 30 days.
- **Effects:**
  - It is 32% of an event's quality score.
  - It sets the app's limits: trusted hosts get 10 a day, 5 waiting and 20 live; risky hosts get 2, 1 and 3.
  - It shows in the approval queue as "Host: level · score", with the reasons in the tooltip.

**The spam check** (`utils/spamSignals.js`, `services/spamCheck.js`) runs on every submission, from the dashboard and from the app. It is stored in `events.spam_screen`. Signals and their points:

| Signal | Points |
|---|---|
| A link in the title | 30 |
| A phone number or email in the title | 30 |
| Three or more links in the description | 25 |
| One or two links in the description | 5 |
| "WhatsApp me" / Telegram / DM requests | 15 |
| A title in capitals | 10 |
| Repeated characters ("!!!!") | 10 |
| Sales wording (English and Arabic) | 15 each, up to 40 |
| A description that repeats itself | 15 |
| The same event already posted by this host | 35 |
| The same description on other hosts' events | 15 for one host, 40 for two or more |
| Four or more events created in an hour | 20 |
| A brand-new account posting links | 10 |
| A risky host | 15 |

Levels:

- **clean:** below 30.
- **suspicious:** 30–59. Flagged in the queue as "Possible spam".
- **likely:** 60 or more. The event is held for an admin whatever the approval switch says, admins get a "Spam check needed" email, and the queue shows "Likely spam".

Nothing is rejected automatically.

**Trusted hosts can skip the queue, but only if switched on.** Admin › Settings › *Listings posted from the app* is **off** by default. When it is on, an app listing goes live straight away if all of these are true:

- the host's trust score is 70 or more;
- the content check found nothing;
- the spam check is clean.

Admins are then emailed "Listing went live" so they can look afterwards.

## 2. Listing → selling tickets (`services/listingConversion.js`)

1. **Start.** On the website, the event's *More* menu has *Sell tickets for this event*. In the app, *Your events* has *Sell tickets*. Either one makes a **new ticketed draft** copied from the live listing, with the same title, words, dates, venue and cover, linked by `converted_from`. Asking again opens the same draft while it is open.
2. **Finish on the website.** The host adds tickets, prices and payment, and accepts the terms. These are the same checks as any ticketed event.
3. **Review.** A converted event **always** waits for an admin. The queue shows it as "Listing → tickets", and admins get a "Ticket sales to review" email.
4. **If approved:**
   - the ticketed event goes live;
   - the listing is archived, with `converted_to` set;
   - everyone who saved the listing has the new event saved;
   - the old link redirects: the website does a permanent redirect, the app opens the new page, and the API answers `404 EVENT_MOVED` with `meta.slug`.
5. **If rejected:** the listing stays exactly as it was.

## Before it goes live (in this order)

1. Apply the pending migrations on production in order, ending with:
   - `20270103090000_content_rule.sql`
   - `20270105090000_app_listings.sql`
   - `20270106090000_discovery_quality.sql`
   - `20270107090000_discovery_engagement.sql` (the engagement log, the cap counters, and the report function)

   **The last two must be applied before the backend is deployed.**
   - Every public event list now reads `organizers.trust_score` and `events.spam_screen` (from `20270106090000`), so a backend deployed without it fails those lists.
   - Without `20270107090000`, the engagement log quietly stores nothing and Admin › Discovery says it is not set up.
2. Deploy the backend and the website.
3. Optional: the daily job fills in trust scores. Until it runs, an unscored host counts as 30 ("new") in ranking.
4. Ship the app. The changes are plain JavaScript, so an over-the-air update is enough.

## Not done or not checked

- Nothing has been run against a database. The migrations are not applied, the report's SQL function has never run, and the tests are unit tests and source checks only.
- The weights are first choices. They can now be changed in Settings, and Admin › Discovery will show how each version does once there is traffic. The spam and trust thresholds still live in their `utils/` files.
- Purchases are credited only to an event opened from a list in the same browser (within a day) or the same app run. Orders that started elsewhere are not counted.
- Tonight is not logged as a list yet (it is app-only, and its cards were not changed); its cap counters are.
- The ranking considers up to 400 upcoming events per request. It runs in memory, which is fine at today's size. With thousands of events per city it would need a stored score.
- No page has been opened in a browser or on a phone.
- The approval queue is still sorted oldest first. It is not yet sorted by risk.

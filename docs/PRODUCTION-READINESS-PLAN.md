# Production-readiness plan: error tracking, uptime, backups, spend, rollback

> **Your open tasks are tracked in [OWNER-NEXT-STEPS.md](OWNER-NEXT-STEPS.md)** (D4 decision, backup setup, Sentry, Better Stack).

**Status:** proposal, 2026-12-05. Nothing in this plan has been done yet. No code, database, server or provider setting was changed while writing it. Nothing was committed, pushed, deployed or migrated.

Each section has the same parts: **what I found**, **what I could not check** (and where you check it), **steps**, **cost**, **risks** and **done when** (the acceptance criteria).

Prices are list prices as I know them. Confirm each one on the provider's pricing page before buying.

---

## 0. Decisions I need from you

| # | Decision | My recommendation |
|---|---|---|
| D1 | Sentry for the API, website and attendee app, in the Sentry organisation the check-in app already uses (US data region) | Yes, start on the free plan |
| D2 | Keep internal record ids (order, event, ticket UUIDs) in **server** error reports | Yes on the server, because money bugs can't be debugged without them. Remove them in the apps, as the check-in app already does |
| D3 | Uptime tool: UptimeRobot or Better Stack | Better Stack free (3-minute checks, includes heartbeat monitors and a status page) |
| D4 | Supabase Point-in-Time Recovery (about +$115/month) | Decide after Step 4.1 shows your plan and database size. At minimum: Pro plan daily backups **plus** our own nightly encrypted dump |
| D5 | Off-site backup storage: Cloudflare R2 | Yes. Your DNS is already on Cloudflare, and storage under 10 GB is free |
| D6 | Adding Sentry to the attendee app needs a **new store build** (it is a native module) | Add it in the next build after the one currently in review, not this one |
| D7 | How to split the uncommitted work into commits (§5.3) | Commit by feature, each one tested on its own before the next |

---

## 1. What was checked from the repository, and what needs a dashboard

| Area | Checked from the repo | Needs a dashboard or the server (who) |
|---|---|---|
| Error tracking | No Sentry in the backend or website. The attendee app has a crash screen and reports nothing. The **check-in app already has Sentry** with a thorough data scrubber ([mobile/src/lib/monitoring.ts](../mobile/src/lib/monitoring.ts)). Backend logs are written to files with key redaction ([backend/utils/logger.js](../backend/utils/logger.js)) | Sentry org plan, quota, members (you) |
| Uptime | `/api/v1/health` exists and deliberately does **not** touch the database ([healthRoutes.js](../backend/routes/healthRoutes.js)). No monitoring service is set up anywhere | None in place |
| Backups | Docs say "take a backup before a release". One proven `pg_dump`, 2026-10-15, kept off-server by you. Four storage buckets: `event-media`, `site-media`, `vendor-documents`, `payment-proofs` | Supabase plan, backup list, retention, PITR, database size (you, in the Supabase dashboard; I can't reach supabase.co from this network and have no Supabase token) |
| Spend | App-level caps: SMS per number per day, per country per day, marketing spend per day; AI assistant 300 answers a day by default. **The overall AI cap (`AI_GLOBAL_DAILY_CAP`) has no default: unset means unlimited** | Every provider's billing page (you) |
| Rollback | Rollback steps are documented ([DEPLOY.md](DEPLOY.md), [PRODUCTION-ROLLOUT.md](PRODUCTION-ROLLOUT.md)). There are no down-migrations. `migration-gap.js` checks read-only which migrations production has | Which commit the server runs, and which migrations production has (on the server: `git rev-parse HEAD` and `node backend/scripts/migration-gap.js`) |

**A correction to the brief:** the app does **not** use Anthropic. AI features run on **Google Gemini** and **Groq** ([backend/services/ai/config.js](../backend/services/ai/config.js)). The spend list therefore covers Gemini and Groq. It also adds two paid services the brief left out: **Google Places** (the address autocomplete) and **Twilio/Vonage** (the SMS providers actually wired in).

---

## 2. Error tracking (Sentry)

### 2.1 What I found
- **API:** unhandled errors are logged to `../logs/backend-error.log` on the server and kept 14 days by pm2-logrotate. Nobody is notified. Failures in background jobs (for example `expire-reservations`, which puts abandoned seats back on sale) are logged only.
- **Website:** Next 16.4.5. [error.jsx](../frontend/src/app/error.jsx) only does `console.error`. There is **no `global-error.jsx`**, so an error in the root layout shows Next's bare default page. The CSP is built in `frontend/config/csp.mjs`, and `connect-src` allows only our own origins and Supabase.
- **Attendee app:** Expo SDK 58 with an `ErrorBoundary` in `_layout.tsx`. It reports nothing.
- **Check-in app:** Sentry is already set up (`@sentry/react-native` ~8.33, environments `preview`/`production` in `mobile/eas.json`, source map auto-upload off). Its scrubber removes tokens, emails, UUIDs, query strings, console output and the user.

### 2.2 Design
- **Sentry projects:** `eventsli-api` (Node), `eventsli-web` (Next.js), `eventsli-attendee` (React Native). Keep the existing check-in project.
- **Environments:** `production`, `staging`, `preview` (app test builds). Local development sends **nothing**: no DSN, so Sentry is never started. The check-in app already works this way.
- **Release:** the git commit SHA, the same value on the API and website, so an error links to the deploy that caused it. Apps use `version+build`.
- **Sampling:** all errors. Performance traces at 10% on the API and website, 5% in the apps. **Session Replay OFF** everywhere, because it records the screen, including checkout forms. **Profiling OFF.**
- **Website traffic goes through our own domain** (Sentry's `tunnelRoute`, for example `/monitoring`). The CSP doesn't need a new domain, and ad blockers don't silently drop reports.

### 2.3 What must never leave our servers or apps
These rules are enforced in code by one shared scrubber, ported from `mobile/src/lib/monitoring.ts`, running in `beforeSend`, `beforeSendTransaction` and `beforeBreadcrumb`. They are also enforced a second time in Sentry's server-side settings.

| Never sent | How |
|---|---|
| Passwords, session cookies, `Authorization`, API keys, webhook signatures (`stripe-signature`, `x-hub-signature-256`), QR/ticket JWTs, table passwords, email codes | Drop request headers except a short allow-list; drop cookies; replace JWTs with `[token]`; drop named keys |
| Request **bodies** (checkout bodies carry names, phones, emails, holder details, signatures) | `sendDefaultPii: false` plus removing `request.data` |
| Email addresses and phone numbers anywhere in a message | Regex scrub, `[email]` / `[phone]` |
| Query strings (searches carry names; links carry tokens) | Keep the URL path only |
| User identity and IP address | No `setUser`; Sentry's "Prevent storing of IP addresses" setting on |
| Card data | We never receive card numbers (Stripe Checkout). Never attach Stripe objects to a report. Ids like `cs_…`/`pi_…` are allowed so a payment can be found |
| Console output (apps) | Console breadcrumbs dropped, as the check-in app already does |
| Record UUIDs | Kept on the server (D2); removed in the apps |

**Sentry project settings** (dashboard): Data Scrubber on, Default Scrubbers on, "Prevent storing IP addresses" on. Add sensitive fields: `password, token, qr, authorization, cookie, guest_email, guest_phone, phone, email, table_password, signature, code`. Data retention at the plan default. Two-factor sign-in required for the organisation.

**Privacy and store listings:** add Sentry as a processor in the privacy policy. Update the App Store privacy labels and the Google Play Data safety form for the attendee app ("Crash data" and "Performance data", not linked to the user, not used for tracking).

### 2.4 Steps
**API** (about half a day)
1. Add `@sentry/node`. Create `backend/instrument.js`, loaded first in `server.js`. It only starts Sentry when `SENTRY_DSN` is set.
2. Call `Sentry.setupExpressErrorHandler(app)` **before** our own error handler in `app.js`, so the 500s our handler hides from the client are still reported. Our 4xx refusals (validation, CORS, too large) are **not** reported.
3. Capture `unhandledRejection` and `uncaughtException` in `server.js`, and failures of each scheduler job tagged `job:<name>`.
4. Report Stripe, SMS and WhatsApp webhook failures with tag `area:webhook`. Never include the payload.
5. Use **Sentry Cron Monitors** for `expire-reservations` (every minute), `app-broadcasts`, `sale-digests` and the nightly backup (§4), with an alert when a check-in is missed. If that costs extra on our plan, use free heartbeats in the uptime tool instead (§3).
6. Settings: `SENTRY_DSN`, `SENTRY_ENVIRONMENT`, `SENTRY_RELEASE` in `backend/.env` on the server. These are not committed and are never `NEXT_PUBLIC_*`.
7. Unit test: an error that carries an email, phone, JWT, cookie, request body and query string reaches the transport with none of them.

**Website** (about one day)
1. Add `@sentry/nextjs`. Create `instrumentation.ts` (server + edge), `instrumentation-client.ts` and a new `global-error.jsx`. Also report from `error.jsx`.
2. Wrap `next.config.mjs` with `withSentryConfig`: `tunnelRoute: '/monitoring'`, `sourcemaps.deleteSourcemapsAfterUpload: true` (source maps go to Sentry and are **not** served to the public), `widenClientFileUpload: true`.
3. Source maps are uploaded during `next build` on the server, with `SENTRY_AUTH_TOKEN` in `frontend/.env`. The token gets only the upload permission (`project:releases`), is never committed and never has the `NEXT_PUBLIC_` prefix. If the upload fails, the build continues and the error is printed.
4. Make sure `frontend/src/proxy.ts` (CSP/nonce) lets `/monitoring` through. Add a light rate limit for it in nginx.
5. Inbound filters: browser extensions, localhost, very old browsers, known crawler noise.
6. Check: `next build` on the 2-core server takes noticeably longer with uploads. Add the 2 GB swap recommended in DEPLOY.md first.

**Attendee app** (about half a day, plus the next store build)
1. Add `@sentry/react-native` with the Expo config plugin, as in the check-in app. Share the scrubber (copy `monitoring.ts`, or move it to a shared file used by both apps).
2. Report from `ErrorBoundary` in `_layout.tsx`. Use the SDK's native crash handler so crashes outside JavaScript are caught too.
3. Source maps: uploaded by EAS Build using an EAS secret `SENTRY_AUTH_TOKEN`. For over-the-air updates, upload the update's maps in the same step. The DSN is public by design; per-environment values go in `eas.json` as in the check-in app.
4. Ship with the build after the one now in review (D6). Update the store privacy answers in the same release.

**Check-in app:** already done. Only add it to the alert rules below.

### 2.5 Alert rules (email + Sentry mobile app push to you)
| Rule | Projects | Trigger |
|---|---|---|
| New issue in production | all | first time seen |
| Regression | all | a resolved issue happens again |
| Money path | api | any error tagged `area:webhook`, or path `/payments/*`, `/checkout*`, `/reservations*`: immediate |
| Error spike | api, web | more than 25 events in 5 minutes |
| Missed job | api crons | `expire-reservations` misses 3 check-ins in a row; nightly backup misses 1 |
| App stability | attendee, check-in | crash-free sessions below 99% over 24 h |
| Quota | org | 80% of the monthly error quota used (stops a noisy bug from using up the quota silently) |

Add spike protection, and a per-project rate limit so one loop can't use the month's quota.

### 2.6 Cost, risks, done when
- **Cost:** the free Developer plan (about 5,000 errors a month, 1 user) is likely enough at launch. Team is about $26/month (about 50,000 errors, more users) if needed. Engineering time is about 2 days.
- **Risks:** personal data leaking through a field we didn't think of (covered by two layers of scrubbing plus a test). Website build time and memory on a small server. A store build needed for the app. Quota used up by a loop (covered by rate limits and the quota alert).
- **Done when:**
  1. A deliberate test error from staging on each surface appears in Sentry with environment, release and a **readable** stack (source-mapped for the website and app).
  2. The scrubber test passes, and a manual look at 5 real events shows no email, phone, name, token, cookie or body.
  3. `curl https://<site>/_next/static/**/*.map` returns 404 in production.
  4. Each alert rule fired once in staging and the email or push arrived.
  5. A stopped job (staging, scheduler off) produces a "missed check-in" alert.

---

## 3. Uptime monitoring

### 3.1 What I found
- `/api/v1/health` answers without touching the database (correct for nginx/pm2). It returns `status`, `env`, `uptimeSeconds`, `paymentsEnabled`. **A database outage would still show "healthy".**
- Cloudflare sits in front of nginx. There is a WAF skip rule for `/api/` and Bot Fight Mode is off (DEPLOY.md §6), so outside monitors can reach the API.
- No monitoring service, status page or alert routing exists.

### 3.2 Monitors (Better Stack free, or UptimeRobot free; D3)
| Monitor | Check | Interval | Alert after |
|---|---|---|---|
| API alive | `GET https://eventsli.com/api/v1/health` returns 200 and contains `"status":"ok"` | 3 min | 2 failures from 2 regions |
| Payments still on | same URL contains `"paymentsEnabled":true` (catches a lost `.env` after a deploy) | 3 min | 2 failures |
| Website | `GET https://eventsli.com/` returns 200 and contains a stable text, for example the site name | 3 min | 2 failures |
| Event page renders | one long-lived public event page returns 200 | 5 min | 2 failures |
| Database ready (needs a small code change) | new `GET /api/v1/ready`: `select 1` with a 2-second timeout, cached 10 s, **not** used by nginx/pm2 | 3 min | 2 failures |
| Scheduler heartbeat (code change) | `expire-reservations` pings a heartbeat URL after each successful run | expects a ping every 5 min | 1 missed window |
| Backup heartbeat | nightly backup job pings on success (§4) | expects a ping every 24 h + 2 h grace | 1 missed |
| Domain / TLS | edge certificate (Cloudflare-managed) and domain expiry | daily | 14 days before expiry |

The origin certificate behind Cloudflare is invisible to outside monitors. Keep `certbot renew --dry-run` in the monthly checks list (§6).

**Alerts:** email plus push or SMS to your phone. Recovery notifications on. A deploy's few-second restart gap won't alert, thanks to the "2 failures" rule. Optional: a public status page at `status.eventsli.com` (one DNS record on Cloudflare, later).

### 3.3 Steps
1. Create the account. Turn on two-factor sign-in.
2. Add the monitors that need no code: API alive, payments on, website, event page, domain/TLS.
3. Add a 4-minute maintenance window used while deploying (optional).
4. Code change (after approval): add `/ready` and the scheduler heartbeat. Store the heartbeat URL in `.env` as `UPTIME_HEARTBEAT_URL`; if it is unset, nothing is sent.
5. Write the "who gets alerts and what to do first" runbook (§6, item 1).

### 3.4 Cost, risks, done when
- **Cost:** $0 on free plans. About $7–30/month if you want 1-minute checks or phone-call alerts. About half a day of work.
- **Risks:** false alarms if Cloudflare challenges the monitor (the WAF skip rule covers `/api/`; the website monitor may need its own skip rule). Alert fatigue if thresholds are too tight.
- **Done when:**
  1. A test monitor pointed at a path that doesn't exist alerts within 6 minutes, and the recovery notice arrives after it is fixed.
  2. Stopping the staging API alerts; starting it sends recovery.
  3. Turning the staging scheduler off triggers a missed-heartbeat alert.
  4. A normal production deploy causes **no** alert.

---

## 4. Backups

> **Answered 2026-12-05 (owner, from the dashboard and the server):**
> - **Plan:** Supabase **Pro**.
> - **Daily physical backups** at about 08:12 UTC, **7 kept** (28 Nov – 4 Dec listed).
> - **Point-in-Time Recovery:** **off** (an add-on).
> - **Database:** **25 MB** (largest table, `seats`, about 1 MB).
> - **Storage:** `event-media` 53 files / 66 MB, `payment-proofs` 13 files / 3 MB, `site-media` 7 files / 12 MB; `vendor-documents` empty.
>
> **D4 recommendation: do not buy PITR now.** It costs about $115 a month to protect a 25 MB database. Instead, run our own encrypted dump **every 6 hours** (BACKUPS.md). That cuts the worst-case loss from 24 h to 6 h for $0: about 3 MB per copy, so 35 days of copies is well under R2's free 10 GB. It also restores into a separate project, which PITR can't (§4.6). Revisit PITR when card sales are steady every day, or before a large on-sale.

### 4.1 First, check the real situation (you, about 10 minutes, nothing changes)
Supabase dashboard → the production project:
1. **Organization → Billing:** plan name (Free / Pro / Team). *The Free plan has no downloadable backups at all.*
2. **Database → Backups → Scheduled backups:** is there a list with one backup per day? Note the oldest date (Pro keeps 7 days, Team 14).
3. **Database → Backups → Point in Time:** enabled or not.
4. **Project Settings → Add-ons:** compute size (PITR needs Small or larger).
5. **Reports → Database:** database size, and **Storage → usage:** total size of the four buckets.
6. Send me the five answers, not screenshots of keys. I'll fill in the retention and recovery-window numbers in this plan.

Supabase's scheduled backups and PITR cover the **database only**. **Files in Storage buckets are not included.** That's why §4.3 exists.

### 4.2 Database: three layers
| Layer | What | Recovery point | Restore time | Cost |
|---|---|---|---|---|
| 1. Supabase daily backups | automatic on Pro | up to 24 h of data lost | about 1 h, **in place** (the whole project goes back in time) | included in Pro ($25/month) |
| 2. PITR (optional, D4) | continuous | about 2 minutes | about 1 h, in place | about $100/month for 7 days, plus Small compute about $15/month |
| 3. **Our own nightly dump** (new) | `pg_dump` of the `public` schema plus the Storage metadata, encrypted, sent off-site | up to 24 h | restored into a **separate** project, so you can copy back only what was lost | about $0 (R2 free tier) |

**Layer 3 steps** (on the server, as the `eventsli` user):
1. A **read-only** database role for backups, `backup_reader`, with `SELECT` on the tables only (created by a migration after approval). Its password lives only in `/home/eventsli/.backup.env` (mode 600).
2. `/usr/local/sbin/eventsli-backup` (nightly, 03:30 server time): `pg_dump --format=custom` through the Supabase **session pooler** (works over IPv4), then compressed, encrypted with `age` to a public key, so the server alone **cannot read old backups**. The private key is kept offline by you, in your password manager.
3. Upload with `rclone` to a Cloudflare R2 bucket `eventsli-backups` (private). The bucket's API token can **write only**: it can't list or delete, so a compromised server can't erase backups. Expiry rules: daily copies kept 35 days, monthly copies 12 months.
4. On success, ping the backup heartbeat (§3). On failure, Sentry plus an email.
5. Before **every migration**, take an extra on-demand dump in addition to Supabase's manual backup. The rollout docs already ask for the Supabase backup.

### 4.3 Storage buckets
| Bucket | Contents | Sensitivity | Plan |
|---|---|---|---|
| `event-media` | posters, galleries, stage-screen video (up to 40 MB a file) | public | nightly copy |
| `site-media` | homepage and brand images | public | nightly copy |
| `vendor-documents` | vendor insurance, licences | **private, personal/business** | nightly copy, **encrypted** |
| `payment-proofs` | offline payment receipts | **private, financial** | nightly copy, **encrypted** |

Steps: create Supabase **S3 access keys** (Storage → S3 connection) with read access, then nightly `rclone copy` (never `sync`, so a deletion in production can't spread to the backup) into R2. Private buckets go through an `rclone crypt` remote. Run a weekly check comparing object counts in production and backup. The heartbeat is shared with §4.2.

### 4.4 Tested restore into staging (quarterly, and once before go-live)
1. Create (or reuse) a **separate staging** Supabase project. Free works if the database is under 500 MB; otherwise Pro compute (about $10/month, can be paused). **Never** use production credentials there.
2. Download last night's dump from R2 and decrypt it on **your** machine with the private key. Restore with `pg_restore --no-owner --no-privileges` into staging.
3. Run `node backend/scripts/verify-schema.js` and `migration-gap.js` against staging. Compare row counts of the 15 key tables (events, orders, tickets, seats, reservations, ledger, payouts, offline_payments, profiles, organizers…) with the counts the backup job records at dump time.
4. Restore the bucket copies into staging Storage and open 10 random event posters and one private receipt through the app.
5. Point a local API at staging (`EVENTSLI_TEST_REMOTE_DB=<staging ref>`) and run the integration suite. The test guard refuses any other remote database.
6. Record the times: how long until staging is usable (target under 2 hours) and how old the newest restored order is (target under 24 h, or minutes with PITR).
7. Delete the decrypted dump from your machine.

### 4.5 Secrets: the backup that is easy to forget
A database restore is useless without the server's `.env` values. `QR_JWT_SECRET` signs every ticket's QR code: lose it and every issued ticket stops scanning. `JWT_SECRET` and `IP_HASH_SALT` matter too. Keep one encrypted copy of `backend/.env` and `frontend/.env` in your password manager, updated after every key rotation. **Not** in git, **not** in R2 next to the data.

### 4.6 Cost, risks, done when
- **Cost:** Supabase Pro about $25/month (if not already), optional PITR about $115/month, R2 about $0 (under 10 GB; $0.015 per GB-month after). About 1.5 days of work.
- **Risks:**
  - Supabase's in-place restore (layers 1 and 2) erases everything after the restore point. That includes paid orders whose buyers already hold emailed QR codes. Replaying Stripe events would re-create those orders with **new** ticket ids, so the emailed codes would no longer match. **Prefer restoring into staging and copying back only the damaged rows**, and use in-place restore only for total loss (§5.6).
  - Dumps contain personal data. Encryption plus a write-only token covers this.
  - The pooler connection or `pg_dump` version must match Postgres 17.
- **Done when:**
  1. §4.1 is answered and recorded here.
  2. Seven nightly runs in a row succeeded, with heartbeats received.
  3. One full staging restore was done with the times recorded, row counts matched, and files opened.
  4. The server's own key can't delete or list objects in the R2 backup bucket (tested).
  5. An encrypted copy of the secrets is confirmed in the password manager.

---

## 5. Spend alerts, provider by provider

Three different kinds of protection:
- **Billing alert:** you get an email; nothing stops.
- **Hard limit:** the provider stops spending (the service may stop too).
- **App-level cap:** Eventsli itself refuses to spend, so service degrades gracefully.

| Provider | Used for | Billing alert | Hard limit | App-level cap (repo) | Where to check / set |
|---|---|---|---|---|---|
| **Supabase** | database, storage, bandwidth | usage emails at quota thresholds (automatic on Pro) | **Spend Cap** toggle (Pro): keep **ON** until traffic is known | none needed | Organization → Billing → Spend cap; Usage page |
| **Twilio** (SMS) | consent and transactional SMS, organizer campaigns | **Usage Triggers**: e.g. $25 / $50 / $100 per day for SMS | turn **auto-recharge OFF** (prepaid balance becomes the hard limit); **Geo Permissions**: allow only the countries you sell in | per-number daily limit, per-country daily cap, daily marketing budget ([policy.js](../backend/services/sms/policy.js)) | Console → Usage → Triggers; Billing; Messaging → Settings → Geo permissions |
| **Vonage** (SMS) | backup SMS provider | low-balance email | auto-reload OFF; restrict countries | same as above | Dashboard → Billing; Settings |
| **Brevo** | all transactional email | email when credits run low | plan credits are the limit; **when they run out, emails stop** (outage risk, not overspend) | email sends report `sent:false`; Sentry will flag spikes after §2 | Account → Plan & usage; notifications |
| **Meta WhatsApp** | VIP Services messages | Business Manager → Billing: payment threshold emails | **no simple hard cap on the WhatsApp account; verify in Business Manager**; `WHATSAPP_DRY_RUN` stops all sending | only staff-started messages, no bulk sending | Meta Business Suite → Billing & payments → WhatsApp account |
| **Google Gemini** (AI) | event-creation AI, poster reading, assistant | **Cloud Billing budget** with alerts at 50/90/100% | **API quota limits per day** (the real hard cap); key restricted to the server's IP and the Gemini API only | `AI_ASSISTANT_DAILY_CAP` (default 300); **`AI_GLOBAL_DAILY_CAP` unset means unlimited: set it** (e.g. 500) | Google Cloud → Billing → Budgets; APIs → Quotas |
| **Groq** (AI) | AI fallback | usage email (if offered on the plan) | **spend limit** in Groq console (verify on your plan) | same AI caps | console.groq.com → Settings → Billing / Limits |
| **Google Places** | address autocomplete on event forms | same Cloud budget as Gemini (same or separate project) | **per-API daily quota** (e.g. 2,000 requests/day); key restricted to the server IP + Places API only | none in code | Google Cloud → APIs → Places → Quotas; Credentials |
| **Stripe** | card sales (direct charges on organizer accounts) | not a spend risk for the platform (organizer pays fees; Stripe carries losses, T-074). **Turn on emails** for disputes, failing webhooks and payout failures | n/a | webhook dedupe, out-of-order handling | Dashboard → Settings → Notifications (platform account) |
| **Hostinger** | VPS (fixed price) | renewal reminders | fixed plan, no usage billing. **Risk is expiry, not overspend:** keep auto-renew ON with a valid card | n/a | hPanel → Billing |
| **Cloudflare** | DNS, proxy | Notifications: usage-based billing alert (if any paid product) | free plan | n/a | Dashboard → Notifications |
| **Expo / EAS** | app builds, push | email when the free build quota is near | free plan limits builds (no overage on free) | n/a | expo.dev → Billing |
| **Sentry / uptime / R2** (new) | this plan | quota alert (§2.5); R2 usage notification | Sentry spike protection; R2 free tier | n/a | each dashboard |
| **Anthropic** | **not used by Eventsli.** Only relevant if you hold API keys for other work | Console → spend limits and alerts per workspace | monthly limit | n/a | console.anthropic.com → Settings → Limits |

**Steps (you, about 2 hours, with me if you want):** go down the table once. For each row write in this document: alert amount set ☐, hard limit set ☐, two-factor sign-in on ☐. **Code steps after approval:** set `AI_GLOBAL_DAILY_CAP` in the server `.env`, and add a weekly "spend so far" email to admins from the data the SMS and AI caps already record (optional).

**SMS fraud risk (important).** The opt-in confirmation SMS is sent to whatever number a visitor types at checkout, registration or demo booking. That is the classic setup for "SMS pumping" fraud, where bots enter premium-rate numbers. The per-number and per-country caps help. **Twilio Geo Permissions limited to your selling countries is the strongest single protection.** Turn on Twilio's fraud protection settings if they are available on your account.

**Done when:** every row has an alert and, where the provider offers one, a hard limit. A test budget alert (Google Cloud lets you set a $1 budget temporarily) reached your email. `AI_GLOBAL_DAILY_CAP` is set.

---

## 6. Rollback and safe deployment

### 6.1 Where things stand (from the repo, 2026-12-05)
- `main` = `origin/main` = `19a4da2`. Everything **committed** is pushed. Commit messages are placeholders (`fvhjnc`, `dchj`, `dfgv`…), so picking "the last good version" means reading diffs.
- **Uncommitted:** 101 modified files (+3,924 / −947 lines), 104 new files, 1 deleted. That's 68 in `attendee/`, 64 `backend/`, 54 `frontend/`, 7 `mobile/`, 7 `docs/`, 5 migrations.
- **New migrations, not committed:** `20270103 content_rule`, `20270104 event_day_guide`, `20270105 app_listings`, `20270106 discovery_quality`, `20270107 discovery_engagement`.
- **Committed migrations not confirmed on production:** unknown until `migration-gap.js` runs on the server. Several are recorded in my notes as "not applied" (for example 20261224, 20261225, 20261226, 20261228–31, 20270101, 20270102).
- **`migration-gap.js` has no checks for 7 committed migrations:** `20261228090000`, `20261229090000`, `20261230090000`, `20261231090000`, `20261231100000`, `20270101090000`, `20270102090000`. It would report them as neither present nor missing. Extend it before relying on it.
- **Deployed commit:** unknown from here.
- **App builds already depend on uncommitted server code:** iOS build 7 / Android vc 3 contain the "First/Last name" and "Near me" changes, and the app's "Pay the organizer directly" flow needs new endpoints. The server must have that code **before** App Review tests those builds.

### 6.2 Uncommitted work, by feature (from file names and my notes)
| # | Feature | Server | Website | Apps | Migration |
|---|---|---|---|---|---|
| A | Names + Near me, app manual payment | yes | register form | attendee | none |
| B | Content rule (banned categories, reports) | yes | admin page, Report button, /guidelines | — | 20270103 |
| C | Tonight + Event Day guide, door-conflict warning | yes | admin + organizer guide | check-in (`mobile/`) | 20270104 |
| D | App listings ("Post an event") | yes | — | attendee | 20270105 |
| E | Discovery quality + engagement (ranking, trust, Recommended) | yes | homepage, /events, admin | attendee filters | 20270106, 20270107 |
| F | Checkout steps + extras | small | checkout | attendee checkout | none |
| G | Assistant panel redesign | — | yes | — | none |
| H | Attendee look (Inter font, Home/Event redo, icon, accessibility) | — | — | attendee | none |

Several shared files (`app.js`, `routes/admin/index.js`, `eventController.js`, `settingsSchema.js`, `migration-gap.js`) are touched by more than one feature.

### 6.3 Commit plan (after approval; nothing is pushed without your word)
1. Before committing, make a full safety copy of the working tree: `git stash create` plus a patch file in the scratchpad, so nothing can be lost.
2. Commit **in this order**, one feature per commit, with a clear message such as `feat(content-rule): …`: **A → F → B → C → D → E → G → H**. A goes first because App Review needs it. Each migration goes in the same commit as the server code that needs it.
3. Shared files: split their changes between the feature commits with a non-interactive staged patch. If a file can't be cleanly separated, it goes with the **earliest** feature that needs it, and the commit message says so.
4. **Test each commit on its own** in a temporary git worktree: backend unit tests, frontend check, lint, tests and build, attendee typecheck and tests, mobile typecheck. A commit that only passes together with a later one gets merged with that one.
5. Run the full CI-equivalent locally (`npm run preflight` plus integration tests on the local Supabase) on the final result.
6. Tag the last commit that is on the server today as `release-<date>-prev` and each new deploy as `release-<date>`, so rollback targets are named, not guessed.

### 6.4 Migration compatibility checks (before any migration touches production)
The rule is **expand, then contract**: a migration applied before the deploy must work with **both** the code the server runs now **and** the new code.

For each pending migration:
1. **Scanned:** none of the recent migrations drops a column or table, renames anything, or changes a column type. Dropped constraints are each re-added in the same file. Deletes are inside functions and run only when called.
2. **Two signature changes to verify:** `20261202120000` drops the old `event_door_manifest(…)` and `20270102090000` drops the old `delete_user_account(UUID, BOOLEAN)`. Check that the code running on the server doesn't call the old signature, or deploy the code immediately after the migration and expect a short gap.
3. **New CHECK constraints against real data:** before applying, run a read-only query on production counting rows that would fail each new constraint (I'll write these per migration). Zero is required, or the migration fails half-way, or worse, blocks writes.
4. **Old code against the new schema:** in CI or locally, apply all migrations, then run the **currently deployed** commit's integration tests against that schema. This has been done once by hand ("304/311", PRODUCTION-ROLLOUT.md §8). Turn it into a repeatable script.
5. **Order:** run `migration-gap.js` on the server, then take a backup (§4.2: Supabase manual backup + our dump), then apply migrations one at a time with `apply-migration.js` (never the SQL editor), then run `migration-gap.js` again. All must show "present + recorded". Then deploy the code.

### 6.5 Release procedure (every deploy)
1. CI green on the exact commit. Tag it.
2. Hostinger **VPS snapshot** (covers server-level changes; check the free snapshot count in hPanel).
3. Backups (§4.2) and migrations (§6.4), if any.
4. `deploy-eventsli` → smoke checks: `/health`, `/ready`, homepage, one event page, admin sign-in, a test-mode checkout on staging only.
5. Watch Sentry and the uptime monitors for 30 minutes. Write in the release log which commit and which migrations went out.

**Deploy script improvements (code/infra change, after approval):**
- Use `npm ci` instead of `npm install` (exact, repeatable installs; the rollback docs mix both).
- Build into a **new release folder** and switch a symlink only after the build succeeds. The site then never runs a half-finished build, and rollback becomes switching the symlink back: seconds instead of a 5–10-minute rebuild on the 2-core server.
- After reload, check `/health` and `/ready`. If either fails for 60 s, switch back automatically and alert.

### 6.6 Recovery procedures
| Level | Situation | Action | Time |
|---|---|---|---|
| 1 | Bad code, no migration | Switch back to the previous release folder (after 6.5), or `git checkout release-…-prev` + `npm ci` + build + reload (today) | seconds / 10 min |
| 2 | Bad code after an additive migration | Same as 1. The schema stays (expand/contract makes old code work) | same |
| 3 | A migration's function is wrong, data is fine | **Forward fix:** a new migration restoring the previous function body, copied from the earlier migration file that defined it. Keep a "revert SQL" note in each risky migration's header | 30–60 min |
| 4 | Some data damaged or deleted | Restore last night's dump (or PITR) into **staging**, then copy back only the affected rows in one transaction, with an `admin_audit` entry. Production keeps everything else | 1–3 h |
| 5 | Database lost or unusable | Supabase in-place restore (daily or PITR). Then: list Stripe payments after the restore point and **replay their webhook events** (Stripe dashboard → resend events, or `stripe events resend`). Re-send tickets to those buyers, because their emailed QR codes are no longer valid. Re-run the storage copy back | 2–6 h |
| 6 | Server lost | New VPS from DEPLOY.md, plus `.env` from the password manager, plus a DNS change on Cloudflare. Or restore the Hostinger snapshot | 2–4 h |

### 6.7 Cost, risks, done when
- **Cost:** $0. About 1–2 days to commit, test and tag, plus about 1 day to improve the deploy script.
- **Risks:** a feature commit that doesn't build without a later one (the per-commit test in a worktree covers this). An App Review rejection if the server lags behind the app build (deploy A first). A migration failing half-way on real data (the read-only pre-checks and one-at-a-time applies cover this).
- **Done when:**
  1. The working tree is clean and every feature is its own tested commit with a readable message.
  2. `migration-gap.js` covers every migration and shows production fully present and recorded.
  3. A rollback drill on staging: deploy, switch back, switch forward. Each under 1 minute after the deploy-script change.
  4. A level-4 drill on staging (restore into a second project, copy back one deleted order) succeeded.

---

## 7. More we can do (ranked by value for the effort)

| # | Item | Why | Effort | Cost |
|---|---|---|---|---|
| 1 | **Incident runbook** (1 page): who is alerted, the first 5 checks (`pm2 list`, logs, Cloudflare status, Supabase status, Stripe status), how to switch payments off, a message template for organizers | Alerts are useless without a next step | 2 h | $0 |
| 2 | **Two-factor sign-in on every account:** GitHub, Supabase, Stripe, Cloudflare, Hostinger, Twilio, Vonage, Meta, Google Cloud, Groq, Brevo, Apple, Google Play, Expo, Sentry | One stolen password could take everything | 1 h (you) | $0 |
| 3 | **Secrets inventory + rotation dates** (which key is where, when last rotated). Restrict the Google API keys (IP + API), make the Stripe key restricted if possible, give the Supabase service key to the server only | Limits damage from one leaked key | 2 h | $0 |
| 4 | **Twilio Geo Permissions + fraud protection** (§5) | SMS pumping can cost hundreds in one night | 15 min | $0 |
| 5 | **Email authentication:** check SPF, DKIM and DMARC for the Brevo sending domain on Cloudflare; DMARC reports to an inbox | Tickets landing in spam reads as "I never got my ticket" | 30 min | $0 |
| 6 | **Server health alerts:** disk above 80%, memory, swap (the box has no swap; DEPLOY.md recommends 2 GB). Hostinger panel alerts or a tiny cron script + heartbeat | A full disk stops logs, builds and uploads silently | 2 h | $0 |
| 7 | **Database health:** Supabase **Advisors** (security + performance) monthly; slow-query review with `pg_stat_statements`; disk-growth alert | Catches missing indexes before an on-sale | 1 h / month | $0 |
| 8 | **CI as a gate:** branch protection on `main` (CI must pass); Dependabot weekly for security updates | Today a red CI can still be deployed | 1 h | $0 |
| 9 | **Load test before big on-sales:** k6 against **staging** on hold → checkout → webhook (there is already `load-gate.js` for the door) | Find the limit before buyers do | 1 day | $0 |
| 10 | **Off-server logs:** ship pm2 logs to Better Stack Logs or Axiom (free tiers), with the same redaction | If the server dies, its logs die with it | half a day | $0–10/month |
| 11 | **Privacy paperwork:** sign data-processing agreements (Sentry, Better Stack, Cloudflare); list them in the privacy policy; set retention (errors 90 days, logs 30) | Required once personal data reaches processors | 2 h | $0 |
| 12 | **Monthly checks list:** `certbot renew --dry-run`, restore drill (quarterly), unused-key cleanup, spend review, Advisors | Small habits that prevent big surprises | 30 min / month | $0 |
| 13 | **Webhook health view:** an admin page counting `webhook_events` with errors in the last 24 h (the data already exists) | Money problems are visible without reading logs | half a day | $0 |
| 14 | **Feature switches for risky launches:** keep new features off by default and switch them on after deploy (already done for offline checkout and partners) | Turning a feature off is faster than a rollback | per feature | $0 |

---

## 8. Proposed order, effort and monthly cost

| Step | What | Who | Effort | Monthly cost |
|---|---|---|---|---|
| 1 | §4.1 backup facts, two-factor sign-in (§7.2), Twilio Geo (§7.4), spend table (§5) | you (I can guide) | 3 h | $0 |
| 2 | Commit plan (§6.3), extend `migration-gap.js`, run it on the server | me + you on the server | 1–2 days | $0 |
| 3 | Deploy feature A (App Review dependency) with the §6.5 procedure | you deploy, I prepare | 2 h | $0 |
| 4 | Uptime monitors without code (§3.3 steps 1–3) | you (15 min) | 15 min | $0 |
| 5 | Sentry API + website (§2.4) | me | 1.5 days | $0 (free plan) |
| 6 | Nightly DB + storage backups to R2, restore drill (§4) | me + you (keys) | 1.5 days | $0–2 |
| 7 | `/ready`, scheduler heartbeat, `AI_GLOBAL_DAILY_CAP`, deploy-script release folders (§3, §5, §6.5) | me | 1.5 days | $0 |
| 8 | Sentry in the attendee app with the next store build (§2.4) | me | half a day + build | $0 |
| 9 | Remaining §7 items | both | ongoing | $0–10 |

**Monthly total:** about **$0–5** extra on free tiers, plus Supabase Pro ($25) if not already on it. About **+$115** if you choose PITR, and +$26 if you outgrow Sentry's free plan.

---

## 9. Approval

Tick what you approve. I'll start with the lowest-risk items and stop at each point that touches production for your go-ahead.

**Approved 2026-12-05.** D1 yes (existing Sentry org, free plan). D2 yes (ids in server reports only; removed in the apps). D3 Better Stack free. D4 **deferred** until the Supabase plan, size and backup settings are known. D5 R2 yes. D6 attendee Sentry in the next store build. D7 feature commits.

Your conditions, which apply to every phase:
- No production data changes, migrations, deploys, pushes or provider-setting changes without your explicit approval.
- Existing uncommitted work is preserved, with a verified safety copy before commits are restructured.
- `migration-gap` is fixed and tested before anyone relies on it.
- `AI_GLOBAL_DAILY_CAP` value is chosen, but production `.env` is not touched.
- Backups are not "done" until restored in staging.
- A progress report follows each phase.

---

## 10. Progress log

### Phase 1: repository safety + migration audit (2026-12-05), done

**Safety copy** at `D:/Projects/eventsli-safety/2026-12-05-pre-split/`, outside the repo. See `RESTORE.md` there.
- Taken of HEAD `19a4da2`: 225 changed or new files plus 1 deleted file.
- Three independent copies: a byte-exact tar with a sha256 manifest, `tracked.patch`, and a local-only git ref `refs/safety/pre-split-2026-12-05` (`a56e3f9`, never to be pushed).
- **Restore rehearsed** in a throwaway worktree: all 225 files byte-identical, `git status` identical, diff identical, tree identical to the ref. The worktree was removed afterwards.
- Untouched: the existing `stash@{0}`, `.snapshots/phase1-tree` and `.claude/worktrees/…` were already there.

**Migration checker fixed and proven.** These are local tooling files, not committed yet:
- `backend/scripts/migrationFingerprints.js`, new: every fingerprint in one place, with no database code.
  - Added the **7 missing fingerprints** (20261228–20270102).
  - Fixed **2 that could not tell whether their migration ran**: 20261111's snippet was already in 20260915; 20261217 re-creates a constraint under the same name.
  - Marked the 2 catch-up files and the 1 Storage-only check.
- `backend/scripts/migration-gap.js`:
  - reports **UNCHECKED** files, recorded-but-not-present, and fingerprints with no file;
  - exits **2** on any problem (it used to exit 0 even with missing migrations);
  - adds `--url=` for local databases only (refuses any host but this machine).
- `backend/scripts/migration-gap-selftest.js`, new: replays **all 121 migrations** into a throwaway local Postgres (same Supabase image as production, 17.11). Result: **69 of 69 fingerprints absent before, present after, and surviving every later migration**, with a run both without and with a Storage stand-in table. migration-gap exits 2 at the baseline and 0 at the end.
- `backend/test/migrationFingerprints.test.js`, new, 7 tests in `npm test`:
  - fails if a new migration has no fingerprint;
  - fails if a fingerprint names something its file never writes;
  - fails if a function snippet already exists in an earlier definition. A regression test proves this detector catches the real 20261111 case;
  - fails if `--url` accepts a non-local host.
- `backend/scripts/migration-precheck.js`, new, read-only:
  - finds existing rows that would make a pending migration fail;
  - reports the one visible data change;
  - reports database and Storage sizes (for D4).
  - Proven both ways: planted conflicts are reported BLOCKED (exit 2), and applying the real migrations then fails exactly as predicted. Without conflicts it reports ok.

**Migration audit findings**
- All 121 migrations apply cleanly, in order, to an empty database.
- **Running twice:** every migration from 20260917 on (all pending ones included) re-applies without error. The 15 that refuse are from Aug–Sep 2026; they fail and roll back, and don't change anything.
- **Data changes on apply:** bucket inserts and updates (only where Storage exists), `seats.seat_index` filled where empty (20261223), and **category label "Nightlife" → "Late night"** (20270103, only if it still reads "Nightlife").
- **Can fail on existing data:** only 20261216 (two live tickets on one seat) and 20261223 (two seats with the same number at one table). `migration-precheck.js` checks both.
- **Older code against the new schema:** the two migrations that drop a function signature (20261202120000 `event_door_manifest`, 20270102090000 `delete_user_account`) re-create it with the old parameters first and new ones last with defaults, so code calling the old form keeps working.
- **Local development database** (not production): migration-gap reports **15 missing** (20261127–29, 20261213, 20261228 onward). Integration tests for those features can't pass locally until they are applied there. Not applied: awaiting your approval.

**Tests:** fingerprint tests 7/7. Backend unit suite **1112/1113**. The one failure is **pre-existing and pushed** (`23f2333`, 2026-11-29): `test/venueStudio.test.js` expects a minimum venue width of 1000, but `services/venueStudio.js` now clamps to `MIN_WORLD` 400. The test is stale, and CI's unit job will be red until it is fixed. It's a one-line test change, proposed for the commit phase.

**Still to do before production can be trusted** (needs the server, with your approval):
1. On the server: `git rev-parse HEAD`, then `node scripts/migration-gap.js` and `node scripts/migration-precheck.js` (both read-only). This needs the new scripts on the server, so either copy just these 3 files there or wait for the commit and deploy.
2. §4.1 dashboard answers (Supabase plan, backups, PITR). `migration-precheck.js` also prints the database and Storage sizes.

### Between the phases (owner, 2026-12-05)
You committed and pushed everything as `95b1457` and deployed it, so the commit split no longer applies. I checked that the commit equals the safety copy plus my tooling: nothing was lost. Two later commits (`1ea48c6`, `3ac1e4e`, fees and commission) were pushed and **deployed at 02:26 UTC**. **Correction:** I first said they were not live, because I read the commit times (Cairo, UTC+2) as UTC. The server's checkout is `3ac1e4e`, and the API started one minute after that commit. Its migration `20270108090000_commission_bearer` was **confirmed applied** on production (owner, 2026-12-05), so checkout is safe. That migration's fingerprint was added by the other session and is proven; it reaches the server with the next commit.

### Phase 2: the seven approved items (2026-12-05), done locally, nothing deployed

| # | Item | Result |
|---|---|---|
| 1 | Stale venue test | Fixed. It now uses `MIN_WORLD` (exported), plus a smallest-size case |
| 2 | Sentry, API + website | Built, inert until DSNs are set. Privacy proven with the real SDK (below) |
| 3 | Encrypted backups + restore | Built and rehearsed end to end in Docker stand-ins. **Not "done"** until the real R2 + staging drill ([BACKUPS.md](BACKUPS.md)) |
| 4 | `/ready` + scheduler heartbeat | Built; tested in unit tests and against the real local database |
| 5 | `AI_GLOBAL_DAILY_CAP` | **100** recommended (below). Not set anywhere yet |
| 6 | Deploy with instant rollback | Built; 21/21 scenario checks in a Linux + pm2 test bed. Not installed |
| 7 | Release tags | `release-2026-12-05-2` → `3ac1e4e` (**live** since 02:26 UTC), `release-2026-12-05-1` → `95b1457` (live 01:30–02:26 UTC, the rollback point). Corrected after the server check. **Local only**: pushing needs your OK |

**Sentry: what the tests proved**
- `test/sentryEndToEnd.test.js` runs the **real v11 SDK** with the API's options and a capturing transport. A request carrying an email, phone, name, password, JWT cookie, auth header, Stripe key, IP and query string produces a report containing **none of them**, while keeping the order id (D2) and the `area` tag. A 4xx refusal produces no report.
- The real API (`server.js`) booted with a DSN pointed at a local capture server. A real 500 (the local database is missing a migration) arrived tagged `area: api`, with the database error and the environment, and 0 leaks.
- Website: a production build ships **0 public source maps**. The `/monitoring` relay forwards reports for our own Sentry project (200) and refuses any other (403). Without a DSN, visitors download only a 1.8 KB stub, not the 496 KB SDK.
- Four v11 surprises, each handled:
  - **v11 collects user info, cookies, headers, bodies and query strings by default.** Every category is now off explicitly.
  - Its Express integration reported errors before our handler, untagged, and its duplicate filter then dropped our tagged report. That auto-capture is now off.
  - Spans use a new shape. The scrubber handles both shapes.
  - `tunnelRoute` is deprecated. We use `tunnel` + `serveTunnelIntegration` instead.
- Alert rules, Sentry's own scrubbing settings and the privacy-policy line are still dashboard work for you (§2.3, §2.5).

**Backups: what the rehearsal found** (all fixed in the scripts; details in [BACKUPS.md](BACKUPS.md))
- **A plain restore would have opened every table to the public API**: 0 → 693 `anon` grants, because fresh Supabase databases grant by default. The restore now locks those roles first, and fails if they end up with more access than production.
- A row breaking a foreign key (the local database has one orphan `email_verifications` row) made restores impossible. Such rows are now restored and reported as a DATA PROBLEM.
- A failed file check didn't stop the restore. It now does.
- Final rehearsal: 99 tables, **46,296 rows identical**; functions, indexes, triggers, constraints, RLS and grants identical; files byte-identical; production target, non-empty target and damaged file all refused.

**AI cap (item 5).** `AI_GLOBAL_DAILY_CAP` counts successful organizer AI generations (event creator, poster reading, …) across everyone in a rolling 24 h. Each organizer already has 2 a day, super admins are exempt, and the homepage assistant has its own cap of 300. **Recommended value: `AI_GLOBAL_DAILY_CAP=100`.** That allows 50 organizers using their full daily allowance, far above today's numbers, and with Gemini's per-request prices it stays a few dollars a day at worst. Also set a daily request quota on the Gemini API in Google Cloud as the hard stop (§5).

**Other findings**
- **Dependency audit:** the API's Sentry package brought in a vulnerable `minimatch` (high). It's fixed with an override, so production advisories are back to the **7 that were already there before this work**: `ws` (high), plus `exceljs` → `archiver` → `glob` (moderate). Those keep CI's audit step red. They are a separate fix, which I recommend next.
- Website tests on this machine must run from an uppercase `D:` folder (known Windows quirk; already in my notes).
- Another session works in this repo at the same time. I changed only my own files.

**Tests:** backend 1151/1151, website 1581/1581 (181 files), lint clean (2 old warnings), static checks pass, secret scan clean, website production build passes.

**Waiting for your approval** (nothing here has been done):
1. **Sentry accounts:** create projects `eventsli-api` and `eventsli-web` in the existing organization; set the data-scrubbing settings (§2.3); create a source-map upload token.
2. **Server `.env` values** (`/var/www/eventsli/backend/.env` and `frontend/.env`, or the shared folder after the switch-over):
   - backend: `SENTRY_DSN`, `SENTRY_ENVIRONMENT=production`, `HEARTBEAT_URL_SCHEDULER`, `AI_GLOBAL_DAILY_CAP=100`;
   - frontend: `SENTRY_DSN` and `NEXT_PUBLIC_SENTRY_DSN` (the web project's DSN, same value), `SENTRY_ENVIRONMENT` and `NEXT_PUBLIC_SENTRY_ENVIRONMENT=production`, `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN`.
3. **Better Stack monitors:** `/api/v1/health` (keyword `"status":"ok"` and `"paymentsEnabled":true`), `/api/v1/ready`, the homepage, a heartbeat for the scheduler (5 minutes) and one for backups (1 day + 2 h grace).
4. **Backups:** the one-time setup in [BACKUPS.md](BACKUPS.md) (age key, R2 bucket with lifecycle and lock, Storage S3 key, server tools, cron). Then the real restore drill against a staging project.
5. **Deploy switch-over** ([DEPLOY.md](DEPLOY.md), "Releases with instant rollback").
6. Committing this work, pushing the two tags, and deploying, **in that order**. (`3ac1e4e` and its migration are already live; checked 2026-12-05.)

### Phase 3: dependency advisories (2026-12-05), done locally, nothing pushed
All 9 advisories cleared; **both CI audit steps now report 0** (they were red before this work began). Details and the reason for each pin: [SECURITY-ADVISORIES.md](SECURITY-ADVISORIES.md).
- `ws` 8.21.3 → 8.23.1 (high; the API's own dependency, floor raised).
- `cross-spawn` 7.0.6 → 7.1.2 (critical, dev only, in-range update).
- `minimatch` → 11.0.8+ (high; the old override pointed at a now-vulnerable 11.0.5).
- exceljs chain: `unzipper` 0.12 (drops `fstream`/`rimraf`/`inflight`) and `glob` 14 under `archiver-utils`. Moving `archiver` to 7 was tried and **rejected**: it breaks exceljs's streaming writer.
- `next.config.mjs`: `serverExternalPackages: ['exceljs']`. exceljs only runs in the browser, and its Node code had started failing the server build.
- Verified: exceljs round-trips through all four zip paths; backend 1151/1151, website 1581/1581, lint, static checks, production build, secret scan.

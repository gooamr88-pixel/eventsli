# iOS release log — Eventsli (the attendee app)

What was done to put **Eventsli**, the app people buy tickets in, on Apple's
TestFlight and App Store: step by step, with the commands, what the tools
asked, what went wrong and why. Add to it every time something is done, so
the next person (or the next session) knows exactly where things stand.

The check-in app (`mobile/`, **Eventsli Check-in**) has its own log:
`mobile/IOS-RELEASE-LOG.md`. The two apps share one Apple team, one
distribution certificate and one App Store Connect API key, and nothing else.

Owner-facing guides written alongside this log:

- `docs/testflight-guide-attendee.html`: this app, from this PC to TestFlight.
- `docs/release-guide-2026-12-02.html`: the whole release order (GitHub, server, stores).

---

## 1. Identifiers and where things live

| Thing | Value | Where |
|---|---|---|
| App name | Eventsli | `app.json` → `expo.name`; App Store Connect |
| Bundle ID | `com.eventsli.app` | `app.json` → `ios.bundleIdentifier`; registered in the Apple team by the first EAS build (2026-12-02) |
| App version | `1.0.0` | `app.json` → `version` (never yet on the App Store) |
| Build number | managed by EAS (`appVersionSource: remote`, `autoIncrement`) | `eas.json` |
| EAS project | `@yousef424/eventsli`, id `01590b0d-fad0-44f7-9cdc-52113f9dd68b` | `app.json` → `extra.eas.projectId` |
| App Store Connect app id | **`6841296016`** | https://appstoreconnect.apple.com/apps/6841296016 ; in `eas.json` → `submit.production.ios.ascAppId` since 2026-12-02 |
| Apple team | individual account, team id `RS8ZS37M47`; Account Holder **Fadi Auchi**; the Eventsli developer (Yousef Amr) has the Admin role | App Store Connect → Users and Access |
| Distribution certificate | serial `6AE719707CE1C149F5D24F7BBD0EDCCC`, the one made for the check-in app, shared; **expires 2027-11-15** | stored by Expo |
| Provisioning profile | Developer Portal id `FAL9N6SPHU`, active, **expires 2027-11-15** | stored by Expo |
| Push key (APNs) | Developer Portal id `2553TZDXJT` (does not expire) | stored by Expo |
| App Store Connect API key | `[Expo] EAS Submit -iNYLyp5Qx` (Developer Portal id `6SDBJ437CJ`, role ADMIN). Made for the check-in app; one key serves every app on the account. | stored by Expo; **do not revoke** |
| Over-the-air updates | `runtimeVersion.policy: appVersion`, channel `production` | `app.json`, `eas.json` |

> **The EAS project "eventsli" is this app's project.** `mobile/IOS-RELEASE-LOG.md`
> §4.3 describes a project of that name, created by mistake on 2026-11-15, as
> "empty, can be deleted". It was later taken over by this app. **Do not
> delete it.**

**Never in git, never in chat:** the Apple ID password, `.p8` key files, the
contents of `%USERPROFILE%\.app-store`.

---

## 2. What is in this first build (2026-12-02)

The code as of 2 December 2026, not committed at build time. What it contains
beyond the app as it was before:

- **3D seating**: the Seating Map's cube button shows the website's 3D and 360°
  room in a web view (`src/seating/Room3DView.tsx`, page
  `frontend/src/app/app-view/room/[slug]`). Needs the website deployed with
  that page. Adds the native module `react-native-webview`.
- The seat **list** view is gone (map only).
- **Filters sheet** (Home and Explore): name, venue, city/address, country,
  date, category, tickets on sale, with a live "Show N events" count. The
  Venue box needs the server's new `venue=` filter deployed.
- **Home**: Popular Events in pages of 4 with dots; "Our Sponsors" strip.
- **Explore**: "Near me" moved to second place.
- **Yellow E-ticket icon** (no scanner brackets): `scripts/appIcons.js`.
- **Accessibility pass** over the whole app: 44-point targets, ticks on chosen
  options, text up to 160%, screen-reader labels and actions; guarded by
  `test/accessibility.test.ts`.

---

## 3. The first build (2026-12-02)

From `D:\Projects\eventsli\attendee` (always this folder; see the check-in
log §4.3 for what happens from the wrong one):

```
npx eas-cli@latest login
npx eas-cli@latest build --profile production --platform ios
```

- It signed in to Apple with the Account Holder's Apple ID, registered the
  bundle ID `com.eventsli.app`, and set up signing.
- **Result: build finished.** Artifact:
  https://expo.dev/artifacts/eas/iUKq19gd1FC4eExbaAWaNPifmavi__8nnXb4RYfd3mE.ipa
- Push notifications: the build also set up the Apple push key `2553TZDXJT`
  (confirmed 2026-12-02 with `npx eas-cli@latest credentials -p ios` →
  production, answering **no** to the Apple login).

### 3.1 Push notifications: what the code already does (checked 2026-12-02)

The code is complete on both sides; only the Apple push key on Expo is unconfirmed.

| Part | Where | Status |
|---|---|---|
| Ask permission, get the Expo token, register it | `src/lib/push.ts` → `POST /me/push-devices` (`backend/controllers/meController.js`, table `push_devices` from migration `20261213090000_attendee_app.sql`) | ✅ code |
| Show in the foreground; a tap opens My Tickets / the inbox, also from a closed app | `src/lib/push.ts` (`listenForPush`, `openLaunchNotification`) | ✅ code |
| Inbox row + push, each sent once | `backend/services/attendeeNotifications.js` (Expo push API, batches of 100, dead tokens removed) | ✅ code; `test/attendeeApp.test.js` 14/14 pass |
| What triggers one | tickets ready (every paid order, via `sendTicketEmail`: card, offline, manual, free), ticket transferred to you, reminder before the event (scheduler, every 10 min), event cancelled, event moved, welcome | ✅ code |
| Server switches | `ATTENDEE_PUSH_ENABLED` (default on), `EXPO_ACCESS_TOKEN` (only if Expo "enhanced push security" is turned on) | in `backend/.env` |
| **Apple push key (APNs) on Expo** | `npx eas-cli@latest credentials -p ios` → production → "Push Key" | ✅ confirmed 2026-12-02: key **`2553TZDXJT`**, team `RS8ZS37M47`, added during the first build |

---

## 4. The first upload, and why it asked for a password (2026-12-02)

```
npx eas-cli@latest submit --platform ios --latest
```

What it printed:

```
Selected build uses "production" build profile but a submit profile with the same name is missing in eas.json. Using default ("production") profile
Ensuring your app exists on App Store Connect. This step can be skipped by providing ascAppId in the submit profile.
› Log in to your Apple Developer account to continue
› Restoring session C:\Users\youse\.app-store\auth\…\cookie
› Session expired Local session
? Password (for …):
```

**Why:** `eas.json` had no `submit` profile, so EAS did not know which App
Store Connect app to upload to. To find it (or create it), it needs an Apple
**password** sign-in. An App Store Connect **API key cannot create a new app**,
and without an `ascAppId` EAS does not use the key at all.

**The owner's decision:** upload with the API key, never a password.

**What was done:**

1. Cancelled the password prompt (Ctrl+C).
2. Checked App Store Connect → Apps: the **Eventsli** app already existed,
   id **6841296016**, "iOS 1.0 Prepare for Submission". So no new app was
   created (the New App form was cancelled).
3. Added to `attendee/eas.json`:
   ```json
   "submit": {
     "production": {
       "ios": { "ascAppId": "6841296016" }
     }
   }
   ```
4. Upload again with the key:
   ```
   npx eas-cli@latest submit --platform ios --latest
   ```
   If asked which App Store Connect API key to use: the existing
   **[Expo] EAS Submit -iNYLyp5Qx**. If it still asks for a password: Ctrl+C,
   then `npx eas-cli@latest credentials -p ios` → production → **App Store
   Connect: Manage your API Key** → **Use an existing API Key** → that key
   (answer **no** to an Apple login), then submit again.

**Status 2026-12-02: ✅ uploaded with the API key, no password.**

```
Using App Store Connect API Key from EAS credentials service.
√ App Store Connect API Key already set up.
Using Api Key ID: 6SDBJ437CJ ([Expo] EAS Submit -iNYLyp5Qx)
ASC App ID: 6841296016
√ Submitted your app to Apple App Store Connect!
```

| | |
|---|---|
| Version / build | **1.0.0 (5)** (EAS raised the build number from 4 to 5) |
| EAS build | `6087d9b4-19a6-4911-864d-46e18b58884a` (12/2/2026, 12:41 AM) |
| EAS submission | `0b2d8f0f-08b7-4457-ad5f-ba133409e025`: https://expo.dev/accounts/yousef424/projects/eventsli/submissions/0b2d8f0f-08b7-4457-ad5f-ba133409e025 |
| In App Store Connect | https://appstoreconnect.apple.com/apps/6841296016/testflight/ios |
| Built from | `main` at `03cb98f` (this round's code was committed and pushed as `2532f1c` + `03cb98f`) |

The build was run with **"Do you want to log in to your Apple account? → no"**:
it used the signing files already stored on Expo (*"Using remote iOS
credentials"*), so builds no longer need the Account Holder.

→ Still to record: the date the build shows as ready in TestFlight (Apple's
"has completed processing" email).

### 4.1 Remove the Apple session from this PC

The build left an Apple session folder on this PC (`%USERPROFILE%\.app-store`).
It had expired, but delete it anyway:

```
Remove-Item -Recurse -Force "$env:USERPROFILE\.app-store"
```

**Status:** to do / not yet confirmed.

---

## 5. TestFlight (to do)

In App Store Connect → Eventsli → TestFlight (the Admin can do all of it):

1. Wait until the build is no longer *Processing* (Apple emails).
2. *Missing Compliance* → "None of the algorithms mentioned above" → Save
   (normally not shown: `usesNonExemptEncryption: false`).
3. Internal Testing → **+** → group `Team` → add testers (users of this App
   Store Connect account) → add the build.
4. Testers: install **TestFlight**, accept the email invite, install Eventsli.
   Test checklist: `docs/testflight-guide-attendee.html` §7.

---

## 6. Open items before the App Store (not TestFlight)

| Item | Who | Notes |
|---|---|---|
| EU **Digital Services Act** trader status | Account Holder | App Store Connect shows the banner; needed before the app can be offered in the EU. App Store Connect → Business. |
| Age-rating questions (new: location sharing, dating) | Admin | App Information → Age Rating. The app uses approximate location for "near you". |
| China mainland AIGC / security declarations | — | Only if distributing in China mainland; otherwise exclude China in Pricing and Availability. |
| Store page, screenshots, privacy answers, review account | Admin | Follow the check-in app's `mobile/store/*.md` as a pattern. |
| ~~Website + server deployed with this round's changes~~ | Developer | ✅ 2026-12-02: `deploy-eventsli` (api 200, web 200). Checked live: `/app-view/room/adel-ogla-houston` answers 200; `/api/v1/public/events?venue=Golden` returns only "A Golden Tree Banquet". |
| ~~Push notification key confirmed~~ | Developer | ✅ 2026-12-02: `2553TZDXJT`. |
| **Renew certificate + profile before 2027-11-15** | Developer | Both apps share the certificate. EAS can renew them with the API key; plan it in October 2027. |

---

## 7. Every build after the first

From `D:\Projects\eventsli\attendee`, no Account Holder, no password:

```
npx eas-cli@latest build --profile production --platform ios
npx eas-cli@latest submit --platform ios --latest
```

If a tool asks to log in to Apple, answer **no** first: the stored
certificate, profile and API key should be enough.

**Over-the-air updates** (EAS Update) only for JavaScript-only changes, and
only to builds with the same `version` (runtime policy `appVersion`). Any
change that adds a native module, or changes the icon or `app.json`'s native
settings, needs a new build, and before release, a higher `version`.

---

## Change history

| Date | What | By |
|---|---|---|
| 2026-12-02 | First production iOS build; bundle ID registered | Developer + Account Holder |
| 2026-12-02 | Submit asked for a password; found existing App Store Connect app 6841296016; `ascAppId` added to `eas.json` | Developer + Claude |
| 2026-12-02 | Code pushed to `main` (`2532f1c`, `03cb98f`); server deployed with `deploy-eventsli`; 3D page and venue filter confirmed live | Developer |
| 2026-12-02 | Build 1.0.0 (5) made without Apple login (stored credentials); uploaded with the API key, submission `0b2d8f0f…` | Developer |
| 2026-12-02 | Credentials checked: push key `2553TZDXJT`, API key `6SDBJ437CJ`, certificate and profile `FAL9N6SPHU` valid to 2027-11-15 | Developer + Claude |
| 2026-12-04 | Store builds from the uncommitted working tree (redesign, Resend page, Delete account, Android push): iOS 1.0.0 (6) `d6bfcedc…`, Android 1.0.0 (versionCode 2) `.aab` `66c0ea05…`. Expo patches updated first; expo-doctor 20/20, 127 tests pass. Not uploaded yet. Server for Resend + Delete account (migrations `20270101090000`, `20270102090000`) must be live before App Review. | Developer + Claude |
| 2026-12-04 | Build 1.0.0 (6) uploaded to App Store Connect with the API key, no password; submission `ab0db15e…`. Apple processing, then TestFlight. | Developer + Claude |
| 2026-12-04 | Build 1.0.0 (7) with First/Last name boxes + Explore "Show all events" (EAS `85a24264…`); uploaded with the API key, submission `61ceef68…`. Use this one, not 6. TestFlight group setup skipped (needs Apple login; harmless). | Developer + Claude |
| 2026-12-04 | Android 1.0.0 (versionCode 3) `.aab` finished (EAS `6a0b7d35…`), same code as iOS 7. Play Console upload by hand. | Developer + Claude |
| 2026-12-04 | EAS Update (runtime 1.0.0, JavaScript only): production group `9337d069…` (iOS 7, Android 3) and preview group `65456533…` (test APK). Calmer type scale + Event/checkout, pay-the-organizer checkout, Explore city line + Near you section, iPhone "12:00 AM" fix. Uncommitted code. | Developer + Claude |
| 2026-12-04 | EAS Update: Android text fix (no font padding, balanced line breaks, coral cursor) — production `ba7521da…`, preview `c01f08d3…`. | Developer + Claude |
| 2026-12-05 | Build 1.0.0 (8) from commit `a0fa4de` (EAS `35b6ecb7…`): everything since build 7 (Tonight + Event Day, Post an event, discovery and Recommended, checkout steps and extras, booking-fee lines, names + Near me), plus the server deployed with it. Checked first: typecheck clean, 206/206 tests, expo-doctor 20/20. Uploaded with the API key, no password; submission `d1ae66c8…`. Apple processing, then TestFlight. Use 8, not 7. | Developer + Claude |
| 2026-12-05 | Android 1.0.0 test **APK** (preview profile, channel `preview`) from the same commit `a0fa4de` (EAS `b420fae7…`), for installing directly on phones. Not for the Play Store, which needs a production `.aab`. | Developer + Claude |

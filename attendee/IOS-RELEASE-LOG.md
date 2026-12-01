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
| Distribution certificate | the one made for the check-in app (expires 2027-11-15), unless the build made a new one: check with `eas credentials -p ios` | stored by Expo |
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
- **Still to confirm:** whether push notifications were set up (an APNs key)
  during this build. Check with `npx eas-cli@latest credentials -p ios` →
  production → look for "Push Notifications Key". If none, run that menu's
  "Push Notifications: Manage your Apple Push Notifications Key" → set up,
  before relying on ticket reminders.

### 3.1 Push notifications: what the code already does (checked 2026-12-02)

The code is complete on both sides; only the Apple push key on Expo is unconfirmed.

| Part | Where | Status |
|---|---|---|
| Ask permission, get the Expo token, register it | `src/lib/push.ts` → `POST /me/push-devices` (`backend/controllers/meController.js`, table `push_devices` from migration `20261213090000_attendee_app.sql`) | ✅ code |
| Show in the foreground; a tap opens My Tickets / the inbox, also from a closed app | `src/lib/push.ts` (`listenForPush`, `openLaunchNotification`) | ✅ code |
| Inbox row + push, each sent once | `backend/services/attendeeNotifications.js` (Expo push API, batches of 100, dead tokens removed) | ✅ code; `test/attendeeApp.test.js` 14/14 pass |
| What triggers one | tickets ready (every paid order, via `sendTicketEmail`: card, offline, manual, free), ticket transferred to you, reminder before the event (scheduler, every 10 min), event cancelled, event moved, welcome | ✅ code |
| Server switches | `ATTENDEE_PUSH_ENABLED` (default on), `EXPO_ACCESS_TOKEN` (only if Expo "enhanced push security" is turned on) | in `backend/.env` |
| **Apple push key (APNs) on Expo** | `npx eas-cli@latest credentials -p ios` → production → "Push Notifications Key" | ❓ **to confirm**; without it nothing reaches an iPhone |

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

**Status 2026-12-02:** step 4 handed to the owner; result not yet recorded.
→ Record here: the submission id, the build number, and the date it appeared
in TestFlight.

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
| Website + server deployed with this round's changes | Developer | `deploy-eventsli`; otherwise 3D and the Venue filter don't work in the app. |
| Push notification key confirmed | Developer | §3 above. |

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
| 2026-12-02 | Submit asked for a password; found existing App Store Connect app 6841296016; `ascAppId` added to `eas.json`; upload with API key handed over | Developer + Claude |

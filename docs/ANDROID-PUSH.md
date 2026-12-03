# Android push notifications (Firebase)

Set up 2026-12-02. iPhones get pushes through Apple (key 2553TZDXJT, already
with Expo). Android phones get them through Google's **Firebase Cloud
Messaging**. Until the steps below are done, an Android build works fully but
receives no pushes (the in-app Notifications list still fills).

## Already done in the code

- `attendee/app.config.js` puts Google's file into the build when it's there
  (EAS file variable `GOOGLE_SERVICES_JSON`, or `attendee/google-services.json`
  on this PC). Without it, the app builds as before.
- `google-services.json` and Firebase key files are in `attendee/.gitignore`:
  the repository is on GitHub, so they are never committed.
- Status-bar icon `assets/images/notification-icon.png` (white card, drawn by
  `scripts/appIcons.js`). Without it Android shows a white square.
- The server sends every push on the app's "Tickets and events" channel, high
  priority, so it arrives even while the phone sleeps.

## Your steps (about 15 minutes, once)

### 1. Create the Firebase project
1. Go to <https://console.firebase.google.com>, sign in with the Google account
   Eventsli should own this under.
2. **Create a project** → name it `Eventsli`. Google Analytics: **off** (not
   needed). Create.

### 2. Add the Android app and download its file
1. On the project's front page: **Add app** → the **Android** icon.
2. **Android package name**: `com.eventsli.app` (exactly). Nickname:
   `Eventsli`. Leave the SHA-1 empty. **Register app**.
3. **Download google-services.json**.
4. Move it to `D:\Projects\eventsli\attendee\google-services.json`.
5. Skip the remaining "Add Firebase SDK" steps (Expo does that): **Next**,
   **Next**, **Continue to console**.

### 3. Give the file to EAS (from `D:\Projects\eventsli\attendee`)
```
npx eas-cli@latest env:create --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json --visibility secret --environment preview --environment production --environment development
```

### 4. Give Expo the key to send through Firebase
1. Firebase console → the **gear** next to Project Overview → **Project
   settings** → **Service accounts** tab → **Generate new private key** →
   **Generate key**. A file like `eventsli-…-firebase-adminsdk-….json`
   downloads. It is a secret key.
2. In `D:\Projects\eventsli\attendee`:
   ```
   npx eas-cli@latest credentials -p android
   ```
   - Build profile: **production** (the key is shared by every profile).
   - **Google Service Account** → **Manage your Google Service Account Key for
     Push Notifications (FCM V1)** → **Set up a Google Service Account Key for
     Push Notifications (FCM V1)** → **Upload a new service account key** →
     pick the downloaded file.
3. Delete the downloaded key file afterwards (Expo keeps it). If you want a
   copy, keep it in a password manager, never in the project folder.

### 5. Build again
Firebase is built into the app, so this needs a **new build**, not an
over-the-air update:
```
npx eas-cli@latest build --profile preview --platform android
```
Install it on the phone as before (open the link, Install, "Install anyway").

### 6. Try it
1. Open the app, sign in, and allow notifications when asked.
2. On the website: **Admin › App notifications** → write one → **Send me a
   test**. (This needs the app-notifications server update deployed.)
3. It should arrive within seconds with the Eventsli card in the status bar.

If nothing arrives: Settings › Apps › Eventsli › Notifications must be on; and
on <https://expo.dev> → the project → **Credentials** → Android should show
"FCM V1 service account key".

## Later
- The Play Store release uses the same Firebase project and key; nothing more
  to set up for push.
- iPhone builds are unaffected by all of this.

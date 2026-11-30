# Open Seating — Android real-device test (attendee app)

**Why a development build, and why this PC.** Preview and store builds talk to production (`https://eventsli.com/api/v1`, `attendee/eas.json`). Production does not have open seating until migration `20261227090000` and the new code are deployed. Until then the phone has to use this PC's local backend over Wi-Fi.

The app allows plain `http` only in a development build (`src/api/client.ts`). This work added no native modules, so a development build already on the phone for this app (`com.eventsli.app`, current SDK) can be reused.

This PC has no Android SDK, so a new development build has to come from EAS.

---

## A. Build (only if the phone has no development build yet)

Signed in to Expo as the project owner:

```powershell
cd D:\Projects\eventsli\attendee
npx eas-cli build --profile development --platform android
```

When the build finishes, open its link on the phone and install the APK. Allow installs from your browser if Android asks.

## B. Start the local stack on this PC

1. **Docker Desktop running**, with the local database up. The `supabase_*_eventsli` containers should be listed by:

   ```powershell
   docker ps
   ```

2. **Backend with Stripe in test mode** on port 5001. In the Claude app this is the launch entry **backend-stripe-test** in `.claude/launch.json`. It uses the test key, turns card payments on for this run only, and uses placeholder webhook secrets because webhooks can't reach a laptop. From a terminal instead:

   ```powershell
   cd D:\Projects\eventsli
   $env:PORT="5001"; $env:PAYMENTS_STRIPE_ENABLED="true"; $env:STRIPE_WEBHOOK_SECRET="whsec_local_placeholder"; $env:STRIPE_CONNECT_WEBHOOK_SECRET="whsec_local_placeholder"; node --env-file=backend/.env backend/server.js
   ```

3. **A fresh QA event**: "Sahara Night (QA)" with Premium Table 8 and 9 (open, min 2) and numbered tables 10–13.

   ```powershell
   cd D:\Projects\eventsli\backend; node scripts/qa-open-seating.js
   ```

   It prints the event's slug.

4. **Let the phone reach the PC.** Same Wi-Fi network. This PC's address is **192.168.1.2**; confirm it with `ipconfig`. In an **administrator** PowerShell, open the backend port and Metro's port to the private network:

   ```powershell
   New-NetFirewallRule -DisplayName "Eventsli API (dev)" -Direction Inbound -Protocol TCP -LocalPort 5001 -Profile Private -Action Allow
   New-NetFirewallRule -DisplayName "Expo Metro (dev)" -Direction Inbound -Protocol TCP -LocalPort 8081 -Profile Private -Action Allow
   ```

   Check from the phone's browser that `http://192.168.1.2:5001/api/v1/health` answers.

5. **Point the app at the PC.** Create `attendee/.env.local` (git-ignored) containing:

   ```
   EXPO_PUBLIC_API_URL=http://192.168.1.2:5001/api/v1
   ```

6. **Start Metro for the development build:**

   ```powershell
   cd D:\Projects\eventsli\attendee
   npx expo start --dev-client
   ```

   Open the development build on the phone and scan the QR code, or enter `http://192.168.1.2:8081`.

## C. Test steps (tick each)

Open **Explore**, search **"Sahara Night"**, open it, then tap **Choose seats** to reach the Seating Map.

| # | Do | Expect |
|---|---|---|
| 1 | Look at the map | Premium Table 8 and 9 say **"8 left"**. Their chairs have **no numbers**. Tables 10–13 have numbered chairs when zoomed in. |
| 2 | **Tap a chair** at Premium Table 9 (real touch; this is the bit headless QA could not test) | A sheet opens: **"Premium Table 9"**, "Open seating", PREMIUM, chips **Min 2 · 8 places left · Sit anywhere at the table**, **Price per person $300.00**. |
| 3 | Look at **Guests** | Starts at **2**. **−** does nothing at 2. |
| 4 | Tap **+** once, then **Add 3 places · $900** | The sheet closes. The bottom bar reads **"Premium Table 9 · 3 places"** and **$900**. The table is drawn as chosen. |
| 5 | Tap **seat 1 at table 10** | The bar adds **"1 × Regular"**; total **$1,050**. |
| 6 | Tap Premium Table 9 again | The sheet shows **Update 3 places**. Tap **−** then **Update 2 places** → the bar reads 2 places, total **$750**. |
| 7 | Tap the **list icon** (top right) | Open tables are rows: **"Open seating · 8 left · min 2"**, with "2 chosen" on Table 9. Numbered tables list their seats. Switch back to the map. |
| 8 | Open Table 9's sheet, **Remove the 2 places**, then add 2 again | Remove empties those places; adding brings them back. |
| 9 | **Continue** | Checkout lists **"Premium · Table Premium Table 9 × 2"** and **"Regular × 1"**. Holder names are asked for 3 tickets, and the Table 9 ones say only the table. |
| 10 | Fill names, accept, **Pay** with Stripe's test card **4242 4242 4242 4242**, **12/34**, **123** | Stripe's **Sandbox** page shows **3 admissions**. After paying, you return to the app. |
| 11 | Open **My Tickets** | 3 tickets. **Two** say **Premium Table 9** with **no seat**. **One** says **Table 10 · Seat 1**. Each has a QR code. |
| 12 | Back on the map | Premium Table 9 says **"6 left"**. Seat 1 at table 10 is taken. |
| 13 | Try **1 place** at Premium Table 8 | **−** won't go below 2. When only 1 place is left at a table, 1 can be booked. |
| 14 | Regression: a numbered-seat-only booking at table 11 | Works as before: seat numbers shown, checkout and tickets name the seat. |
| 15 | Rotate the phone; repeat step 2 in landscape | The sheet fits; nothing is cut off. |

Record a pass or fail for each step, with a screenshot of anything unexpected.

## D. Afterwards

- Delete `attendee/.env.local`, or comment its line out, so the next development run uses production again.
- Optionally remove the two firewall rules:

  ```powershell
  Remove-NetFirewallRule -DisplayName "Eventsli API (dev)"
  Remove-NetFirewallRule -DisplayName "Expo Metro (dev)"
  ```

- The QA events are local only. Re-run `qa-open-seating.js` for a fresh one.

# Account deletion (2026-12-04)

Apple App Review Guideline 5.1.1(v): the attendee app lets people create an
account, so it must let them delete it. The same option is on the website.

- **App:** Settings › Account › **Delete account** opens its own screen.
- **Website:** Account › Sign-in & security › **Delete your account**, the last card.
- **Support:** Admin › Accounts › a suspended account › **Delete account**.

## How a person deletes their account

1. **They read what happens.** The "Deleted" and "Kept" lists come from the
   server (`backend/utils/accountDeletion.js`), so the app and the website show
   the same words that the database function carries out.
2. **They tick a box if they have upcoming tickets.** The box says the tickets
   stay valid.
3. **They prove it is them.** A signed-in session alone is never enough.
   - **Password accounts:** the current password.
   - **Any account, and the only way for Google-only accounts:** a 6-digit
     code emailed to the account's address. It lasts 10 minutes, allows 5
     tries and one email a minute, and only an HMAC of it is stored.
   - Either proof gives a verification token that lasts 10 minutes and is tied
     to this account **and this session** (its `jti`). `DELETE /me` refuses
     without it (`VERIFICATION_REQUIRED`), so a token cannot be reused from
     another device or session.
   - Rate limits are per account: 10 proof attempts every 15 minutes, and 5
     code emails an hour.
4. **They confirm explicitly.**
   - **App:** a final "Delete for good?" dialog. Only "Delete my account"
     deletes.
   - **Website:** typing `DELETE`, then the "Delete my account" button.
5. **They are signed out** everywhere and see "Your account is deleted".

API:

| Call | What it does |
|---|---|
| `GET /api/v1/me/account-deletion` | Blockers, upcoming tickets, the lists, and `verification.hasPassword` / `codeTo` |
| `POST /api/v1/me/account-deletion/code` | Emails the code |
| `POST /api/v1/me/account-deletion/verify` | `{ password }` or `{ code }`, returns `{ verificationToken }` |
| `DELETE /api/v1/me` | `{ confirm: "DELETE", keepTickets, verificationToken }` |
| `POST /api/v1/admin/users/:id/delete-account` | Support: `{ reason, confirm: "DELETE" }` |

## What is deleted and what is kept, and why

All of it happens in one transaction: `delete_user_account()` in
`supabase/migrations/20270102090000_account_deletion.sql`. The profile row is
**anonymised in place, never deleted**. Deleting it would cascade into
organizers and events, and the scan and money tables refuse it.

| Deleted or withdrawn | Kept, and why |
|---|---|
| The profile's name, phone and password. The email becomes `erased-<id>@erased.invalid`, which frees the address. | **Orders and tickets**, detached from the account (`user_id` set to NULL). The **name, email and phone typed at checkout stay on the order.** The organizer needs them to admit ticket holders and to contact them about changes to an event they still hold tickets for. Tax and accounting law requires keeping sale records (generally six years in Canada; see the privacy policy). |
| Every session (revoked, with device details cleared) and every push device | **Tickets stay valid.** They were paid for. |
| Saved events, notification inbox, private-event passes, "notify me" sign-ups, sign-in, reset and deletion codes | **Payment records:** `payment_audit`, invoices, ledger and credit notes. They are append-only and not touched. No amount on any order is written. |
| SMS consents, both those linked to the account and those on the account's own +E.164 number. The withdrawal is logged in the protected `sms_consent_log`. | **Proof of what was agreed:** `terms_acceptances`, `purchase_signatures`, consent history. They point at the anonymised id. |
| Door-team access (revoked; the row stays so past scans keep a name) and non-owner sponsor/vendor memberships | **Messages to organizers or the VIP team.** They are the organizer's records. |

**Audit:** one `admin_audit` row `account.deleted`. It records the actor (the
person, or the support admin), `by: owner|support`, the reason given by
support, and counts. It holds no personal data.

**Refused, with a reason:**
- admins and super admins;
- organizer owners, who have payouts and invoices;
- sponsor/vendor company owners.

Support closes those with `backend/scripts/erase-account.js`.

**Checkout phone retention.** The phone stays on orders on purpose, by owner
decision on 2026-12-04, for the reasons above. The privacy policy says so in
its "Your account" retention row and in "Shared with: the organizer". Change
the policy if this changes.

## Suspended accounts: the support path

A suspended (blocked) account cannot sign in, so it cannot use the
self-service flow. Its owner emails info@eventsli.com. The privacy policy tells
them to.

1. **Confirm the request came from the address on the account.** Reply to that
   address and ask them to confirm. Never act on a request from a different
   address.
2. Open **Admin › Accounts**, filter **Blocked**, find the account and click
   **Delete account**.
3. Write who asked and how you confirmed it (at least 10 characters). The
   reason and your name go into the audit log.
4. It is the same database function as the self-service path, with the same
   kept records and refusals. Upcoming tickets do not block it.

## Admin display

- **Admin › Accounts** shows deleted accounts as **Deleted**, named "Deleted
  account", with no role, block, unblock or delete controls.
- **Blocked** now means suspended only. **Deleted** is its own Status filter.
- The API refuses role changes, blocks and unblocks on a deleted account
  (`ACCOUNT_DELETED`).
- "Deleted" is read from the `erased-…@erased.invalid` address. It is right
  before and after the migration, and also covers accounts erased by
  `erase-account.js`.
- Account detail adds `deletedAt` once the column exists.

## Prod order

1. **Apply earlier pending migrations first, in timestamp order.** The function
   uses tables from earlier migrations:
   - `push_devices`, `saved_events`, `user_notifications`: 20261213090000;
   - `profiles.offers_push_opt_in`: 20261228090000;
   - `event_access_grants`: 20261206090000;
   - `event_notify_signups`: 20261124090000;
   - `partner_members`;
   - `sms_consents`: 20261116090000 and 20261117090000.

   If one is missing, a deletion fails with a 500 and nothing changes.
2. **Apply `supabase/migrations/20270102090000_account_deletion.sql`.** It is
   safe to run twice.
3. **Deploy the API.** It needs `JWT_SECRET`, which is already required, and
   the email provider for codes.
4. **Deploy the website.** This includes the privacy policy update, dated
   4 December 2026.
5. **Ship the app build.** Add to the App Review notes: *Settings › Delete
   account. The review account's password confirms it.*

Read-only check after step 2:

```sql
SELECT to_regprocedure('delete_user_account(uuid, boolean, uuid, text)') IS NOT NULL AS fn,
       to_regprocedure('account_deletion_check(uuid)') IS NOT NULL AS check_fn,
       to_regprocedure('verify_account_deletion_code(uuid, text, integer)') IS NOT NULL AS code_fn,
       to_regclass('public.account_deletion_codes') IS NOT NULL AS codes_table,
       EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_name = 'profiles' AND column_name = 'deleted_at') AS col,
       (SELECT count(*) FROM pg_proc WHERE proname = 'delete_user_account') AS versions,          -- must be 1
       has_function_privilege('anon', 'delete_user_account(uuid, boolean, uuid, text)', 'EXECUTE') AS anon_can_run; -- must be false
```

## Not done or not verified

- **Legal review.** The privacy policy is still marked as not reviewed by a
  lawyer. Have one check the retention rows and that the six-year period fits
  every market sold into.
- **Devices and browsers.** It has not been run on a phone or in a browser.
  The code email has not been sent from a real inbox.

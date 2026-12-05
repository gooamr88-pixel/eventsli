# Owner next steps: production readiness

**Created:** 2026-12-05. Tick each item when done and tell Claude, who picks up from there.
Full background: [PRODUCTION-READINESS-PLAN.md](PRODUCTION-READINESS-PLAN.md) (§10 is the progress log).

| # | Task | Who | Status |
|---|---|---|---|
| 1 | D4: skip Point-in-Time Recovery, back up every 6 hours | you decide | ☐ waiting for your answer |
| 2 | Backup setup (key, R2 bucket, Supabase storage key) | you, then Claude | ☐ not started |
| 3 | Sentry projects and keys | you, then Claude | ☐ not started |
| 4 | Better Stack account and monitors | you, then Claude | ☐ not started |

Nothing on this list changes the live site by itself. Claude adds anything to the server only after you approve.

---

## 1. D4: Point-in-Time Recovery (decide)

**What we know (2026-12-05):**
- Supabase **Pro**, with daily backups at about 08:12 UTC, 7 kept.
- PITR is **off**.
- The database is **25 MB**, and the files about **81 MB**.

**Recommendation:** don't buy PITR now (about $115 a month). Instead, run our own encrypted backup **every 6 hours**:
- Worst-case data loss drops from 24 h to 6 h.
- It costs $0 (it fits in R2's free tier).
- It can restore into a separate project.

**Revisit** when card sales are steady every day, or before a big on-sale.

**What Claude needs:** a "yes" (or "buy PITR").

---

## 2. Backup setup (about 30 minutes)

Step by step: [BACKUPS.md](BACKUPS.md) → "One-time setup".

- ☐ **Encryption key** on YOUR computer: `age-keygen -o eventsli-backup-key.txt`. Save the file in your password manager plus one offline copy. Never put it on the server.
- ☐ **Cloudflare R2:**
  - bucket `eventsli-backups` (private);
  - API token with Object Read & Write on that bucket only;
  - lifecycle rules: `db/daily/` 35 days, `db/monthly/` 400 days;
  - bucket lock on `db/` for 35 days.
- ☐ **Supabase Storage S3 key:** Storage → S3 Connection → New access key.
- ☐ **Crypt password** for the private files: `rclone obscure "$(openssl rand -base64 32)"`. Save it in your password manager.
- ☐ **Better Stack heartbeat** for backups: period 6 hours, grace 1 hour (see task 4).

**What Claude needs:**
- the public key (`age1…`);
- the R2 endpoint;
- confirmation that the token, the Storage key and the crypt password are saved.

Never paste the secret values in chat: they go straight into `/etc/eventsli/backup.env` on the server.

**Then:** install the tools on the server, the first run, the schedule, and **a restore drill on a staging copy**. Backups don't count as done until that drill passes.

---

## 3. Sentry (about 15 minutes)

In the Sentry organization the check-in app already uses (free plan):
- ☐ Create project **`eventsli-api`** (platform: Node.js / Express).
- ☐ Create project **`eventsli-web`** (platform: Next.js).
- ☐ For **both** projects, under Settings → Security & Privacy:
  - turn on Data Scrubber and Use Default Scrubbers;
  - turn on Prevent storing of IP addresses;
  - add these sensitive fields: `password, token, qr, authorization, cookie, guest_email, guest_phone, phone, email, table_password, signature, code`.
- ☐ Require two-factor sign-in for the organization.
- ☐ Create an auth token for source-map uploads (Settings → Auth Tokens, scope `project:releases`).

**What Claude needs:**
- both DSNs (they're public by design);
- the organization slug.

The auth token goes straight into the server's `.env`, not into chat.

**Then:** Claude adds the server settings (with your OK), the alert rules (plan §2.5), and the privacy-policy line about Sentry.

---

## 4. Better Stack (about 15 minutes)

- ☐ Create a free account and turn on two-factor sign-in.
- ☐ Create these monitors:

| Monitor | URL / type | Check |
|---|---|---|
| API alive | `https://eventsli.com/api/v1/health` | keyword `"status":"ok"` |
| Payments on | same URL | keyword `"paymentsEnabled":true` |
| Database ready | `https://eventsli.com/api/v1/ready` | status 200 (works once the new code is deployed) |
| Website | `https://eventsli.com/` | status 200 |
| Background jobs | Heartbeat | period 5 minutes, grace 5 minutes |
| Backups | Heartbeat | period 6 hours, grace 1 hour |

- ☐ Alerts: email plus the phone app. Turn on recovery notifications, and alert after 2 failed checks.

**What Claude needs:** confirmation that the monitors exist. The two heartbeat URLs are secrets: they go into the server's `.env`, not into chat.

---

## Also waiting for your OK (from earlier)

- Commit and push Claude's work: Sentry, backups, `/ready` plus heartbeat, the deploy script, and the security fixes.
- Push the release tags `release-2026-12-05-1` and `release-2026-12-05-2`.
- Add the server settings: Sentry keys, heartbeat URLs, `AI_GLOBAL_DAILY_CAP=100`.
- Switch the server to the new deploy script with instant rollback ([DEPLOY.md](DEPLOY.md) → "Releases with instant rollback").
- Apply the missing migrations to the local test database (local only).

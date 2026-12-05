# Backups: nightly, encrypted, off-site, restore-tested

Plan: [PRODUCTION-READINESS-PLAN.md](PRODUCTION-READINESS-PLAN.md) §4. Scripts: [scripts/ops/backup/](../scripts/ops/backup/).

| What | Where it goes | Who can read it |
|---|---|---|
| Database (`public` schema), every night | R2 `db/daily/<day>/`, and `db/monthly/<month>/` on the 1st | only whoever holds the **private** `age` key (you, offline) |
| `event-media`, `site-media` (public files) | R2 `storage/<bucket>/` | anyone with the R2 token |
| `vendor-documents`, `payment-proofs` (private files) | R2 `storage-private/` (rclone crypt: names and contents encrypted) | whoever holds `BACKUP_CRYPT_PASSWORD` |

Supabase's own daily backups (Pro plan) stay on as the first layer. These are the second layer, outside Supabase, and they also cover the files, which Supabase's database backups do not.

## Status

**Built and rehearsed locally on 2026-12-05.** Stand-ins: the local database as "production", an S3 server as R2 and as Storage, and a fresh Supabase Postgres 17.11 as staging.
- Backup: 99 tables, 3.4 MB, about 3 s. The dump is `age`-encrypted. Private file names and contents are not readable in the backup.
- Restore: **99 tables and 46,296 rows matched the backup exactly.** Tables, functions, indexes, triggers, constraints, RLS and grants are all identical to the source. Every file is byte-identical after the round trip.
- Refusals tested: a target naming production (exit 3), a non-empty target (exit 4), a damaged file (exit 6). A failed backup sends `/fail` to the heartbeat; a good one sends a ping.

**Not done yet: the drill against a real staging Supabase project and real R2** (it needs your accounts). Backups are not "done" until that run passes; that's your condition.

Found by the rehearsal and fixed in the scripts:
1. **A naive restore opens every table to the public API.** Fresh Supabase databases grant `anon` and `authenticated` on new tables, and a dump never records a revoked grant. The rehearsal showed **0 → 693** public grants. The restore now locks the roles out before creating anything, and fails (exit 11) if they end up with more access than production had.
2. **Data that breaks a foreign key made the restore impossible.** The local database has one `email_verifications` row whose user was deleted while checks were off. Foreign keys are now added `NOT VALID` and validated one by one; a broken one is reported as a **DATA PROBLEM** instead of losing the whole restore.
3. A failed file check didn't stop the restore (a bash `&&` pitfall). It now does (exit 12).

## One-time setup (you; about 30 minutes)

**1. The encryption key, on YOUR computer (not the server).** Install `age` (https://github.com/FiloSottile/age), then:
```
age-keygen -o eventsli-backup-key.txt
```
It prints `Public key: age1…`; that line goes on the server. The file is the private key: put it in your password manager and keep one offline copy. **Without it no database backup can ever be read.** It never goes on the server.

**2. Cloudflare R2.**
- Create bucket `eventsli-backups` (private, no public access).
- Create an API token: *Object Read & Write*, scoped to **this bucket only**. Note the access key, the secret and the S3 endpoint `https://<account-id>.r2.cloudflarestorage.com`.
- Add **Lifecycle rules**: delete `db/daily/` after 35 days, and `db/monthly/` after 400 days.
- Add a **Bucket lock rule** on prefix `db/` with retention 35 days. Even this server's own token then can't delete or overwrite a recent backup. (R2 tokens can't be made write-only; this is what stops a compromised server erasing its backups.)

**3. Supabase Storage access** (production project): Storage → S3 Connection → *New access key*. Note the endpoint, region, key and secret.

**4. The crypt password for private files:**
```
rclone obscure "$(openssl rand -base64 32)"
```
Copy the output into the config and into your password manager.

**5. Better Stack:** create a *Heartbeat* monitor with period 6 hours and grace 1 hour, and copy its URL.

**6. On the server** (as root):
```
# tools: pg_dump 17 (matches the database), age, rclone
install -d /usr/share/postgresql-common/pgdg
curl -fsSLo /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc
echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt $(. /etc/os-release; echo $VERSION_CODENAME)-pgdg main" > /etc/apt/sources.list.d/pgdg.list
apt-get update && apt-get install -y postgresql-client-17 age
curl -fsSL https://rclone.org/install.sh | bash

install -o root -g root -m 755 /var/www/eventsli/scripts/ops/backup/eventsli-backup.sh /usr/local/sbin/eventsli-backup
install -d -o eventsli -g eventsli -m 700 /etc/eventsli /var/log/eventsli
install -o eventsli -g eventsli -m 600 /var/www/eventsli/scripts/ops/backup/backup.env.example /etc/eventsli/backup.env
nano /etc/eventsli/backup.env        # fill in every value
sudo -u eventsli /usr/local/sbin/eventsli-backup /etc/eventsli/backup.env   # first run, watch it
```
Schedule it **every 6 hours** (00:30, 06:30, 12:30, 18:30 UTC). At 25 MB of database (2026-12-05) each run takes seconds and stores about 3 MB, so 35 days of copies stays inside R2's free tier. It also cuts the worst-case data loss from 24 h (Supabase's daily backup) to 6 h without paying for PITR:
```
echo '30 */6 * * * eventsli /usr/local/sbin/eventsli-backup /etc/eventsli/backup.env >> /var/log/eventsli/backup.log 2>&1' > /etc/cron.d/eventsli-backup
```

## Restore drill (quarterly, and once before backups count as done)

On **your** computer, or a staging box. Never on production. Never with production's database as the target.
1. Create a **staging** Supabase project (separate from production). Free works under 500 MB.
2. Make `restore.env`: the R2 values from `backup.env`, plus `RESTORE_PROD_REF=<production ref>`. Add `RESTORE_STORAGE_*` from the staging project's Storage → S3 page, and `BACKUP_CRYPT_PASSWORD`.
3. Run:
   ```
   eventsli-restore.sh --config restore.env --identity eventsli-backup-key.txt \
     --target-url "<staging session-pooler URL>" --latest --storage
   ```
4. Pass = it ends with `RESTORE VERIFIED`, and the times it prints are within target (under 2 hours to a usable copy). Write the date, times and result in the Progress log of the plan.

The restore refuses production, a non-empty target and a damaged file. It restores in one transaction, re-checks every table's row count against the dump, checks the public API roles have no more access than production had, and verifies every file.

## Cost
R2: free up to 10 GB stored (then about $0.015 per GB per month), with no download fees. Supabase staging: free under 500 MB.

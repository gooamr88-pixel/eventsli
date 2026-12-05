#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Nightly encrypted off-site backup of Eventsli (docs/BACKUPS.md).
#
#   eventsli-backup.sh [/etc/eventsli/backup.env]
#
# 1. pg_dump of the `public` schema through the Supabase SESSION pooler (IPv4).
# 2. Exact row counts per table, read from the dump itself — the restore
#    check compares against these, so a restore is verified to the row.
# 3. The dump is encrypted with `age` to a PUBLIC key. The private key is
#    kept offline by the owner: this server can write backups but can never
#    read an old one back.
# 4. Uploaded to Cloudflare R2: db/daily/<day>/, and db/monthly/<month>/ on
#    the 1st. Retention is an R2 lifecycle rule, not this script.
# 5. Storage buckets copied to R2 with `rclone copy` (never `sync`: a file
#    deleted in production is never deleted from the backup). Private buckets
#    (receipts, vendor documents) go through an rclone `crypt` remote.
# 6. Success pings BACKUP_HEARTBEAT_URL; any failure pings <url>/fail and exits
#    non-zero. The uptime monitor alerts on either a fail or a missed ping.
#
# Reads ONLY from production (pg_dump and an S3 read of the buckets). Never
# writes there.
# ─────────────────────────────────────────────────────────────────────────────
set -Eeuo pipefail
umask 077

CONFIG="${1:-/etc/eventsli/backup.env}"
[ -r "$CONFIG" ] || { echo "backup: cannot read $CONFIG" >&2; exit 2; }
# shellcheck disable=SC1090
set -a; . "$CONFIG"; set +a

: "${BACKUP_PG_URL:?}" "${BACKUP_AGE_RECIPIENT:?}" "${BACKUP_R2_BUCKET:?}"
: "${BACKUP_R2_ENDPOINT:?}" "${BACKUP_R2_ACCESS_KEY_ID:?}" "${BACKUP_R2_SECRET_ACCESS_KEY:?}"
BACKUP_TMP="${BACKUP_TMP:-/var/tmp/eventsli-backup}"
BACKUP_R2_PROVIDER="${BACKUP_R2_PROVIDER:-Cloudflare}"
BACKUP_PUBLIC_BUCKETS="${BACKUP_PUBLIC_BUCKETS:-event-media site-media}"
BACKUP_PRIVATE_BUCKETS="${BACKUP_PRIVATE_BUCKETS:-vendor-documents payment-proofs}"
BACKUP_MIN_PG_MAJOR="${BACKUP_MIN_PG_MAJOR:-17}"

log() { printf '%s backup: %s\n' "$(date -u +%FT%TZ)" "$*"; }

beat() {   # beat ""|/fail
  [ -n "${BACKUP_HEARTBEAT_URL:-}" ] || return 0
  # Trailing slash stripped, so ".../<token>/" + "/fail" is not ".../<token>//fail".
  curl -fsSL -m 10 --retry 2 -o /dev/null "${BACKUP_HEARTBEAT_URL%/}$1" || log "heartbeat$1 could not be sent"
}

WORK=""
on_exit() {
  local code=$?
  [ -n "$WORK" ] && rm -rf -- "$WORK"
  if [ "$code" -ne 0 ]; then
    log "FAILED (exit $code)"
    beat /fail
  fi
}
trap on_exit EXIT

# ── rclone remotes, from the environment (no config file holding keys) ──
export RCLONE_CONFIG_R2_TYPE=s3
export RCLONE_CONFIG_R2_PROVIDER="$BACKUP_R2_PROVIDER"
export RCLONE_CONFIG_R2_ENDPOINT="$BACKUP_R2_ENDPOINT"
export RCLONE_CONFIG_R2_ACCESS_KEY_ID="$BACKUP_R2_ACCESS_KEY_ID"
export RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="$BACKUP_R2_SECRET_ACCESS_KEY"
export RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
export RCLONE_CONFIG_R2_FORCE_PATH_STYLE="${BACKUP_R2_FORCE_PATH_STYLE:-true}"
if [ -n "${BACKUP_STORAGE_ENDPOINT:-}" ]; then
  export RCLONE_CONFIG_SUPA_TYPE=s3
  export RCLONE_CONFIG_SUPA_PROVIDER="${BACKUP_STORAGE_PROVIDER:-Other}"
  export RCLONE_CONFIG_SUPA_ENDPOINT="$BACKUP_STORAGE_ENDPOINT"
  export RCLONE_CONFIG_SUPA_REGION="${BACKUP_STORAGE_REGION:-us-east-1}"
  export RCLONE_CONFIG_SUPA_ACCESS_KEY_ID="${BACKUP_STORAGE_ACCESS_KEY_ID:?}"
  export RCLONE_CONFIG_SUPA_SECRET_ACCESS_KEY="${BACKUP_STORAGE_SECRET_ACCESS_KEY:?}"
  export RCLONE_CONFIG_SUPA_FORCE_PATH_STYLE=true
  export RCLONE_CONFIG_SUPA_NO_CHECK_BUCKET=true
  export RCLONE_CONFIG_R2CRYPT_TYPE=crypt
  export RCLONE_CONFIG_R2CRYPT_REMOTE="r2:${BACKUP_R2_BUCKET}/storage-private"
  export RCLONE_CONFIG_R2CRYPT_PASSWORD="${BACKUP_CRYPT_PASSWORD:?BACKUP_CRYPT_PASSWORD (rclone obscure) is required for private buckets}"
  export RCLONE_CONFIG_R2CRYPT_PASSWORD2="${BACKUP_CRYPT_SALT:-}"
fi

# ── tools ──
for t in pg_dump pg_restore psql age rclone curl awk sha256sum flock; do
  command -v "$t" >/dev/null || { log "missing tool: $t"; exit 3; }
done
PG_MAJOR="$(pg_dump --version | awk '{print $NF}' | cut -d. -f1)"
[ "$PG_MAJOR" -ge "$BACKUP_MIN_PG_MAJOR" ] || { log "pg_dump $PG_MAJOR is older than the server ($BACKUP_MIN_PG_MAJOR)"; exit 3; }

mkdir -p "$BACKUP_TMP"
exec 9>"$BACKUP_TMP/.lock"
flock -n 9 || { log "another backup is still running"; exit 4; }

WORK="$(mktemp -d "$BACKUP_TMP/run.XXXXXX")"
# Remotes come from the environment; an empty config file stops rclone
# printing "config file not found" on every call.
export RCLONE_CONFIG="$WORK/rclone.conf"; : > "$RCLONE_CONFIG"
STAMP="$(date -u +%Y-%m-%dT%H%M%SZ)"
DAY="$(date -u +%Y-%m-%d)"
MONTH="$(date -u +%Y-%m)"
NAME="eventsli-${STAMP}"
STARTED=$SECONDS

# ── 1. dump ──
log "dumping public schema"
pg_dump "$BACKUP_PG_URL" --format=custom --compress=6 --schema=public --no-owner \
  --file="$WORK/$NAME.dump"
pg_restore --list "$WORK/$NAME.dump" >/dev/null   # the archive is readable
DUMP_BYTES=$(stat -c %s "$WORK/$NAME.dump")

# Extensions the schema relies on (they live outside `public`, so the restore
# creates them first).
psql "$BACKUP_PG_URL" -XAtq -c \
  "SELECT coalesce(json_agg(json_build_object('name', extname, 'schema', n.nspname) ORDER BY extname), '[]')
     FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
    WHERE extname NOT IN ('plpgsql')" > "$WORK/extensions.json"

# Who may touch what, per API role. The restore re-checks these: a fresh
# Supabase database GRANTS anon/authenticated on every new table by default,
# and a dump does not record an absent grant, so without this check a restore
# would quietly open every table to the public Data API (rehearsal 2026-12-05:
# 0 anon grants in production, 693 after a naive restore).
psql "$BACKUP_PG_URL" -XAtq -c "
  SELECT json_object_agg(k, n) FROM (
    SELECT 'table:' || r AS k, (SELECT count(*) FROM information_schema.role_table_grants
                                 WHERE table_schema = 'public' AND grantee = r) AS n
      FROM unnest(ARRAY['anon', 'authenticated', 'service_role', 'PUBLIC']) AS r
    UNION ALL
    SELECT 'routine:' || r, (SELECT count(*) FROM information_schema.role_routine_grants
                              WHERE routine_schema = 'public' AND grantee = r)
      FROM unnest(ARRAY['anon', 'authenticated', 'service_role', 'PUBLIC']) AS r) g" > "$WORK/grants.json"

# ── 2. exact row counts, from the dump's own COPY blocks ──
pg_restore --data-only --file=- "$WORK/$NAME.dump" | awk '
  /^COPY public\./ { t = $2; sub(/^public\./, "", t); gsub(/"/, "", t); n[t] = 0; inside = 1; next }
  inside && $0 == "\\." { inside = 0; next }
  inside { n[t]++ }
  END {
    printf "{"; sep = ""
    for (k in n) { printf "%s\"%s\":%d", sep, k, n[k]; sep = "," }
    printf "}\n"
  }' > "$WORK/$NAME.counts.json"
TABLES=$(grep -o '":' "$WORK/$NAME.counts.json" | wc -l)
[ "$TABLES" -gt 0 ] || { log "the dump holds no table data — refusing to upload an empty backup"; exit 5; }

# ── 3. encrypt (public key only on this box) ──
age -r "$BACKUP_AGE_RECIPIENT" -o "$WORK/$NAME.dump.age" "$WORK/$NAME.dump"
rm -f -- "$WORK/$NAME.dump"
( cd "$WORK" && sha256sum "$NAME.dump.age" > "$NAME.dump.age.sha256" )

# ── 4. upload ──
upload() {   # upload <dest-prefix>
  local dest="r2:${BACKUP_R2_BUCKET}/$1"
  for f in "$NAME.dump.age" "$NAME.dump.age.sha256" "$NAME.counts.json" extensions.json grants.json; do
    rclone copyto "$WORK/$f" "$dest/$f" --retries 3
  done
  # Read back the size of what landed.
  local landed
  landed=$(rclone lsjson "$dest/$NAME.dump.age" | awk -F'"Size":' 'NF>1{split($2,a,","); print a[1]; exit}')
  [ "$landed" = "$(stat -c %s "$WORK/$NAME.dump.age")" ] || { log "uploaded size mismatch at $dest"; exit 6; }
}
log "uploading to r2:${BACKUP_R2_BUCKET}/db/daily/$DAY"
upload "db/daily/$DAY"
# Runs every 6 h: only the first run of the 1st (before 06:00 UTC) makes the monthly copy.
if [ "$(date -u +%d)" = "01" ] && [ "$(date -u +%H)" -lt 6 ]; then
  log "first of the month: monthly copy"
  upload "db/monthly/$MONTH"
fi

# ── 5. storage buckets ──
STORAGE_SUMMARY="[]"
if [ -n "${BACKUP_STORAGE_ENDPOINT:-}" ]; then
  STORAGE_SUMMARY="["
  sep=""
  copy_bucket() {   # copy_bucket <bucket> <dest-remote-path>
    local b="$1" dest="$2" src_n dst_n
    rclone copy "supa:$b" "$dest" --transfers 4 --checkers 8 --retries 3
    src_n=$(rclone size "supa:$b" --json | awk -F'"count":' '{split($2,a,","); print a[1]}')
    dst_n=$(rclone size "$dest" --json | awk -F'"count":' '{split($2,a,","); print a[1]}')
    log "storage $b: $src_n in production, $dst_n in backup"
    [ "$dst_n" -ge "$src_n" ] || { log "storage $b: backup has FEWER files than production"; exit 7; }
    STORAGE_SUMMARY="${STORAGE_SUMMARY}${sep}{\"bucket\":\"$b\",\"files\":$src_n}"
    sep=","
  }
  for b in $BACKUP_PUBLIC_BUCKETS; do copy_bucket "$b" "r2:${BACKUP_R2_BUCKET}/storage/$b"; done
  for b in $BACKUP_PRIVATE_BUCKETS; do copy_bucket "$b" "r2crypt:$b"; done
  STORAGE_SUMMARY="${STORAGE_SUMMARY}]"
fi

# ── 6. manifest + heartbeat ──
printf '{"name":"%s","dump_bytes":%s,"tables":%s,"storage":%s,"seconds":%s}\n' \
  "$NAME" "$DUMP_BYTES" "$TABLES" "$STORAGE_SUMMARY" "$((SECONDS - STARTED))" > "$WORK/$NAME.manifest.json"
rclone copyto "$WORK/$NAME.manifest.json" "r2:${BACKUP_R2_BUCKET}/db/daily/$DAY/$NAME.manifest.json" --retries 3

log "done: $NAME ($TABLES tables, $DUMP_BYTES bytes before encryption, $((SECONDS - STARTED))s)"
beat ""

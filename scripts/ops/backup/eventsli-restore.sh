#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Restore an Eventsli backup into a STAGING database and prove it complete
# (docs/BACKUPS.md, "Restore drill").
#
#   eventsli-restore.sh --config restore.env --identity key.txt --target-url <pg url> \
#                       [--object db/daily/2026-12-06/eventsli-….dump.age | --latest] \
#                       [--storage]
#
# Run on YOUR machine (or a staging box) — the private `age` key never goes on
# the production server. Read-only towards R2; writes only to --target-url.
#
# Refuses to run when --target-url names the production project
# (RESTORE_PROD_REF in the config) or a database whose `public` already has
# tables. The whole restore is ONE transaction: it lands complete or not at all.
#
# Then it counts every table in the target and compares with the counts taken
# from the dump at backup time. Any difference fails the run (exit 10).
# ─────────────────────────────────────────────────────────────────────────────
set -Eeuo pipefail
umask 077

CONFIG="" IDENTITY="" TARGET="" OBJECT="" LATEST=0 STORAGE=0
while [ $# -gt 0 ]; do
  case "$1" in
    --config) CONFIG="$2"; shift 2 ;;
    --identity) IDENTITY="$2"; shift 2 ;;
    --target-url) TARGET="$2"; shift 2 ;;
    --object) OBJECT="$2"; shift 2 ;;
    --latest) LATEST=1; shift ;;
    --storage) STORAGE=1; shift ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done
[ -r "$CONFIG" ] && [ -r "$IDENTITY" ] && [ -n "$TARGET" ] || {
  echo "usage: $0 --config restore.env --identity key.txt --target-url <pg url> (--object <path> | --latest) [--storage]" >&2; exit 2; }
set -a; . "$CONFIG"; set +a
: "${BACKUP_R2_BUCKET:?}" "${BACKUP_R2_ENDPOINT:?}" "${BACKUP_R2_ACCESS_KEY_ID:?}" "${BACKUP_R2_SECRET_ACCESS_KEY:?}" "${RESTORE_PROD_REF:?set RESTORE_PROD_REF to the production project ref, so this can refuse it}"

log() { printf '%s restore: %s\n' "$(date -u +%FT%TZ)" "$*"; }

# ── never production ──
case "$TARGET" in
  *"$RESTORE_PROD_REF"*) log "REFUSED: --target-url names the production project ($RESTORE_PROD_REF)"; exit 3 ;;
esac

export RCLONE_CONFIG_R2_TYPE=s3
export RCLONE_CONFIG_R2_PROVIDER="${BACKUP_R2_PROVIDER:-Cloudflare}"
export RCLONE_CONFIG_R2_ENDPOINT="$BACKUP_R2_ENDPOINT"
export RCLONE_CONFIG_R2_ACCESS_KEY_ID="$BACKUP_R2_ACCESS_KEY_ID"
export RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="$BACKUP_R2_SECRET_ACCESS_KEY"
export RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
export RCLONE_CONFIG_R2_FORCE_PATH_STYLE="${BACKUP_R2_FORCE_PATH_STYLE:-true}"

WORK="$(mktemp -d)"
trap 'rm -rf -- "$WORK"' EXIT
export RCLONE_CONFIG="$WORK/rclone.conf"; : > "$RCLONE_CONFIG"
T0=$SECONDS

existing=$(psql "$TARGET" -XAtq -c "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'")
[ "$existing" = "0" ] || { log "REFUSED: target public schema already has $existing tables — use an empty staging database"; exit 4; }

# ── which backup ──
if [ "$LATEST" = 1 ]; then
  OBJECT=$(rclone lsf -R "r2:${BACKUP_R2_BUCKET}/db/daily" --include '*.dump.age' | sort | tail -1)
  [ -n "$OBJECT" ] || { log "no backup found"; exit 5; }
  OBJECT="db/daily/$OBJECT"
fi
[ -n "$OBJECT" ] || { log "give --object or --latest"; exit 2; }
DIR="$(dirname "$OBJECT")"; BASE="$(basename "$OBJECT" .dump.age)"
log "restoring $OBJECT"

for f in "$BASE.dump.age" "$BASE.dump.age.sha256" "$BASE.counts.json" extensions.json grants.json; do
  rclone copyto "r2:${BACKUP_R2_BUCKET}/$DIR/$f" "$WORK/$f"
done
( cd "$WORK" && sha256sum -c "$BASE.dump.age.sha256" ) || { log "checksum mismatch — the download is damaged"; exit 6; }
age -d -i "$IDENTITY" -o "$WORK/$BASE.dump" "$WORK/$BASE.dump.age"
rm -f -- "$WORK/$BASE.dump.age"
T_DOWNLOAD=$((SECONDS - T0))

# ── extensions first (they live outside `public`) ──
grep -o '"name" *: *"[^"]*", *"schema" *: *"[^"]*"' "$WORK/extensions.json" | while read -r line; do
  ext=$(printf '%s' "$line" | sed -E 's/.*"name" *: *"([^"]*)".*/\1/')
  sch=$(printf '%s' "$line" | sed -E 's/.*"schema" *: *"([^"]*)".*/\1/')
  psql "$TARGET" -XAtq -v ON_ERROR_STOP=1 -c "CREATE SCHEMA IF NOT EXISTS \"$sch\"; CREATE EXTENSION IF NOT EXISTS \"$ext\" WITH SCHEMA \"$sch\"" >/dev/null \
    || log "note: extension $ext could not be created here (may be unavailable on this database)"
done

# ── lock the API roles out BEFORE any table exists ──
# A fresh Supabase database grants anon/authenticated ALL on every new table in
# public by default. Production revokes that (migration 20260914090000), but a
# dump only records grants that exist, never one that was taken away — so
# without this, every restored table would be readable through the public
# Data API. The same default-privilege rules as that migration; the dump's own
# GRANTs then restore service_role exactly.
psql "$TARGET" -Xq -v ON_ERROR_STOP=1 -c "
  ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;"

# ── restore, all or nothing ──
T1=$SECONDS
# A dump of one schema (pg_dump --schema=public) carries CREATE SCHEMA public,
# and every Supabase database already has it. Leave out that one entry (and a
# comment on it); restore everything else.
# DEFAULT ACL entries belong to Supabase's own roles (supabase_admin); a project
# user may not change them, and a fresh Supabase project already has them.
pg_restore --list "$WORK/$BASE.dump" \
  | grep -vE '^[0-9]+; [0-9]+ [0-9]+ (SCHEMA - public |COMMENT - SCHEMA public |DEFAULT ACL )' > "$WORK/toc.list"
# Tables + data first, in one transaction.
pg_restore --no-owner --single-transaction --exit-on-error --use-list="$WORK/toc.list" \
  --section=pre-data --section=data --dbname="$TARGET" "$WORK/$BASE.dump"
# Then indexes, constraints, triggers, policies — with every FOREIGN KEY added
# NOT VALID. Rows that broke a foreign key in production (written while checks
# were off) are restored faithfully instead of making the whole restore fail;
# each key is validated on its own below, and a failing one is REPORTED.
pg_restore --no-owner --use-list="$WORK/toc.list" --section=post-data --file="$WORK/post.sql" "$WORK/$BASE.dump"
sed -z -E 's/(ADD CONSTRAINT [^ ]+ FOREIGN KEY [^;]*);/\1 NOT VALID;/g' "$WORK/post.sql" > "$WORK/post-nv.sql"
psql "$TARGET" -Xq -1 -v ON_ERROR_STOP=1 -f "$WORK/post-nv.sql" >/dev/null
T_RESTORE=$((SECONDS - T1))
rm -f -- "$WORK/$BASE.dump"

BROKEN_FK=0
while read -r rel con; do
  [ -n "$con" ] || continue
  if ! psql "$TARGET" -XAtq -v ON_ERROR_STOP=1 -c "ALTER TABLE $rel VALIDATE CONSTRAINT \"$con\"" >/dev/null 2>&1; then
    log "DATA PROBLEM (present in the backup itself): rows in $rel break foreign key $con — left NOT VALID"
    BROKEN_FK=$((BROKEN_FK + 1))
  fi
done < <(psql "$TARGET" -XAtq -F' ' -c "SELECT conrelid::regclass, conname FROM pg_constraint
  WHERE contype = 'f' AND NOT convalidated AND connamespace = 'public'::regnamespace ORDER BY 1, 2")

# ── prove it: every table's count equals the dump's ──
psql "$TARGET" -XAtq -F' ' -c "
  SELECT table_name,
         (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM public.%I', table_name), false, true, '')))[1]::text
    FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1" > "$WORK/target.txt"
MISMATCH=0 CHECKED=0
while read -r table expected; do
  actual=$(awk -v t="$table" '$1 == t { print $2 }' "$WORK/target.txt")
  CHECKED=$((CHECKED + 1))
  if [ "${actual:-missing}" != "$expected" ]; then
    log "MISMATCH $table: dump $expected, restored ${actual:-missing}"
    MISMATCH=$((MISMATCH + 1))
  fi
done < <(tr -d '{}' < "$WORK/$BASE.counts.json" | tr ',' '\n' | sed -E 's/^"([^"]+)":([0-9]+)$/\1 \2/' | grep -v '^$')
ROWS=$(tr -d '{}' < "$WORK/$BASE.counts.json" | tr ',' '\n' | awk -F: '{s += $2} END {print s + 0}')

# ── prove the API roles have no more access than in production ──
grant_count() {   # grant_count <table|routine> <role>
  if [ "$1" = table ]; then
    psql "$TARGET" -XAtq -c "SELECT count(*) FROM information_schema.role_table_grants WHERE table_schema = 'public' AND grantee = '$2'"
  else
    psql "$TARGET" -XAtq -c "SELECT count(*) FROM information_schema.role_routine_grants WHERE routine_schema = 'public' AND grantee = '$2'"
  fi
}
OPEN=0
for kind in table routine; do
  for role in anon authenticated PUBLIC service_role; do
    expected=$(grep -o "\"$kind:$role\" *: *[0-9]*" "$WORK/grants.json" | grep -o '[0-9]*$' || true)
    actual=$(grant_count "$kind" "$role")
    if [ -z "$expected" ]; then
      log "grants $kind/$role: $actual (no record in this backup)"
    elif [ "$role" != service_role ] && [ "$actual" -gt "$expected" ]; then
      log "OPEN ACCESS: $role has $actual $kind grants here, production had $expected"
      OPEN=$((OPEN + 1))
    elif [ "$actual" != "$expected" ]; then
      log "grants $kind/$role: $actual here, production had $expected"
    fi
  done
done
[ "$OPEN" -eq 0 ] || { log "FAILED: the restored database gives the public API roles access production does not"; exit 11; }

# ── storage (optional): back into the staging project's buckets ──
if [ "$STORAGE" = 1 ]; then
  : "${RESTORE_STORAGE_ENDPOINT:?}" "${RESTORE_STORAGE_ACCESS_KEY_ID:?}" "${RESTORE_STORAGE_SECRET_ACCESS_KEY:?}" "${BACKUP_CRYPT_PASSWORD:?}"
  case "$RESTORE_STORAGE_ENDPOINT" in *"$RESTORE_PROD_REF"*) log "REFUSED: storage target is production"; exit 3 ;; esac
  export RCLONE_CONFIG_STAGE_TYPE=s3 RCLONE_CONFIG_STAGE_PROVIDER="${RESTORE_STORAGE_PROVIDER:-Other}"
  export RCLONE_CONFIG_STAGE_ENDPOINT="$RESTORE_STORAGE_ENDPOINT" RCLONE_CONFIG_STAGE_REGION="${RESTORE_STORAGE_REGION:-us-east-1}"
  export RCLONE_CONFIG_STAGE_ACCESS_KEY_ID="$RESTORE_STORAGE_ACCESS_KEY_ID" RCLONE_CONFIG_STAGE_SECRET_ACCESS_KEY="$RESTORE_STORAGE_SECRET_ACCESS_KEY"
  export RCLONE_CONFIG_STAGE_FORCE_PATH_STYLE=true RCLONE_CONFIG_STAGE_NO_CHECK_BUCKET=true
  export RCLONE_CONFIG_R2CRYPT_TYPE=crypt RCLONE_CONFIG_R2CRYPT_REMOTE="r2:${BACKUP_R2_BUCKET}/storage-private"
  export RCLONE_CONFIG_R2CRYPT_PASSWORD="$BACKUP_CRYPT_PASSWORD" RCLONE_CONFIG_R2CRYPT_PASSWORD2="${BACKUP_CRYPT_SALT:-}"
  # A failed check STOPS the restore (`cmd && log` would not: set -e ignores
  # a failure inside an && list — found in the 2026-12-05 rehearsal).
  for b in ${BACKUP_PUBLIC_BUCKETS:-event-media site-media}; do
    rclone copy "r2:${BACKUP_R2_BUCKET}/storage/$b" "stage:$b" --transfers 4
    if ! rclone check "r2:${BACKUP_R2_BUCKET}/storage/$b" "stage:$b" --one-way; then
      log "FAILED: storage $b differs from the backup after restore"; exit 12
    fi
    log "storage $b: restored and checksum-verified"
  done
  for b in ${BACKUP_PRIVATE_BUCKETS:-vendor-documents payment-proofs}; do
    rclone copy "r2crypt:$b" "stage:$b" --transfers 4
    # --download compares the decrypted bytes themselves (these buckets are
    # small); cryptcheck needs ranged reads, which not every S3 server serves.
    if ! rclone check "r2crypt:$b" "stage:$b" --one-way --download; then
      log "FAILED: storage $b differs from the backup after restore"; exit 12
    fi
    log "storage $b: decrypted, restored and byte-verified"
  done
fi

log "download+decrypt ${T_DOWNLOAD}s, database restore ${T_RESTORE}s, total $((SECONDS - T0))s"
log "$CHECKED tables, $ROWS rows checked against the dump; mismatches: $MISMATCH"
[ "$MISMATCH" -eq 0 ] || exit 10
if [ "$BROKEN_FK" -gt 0 ]; then
  log "RESTORE VERIFIED — every row matches the backup — but $BROKEN_FK foreign key(s) are broken by data that was already in production; see DATA PROBLEM above"
  exit 0
fi
log "RESTORE VERIFIED"

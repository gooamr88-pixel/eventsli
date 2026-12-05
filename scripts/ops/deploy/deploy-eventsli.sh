#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Eventsli deploys with instant rollback (docs/DEPLOY.md "Releases").
#
#   deploy-eventsli [deploy] [<git ref>]   build a new release and switch to it
#   deploy-eventsli rollback [<release>]   switch back (default: previous good one)
#   deploy-eventsli list                   releases, newest first; * = live
#
# Every deploy builds into its OWN folder while the site keeps serving the old
# one. Only a finished, successful build is switched to — an atomic symlink
# swap, then a pm2 reload. If the API or the site do not answer healthy within
# HEALTH_TIMEOUT seconds, the symlink is swapped BACK and the previous release
# reloaded, automatically. A rollback is the same swap, so it takes seconds:
# nothing is rebuilt.
#
# Never touches the database: migrations stay a separate, deliberate step
# (scripts/apply-migration.js), applied BEFORE the deploy that needs them.
#
# Run as root (root holds the GitHub access); builds and pm2 run as APP_USER.
# Settings: /etc/eventsli/deploy.env (all optional, defaults below).
# ─────────────────────────────────────────────────────────────────────────────
set -Eeuo pipefail

[ -r /etc/eventsli/deploy.env ] && { set -a; . /etc/eventsli/deploy.env; set +a; }
REPO_DIR="${REPO_DIR:-/var/www/eventsli}"                    # git checkout; pulled, never built in
RELEASES_DIR="${RELEASES_DIR:-/var/www/eventsli-releases}"
CURRENT="${CURRENT:-/var/www/eventsli-current}"              # symlink → live release
SHARED="${SHARED:-/var/www/eventsli-shared}"                 # backend.env, frontend.env, logs/
APP_USER="${APP_USER:-eventsli}"
NODE_DIR="${NODE_DIR:-/opt/node-v22.23.2/bin}"
KEEP="${KEEP:-4}"
BUILD_CMD="${BUILD_CMD:-npm ci --no-audit --no-fund && npm run build --workspace=frontend}"
HEALTH_URLS="${HEALTH_URLS:-http://127.0.0.1:5100/api/v1/health http://127.0.0.1:5100/api/v1/ready http://127.0.0.1:3100/}"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-90}"
ALERT_URL="${ALERT_URL:-}"                                    # optional: GET on a failed deploy
PM2_APPS="${PM2_APPS:-eventsli-backend eventsli-frontend}"

log() { printf '%s deploy: %s\n' "$(date -u +%FT%TZ)" "$*"; }
die() { log "ERROR: $*"; exit 1; }
as_app() { runuser -u "$APP_USER" -- env HOME="$(getent passwd "$APP_USER" | cut -d: -f6)" PATH="$NODE_DIR:$PATH" "$@"; }
pm2_app() { as_app pm2 "$@"; }

[ "$(id -u)" = 0 ] || die "run as root"
mkdir -p "$RELEASES_DIR"
exec 9>"$RELEASES_DIR/.lock"
flock -n 9 || die "another deploy or rollback is running"

live_release() { [ -L "$CURRENT" ] && readlink -f "$CURRENT" || true; }

# Releases newest first, skipping failed ones.
good_releases() {
  find "$RELEASES_DIR" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort -r | while read -r r; do
    [ -e "$RELEASES_DIR/$r/FAILED" ] || echo "$RELEASES_DIR/$r"
  done
}

healthy() {
  local deadline=$((SECONDS + HEALTH_TIMEOUT)) url code ok
  while [ $SECONDS -lt $deadline ]; do
    ok=1
    for url in $HEALTH_URLS; do
      code=$(curl -s -o /dev/null -m 5 -w '%{http_code}' "$url" || true)
      [ "$code" = 200 ] || { ok=0; break; }
    done
    [ $ok = 1 ] && return 0
    sleep 3
  done
  log "unhealthy: $url answered ${code:-nothing}"
  return 1
}

# Point CURRENT at $1 atomically, then make pm2 run it.
switch_to() {
  local target="$1" tmp="$CURRENT.next.$$"
  ln -sfn "$target" "$tmp"
  mv -Tf "$tmp" "$CURRENT"
  # Always delete + start, never `pm2 reload`: pm2 stores an app's cwd as the
  # REAL path (the release folder, not the symlink), so a reload would keep
  # running the OLD release's code (found in the test bed, 2026-12-05). In
  # fork mode a reload is a restart anyway: same few-second gap. Bonus: env
  # and args changes in ecosystem.config.js are always picked up.
  log "restarting pm2 apps in $(basename "$target")"
  # shellcheck disable=SC2086
  pm2_app delete $PM2_APPS >/dev/null 2>&1 || true
  (cd "$CURRENT" && pm2_app start "$CURRENT/ecosystem.config.js" >/dev/null)
  pm2_app save >/dev/null
}

alert() { [ -n "$ALERT_URL" ] && curl -fsS -m 10 -o /dev/null "$ALERT_URL" || true; }

go_live() {   # go_live <release> <previous-or-empty>
  local new="$1" prev="$2"
  log "switching to $(basename "$new")"
  switch_to "$new"
  if healthy; then
    log "LIVE: $(basename "$new")"
    return 0
  fi
  touch "$new/FAILED"
  if [ -n "$prev" ] && [ -d "$prev" ]; then
    log "health check FAILED — switching back to $(basename "$prev")"
    switch_to "$prev"
    if healthy; then
      log "ROLLED BACK automatically to $(basename "$prev"); the failed release is marked FAILED"
    else
      log "ROLLED BACK to $(basename "$prev") but it is not healthy either — investigate now (pm2 logs)"
    fi
  else
    log "health check FAILED and there is no previous release to go back to"
  fi
  alert
  return 1
}

link_shared() {   # link_shared <release>
  local r="$1"
  install -d -o "$APP_USER" -g "$APP_USER" "$SHARED/logs"
  for f in backend.env frontend.env; do [ -f "$SHARED/$f" ] || die "$SHARED/$f is missing (see docs/DEPLOY.md, Releases)"; done
  ln -sfn "$SHARED/backend.env" "$r/backend/.env"
  ln -sfn "$SHARED/frontend.env" "$r/frontend/.env"
  ln -sfn "$SHARED/logs" "$r/logs"
}

prune() {
  local live; live="$(live_release)"
  # Failed releases first, then anything beyond KEEP good ones. Never the live one.
  find "$RELEASES_DIR" -mindepth 2 -maxdepth 2 -name FAILED -printf '%h\n' | while read -r d; do
    [ "$d" = "$live" ] || { rm -rf -- "$d"; log "pruned failed $(basename "$d")"; }
  done
  good_releases | tail -n +$((KEEP + 1)) | while read -r d; do
    [ "$d" = "$live" ] || { rm -rf -- "$d"; log "pruned $(basename "$d")"; }
  done
}

cmd_deploy() {
  local ref="${1:-}" sha name new prev
  if [ -z "$ref" ]; then
    git -C "$REPO_DIR" pull --ff-only --quiet
    ref=HEAD
  else
    git -C "$REPO_DIR" fetch --quiet origin
  fi
  sha="$(git -C "$REPO_DIR" rev-parse --verify "$ref^{commit}")" || die "unknown ref $ref"
  name="$(date -u +%Y%m%d%H%M%S)-${sha:0:7}"
  new="$RELEASES_DIR/$name"
  prev="$(live_release)"
  [ "$prev" != "$new" ] || die "already live"

  log "building $name ($ref) — the live site is untouched until this finishes"
  mkdir "$new"
  git -C "$REPO_DIR" archive --format=tar "$sha" | tar -x -C "$new"
  printf '%s\n' "$sha" > "$new/REVISION"      # Sentry release (backend/instrument.js)
  link_shared "$new"
  chown -R "$APP_USER:$APP_USER" "$new"
  if ! (cd "$new" && as_app bash -c "$BUILD_CMD"); then
    touch "$new/FAILED"
    alert
    die "build failed — nothing was switched; the live release is still $(basename "${prev:-none}")"
  fi
  go_live "$new" "$prev" || exit 1
  prune
}

cmd_rollback() {
  local want="${1:-}" live target
  live="$(live_release)"
  if [ -n "$want" ]; then
    target="$RELEASES_DIR/$want"
    [ -d "$target" ] || die "no release $want"
  else
    target="$(good_releases | grep -vx "$live" | while read -r d; do [ "$d" \< "$live" ] && { echo "$d"; break; }; done)"
    [ -n "$target" ] || die "no earlier good release to roll back to"
  fi
  rm -f -- "$target/FAILED"
  go_live "$target" "$live" || exit 1
}

cmd_list() {
  local live; live="$(live_release)"
  find "$RELEASES_DIR" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort -r | while read -r r; do
    local mark=" " note=""
    [ "$RELEASES_DIR/$r" = "$live" ] && mark="*"
    [ -e "$RELEASES_DIR/$r/FAILED" ] && note=" (FAILED)"
    echo "$mark $r$note"
  done
}

case "${1:-deploy}" in
  deploy) shift || true; cmd_deploy "${1:-}" ;;
  rollback) shift; cmd_rollback "${1:-}" ;;
  list) cmd_list ;;
  *) cmd_deploy "$1" ;;   # bare ref
esac

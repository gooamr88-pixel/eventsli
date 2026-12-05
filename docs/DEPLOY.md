# Deploying Eventsli

Target: the Hostinger VPS at `187.77.1.72` (`srv1603748`), Ubuntu 24.04 LTS.
App root: `/var/www/eventsli`. Public host: `https://eventsli.com`.

## This box is shared, and that shapes everything below

Eventsli is not alone on it, and nothing in this guide may disturb the others
(as of the 2026-11-30 audit; `roya-platform` and `eventwaw` were removed then):

| What | Where | Ports |
|---|---|---|
| `fancy-rsvp` | `/var/www/fancy` | 3000 (frontend), 5000 (backend, 2 cluster workers) |
| `luzenarestaurant.com` | `/var/www/luzenarestaurant.com` | none — static files served by nginx |
| **`eventsli`** | **`/var/www/eventsli`** | **3100 (frontend), 5100 (backend)** |

Every app port listens on `127.0.0.1` only; nginx is the one way in.

Both Eventsli processes run in **fork** mode, not cluster. That is not a
preference — pm2 records `interpreter` on a cluster app and then ignores it,
because cluster workers are spawned by the God process with `cluster.fork()`
and inherit the *daemon's* Node. The daemon is on the system's 20.20.2, so a
clustered API would silently run on Node 20 while `pm2 describe` claimed
otherwise. The tell is in the log: `@supabase/supabase-js` prints a "Node.js 20
and below are deprecated" warning on every boot.

**Each app runs as its own unprivileged user, under its own `pm2`** (since the
2026-11-30 hardening): Eventsli as `eventsli` (systemd unit `pm2-eventsli`),
fancy as `fancy` (`pm2-fancy`). Neither user has a password or sudo. A
remote-code bug in a dependency therefore lands in one app's directory, not as
root on the whole box. nginx fronts all of it, and Cloudflare fronts nginx (§6).

So **as root, `pm2 list` shows no apps.** Use
`sudo -u eventsli -H pm2 list` (or `… pm2 logs`, `… pm2 describe`). Deploy with
`deploy-eventsli` (see "Updating"), never by building or reloading as root.

Four things follow, and each is a command this guide deliberately does **not**
contain:

- **No `ufw` changes.** The firewall is already active and correct: 22 and
  80/443, nothing else. Eventsli's 3100 and 5100 are never opened — they listen
  on loopback only and are reached through nginx, which is what you want.
- **No global Node upgrade.** The system node is 20.20.2 and the other two
  projects run on it. Eventsli gets its own Node 22 (step 1).
- **No touching `sites-enabled/` beyond the one `eventsli` file.** In particular
  `reject-all` is the `default_server` answering anything not matching a known
  hostname with `444`. Leave it — it is why hitting the bare IP closes the
  connection. The box-wide settings in `conf.d/` and `snippets/` (§6) are
  shared by every site too.
- **No app processes under root's `pm2`.** Root's `pm2` daemon still exists
  (it only runs its log rotator). Starting or reloading `ecosystem.config.js`
  as root would launch a second copy that fights the `eventsli` user's copy for
  ports 3100/5100.

---

## Before you touch the server

### 1. DNS lives on Cloudflare

Since 2026-11-30 the domain's nameservers are Cloudflare's
(`kevin.ns.cloudflare.com`, `sreeni.ns.cloudflare.com`); the registration stays
at Hostinger. **Edit DNS in the Cloudflare dashboard (or `cf dns records …`),
not in hPanel** — hPanel's DNS page no longer does anything. The site records:

```
Type    Name   Value          Proxy
A       @      187.77.1.72    Proxied (orange)
CNAME   www    eventsli.com   Proxied (orange)
```

Mail records (MX to Hostinger, SPF, DMARC, and the `brevo1/2` and
`hostingermail-a/b/c` DKIM CNAMEs) are **DNS only (grey)** — a proxied mail
record breaks delivery or signing. See §6 "Cloudflare" for the rest.

Because the site is proxied, `dig +short eventsli.com` prints Cloudflare
addresses, not `187.77.1.72`. That is correct.

### 2. The Stripe live webhooks — TWO endpoints (TECH-AUDIT-LOG T-074)

Card sales are **direct charges on each organizer's own Stripe account**, so the
events that matter happen on the organizers' accounts, not the platform's.
Create both endpoints at the same URL, `https://eventsli.com/api/v1/payments/webhook`:

| Endpoint | "Events from" | Events | Secret → env var |
|---|---|---|---|
| Connect | **Connected accounts** | `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`, `charge.refunded`, `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`, `charge.dispute.funds_withdrawn`, `charge.dispute.funds_reinstated` | `STRIPE_CONNECT_WEBHOOK_SECRET` |
| Platform | **Your account** | `application_fee.refunded`, plus `checkout.session.completed` and `checkout.session.expired` (checkouts opened by a pre-T-074 release live on the platform account; T-076) | `STRIPE_WEBHOOK_SECRET` |

The API verifies a delivery against either secret, and refuses to boot with card
payments on unless both are set. A `whsec_` from `stripe listen` is a CLI-local
secret that rejects every production event — the symptom is buyers charged with
no ticket. Locally: `stripe listen --forward-to localhost:5000/api/v1/payments/webhook
--forward-connect-to localhost:5000/api/v1/payments/webhook`.

Stripe settings this model needs, in **each** mode (test and live):

- **Connect → Accounts:** organizers are created with **Accounts v2** (the API
  refuses v1 creation on this platform). Nothing to toggle.
- **Managed Payments:** must not apply. Every session sends
  `managed_payments[enabled]=false`; turning the default off in Settings →
  Managed payments as well is the safest.
- **Do not** accept platform responsibility for connected-account losses in the
  Connect platform profile. Organizer accounts are created with Stripe as the
  losses collector; the API refuses to charge on any account configured otherwise.

### 3. Rotate the keys that have been sitting in plain text

The live Stripe key, the Supabase `service_role` JWT and the database password
have been in a Desktop folder for weeks. That folder is now excluded from git,
which stops it spreading further; it does not undo where it has been.

Doing this **before** step 3 means writing `.env` once. After means writing it
twice, with a reload in between:

```bash
nano /var/www/eventsli/backend/.env      # as root is fine; keep it eventsli-owned, mode 600
chown eventsli:eventsli /var/www/eventsli/backend/.env && chmod 600 /var/www/eventsli/backend/.env
sudo -u eventsli -H pm2 reload eventsli-backend --update-env
```

---

## 1. Node 22, for this app only

`@supabase/supabase-js` declares `node >=22`, and it is the library the whole API
reaches the database through. Node 20 also left support in April 2026, so it
receives no security patches — not a runtime for something that moves money.

**One version everywhere: Node 22.** The server, CI (`.github/workflows/ci.yml`)
and every developer machine run the same major, pinned in `.nvmrc` (`nvm use`
reads it). `engines` in `package.json` is `>=22.0.0 <25`, so npm warns on
anything newer. Do not upgrade the server past 24 without a test run first:
Node 25 added a built-in `localStorage` that shadows jsdom's in the frontend
tests. `frontend/vitest.config.mjs` now switches that off when it finds
Node 25+, measured on Node 26 (747/747), but the production build and the API
have only ever been run on 22.

Install with `nvm` so the system node stays 20 for `fancy`:

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
export NVM_DIR="$HOME/.nvm" && . "$NVM_DIR/nvm.sh"
nvm install 22
```

Then copy it to `/opt` and expose it at a **stable** path. The app runs as the
`eventsli` user, which cannot read `/root` (mode 700), so the nvm path under
`/root/.nvm` is not usable as the interpreter. `ecosystem.config.js` looks for
exactly this symlink and falls back to pm2's own interpreter when it is absent,
so no version-specific path is committed:

```bash
V=$(nvm version 22)                                   # e.g. v22.23.2
cp -a "$NVM_DIR/versions/node/$V" /opt/node-$V && chown -R root:root /opt/node-$V
ln -sfn /opt/node-$V/bin/node /usr/local/bin/node22
/usr/local/bin/node22 -v          # expect v22.x
```

On this box: `/opt/node-v22.23.2`. `deploy-eventsli` builds with the same copy
(`PATH=/opt/node-v22.23.2/bin:…`), so build and runtime never disagree. After
upgrading Node 22, update the symlink **and** that `PATH` line in
`/usr/local/sbin/deploy-eventsli`.

Confirm nothing moved for the other projects:

```bash
node -v                            # still v20.20.2
sudo -u fancy -H pm2 list          # fancy still online
```

---

## 2. The code

The app gets its own user. No password, no sudo; a shell only so `sudo -u` and
pm2's startup unit work:

```bash
useradd --system --create-home --home-dir /home/eventsli --shell /bin/bash eventsli
passwd -l eventsli
```

Clone as root (root holds the GitHub access), then hand the tree to the user
and install as the user, with the `/opt` Node 22:

```bash
git clone https://github.com/gooamr88-pixel/eventsli.git /var/www/eventsli
git config --global --add safe.directory /var/www/eventsli   # root pulls into a tree it doesn't own
mkdir -p /var/www/eventsli/logs
chown -R eventsli:eventsli /var/www/eventsli

sudo -u eventsli -H env PATH=/opt/node-v22.23.2/bin:/usr/local/bin:/usr/bin:/bin \
  bash -c 'cd /var/www/eventsli && npm install'
```

---

## 3. The two `.env` files

They are not in the repository and must never be. Create them here.

### `/var/www/eventsli/backend/.env`

```ini
PORT=5100
NODE_ENV=production

FRONTEND_URL=https://eventsli.com,https://www.eventsli.com
BACKEND_URL=https://eventsli.com

# Generate FRESH on this server, three DIFFERENT values:
#   openssl rand -base64 48
JWT_SECRET=
QR_JWT_SECRET=
IP_HASH_SALT=

SUPABASE_URL=https://qvoyxwszojwyyelsjskm.supabase.co
SUPABASE_SERVICE_ROLE_KEY=

PAYMENTS_STRIPE_ENABLED=true
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
STRIPE_CONNECT_WEBHOOK_SECRET=
STRIPE_CONNECT_CLIENT_ID=
STRIPE_FEE_PCT=2.9
STRIPE_FEE_FIXED_CENTS=30

DEFAULT_COMMISSION_PCT=1.5
DEFAULT_COMMISSION_TAX_PCT=0
DEFAULT_PAYMENT_FEE_PCT=2.9
DEFAULT_PAYMENT_FEE_FIXED_CENTS=30

RESERVATION_TTL_MINUTES=35
DEFAULT_MAX_TICKETS_PER_ORDER=10
MANUAL_INVOICE_DUE_DAYS=7
MANUAL_INVOICE_MIN_HOURS_BEFORE_EVENT=24

BREVO_API_KEY=
BREVO_FROM_EMAIL=info@eventsli.com
BREVO_FROM_NAME=Eventsli

GOOGLE_CLIENT_ID=652713460612-t771u7c092ci6i1dcilfcif8t63c3oe5.apps.googleusercontent.com

# Venue search in the create-event wizard. OPTIONAL — blank means the venue
# field stays a plain text input and nothing breaks. Server-side only: the
# browser never talks to Google, it calls /api/v1/places on this API.
# Google Cloud → billing on → enable "Places API (New)" → create a key →
# restrict it to that one API and to this server's IP.
GOOGLE_PLACES_API_KEY=

# Publish first, review after: every admin (role admin or super_admin) is emailed
# when an event goes live. Extra addresses to copy, comma-separated (optional).
EVENT_ALERT_EMAILS=

# Eventsli AI (the Smart Event Creator). OPTIONAL — off unless AI_ENABLED=true
# AND a key is set; off, the "Create with AI" card is simply not shown.
# Keys go HERE ONLY: never in frontend/.env, never NEXT_PUBLIC_, never in the
# Desktop notes file (I-002). Free tiers (D-019).
#   Gemini: aistudio.google.com → Get API key. If you restrict it by IP, use
#           this server's IPv4 address — the API calls over IPv4 only.
#   Groq:   console.groq.com → API keys.
AI_ENABLED=false
AI_GEMINI_API_KEY=
AI_GEMINI_MODEL=gemini-3.8-flash
AI_GROQ_API_KEY=
AI_GROQ_MODEL=openai/gpt-oss-120b
AI_PROVIDER_ORDER=gemini,groq
# Seating Designer and launch kit share the same allowance and keys. The launch
# kit needs migration 20261103090000_ai_launch_kit_feature.sql applied first
# (until then it answers "not set up yet"; nothing else is affected).
# Poster import ("Upload your poster"). On with AI unless false. Blank Gemini
# vision model = AI_GEMINI_MODEL. `off` keeps a provider for text only.
AI_POSTER_ENABLED=true
AI_GEMINI_VISION_MODEL=
AI_GROQ_VISION_MODEL=qwen/qwen3.8-27b
# Homepage assistant: on with AI unless false; AI answers per day across all
# visitors (then it answers without AI). Not counted against organizers.
AI_ASSISTANT_ENABLED=true
AI_ASSISTANT_DAILY_CAP=300
# Optional: most successful drafts per 24 h across all organizers. Blank = none.
AI_GLOBAL_DAILY_CAP=

# openssl rand -hex 32 — the SAME value goes in frontend/.env
REVALIDATE_SECRET=
# Next over loopback. Required: the public hostname sends /api/* to this API,
# so without it cached pages never update on save (TECH-AUDIT-LOG T-030).
REVALIDATE_URL=http://127.0.0.1:3100/api/internal/revalidate

LOG_LEVEL=info
SCHEDULER_ENABLED=true
```

`JWT_SECRET` and `QR_JWT_SECRET` must **differ**: a leaked ticket-signing key
must not also mint logins.

**QR v2 (offline check-in).** On this server, with `cwd` = `backend/`, run
`node scripts/qr-signing-key.js` and add the two lines it prints
(`QR_SIGNING_KID`, `QR_SIGNING_KEY`) to `.env`. Generate the key here; never
copy a key from a laptop. Apply migration `20261110090000_offline_manifest.sql`
first. See [CHECKIN-APP-API.md §7](CHECKIN-APP-API.md) for rotation.

**Turning AI on.** Apply `supabase/migrations/20261018090000_ai_generations.sql`
first (see Database below), then, on this server, with `cwd` = `backend/`:

```bash
node scripts/probe-ai.js        # each provider once, with a made-up event; prints no key
```

Both providers should print `✓`. Only then set `AI_ENABLED=true` and
`pm2 restart eventsli-backend`. Turning it off again is the whole rollback:
`AI_ENABLED=false` and a restart. Nothing else depends on it.

### `/var/www/eventsli/frontend/.env`

```ini
NEXT_PUBLIC_API_URL=https://eventsli.com/api/v1
INTERNAL_API_URL=http://127.0.0.1:5100/api/v1

REVALIDATE_SECRET=<character-for-character identical to the backend's>

NEXT_PUBLIC_SITE_URL=https://eventsli.com
NEXT_PUBLIC_SUPABASE_URL=https://qvoyxwszojwyyelsjskm.supabase.co
NEXT_PUBLIC_GOOGLE_CLIENT_ID=652713460612-t771u7c092ci6i1dcilfcif8t63c3oe5.apps.googleusercontent.com
```

```bash
chown eventsli:eventsli /var/www/eventsli/backend/.env /var/www/eventsli/frontend/.env
chmod 600 /var/www/eventsli/backend/.env /var/www/eventsli/frontend/.env
```

> **`NEXT_PUBLIC_*` is compiled in, not read at runtime.** These are baked into
> the JavaScript by `next build`, so the file must be right *before* you build.
> Change one and you must rebuild — a restart is not enough.
> `NEXT_PUBLIC_SUPABASE_URL` is stricter: `next.config.mjs` **refuses to build**
> without it, because it is compiled into the image allowlist and the CSP, and a
> build without it ships a site where every event cover is silently blocked.

---

## 4. Database

**Max rows.** Supabase → Project Settings → API → *Max rows* must stay at its
default of **1000** or above. Reads that need every row (all the seats in a
room, all the tickets on a page of orders) page through `utils/fetchAll.js`
and are correct at any cap, but `supabase/config.toml` pins the local and CI
stacks to 1000 so a new unpaged read fails a test instead of production.

Schema lives in `supabase/migrations/`, applied in filename order — from the
Supabase SQL editor, or here:

```bash
cd /var/www/eventsli/backend      # as root is fine: these scripts only read .env and talk to Supabase
node22 scripts/apply-migration.js ../supabase/migrations/<file>.sql
node22 scripts/verify-schema.js      # reports what the live DB actually has
```

**Pending for the 2026-10-15 release:** `20261015090000_more_event_categories.sql`
adds eleven categories (holidays, galas, dance, outdoors, wellness, fashion,
conferences, tech & gaming, charity, culture, faith). It only inserts, with
`ON CONFLICT (slug) DO NOTHING`, so it is safe to run twice and changes no
existing row. Apply it **before** reloading; afterwards
`curl -s 127.0.0.1:5100/api/v1/public/event-categories` lists 24. If the code
is rolled back the rows can stay — the older build lists whatever the table
holds. Every migration applies to a fresh Postgres **17** (the hosted
version); `config.toml` and CI were on 16 until this release.

---

## 5. Build and start

Everything as the `eventsli` user, with its own pm2:

```bash
sudo -u eventsli -H env PATH=/opt/node-v22.23.2/bin:/usr/local/bin:/usr/bin:/bin bash -c '
  cd /var/www/eventsli
  npm run build --workspace=frontend
  pm2 start ecosystem.config.js
  pm2 save'
```

Then, once, the boot unit for that user's pm2 (as root), plus its log rotator:

```bash
pm2 startup systemd -u eventsli --hp /home/eventsli     # creates + enables pm2-eventsli.service
sudo -u eventsli -H pm2 install pm2-logrotate
sudo -u eventsli -H pm2 set pm2-logrotate:max_size 10M
sudo -u eventsli -H pm2 set pm2-logrotate:retain 14
sudo -u eventsli -H pm2 set pm2-logrotate:compress true
sudo -u eventsli -H pm2 save
```

Prove the unit really brings it back (a ~3 s blip), instead of trusting it
until the next reboot:

```bash
sudo -u eventsli -H pm2 kill && systemctl start pm2-eventsli
systemctl is-active pm2-eventsli && sudo -u eventsli -H pm2 list
```

Check before touching nginx:

```bash
sudo -u eventsli -H pm2 list              # eventsli-backend + eventsli-frontend online
curl -s 127.0.0.1:5100/api/v1/public/event-categories | head -c 200
curl -sI 127.0.0.1:3100 | head -1
sudo -u eventsli -H pm2 logs eventsli-backend --lines 30 --nostream
# Both must show 127.0.0.1, never * or 0.0.0.0 — loopback only, nginx is the
# one way in (HOST and -H 127.0.0.1 in ecosystem.config.js).
ss -tlnp | grep -E ':(3100|5100) '
```

---

## 6. nginx

`/etc/nginx/sites-available/eventsli` as it runs on the box (2026-11-30). It
leans on the box-wide files below — `nginx -t` fails without them.

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name eventsli.com www.eventsli.com;
    # One hop straight to the apex, www included.
    return 301 https://eventsli.com$request_uri;
}

# www -> apex for EVERYTHING (pages, /api/, static). See "One host" below.
# 308, not 301, so a stray POST keeps its method instead of becoming a GET.
server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name www.eventsli.com;
    ssl_certificate     /etc/letsencrypt/live/eventsli.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/eventsli.com/privkey.pem;
    return 308 https://eventsli.com$request_uri;
}

server {
    # `listen … http2`, not the standalone `http2 on;` directive — that one
    # arrived in nginx 1.25.1 and this box runs 1.24.0, where it fails the
    # config test with `unknown directive "http2"`.
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name eventsli.com;
    # Logs the path without the query string (tokens never land in a log).
    access_log /var/log/nginx/eventsli.access.log eventsli_noquery;

    ssl_certificate     /etc/letsencrypt/live/eventsli.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/eventsli.com/privkey.pem;
    ssl_protocols       TLSv1.2 TLSv1.3;
    ssl_ecdh_curve      secp384r1;
    ssl_prefer_server_ciphers on;

    # A cover image is the largest thing anyone uploads.
    client_max_body_size 6M;
    # Per-IP flood limits for the whole site, and no hidden files (.env, .git).
    include snippets/ratelimit-site.conf;
    include snippets/block-dotfiles.conf;

    # ── DO NOT ADD SECURITY HEADERS HERE ───────────────────────────────────
    # The app sets its own CSP, HSTS and Permissions-Policy per response, and
    # the CSP carries a PER-REQUEST NONCE. Two CSP headers are enforced as
    # their INTERSECTION, so a nonce-free one added here blocks the inline
    # scripts React needs — the site renders perfectly and nothing works.

    location /api/ {
        # Stricter than the site limit. The API keeps its own finer limits
        # (login, checkout); this one only stops a flood before it reaches Node.
        limit_req zone=api burst=100 nodelay;
        proxy_pass http://127.0.0.1:5100;
        proxy_http_version 1.1;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        # Rate limits and audit rows key on the client address. Without this
        # every request looks like 127.0.0.1 — one rate-limit bucket for the
        # whole internet, and a useless audit log.
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 60s;
    }

    # Stripe signs the RAW body. Buffering or rewriting it breaks signature
    # verification, and the symptom is paid orders that are never fulfilled.
    location = /api/v1/payments/webhook {
        proxy_pass http://127.0.0.1:5100;
        proxy_http_version 1.1;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_request_buffering off;
    }

    location /_next/static/ {
        proxy_hide_header Cache-Control;   # Next sends the same value; keep one
        proxy_pass http://127.0.0.1:3100;
        add_header Cache-Control "public, max-age=31536000, immutable";
    }

    # The gate's service worker. Never cached by a proxy, or a tablet at a door
    # keeps running last month's build with no way to update it.
    location = /gate-sw.js {
        proxy_hide_header Cache-Control;   # Next sends its own; keep only the no-store below
        proxy_pass http://127.0.0.1:3100;
        add_header Cache-Control "no-cache, no-store, must-revalidate";
    }

    location / {
        proxy_pass http://127.0.0.1:3100;
        proxy_http_version 1.1;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade           $http_upgrade;
        proxy_set_header Connection        "upgrade";
    }
}
```

**One host.** The session cookie belongs to `eventsli.com` alone (the API sets
it, with no Domain attribute). On `www.` the browser's API calls carry the
cookie while the page's own server cannot see it — signed in and signed out at
once, which is how the admin console "came and went". So `www.` serves nothing:
nginx answers every `www.` request — pages, `/api/`, static files — with a 308
to the apex (live since 2026-11-30). `frontend/src/proxy.ts` still redirects
`www.` pages too (driven by `NEXT_PUBLIC_SITE_URL`) as a second line, should
the nginx block ever be lost. A door tablet that was signed in on `www.` needs
its PIN once more, because its stored device session belongs to the old origin.

### Box-wide settings (every site on the box shares these)

Added in the 2026-11-30 hardening. They are outside this repository and outside
the `eventsli` file, so a fresh box needs them recreated before the block above
passes `nginx -t`.

`/etc/nginx/nginx.conf` — these lines differ from Ubuntu's default:

```nginx
worker_rlimit_nofile 16384;          # main context, under worker_processes
worker_connections   4096;           # events {}, was 768
ssl_protocols TLSv1.2 TLSv1.3;       # http {}, was "TLSv1 TLSv1.1 TLSv1.2 TLSv1.3"
server_tokens off;                   # http {}, was commented out
```

`/etc/nginx/conf.d/00-hardening.conf`:

```nginx
# TLS sessions: no tickets (forward secrecy), shared cache for speed.
ssl_session_cache   shared:SSL:10m;
ssl_session_timeout 1d;
ssl_session_tickets off;

# Don't advertise what runs behind nginx.
proxy_hide_header X-Powered-By;

# Slow-client (slowloris) protection. Timeouts are between reads, not totals,
# so a slow phone uploading a cover image is unaffected.
client_header_timeout 15s;
client_body_timeout   30s;
send_timeout          30s;
keepalive_timeout     30s;

# Rate limiting: flood protection only. Generous on purpose — a venue's door
# tablets or guests on one Wi-Fi share a single IP. The box itself is exempt,
# because server-side rendering may call the public hostname.
geo $limit_exempt {
    default              0;
    127.0.0.1            1;
    ::1                  1;
    187.77.1.72          1;
    2a02:4780:2d:4302::1 1;
}
map $limit_exempt $limit_key {
    0 $binary_remote_addr;
    1 "";                            # empty key = not limited
}
limit_req_zone  $limit_key zone=api:10m  rate=20r/s;
limit_req_zone  $limit_key zone=site:10m rate=50r/s;
limit_conn_zone $limit_key zone=perip:10m;
limit_req_status  429;
limit_conn_status 429;
limit_req_log_level warn;

# Compression for text assets (nginx's default is text/html only). Responses
# the apps already compressed are left alone.
gzip_vary       on;
gzip_proxied    any;
gzip_comp_level 5;
gzip_min_length 1024;
gzip_types text/css text/plain text/xml application/javascript text/javascript application/xml application/rss+xml image/svg+xml application/manifest+json;
```

`/etc/nginx/conf.d/eventsli-logformat.conf`:

```nginx
log_format eventsli_noquery '$remote_addr - [$time_local] "$request_method $uri $server_protocol" '
                            '$status $body_bytes_sent "$http_user_agent" $request_time';
```

`/etc/nginx/snippets/ratelimit-site.conf`:

```nginx
# Locations without their own limit_req inherit this one.
limit_req  zone=site burst=300 nodelay;
limit_conn perip 100;
```

`/etc/nginx/snippets/block-dotfiles.conf`:

```nginx
# Hidden files (.env, .git, …) are never served. ACME challenges still work.
location ~ /\.(?!well-known/) {
    return 404;
}
```

**fail2ban** bans an IP for 10 minutes after 50 rate-limited (429) requests in
one minute — `/etc/fail2ban/jail.d/nginx.local` with the filter
`/etc/fail2ban/filter.d/nginx-429.conf`, reading both access logs. SSH has its
own jail (`jail.d/sshd.local`; on Ubuntu 24.04 the unit is `ssh.service`, so
the jail sets `journalmatch` itself — the stock `sshd.service` never matches).

**If the limits ever bite a real event** (a whole venue behind one IP getting
429s), raise `rate`/`burst` above, `nginx -t`, reload. Check first with
`grep -c '" 429 ' /var/log/nginx/eventsli.access.log`.

The symlink in `sites-enabled/` already exists, so:

```bash
nginx -t && systemctl reload nginx
```

`nginx -t` checks **every** site on the box. If it fails nothing reloads and the
other projects keep serving — which is why it runs before the reload, not after.

### Cloudflare (in front of nginx since 2026-11-30)

All three domains on the box (eventsli.com, fancyrsvp.com,
luzenarestaurant.com) are Cloudflare zones on the free plan. Visitors connect
to the nearest Cloudflare city; static files are served from there; pages and
`/api/` are passed through to this box. Manage it in the dashboard or with the
`cf` CLI (`cf dns records list -z eventsli.com`, `cf zones settings get … -z …`).

**Zone settings — each one matters:**

| Setting | Value | Why |
|---|---|---|
| SSL/TLS mode | **Full (strict)** | Cloudflare → origin is HTTPS against the real Let's Encrypt certificate |
| Always Use HTTPS | **Off** | nginx already redirects; off keeps `/.well-known/acme-challenge/` on plain HTTP so certbot renewal works through the proxy (dry-run verified) |
| Minimum TLS | 1.2 | |
| **Rocket Loader** | **Off** | It rewrites `<script>` tags — breaks the CSP nonce: page renders, nothing works |
| **Email Address Obfuscation** | **Off** | Injects a script without the nonce — CSP violation on every page with an address |
| **Bot Fight Mode** | **Off** | Challenges non-browser clients: the check-in app, Stripe webhooks |
| HTTP/3, Brotli | On | |
| Smart Tiered Cache | On | A far edge fetches a cold file from a nearer Cloudflare tier, not from Boston |
| Caching of HTML | Default (not cached) | Every page carries a per-request CSP nonce; it must never be cached. Verified: `cf-cache-status: DYNAMIC`, nonce differs per request |

**WAF custom rule** (Security → WAF → Custom rules): *"API clients: no browser
challenges"* — `starts_with(http.request.uri.path, "/api/")` → **Skip** →
Browser Integrity Check + Security Level. Without it a door tablet or Stripe on
a low-reputation IP can be served an HTML challenge instead of JSON. Same rule
on fancyrsvp.com.

**Real visitor IPs.** `/etc/nginx/conf.d/cloudflare-realip.conf` lists every
Cloudflare range as `set_real_ip_from` and sets
`real_ip_header CF-Connecting-IP;`. That keeps `$remote_addr` the visitor's
address, so rate limits, fail2ban, `X-Forwarded-For` to the API and the access
logs all see real clients. Only Cloudflare's ranges are trusted, so the header
cannot be forged from elsewhere. The list
(https://www.cloudflare.com/ips/) changes rarely; re-check it every few months.
fail2ban still reads real IPs from the logs, but its firewall bans cannot stop
traffic arriving via Cloudflare — the nginx rate limits still apply per visitor.

**Moving a domain onto Cloudflare — the order that avoids an outage:**
1. Create the zone; recreate every record (`cf dns records scan-trigger` +
   `scan-list` finds ones you missed — it found three Hostinger DKIM records and
   `autoconfig` here). Mail records grey.
2. Keep the **site** records grey (DNS only) at first.
3. Switch nameservers in hPanel. Wait for zone `active` **and**
   `cf ssl verification get` → `certificate_status: active`.
4. Only then turn the site records orange. Proxying before the edge
   certificate exists serves TLS errors for those minutes.

---

## 7. Verify

### Testing before DNS has moved

`--resolve` forces the connection to this box while still sending
`eventsli.com` as the hostname — so nginx picks the right server block and the
certificate matches. It tests the entire stack without waiting for a DNS change
to propagate, and it is how the first deployment was verified while the domain
still pointed at Hostinger's parking page:

```bash
R="--resolve eventsli.com:443:127.0.0.1"
curl -sI $R https://eventsli.com/ | head -3
curl -sI $R https://eventsli.com/ | grep -i content-security-policy
curl -s  $R https://eventsli.com/api/v1/public/event-categories | head -c 100
curl -s  $R https://eventsli.com/robots.txt | head -5
curl -s  $R https://eventsli.com/sitemap.xml | grep -c "<loc>"
curl -sI $R https://eventsli.com/og-default.png | head -1
```

Drop the `$R` once DNS points here — the same commands then test the real path.

### Each of these has caught a real failure in this project

```bash
# 1. Through nginx, not just loopback
curl -s https://eventsli.com/api/v1/public/event-categories | head -c 200

# 2. THE IMPORTANT ONE. If `nonce-` is missing, the site renders and NOTHING
#    on it works — no seat map, no checkout, no sign-in state.
curl -sI https://eventsli.com/ | grep -i content-security-policy

curl -sI https://eventsli.com/ | grep -i strict-transport
curl -s  https://eventsli.com/robots.txt | head -5
curl -s  https://eventsli.com/sitemap.xml | grep -c "<loc>"
curl -sI https://eventsli.com/og-default.png | head -1

# 3. The other two projects are untouched
curl -sI https://fancyrsvp.com | head -1
curl -sI https://nabda-capital-group.com | head -1
```

Then in a browser with devtools open:

- **`/`** — the console must have **no CSP violations**. One
  `GET /auth/me 401` for a signed-out visitor is expected and correct.
- **`/events`** → an event → choose seats → reach the checkout.
- **`/gate/login`** — sign a device in and scan one real ticket.
- **A real card purchase, refunded after.** Nothing else proves the webhook
  secret is right, and a wrong one means charged buyers with no tickets.

---

## Updating

Apply migrations first (§4), then, as root:

```bash
deploy-eventsli
```

`/usr/local/sbin/deploy-eventsli` does, in order: `git pull --ff-only` **as
root** (root holds the GitHub access) → `chown -R eventsli:` the tree → as the
`eventsli` user with the `/opt` Node 22: `npm install`, `npm run build
--workspace=frontend`, `pm2 reload ecosystem.config.js --update-env`, `pm2
save` → curls the API and the site over loopback.

**Never build or reload as root.** A root build leaves a root-owned `.next/`;
the site (running as `eventsli`) then cannot write its page cache —
`EACCES` in `frontend-error.log`, stale pages. And root's pm2 has no Eventsli
apps, so `pm2 reload ecosystem.config.js` as root *starts a second copy*. If it
happened: `chown -R eventsli:eventsli /var/www/eventsli`, `pm2 delete
eventsli-backend eventsli-frontend` (as root), `pm2 save`.

Both Eventsli processes are fork mode, where pm2's `reload` is effectively a
restart: expect a gap of a few seconds (Cloudflare shows its error page to
anyone who hits it). Rebuild after changing any `NEXT_PUBLIC_*`. When `args` or `env` change in
`ecosystem.config.js`, `reload` does not pick them up — do
`sudo -u eventsli -H bash -c 'cd /var/www/eventsli && pm2 delete eventsli-backend eventsli-frontend && pm2 start ecosystem.config.js && pm2 save'`
(a few seconds' gap).

### Releases with instant rollback (built 2026-12-05, NOT installed yet)

[`scripts/ops/deploy/deploy-eventsli.sh`](../scripts/ops/deploy/deploy-eventsli.sh) replaces the current `deploy-eventsli` once you approve the switch-over. What changes:

- **Each deploy builds in its own folder** (`/var/www/eventsli-releases/<date>-<commit>`) while the site keeps serving the old one. Only a finished, successful build goes live, by an atomic switch of `/var/www/eventsli-current`.
- **Automatic rollback:** after the switch, `/api/v1/health`, `/api/v1/ready` and the site must answer 200 within 90 s. If they don't, it switches back to the previous release by itself, marks the bad one `FAILED`, and exits non-zero.
- **`deploy-eventsli rollback`** goes back to the previous good release in about a second: nothing is rebuilt.
- **A failed build never touches the live site.**
- `npm ci` (exact versions from the lock) instead of `npm install`.
- `.env` files and logs live once in `/var/www/eventsli-shared`, linked into every release. The release's commit is written to `REVISION`, so Sentry names the release.
- It never runs migrations. Apply them first, as always (§4).

Tested in a Linux container with pm2 and a stand-in app shaped like this one: 21 of 21 checks passed. That covered the first switch-over, normal deploys, a deploy failing `/ready` being rolled back automatically, a build failure not touching the live site, a manual rollback (0.6 s), and pruning. One finding is built in: pm2 stores an app's real folder, so `pm2 reload` would keep running the OLD release. The script always stops and starts the apps instead, the same few-second gap fork mode already has.

**One-time switch-over (as root, at a quiet moment; it causes one restart):**
```bash
install -d -o eventsli -g eventsli -m 750 /var/www/eventsli-shared /var/www/eventsli-shared/logs
install -o eventsli -g eventsli -m 600 /var/www/eventsli/backend/.env  /var/www/eventsli-shared/backend.env
install -o eventsli -g eventsli -m 600 /var/www/eventsli/frontend/.env /var/www/eventsli-shared/frontend.env
cp /usr/local/sbin/deploy-eventsli /usr/local/sbin/deploy-eventsli.old     # keep the old one
install -m 755 /var/www/eventsli/scripts/ops/deploy/deploy-eventsli.sh /usr/local/sbin/deploy-eventsli
deploy-eventsli            # builds the first release and moves pm2 onto it
deploy-eventsli list
```
From then on:
- **Edit `.env` files in `/var/www/eventsli-shared/`**, not inside a release. Rebuild after changing any `NEXT_PUBLIC_*`.
- **Run `backend/scripts/*.js` from `/var/www/eventsli-current/backend`.**
- `/var/www/eventsli` stays the git checkout the script pulls into; nothing is built there any more.

Optional settings go in `/etc/eventsli/deploy.env`: `KEEP` (releases kept, default 4), `HEALTH_TIMEOUT`, `ALERT_URL` (a URL called on a failed deploy), `NODE_DIR`.

### Rolling back

```bash
cd /var/www/eventsli
git log --oneline -5
git checkout <previous-sha>            # as root
chown -R eventsli:eventsli /var/www/eventsli
sudo -u eventsli -H env PATH=/opt/node-v22.23.2/bin:/usr/local/bin:/usr/bin:/bin bash -c '
  cd /var/www/eventsli && npm install && npm run build --workspace=frontend &&
  pm2 reload ecosystem.config.js --update-env'
```

`deploy-eventsli` refuses to pull while on a detached checkout; `git checkout
main` before the next normal deploy.

A migration does not roll back with the code. If the release had one, decide
deliberately whether to reverse it.

---

## Before real traffic

**The test data is gone — done 2026-10-15, with the owner's approval.** This
section used to say "delete the 94 test events". By the time the live database
was inspected that morning it held 18 events (14 published, none named as a
test); those, and every record hanging off them, were removed in one
transaction. What the reset did, so nobody repeats or undoes it by accident:

- **Backed up first, and the backup proven** — `pg_dump` of `public`, restored
  into a fresh Postgres 17 with every error fatal, row counts matched for all
  43 tables, RLS on everywhere, all 79 foreign keys valid. The event-media files
  were copied out too. The backup is held off the server, by the owner.
- **Emptied:** events, tiers, seat maps, seats, reservations, orders, tickets,
  the ledger, webhook records, organizers, sessions, door devices, visits and
  every other per-user or per-event table — 1,169 rows. The `event-media`
  bucket was emptied through the Storage API.
- **Kept:** the two super admins, the schema and migration history, categories,
  platform settings, homepage content, sponsors and the terms versions. One
  `admin_audit` row records the reset itself.
- **Consequences you will notice:** every session was deleted, so everyone —
  the super admins included — signs in again. **Both door tablets were
  unregistered** (their device rows went with the events): sign each one in
  again at `/gate/login` once there is an event to scan for. Nothing in the
  sitemap or on the homepage is a test any more; the homepage shows its empty
  states until the first real event is approved.

Rolling the reset back means restoring that dump — a deliberate, owner-only
decision, not part of a code rollback.

Optional but cheap: this box has **no swap** and two cores. `next build` is the
memory-hungry step and currently succeeds with ~4.5 GB free — but a future build
competing with the other projects would be killed by the OOM reaper, which looks
like a build that stops with no error.

```bash
fallocate -l 2G /swapfile && chmod 600 /swapfile
mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
```

---

## Troubleshooting

| Symptom | Cause |
|---|---|
| Page renders, nothing interactive | CSP has no nonce. `curl -sI` and look for `nonce-`; check nginx adds no CSP of its own |
| `next build` fails on `NEXT_PUBLIC_SUPABASE_URL` | Working as designed — `frontend/.env` missing or unreadable |
| Every request refused with CORS | `FRONTEND_URL` is missing a hostname; it needs both apex and `www` |
| Covers blocked, page otherwise fine | Built with the wrong `NEXT_PUBLIC_SUPABASE_URL`. Fix and **rebuild** |
| Paid orders never fulfilled | `STRIPE_CONNECT_WEBHOOK_SECRET` missing, or from `stripe listen` instead of the live **Connect** endpoint (card sales are direct charges on organizer accounts) |
| A new event 404s for a minute | `REVALIDATE_URL` unset (the API logs `REVALIDATE_URL is not set in production` once), or `REVALIDATE_SECRET` differs between the two `.env` files |
| Rate limits trip immediately | `X-Forwarded-For` missing from the nginx block |
| Real visitors get `429 Too Many Requests` from nginx | The box-wide nginx limits (§6) are too tight for that traffic — e.g. a whole venue behind one IP. Raise `rate`/`burst`; an IP with 50 × 429 in a minute is also banned by fail2ban for 10 min (`fail2ban-client set nginx-429 unbanip <ip>`) |
| `EADDRINUSE` on start | Something else took 3100/5100 — `ss -tlnp \| grep -E ':(3100\|5100)'` |
| pm2 starts on the wrong Node | `/usr/local/bin/node22` is missing or points into `/root/.nvm` (unreadable to the `eventsli` user), so `ecosystem.config.js` fell back to pm2's interpreter. Point it at `/opt/node-v22.*/bin/node`, then as `eventsli`: `pm2 delete eventsli-backend eventsli-frontend && pm2 start ecosystem.config.js && pm2 save` |
| `pm2 list` (as root) shows no Eventsli | Expected — it runs under its own user: `sudo -u eventsli -H pm2 list` |
| `EACCES` / `permission denied` in the logs, pages not refreshing | Something was built or pulled as root without the chown. `chown -R eventsli:eventsli /var/www/eventsli`, reload as `eventsli`. Use `deploy-eventsli` |
| `EADDRINUSE` right after a deploy | Root's pm2 started a second copy (`pm2 reload/start ecosystem.config.js` as root). As root: `pm2 delete eventsli-backend eventsli-frontend && pm2 save` |
| Cloudflare error page (`52x`) | Cloudflare cannot reach nginx or nginx cannot reach the app: `sudo -u eventsli -H pm2 list`, `curl -sI 127.0.0.1:3100`, `nginx -t`. A `525/526` means the origin certificate is missing or expired (`certbot certificates`) |
| Certificate renewal fails | `certbot renew --dry-run --cert-name eventsli.com`. Behind Cloudflare it needs **Always Use HTTPS = Off** in the zone so the HTTP-01 challenge reaches nginx on port 80 |
| Door tablet or Stripe gets HTML instead of JSON | The Cloudflare WAF skip rule for `/api/` is missing or disabled, or Bot Fight Mode was turned on (§6 Cloudflare) |

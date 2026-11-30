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

Everything runs under one `pm2` daemon as **root**, and nginx fronts all of it.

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
- **No new system user.** `pm2` already runs as root for the other apps. A
  separate user would need a second pm2 daemon and its own startup unit.
  Consistency with the box wins; the honest cost is that a remote-code bug in a
  dependency lands as root rather than in one directory.

---

## Before you touch the server

### 1. Point the DNS back at this box

`eventsli.com` currently resolves to `2.57.91.91` — **Hostinger's parking page**
(`Server: hcdn`), not this VPS. Nothing works until that changes.

In **hPanel → Domains → eventsli.com → DNS**. These are records in a web form,
not shell commands:

```
Type   Name    Value
A      @       187.77.1.72
A      www     187.77.1.72
```

If the domain has Hostinger **CDN** or **website parking** on, turn it off —
port 80 must reach this box directly or certificate renewal fails.

Confirm before step 6:

```bash
dig +short eventsli.com        # must print 187.77.1.72
```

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
nano /var/www/eventsli/backend/.env
pm2 reload eventsli-backend --update-env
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

Install with `nvm` so the system node stays 20 for `fancy` and `roya`:

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
export NVM_DIR="$HOME/.nvm" && . "$NVM_DIR/nvm.sh"
nvm install 22
```

Then expose it at a **stable** path. `ecosystem.config.js` looks for exactly this
symlink and falls back to pm2's own interpreter when it is absent, so the
version-specific nvm path never has to be committed:

```bash
ln -sfn "$(nvm which 22)" /usr/local/bin/node22
/usr/local/bin/node22 -v          # expect v22.x
```

Confirm nothing moved for the other projects:

```bash
node -v                            # still v20.20.2
pm2 list                           # fancy and roya still online
```

---

## 2. The code

```bash
mkdir -p /var/www/eventsli
git clone https://github.com/gooamr88-pixel/eventsli.git /var/www/eventsli
cd /var/www/eventsli

# npm from the Node 22 install, so anything native builds against the right ABI
export NVM_DIR="$HOME/.nvm" && . "$NVM_DIR/nvm.sh" && nvm use 22
npm install
mkdir -p logs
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
cd /var/www/eventsli/backend
node scripts/apply-migration.js ../supabase/migrations/<file>.sql
node scripts/verify-schema.js      # reports what the live DB actually has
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

```bash
cd /var/www/eventsli
export NVM_DIR="$HOME/.nvm" && . "$NVM_DIR/nvm.sh" && nvm use 22

npm run build --workspace=frontend
pm2 start ecosystem.config.js
pm2 save
```

`pm2 startup` is already configured on this box for the other apps, so `pm2 save`
is enough to bring Eventsli back after a reboot.

Check before touching nginx:

```bash
pm2 list                                  # the 4 existing + 3 new, all online
curl -s 127.0.0.1:5100/api/v1/public/event-categories | head -c 200
curl -sI 127.0.0.1:3100 | head -1
pm2 logs eventsli-backend --lines 30 --nostream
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

```bash
cd /var/www/eventsli
export NVM_DIR="$HOME/.nvm" && . "$NVM_DIR/nvm.sh" && nvm use 22
git pull
npm install
npm run build --workspace=frontend
pm2 reload ecosystem.config.js --update-env
pm2 logs eventsli-backend --lines 30 --nostream
```

`reload`, not `restart` — workers are replaced one at a time, so requests in
flight are not dropped. Rebuild after changing any `NEXT_PUBLIC_*`. Apply
migrations **before** reloading.

### Rolling back

```bash
cd /var/www/eventsli
git log --oneline -5
git checkout <previous-sha>
npm install && npm run build --workspace=frontend
pm2 reload ecosystem.config.js --update-env
```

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
| pm2 starts on the wrong Node | `/usr/local/bin/node22` is missing, so `ecosystem.config.js` fell back to pm2's interpreter. Recreate the symlink, `pm2 delete eventsli-backend eventsli-frontend`, start again |
| Certificate renewal fails | DNS is not pointing here. `dig +short eventsli.com` must be `187.77.1.72` |

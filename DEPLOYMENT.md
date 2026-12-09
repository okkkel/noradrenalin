# Deployment Guide — Noradrenalin on Oracle Cloud Free Tier

Complete walkthrough for running Noradrenalin on a single Oracle Cloud VM
(2 vCPU / 12 GB RAM) with your own domain, HTTPS, Google login and optional
Cloudflare R2 storage.

Architecture on the server:

```
Internet
  │  80 / 443
  ▼
Caddy (docker-compose.prod.yml)      ← automatic Let's Encrypt TLS
  │
  ├── /api, /media, /health, /swagger-ui, /api-docs ──► Backend (Rust/Axum)
  │                                                       JWT auth, feed,
  │                                                       upload, chat, worker
  └── everything else ────────────────────────────────► Frontend nginx
                                                          React SPA

Storage: SQLite + media files in the docker volume `swipe_storage`
         (or Cloudflare R2, optional — see section 6)
```

Caddy routes the API paths directly to the backend container, so there is no
second proxy hop and WebSocket (`/api/chat/ws`) plus SSE work unchanged.

---

## 0. Checklist of what you need

- [ ] Oracle Cloud account with a running VM (Ubuntu) and its public IP
- [ ] A domain (this guide uses `noradrenalin.tech`)
- [ ] Google Cloud account (for Google login)
- [ ] Optional: Cloudflare account (DNS + R2 storage)
- [ ] This repository on your local machine

### What you must do (short)

**Local wipe + admin login**

1. Stop backend / `docker compose down`.
2. Delete `storage/app.db` (+ media) **or** `docker compose down -v`.
3. Set `ADMIN_EMAIL`, `ADMIN_PASSWORD` (≥16 chars), `ADMIN_LOGIN_ENABLED=true`.
4. Set `VITE_ENABLE_ADMIN_LOGIN=true` in `frontend/.env` (native) or rebuild
   Compose so the frontend picks up `ADMIN_LOGIN_ENABLED`.
5. Start again → login screen → “Use admin login”.

**Production server**

1. DNS `noradrenalin.tech` → VM; open ports 80/443 (VCN + iptables).
2. Server `.env`: `DOMAIN`, secrets, `COOKIE_SECURE=true`,
   `PUBLIC_APP_URL=https://noradrenalin.tech`,
   `LOCAL_MEDIA_BASE_URL=https://noradrenalin.tech/media` (critical).
3. Google OAuth app name **Noradrenalin**; JS origins for the production host.
4. `docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build`.
5. Smoke `/health`, Google login, media URLs not localhost.
6. Keep `ADMIN_LOGIN_ENABLED=false` long-term; promote via SQL if needed.
7. Without ONNX models leave `MODERATION_ALLOW_FALLBACK=true` (uploads are
   not content-filtered). Swagger stays publicly routed unless you strip the
   `swagger` Cargo feature.

> **Accounts under 18:** registrars (e.g. Namify) and Cloudflare require a
> payment method and a person of legal age as the account holder. Register the
> account with a parent/guardian as billing contact and add yourself as a team
> member with admin rights where possible.

---

## 1. Oracle Cloud server

### 1.1 Create the instance (if not done yet)

1. Log in at <https://cloud.oracle.com>.
2. **Menu → Compute → Instances → Create instance**.
3. Name: `noradrenalin`.
4. Image: **Canonical Ubuntu 24.04** (or 22.04).
5. Shape: **Ampere A1.Flex** (`VM.Standard.A1.Flex`) with **2 OCPU / 12 GB**
   if available, otherwise any shape with ≥ 2 GB RAM (Rust builds and
   ffmpeg need memory).
6. Upload your **SSH public key** (or create a key pair).
7. Networking: create/select a VCN, **assign a public IPv4 address**.
8. Create the instance and note the **public IP**.

> **Tip:** Reserve the public IP
> (Instance → Attached VNICs → IPv4 address → *Reserve public IP*).
> Otherwise the IP can change when the instance is stopped/started, which
> breaks DNS.

### 1.2 Open ports 80 and 443

Oracle blocks everything by default in **two** layers. Both must be opened.

**Layer 1 — VCN Security List (cloud firewall):**

1. Instance → *Primary VNIC* → *Subnet* → *Security Lists* → default list.
2. ==🟡**Add Ingress Rule** twice:==
   - ==🟡Source `0.0.0.0/0`, protocol **TCP**, destination port **80**==
   - ==🟡Source `0.0.0.0/0`, protocol **TCP**, destination port **443**==

**Layer 2 — iptables on the VM (Oracle Ubuntu images block ports locally):**

```bash
ssh ubuntu@<SERVER_IP>
sudo iptables -L INPUT --line-numbers       # inspect existing rules
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo netfilter-persistent save              # persist across reboots
```

If `netfilter-persistent` is missing:

```bash
sudo apt install -y iptables-persistent
sudo netfilter-persistent save
```

Verify from your local machine after Caddy is running:
`curl -I http://<SERVER_IP>` (should answer, not time out).

### 1.3 Install Docker

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y ca-certificates curl gnupg git

sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg \
  | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
sudo chmod a+r /etc/apt/keyrings/docker.gpg

echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] \
https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io \
  docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker $USER
newgrp docker        # or log out and in again
docker compose version
```

---

## 2. Domain, DNS and Cloudflare

This guide assumes:

- Domain: **`noradrenalin.tech`**, bought at **Namify** (free for one year via
  the GitHub Student Developer Pack)
- DNS and CDN: **Cloudflare Free plan**
- Server: the Oracle VM from section 1

### 2.1 Buy/activate the domain at Namify

1. Check out with the GitHub Student Pack offer. The registrar account must
   belong to an adult (parent/guardian billing details are fine); use your own
   e-mail address for the account.
2. **Turn off auto-renew immediately** after purchase:
   *My Account → Your domains → Manage → Auto-renew → off*.
   Also remove the stored card under *Account settings → Payment methods* if
   you do not want an automatic charge when the free year ends.
3. Note the renewal date in your calendar. Without renewal the domain expires
   and the site goes offline.

> The free year does **not** remove the contractual auto-renewal. Disabling it
> is a manual step in the registrar dashboard — do it right after checkout.

### 2.2 Add the domain to Cloudflare

1. Create/log in to <https://dash.cloudflare.com> (adult account holder) and
   add `noradrenalin.tech` with the **Free** plan.
2. Cloudflare shows two nameservers like
   `ada.ns.cloudflare.com` / `bob.ns.cloudflare.com`.
3. At Namify: *Your domains → Manage → DNS → Nameservers → Custom nameservers*
   and enter exactly those two, then save.
4. Wait until Cloudflare reports the zone as **Active** (usually minutes,
   sometimes a few hours).

### 2.3 DNS records

In Cloudflare: **DNS → Records** add:

| Type              | Name              | Content                         | Proxy                             |
| ----------------- | ----------------- | ------------------------------- | --------------------------------- |
| A                 | `@`               | `<SERVER_PUBLIC_IP>`            | **DNS only** (grey) first         |
| ==🟢***CNAME***== | ==🟢***`www`***== | ==🟢***`noradrenalin.tech`***== | ==🟢***DNS only (grey) first***== |

Leave the proxy (orange cloud) **off until HTTPS works**. Caddy must be able
to complete the Let's Encrypt challenge directly on port 80/443.

Later (after the certificate exists) you can switch both records to
**Proxied** and set **SSL/TLS → Overview → Full (strict)**. This gives you the
Cloudflare CDN and WAF in front of the server. Do **not** use *Flexible* —
that would create a redirect loop with Caddy.

The media subdomain `cdn.noradrenalin.tech` is created later by R2
(section 6.2), not manually.

### 2.4 Verify

```bash
dig +short noradrenalin.tech        # must print your Oracle public IP
dig +short www.noradrenalin.tech    # must resolve too
```

DNS propagation can take a few minutes up to a few hours.

> ==🟡**Reserve the public IP** in Oracle (Instance → Attached VNICs → IPv4==
> ==🟡address → *Reserve public IP*). If the IP changes, DNS and the TLS==
> ==🟡certificate break.==

---

## 3. Publish the repository and get it onto the server

### 3.1 Publish on GitHub (public or private)

The repository is safe to publish: `.env`, `content-bot/config.yaml`,
`content-bot/bot_state.db`, `storage/` and `.data/` are gitignored. Verify
once before pushing:

```bash
cd ~/dev/Swipe
git ls-files | grep -Ei '\.env$|config\.yaml$|\.db$|\.sqlite|secret|credential'
# Expected: only *.env.example files — never a real .env
```

Then:

1. On <https://github.com/new> create an **empty** repository (no README,
   no .gitignore, no license).
2. Push the existing history:

   ```bash
   git remote add origin https://github.com/<YOUR_USER>/<REPO>.git
   git push -u origin main
   ```

3. Set the visibility you want (public or private). If the repository was
   ever pushed with a real `.env`, rotate every secret in it.

### 3.2 Clone on the server

```bash
ssh ubuntu@<SERVER_IP>
git clone https://github.com/<YOUR_USER>/<REPO>.git ~/swipe
cd ~/swipe
```

For a **private** repo use a deploy key or a GitHub token:

```bash
git clone https://<TOKEN>@github.com/<YOUR_USER>/<REPO>.git ~/swipe
# then remove the token from the remote:
git remote set-url origin https://github.com/<YOUR_USER>/<REPO>.git
```

### 3.3 Transfer `.env` without committing it

Create the production file locally (it stays outside git), fill it in, then
copy it over an encrypted SSH connection:

```bash
cd ~/dev/Swipe
cp .env.example .env.production.local
nano .env.production.local          # fill in the production block
scp .env.production.local ubuntu@<SERVER_IP>:~/swipe/.env
ssh ubuntu@<SERVER_IP> 'chmod 600 ~/swipe/.env'
```

The SSH copy is encrypted; the file never touches GitHub. Alternatives:
`nano ~/swipe/.env` directly on the server, or a password manager.

Do the same for the optional content bot config:

```bash
scp content-bot/config.yaml ubuntu@<SERVER_IP>:~/swipe/content-bot/config.yaml
```

Check on the server that git does not see the secrets:

```bash
cd ~/swipe
git status --short        # must not list .env or config.yaml
```

When you later deploy a new version, `git pull` only updates tracked files;
your server `.env` stays untouched.

---

## 4. Configure `.env`

Create the production configuration from the template:

```bash
cd ~/swipe
cp .env.example .env
nano .env
```

Generate strong secrets:

```bash
openssl rand -hex 32   # JWT_SECRET
openssl rand -hex 32   # TICKET_SECRET
```

Recommended production `.env`:

```dotenv
# --- Core (docker-compose overrides HOST/PORT/BASE_DIR/DATABASE_URL) ---
HOST=0.0.0.0
PORT=8000
BASE_DIR=/app
DATABASE_URL=sqlite:///app/storage/app.db

# Domain used by Caddy for HTTPS (docker-compose.prod.yml)
DOMAIN=noradrenalin.tech

# --- Secrets ---
JWT_SECRET=<64 hex chars>
TICKET_SECRET=<64 hex chars>
JWT_ACCESS_EXPIRATION_MINUTES=15
JWT_REFRESH_EXPIRATION_DAYS=30
# MUST be true in production (you have HTTPS via Caddy).
# With false the refresh cookie is sent over plain HTTP as well.
COOKIE_SECURE=true

# --- Google login ---
GOOGLE_CLIENT_ID=<xxx>.apps.googleusercontent.com

# --- Bootstrap admin (created once on first start) ---
ADMIN_EMAIL=admin@noradrenalin.tech
ADMIN_PASSWORD=<at least 16 chars, unique>
# Enables POST /api/auth/admin/login and the login-screen toggle.
# Set to true if you want password login; otherwise use Google + SQL role promotion.
ADMIN_LOGIN_ENABLED=false

# --- Public URLs (CRITICAL for share links and media) ---
PUBLIC_APP_URL=https://noradrenalin.tech
LOCAL_MEDIA_BASE_URL=https://noradrenalin.tech/media

# --- Storage guards (R2 free tier / local disk) ---
# 0 = unlimited. For R2 keep 1 GB below the 10 GB free tier.
STORAGE_QUOTA_MB=9000
# Max upload initiations per user per minute (0 = unlimited).
UPLOAD_RATE_LIMIT_PER_MINUTE=10
# Stale multipart uploads are aborted automatically after this many minutes.
UPLOAD_SESSION_TTL_MINUTES=60
MAX_FILE_SIZE_MB=100

# --- Moderation ---
# The repo ships no ONNX model files. Without them every upload fails closed
# unless this is true. Enable it only if you accept unchecked uploads, or
# place model files under the paths below and set them.
MODERATION_ALLOW_FALLBACK=true
# MODERATION_NSFW_MODEL_PATH=/app/models/nsfw.onnx
# MODERATION_VIOLENCE_MODEL_PATH=/app/models/violence.onnx

# --- Feed ranking / maintenance (defaults are fine) ---
VIDEO_SCORE_RECOMPUTE_INTERVAL_SECS=300
TELEMETRY_RETENTION_DAYS=30

# --- Optional: Cloudflare R2 (see section 6) ---
# R2_ENDPOINT_URL=https://<ACCOUNT_ID>.r2.cloudflarestorage.com
# R2_ACCESS_KEY_ID=...
# R2_SECRET_ACCESS_KEY=...
# R2_BUCKET_NAME=swipe-videos
# R2_PUBLIC_URL_PREFIX=https://cdn.noradrenalin.tech
```

> **Why `LOCAL_MEDIA_BASE_URL` matters:** stored media URLs are built from
> it. If it stays `http://localhost:8000/media`, every video/avatar URL in the
> database points at localhost and is broken for your users. On startup the
> backend repairs ready-video URLs to the configured base, so set it before
> the first upload.

> **`.env` is gitignored** and must never be committed.

---

## 5. Google login

1. Open <https://console.cloud.google.com> → create/select a project.
2. **APIs & Services → OAuth consent screen**:
   - User type *External*, app name `Noradrenalin`, your e-mail, developer contact.
   - Add test users while the app is in *Testing*, or publish the app.
3. **APIs & Services → Credentials → Create credentials →
   OAuth client ID → Web application**.
4. **Authorized JavaScript origins** (no paths, no trailing slash):
   ```
   https://noradrenalin.tech
   https://www.noradrenalin.tech   (if you use the www host)
   http://localhost:5173          (only needed for local development)
   ```
5. Copy the **Client ID** (not the secret) into `GOOGLE_CLIENT_ID` in `.env`.
   The same value is baked into the frontend at image build time
   (`VITE_GOOGLE_CLIENT_ID` via docker-compose).

If Google shows *origin is not allowed*, add the exact URL you use in the
browser (scheme + host + port) to the authorized origins and rebuild the
frontend image.

---

## 6. Storage: local disk (default) or Cloudflare R2

### 6.1 Local storage (recommended for a single server, simplest)

Leave all `R2_*` variables empty. The backend then:

- stores HLS output, thumbnails, avatars, banners and comment images under
  `/app/storage` (Docker volume `swipe_storage`),
- serves them itself at `/media/...` (proxied by Caddy).

Make sure the volume has space: `df -h` on the server and
`docker system df`. HLS output is roughly the source size or smaller.

Set a quota so a full disk cannot crash SQLite:

```dotenv
STORAGE_QUOTA_MB=40000          # ~80 % of the free disk, 0 = unlimited
MAX_FILE_SIZE_MB=100
UPLOAD_RATE_LIMIT_PER_MINUTE=10
UPLOAD_SESSION_TTL_MINUTES=60
```

Local mode measures the real disk usage of the storage root before every
upload; the check is exact and free.

### 6.2 Cloudflare R2 (optional, offloads media)

#### Account and billing safety

1. Create the Cloudflare account with an adult as billing contact, or add
   billing details under **Manage Account → Billing**.
2. Set a spending alert: **Manage Account → Billing → Notifications →
   Add notification**, e.g. e-mail at **1 USD**. The free tier itself stays at
   0 USD as long as you stay under all three limits.
3. Enable R2: **R2 Object Storage → Enable R2 → Create bucket**, name
   `swipe-videos`.

#### API token and public playback domain

1. **R2 → Manage R2 API Tokens → Create API token**:
   - Permissions: *Object Read & Write*
   - Bucket scope: only `swipe-videos`
   - Copy **Access Key ID**, **Secret Access Key** and the **S3 endpoint**
     `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`.
2. Connect a **custom domain** for playback instead of the `r2.dev` URL:
   **R2 → swipe-videos → Settings → Custom Domains → Connect Domain** →
   `cdn.noradrenalin.tech`.
   Cloudflare creates the DNS record and the certificate automatically. Do
   not create that CNAME manually.
3. CORS for direct browser uploads (**Bucket → Settings → CORS policy**):

   ```json
   [
     {
       "AllowedOrigins": ["https://noradrenalin.tech"],
       "AllowedMethods": ["PUT", "GET", "HEAD"],
       "AllowedHeaders": ["*"],
       "ExposeHeaders": ["ETag"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

4. Abort incomplete multipart uploads automatically:
   **Bucket → Settings → Object lifecycle rules → Add rule** →
   *Abort incomplete multipart uploads* after **1 day**.
   This is the safety net for uploads that die between browser and R2; the
   backend additionally expires sessions after `UPLOAD_SESSION_TTL_MINUTES`
   and aborts them in R2 itself.
5. Fill the storage block in `.env`:

   ```dotenv
   R2_ENDPOINT_URL=https://<ACCOUNT_ID>.r2.cloudflarestorage.com
   R2_ACCESS_KEY_ID=...
   R2_SECRET_ACCESS_KEY=...
   R2_BUCKET_NAME=swipe-videos
   R2_PUBLIC_URL_PREFIX=https://cdn.noradrenalin.tech
   ```

> With R2 the browser uploads parts directly to the bucket. Without the CORS
> rule uploads fail with a CORS error in the browser console.

### 6.3 R2 free tier limits and the guardrails in this project

The R2 free tier stays at **0 USD** while all three values stay below the
monthly limits:

| Resource | Free tier (per month) | Effect in Noradrenalin |
|---|---|---|
| Storage | 10 GB (monthly average) | `STORAGE_QUOTA_MB=9000` stops new uploads at 9 GB (1 GB buffer) with **HTTP 507**. |
| Class A (writes) | 1 million requests | `UPLOAD_RATE_LIMIT_PER_MINUTE=10` per user; uploads only after JWT auth + quota check; stale multipart uploads are aborted. |
| Class B (reads) | 10 million requests | Media is served through the Cloudflare-cached custom domain, so most reads never reach R2. Storage accounting uses SQLite, not bucket listings. |
| Egress | unlimited, free | n/a |

What the backend already enforces (all configurable via `.env`):

- **No direct upload path around the backend.** Upload sessions are only
  created after JWT auth, size validation and the quota check; API keys never
  reach the browser.
- **Hard per-file cap:** `MAX_FILE_SIZE_MB` (default 100).
- **Quota:** `STORAGE_QUOTA_MB` (`0` disables it). Remote mode uses the size of
  tracked upload sessions instead of expensive bucket listings.
- **Per-user rate limit:** `UPLOAD_RATE_LIMIT_PER_MINUTE` returns **HTTP 429**
  when a user starts too many uploads. It is per account, so it works behind
  Caddy/Cloudflare.
- **Automatic cleanup:** sessions untouched for `UPLOAD_SESSION_TTL_MINUTES`
  are marked expired and their multipart uploads are aborted in R2.
- **No `ListObjects` for accounting or admin lists:** usage comes from SQLite;
  bucket listings happen only when deleting the artifacts of a failed video.

Add one Cloudflare WAF rate-limit rule for the CDN host (the Free plan includes
one rule) as protection against scrapers and broken client loops:
**Security → WAF → Rate limiting rules → Create rule**
- Expression: `http.host eq "cdn.noradrenalin.tech"`
- Rate: **100 requests per 10 seconds** per IP
- Action: *Block* (or *Managed Challenge*)

Keep an eye on **R2 → Overview** usage and the billing notification. If usage
nears a limit, lower `STORAGE_QUOTA_MB` (e.g. `5000`) or tighten
`UPLOAD_RATE_LIMIT_PER_MINUTE`. Both take effect after the next backend
restart.

> Want a *stricter* cap for a staging box? Set `STORAGE_QUOTA_MB=1000`.
> Want *no* cap for local development? Set `STORAGE_QUOTA_MB=0` and
> `UPLOAD_RATE_LIMIT_PER_MINUTE=0`.

---

## 7. Build and start

```bash
cd ~/swipe
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

The first build compiles the Rust backend and the React frontend; on
2 vCPUs expect **15–30 minutes**. Watch the progress:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml logs -f backend
```

On first startup the backend:

1. creates `/app/storage` directories,
2. connects to SQLite and applies all migrations,
3. initializes storage (local fallback or R2),
4. bootstraps the admin from `ADMIN_EMAIL`/`ADMIN_PASSWORD`,
5. imports the i18n catalog,
6. starts the processing worker + scoring batch task,
7. serves the API on port 8000.

Caddy obtains the TLS certificate automatically once DNS points at the
server (takes ~10–30 seconds after ports 80/443 are reachable).

### Verify

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml ps
curl -I https://noradrenalin.tech              # 200, valid certificate
curl -I https://noradrenalin.tech/health        # 200 OK
curl -i https://noradrenalin.tech/api/feed      # 401 without token (expected)
```

Open `https://noradrenalin.tech` in the browser and sign in with Google.

### Admin access

Admin password login is opt-in. There is **no guest / bypass login**.

**Fresh admin after wiping the database**

1. Stop the stack.
2. Wipe data:
   - Docker: `docker compose down -v` (removes volume `swipe_storage`), or
   - Native: delete `storage/app.db` (and media under `storage/` if desired).
3. Set in `.env` **before** the next start:
   - `ADMIN_EMAIL` / `ADMIN_PASSWORD` (≥16 chars)
   - `ADMIN_LOGIN_ENABLED=true`
4. Rebuild/restart so the frontend gets `VITE_ENABLE_ADMIN_LOGIN=true`
   (Compose maps it from `ADMIN_LOGIN_ENABLED`).
5. On first start the backend bootstraps the admin **only if** `admin_users`
   is empty. Changing `.env` later does not update an existing admin row.
6. Sign in via the login-screen toggle, or:

  ```bash
  curl -i -c /tmp/admin.cookies \
    -H 'Content-Type: application/json' \
    -d '{"email":"admin@noradrenalin.tech","password":"..."}' \
    https://noradrenalin.tech/api/auth/admin/login
  ```

7. For long-lived production set `ADMIN_LOGIN_ENABLED=false` and rebuild the
   frontend; keep using Google + SQL role promotion instead.

**Promote a Google user when admin login is disabled**

```bash
docker run --rm -v swipe_swipe_storage:/data alpine sh -c \
  "apk add -q sqlite && sqlite3 /data/app.db \
   \"UPDATE users SET role='admin' WHERE email='you@example.com';\""
```

(Volume name: `<folder>_swipe_storage`, here `swipe_swipe_storage`.)

---

## 8. Operations

### Logs

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml logs -f
docker compose -f docker-compose.yml -f docker-compose.prod.yml logs -f backend
```

### Update / deploy new version

```bash
cd ~/swipe
git pull
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

Migrations run automatically. The SQLite DB and media live in the
`swipe_storage` volume and survive rebuilds.

The backend container runs as the unprivileged user `swipe` (UID 10001).
Docker creates the named volume with the image directory's ownership, so a
fresh install needs no extra step. If you upgraded from an older root-running
image, fix the volume once:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml exec -u 0 backend \
  chown -R swipe:swipe /app/storage
docker compose -f docker-compose.yml -f docker-compose.prod.yml restart backend
```

Container logs are capped by Compose (20 MB × 3 files per service), so the
Oracle boot disk does not fill up silently.

### Backup (DB + media)

```bash
cd ~/swipe
mkdir -p backups
docker compose stop backend
docker run --rm \
  -v swipe_swipe_storage:/data \
  -v "$PWD/backups":/backup alpine \
  tar czf /backup/storage-$(date +%F-%H%M).tgz -C /data .
docker compose start backend
```

Keep copies off the server (`scp`, rsync). Restore:

```bash
docker compose stop backend
docker run --rm -v swipe_swipe_storage:/data -v "$PWD/backups":/backup alpine \
  sh -c "cd /data && tar xzf /backup/storage-YYYY-MM-DD-HHMM.tgz"
docker compose start backend
```

### Disk cleanup

```bash
docker system df
docker image prune -f
docker builder prune -f
```

### Scheduled content seeding (optional)

The `content-bot/` fills the platform with royalty-free videos. See
`content-bot/README.md`; on the server run it from the host with a venv,
e.g. daily via cron.

---

## 9. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Site unreachable, `curl` times out | Ports 80/443 blocked: check **both** the VCN Security List and the VM iptables rules (section 1.2). |
| Caddy logs certificate errors | DNS does not point at the server yet (`dig +short noradrenalin.tech`), or port 80 is blocked. |
| `502 Bad Gateway` | Backend container down or unhealthy: `docker compose logs backend`. |
| Google login: *origin not allowed* | Add `https://noradrenalin.tech` to the OAuth client's authorized JavaScript origins, then retry (frontend rebuild not needed for this). |
| Login works but every request is 401 | `COOKIE_SECURE=true` while accessing over plain HTTP, or cookies blocked by the browser. Use HTTPS. |
| Upload returns `413` | Frontend nginx `client_max_body_size` (already set to 16m in this repo) — make sure you rebuilt the frontend image. |
| Upload returns `507` | `STORAGE_QUOTA_MB` is exhausted. Raise the limit, delete old media, or (R2) check **R2 → Overview** usage. |
| Upload returns `429` | `UPLOAD_RATE_LIMIT_PER_MINUTE` reached for this user. Wait a minute or raise the value (0 = unlimited). |
| Cloudflare `522`/`524` | The proxy is on but the origin is unreachable: check ports 80/443 in both Oracle layers, `docker compose ps`, and set SSL mode **Full (strict)** (never *Flexible*). |
| R2 media `403` / broken images | Custom domain not connected, CORS missing, or `R2_PUBLIC_URL_PREFIX` points at the wrong host. |
| Upload rejected / processing failed | Moderation has no ONNX models and `MODERATION_ALLOW_FALLBACK=false` → set it to `true` or provide model files. |
| Video stays `processing` forever | Check worker logs; ffmpeg is bundled in the backend image. Large videos take time on 2 vCPUs. |
| Media URLs point at `localhost` | `LOCAL_MEDIA_BASE_URL` not set to `https://noradrenalin.tech/media`; restart the backend to repair stored URLs. |
| Chat does not connect | WebSocket upgrade headers in nginx (fixed in this repo) — rebuild the frontend image. |
| `no such table: ...` | Migrations not applied: check backend logs, or `sqlx migrate run --source backend/migrations` against the DB. |
| `SQLITE_BUSY` under load | Single-instance SQLite; the pool waits 10 s. Heavy concurrent uploads are the usual cause. |
| Admin login returns `404` | `ADMIN_LOGIN_ENABLED` is false (backend) or the frontend was built without `VITE_ENABLE_ADMIN_LOGIN`. |
| Out of disk | `df -h`, then prune old HLS/media or add a block volume in Oracle Cloud. |

---

## 10. Security notes

- `COOKIE_SECURE=true` in production (default in the backend image).
- Never commit `.env` or API keys.
- The backend port is bound to `127.0.0.1` only; public traffic goes through Caddy.
- Storage is protected by `STORAGE_QUOTA_MB`, `MAX_FILE_SIZE_MB` and
  `UPLOAD_RATE_LIMIT_PER_MINUTE`; keep the quota below the R2 free tier or
  local disk size.
- Rotate `JWT_SECRET`/`TICKET_SECRET` if leaked (invalidates all sessions).
- The admin password endpoint has no brute-force limiter beyond the global auth rate limit; keep `ADMIN_LOGIN_ENABLED=false` if you don't need it.
- Keep the server updated: `sudo apt update && sudo apt upgrade -y`.
- Turn off domain auto-renew or note the renewal date; an expired domain takes
  the whole site down.

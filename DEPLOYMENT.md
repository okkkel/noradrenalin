# Deployment Guide — Noradrenalin on Oracle Cloud Free Tier

> **Deutsch:** Eine kürzere Schritt-für-Schritt-Fassung gibt es in
> [`DEPLOYMENT.de.md`](DEPLOYMENT.de.md). Dieses Dokument bleibt die
> vollständige Referenz.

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

## 0. Before you start

### What you need

- [ ] Oracle Cloud account with a running Ubuntu VM and its public IP
- [ ] A domain (this guide uses `noradrenalin.tech`)
- [ ] Google Cloud account (for Google login)
- [ ] Optional: Cloudflare account (DNS + R2 storage)
- [ ] This repository on your local machine

### How to read this guide

Work through the sections **in order**. Each section ends with a check you can
run. You do not need to understand everything first — copy the commands and
compare the output.

- `- [ ]` = still open, `- [x]` = done (GitHub and Obsidian render these as
  clickable checkboxes).
- `<SERVER_IP>`, `<YOUR_USER>` and `<...>` are placeholders. Replace them.
- Commands with `sudo` and `ssh` run **on the server**, not on your laptop.
- If something fails, jump to [section 9](#9-troubleshooting).

### The whole deployment at a glance

1. [Open ports 80/443 in Oracle](#12-open-ports-80-and-443) — cloud firewall
   **and** the firewall inside the VM.
2. [Push the repository to GitHub](#31-publish-on-github-public-or-private).
3. [Clone it on the server](#32-clone-on-the-server).
4. [Create the server `.env`](#4-configure-the-server-env).
5. [Configure Google login](#5-google-login).
6. [Point DNS at the server](#23-dns-records) — grey cloud first.
7. [Build and start](#7-build-and-start).
8. [Verify](#verify), then switch Cloudflare to Proxied.

Local-disk storage is the default and needs **no R2 setup**. You can add R2
later (section 6.2) without changing anything else.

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

Oracle blocks incoming traffic in **two independent firewalls**. Both must be
opened, otherwise the site or the TLS certificate will not work.

#### Layer 1 — Oracle cloud firewall (VCN Security List)

1. Log in at <https://cloud.oracle.com> and select your region (top right).
2. Open the menu (☰) → **Networking → Virtual Cloud Networks**.
3. Click the VCN that your instance uses.
4. In the left sidebar under *Resources*, click **Security Lists**.
5. Click **Default Security List for …**.
6. Click **Add Ingress Rules** and fill in the first rule:
   - Stateless: **No**
   - Source Type: **CIDR**
   - Source CIDR: `0.0.0.0/0`
   - IP Protocol: **TCP**
   - Source Port Range: leave empty
   - Destination Port Range: `80`
   - Description: `HTTP (Caddy)`
7. Click **Add Ingress Rules** to save it.
8. Repeat steps 6–7 with Destination Port Range `443` and description
   `HTTPS (Caddy)`.
   Optional for HTTP/3: add a third rule with IP Protocol **UDP**, port `443`.

> Shortcut: Instance → *Primary VNIC* → *Subnet* → *Security Lists* opens the
> same list. If your subnet uses a **Network Security Group (NSG)** instead of
> the default security list, add the same two ingress rules to that NSG.

#### Layer 2 — firewall inside the Ubuntu VM

Connect to the server and check which firewall is active:

```bash
ssh ubuntu@<SERVER_IP>
sudo ufw status
```

**If `ufw` says `Status: active`**, use:

```bash
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw status
```

**Otherwise (normal Oracle Ubuntu image)** use iptables. Insert the rules at
the top so they run before Oracle's default `REJECT` rule:

```bash
sudo iptables -I INPUT 1 -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 1 -p tcp --dport 443 -j ACCEPT

# Persist the rules across reboots:
sudo apt-get update
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y iptables-persistent
sudo netfilter-persistent save
```

Verify that the rules exist:

```bash
sudo iptables -L INPUT -n --line-numbers | head -10
# Expected at the top: ACCEPT tcp dpt:80 and ACCEPT tcp dpt:443
```

#### Check

The ports become reachable once Caddy is running (section 7). After the stack
is up, this must work **from your laptop**:

```bash
curl -I http://noradrenalin.tech
# Expected: "HTTP/1.1 308 Permanent Redirect" to https://...
```

A timeout means at least one of the two layers is still closed. See
[section 9](#9-troubleshooting).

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

| Type  | Name  | Content              | Proxy                     |
| ----- | ----- | -------------------- | ------------------------- |
| A     | `@`   | `<SERVER_PUBLIC_IP>` | **DNS only** (grey) first |
| CNAME | `www` | `noradrenalin.tech`  | **DNS only** (grey) first |

The `www` record is optional. The shipped Caddyfile only serves the bare
domain, so add `www` only if you also extend the site address in `Caddyfile`
(e.g. `{$DOMAIN}, www.{$DOMAIN} {`).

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

> **Do this now:** reserve the public IP in Oracle
> (Instance → Attached VNICs → IPv4 address → *Reserve public IP*). Otherwise
> the IP can change when the instance is stopped/started, which breaks DNS and
> the TLS certificate.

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

### 3.3 Never commit secrets

The finished `.env` is created in the next section and is gitignored. On the
server you can always verify:

```bash
cd ~/swipe
git status --short        # must not list .env or content-bot/config.yaml
```

When you later deploy a new version, `git pull` only updates tracked files;
your server `.env` stays untouched.

---

## 4. Configure the server `.env`

The whole stack reads one file: `~/swipe/.env`. It is **not** part of the
repository. Pick one of the two safe ways below.

> Use `.env.production.example`, **not** `.env.example`. The latter contains
> localhost defaults for local development and would break production URLs.

### Option A — create it directly on the server (recommended)

Nothing secret ever leaves the server:

```bash
ssh ubuntu@<SERVER_IP>
cd ~/swipe
cp .env.production.example .env
chmod 600 .env
nano .env
```

`nano` help: arrow keys move, `Ctrl+O` then Enter saves, `Ctrl+X` exits.

### Option B — fill it locally, then copy it over SSH

```bash
cd ~/dev/Swipe
cp .env.production.example .env.production.local
nano .env.production.local
scp .env.production.local ubuntu@<SERVER_IP>:~/swipe/.env
ssh ubuntu@<SERVER_IP> 'chmod 600 ~/swipe/.env'
```

`scp` transfers the file encrypted. It never touches GitHub. Afterwards you
can delete the local copy: `rm .env.production.local`.

### Which value goes where?

Open `.env.production.example` and replace every `<...>` placeholder.

| Variable | Where it comes from |
| --- | --- |
| `DOMAIN` | Your domain, e.g. `noradrenalin.tech`. Caddy uses it for HTTPS. |
| `PUBLIC_APP_URL` | `https://` + your domain. Used in share links. |
| `LOCAL_MEDIA_BASE_URL` | `https://` + your domain + `/media`. Used in video/avatar URLs. |
| `JWT_SECRET` | Run `openssl rand -hex 32` on the server and paste the output. |
| `TICKET_SECRET` | Run `openssl rand -hex 32` again (use a different value). |
| `GOOGLE_CLIENT_ID` | Google Cloud Console → APIs & Services → Credentials → your OAuth **Web client**. Copy the Client ID (ends in `.apps.googleusercontent.com`), not the secret. See section 5. |
| `ADMIN_EMAIL` | Any e-mail address for the bootstrap admin. It does not need to exist. |
| `ADMIN_PASSWORD` | At least 16 characters, unique. |
| `ADMIN_LOGIN_ENABLED` | `true` enables the operator/admin login and the content bot. Use a long unique password; set `false` if you only use Google and promote admins via SQL. |
| `STORAGE_QUOTA_MB` | R2 free tier: `7000` (headroom for raw + HLS during processing and non-video objects). Local disk: about 80 % of free space (`df -h /`). |
| `R2_*` | Optional. Leave commented out to use local disk storage. See section 6.2. |

The simplest start: **leave all `R2_*` lines commented out.** Media is then
stored in the Docker volume and served from
`https://noradrenalin.tech/media`.

### Generate the two secrets

On the server:

```bash
openssl rand -hex 32
openssl rand -hex 32
```

Copy the first output to `JWT_SECRET` and the second to `TICKET_SECRET`.
Each output is 64 hex characters. Do not reuse the same value.

### Check before you continue

```bash
cd ~/swipe
grep -v '^#' .env | grep -v '^$'   # shows the active values
grep -v '^#' .env | grep '<'       # must print nothing
git status --short                 # must not list .env
```

If the second `grep` prints a line, a placeholder is still there. Fix it
before starting the stack.

### Optional: content bot

Only if you use `content-bot/`:

```bash
scp content-bot/config.yaml ubuntu@<SERVER_IP>:~/swipe/content-bot/config.yaml
```

`content-bot/config.yaml` is gitignored as well.

> **Why `LOCAL_MEDIA_BASE_URL` matters:** stored media URLs are built from it.
> If it stays `http://localhost:8000/media`, every video and avatar URL points
> at localhost and is broken for your users. Set it before the first upload.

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

> **Frontend needs no separate config.** For the Docker deployment, Compose
> passes `GOOGLE_CLIENT_ID` from the root `.env` into the frontend build. Do
> **not** create `frontend/.env` on the server. If you change the client ID
> later, rebuild the frontend image:
>
> ```bash
> docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build frontend
> ```
>
> The backend verifies the Google token at runtime, the frontend renders the
> Google button at build time — both use the same value, so one entry in
> `.env` is enough.
>
> The client **secret** is not used by this app. The login uses Google
> Identity Services (ID token), so only the Client ID and the authorized
> JavaScript origins are required — no redirect URI.
>
> While the OAuth consent screen is in *Testing*, only accounts listed under
> **Test users** can sign in. Add your Google address there, or publish the app.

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
STORAGE_QUOTA_MB=20000          # ~20 GB; adjust to your free disk (0 = unlimited)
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

   The same rule also covers **playback**: hls.js fetches the HLS playlist
   and segments from `cdn.noradrenalin.tech` via XHR, which is a cross-origin
   request. Without CORS the player stays black even though uploads work.

4. Abort incomplete multipart uploads automatically:
   **Bucket → Settings → Object lifecycle rules → Add rule** →
   *Abort incomplete multipart uploads* after **1 day**.
   This is the safety net for uploads that die between browser and R2; the
   backend additionally expires sessions after `UPLOAD_SESSION_TTL_MINUTES`
   and aborts them in R2 itself.

5. Fill the storage block in `.env` (and lower the quota to the R2 limit):

   ```dotenv
   R2_ENDPOINT_URL=https://<ACCOUNT_ID>.r2.cloudflarestorage.com
   R2_ACCESS_KEY_ID=...
   R2_SECRET_ACCESS_KEY=...
   R2_BUCKET_NAME=swipe-videos
   R2_PUBLIC_URL_PREFIX=https://cdn.noradrenalin.tech
   STORAGE_QUOTA_MB=7000
   ```

6. Recreate the backend so it reads the new values:

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --force-recreate backend
   docker compose -f docker-compose.yml -f docker-compose.prod.yml logs --tail=50 backend | grep -i r2
   # Expected: "Initialized Cloudflare R2 client via S3 SDK"
   ```

   A plain `restart` does **not** reload `.env`, so use `up -d --force-recreate`.

> Do this **before the first upload**. If you already uploaded with local
> storage, existing files stay in the Docker volume and remain playable via
> `/media`; only new uploads go to R2.

> With R2 the browser uploads parts directly to the bucket. Without the CORS
> rule uploads fail with a CORS error in the browser console.

### 6.3 R2 free tier limits and the guardrails in this project

The R2 free tier stays at **0 USD** while all three values stay below the
monthly limits:

| Resource | Free tier (per month) | Effect in Noradrenalin |
|---|---|---|
| Storage | 10 GB (monthly average) | `STORAGE_QUOTA_MB=7000` stops new uploads at 7 GB tracked storage with **HTTP 507**. The remaining ~3 GB cover the raw file and HLS output existing side by side while a video is transcoded, thumbnails/avatars, and incomplete multipart uploads. |
| Class A (writes) | 1 million requests | `UPLOAD_RATE_LIMIT_PER_MINUTE=10` **and** `UPLOAD_DAILY_LIMIT_PER_USER=100` per account; uploads only after JWT auth + quota check; stale multipart uploads are aborted. |
| Class B (reads) | 10 million requests | HLS artifacts are uploaded with `Cache-Control: immutable` and cached by Cloudflare (Cache Rule, see below), so most segment requests never reach R2. Storage accounting uses SQLite, not bucket listings. |
| Egress | unlimited, free | n/a |

What the backend already enforces (all configurable via `.env`):

- **No direct upload path around the backend.** Upload sessions are only
  created after JWT auth, size validation and the quota check; API keys never
  reach the browser.
- **Hard per-file cap:** `MAX_FILE_SIZE_MB` (default 100). The frontend rejects
  larger files before starting the upload.
- **Quota:** `STORAGE_QUOTA_MB` (`0` disables it). Remote mode sums tracked
  sessions instead of expensive bucket listings. When processing finishes, the
  raw-upload size in the session is replaced by the actual HLS artifact size,
  and purging a rejected/failed video releases its session — without that, every
  failure would silently shrink the usable storage.
- **Per-user rate limit:** `UPLOAD_RATE_LIMIT_PER_MINUTE` returns **HTTP 429**
  when a user starts too many uploads. It is per account, so it works behind
  Caddy/Cloudflare.
- **Per-user daily cap:** `UPLOAD_DAILY_LIMIT_PER_USER` (default `100`) bounds
  the monthly Class A writes even if a client keeps looping below the
  per-minute limit. `0` disables it.
- **Automatic cleanup:** sessions untouched for `UPLOAD_SESSION_TTL_MINUTES`
  are marked expired and their multipart uploads are aborted in R2.
- **No `ListObjects` for accounting or admin lists:** usage comes from SQLite;
  bucket listings happen only when deleting the artifacts of a failed video.

The upload UI maps these failures to plain-language messages (storage full,
rate limited, expired session, lost connection) instead of showing raw API
text. Quota and rate-limit errors never expose internal numbers in the UI.

**Cache HLS at Cloudflare (Class B protection).** R2 custom domains are proxied
by Cloudflare, but `.m4s`/`.m3u8` are not in Cloudflare's default cacheable
extension list. Add one Cache Rule:

**Caching → Cache Rules → Create rule**
- If: `http.host eq "cdn.noradrenalin.tech"`
- Then: **Eligible for cache**, Edge TTL **1 month**, Browser TTL **1 year**

The backend already sends `Cache-Control: public, max-age=31536000, immutable`
for every HLS artifact, so the rule can cache safely: paths contain the video
UUID and never change. Check with `curl -I` against a segment URL for
`cf-cache-status: HIT` after the second request.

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

### Install content-moderation models

The production config expects two pinned int8 ONNX models. Install them once
into the persistent storage volume before starting the new backend. Five evenly
sampled frames are checked, and model sessions are loaded once at startup and
reused for every upload. Both models are prepared with static image dimensions
and their stale intermediate shape metadata removed so tract can compile the
graphs reliably.

```bash
cd ~/swipe
docker compose -f docker-compose.yml -f docker-compose.prod.yml run --rm --no-deps \
  --entrypoint sh backend -c '
    mkdir -p /app/storage/models &&
    curl -fL "https://huggingface.co/onnx-community/nsfw_image_detection-ONNX/resolve/1ceb3c7fe1e9f3f2507e6df577437f23a9149fd5/onnx/model_int8.onnx" -o /app/storage/models/nsfw.onnx &&
    curl -fL "https://huggingface.co/onnx-community/vit-base-violence-detection-ONNX/resolve/c04818da5a78f241275f7b58184b24e2f15e3265/onnx/model_int8.onnx" -o /app/storage/models/violence.onnx
  '
docker run --rm \
  -v swipe_swipe_storage:/app/storage \
  -v "$PWD/scripts/prepare_moderation_onnx.py:/prepare_moderation_onnx.py:ro" \
  python:3.12-slim sh -c '
    pip install --no-cache-dir onnx==1.23.2 &&
    python /prepare_moderation_onnx.py /app/storage/models/nsfw.onnx &&
    python /prepare_moderation_onnx.py /app/storage/models/violence.onnx
  '
```

The script verifies the pinned source hash and the prepared model hash before
replacing each source file. The prepared model SHA-256 hashes are
`a5f0ec2986951e7333868b23aa80bb3175e0c55c26bf2e2088356d4d0eeb0462` (NSFW)
and `36de6b062bc1e57c6a132724bc25d32d3ce90c75a8bfda37847e7b3da36fca11`
(violence).

Set `MODERATION_ALLOW_FALLBACK=false` and the model paths in `.env` as shown
in `.env.production.example`. The backend refuses to start if a required model
is missing or cannot load; unchecked uploads are not silently accepted. These
classifiers are practical filters, not guarantees: sampled frames can miss
brief events and automated decisions may need human review.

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
curl -I https://noradrenalin.tech              # HTTP/2 200, valid certificate
curl -I https://noradrenalin.tech/health       # HTTP/2 200
curl -i https://noradrenalin.tech/api/feed     # 401 without token (expected)
```

`docker compose ps` should show `backend` and `frontend` as **healthy** and
`caddy` as **running**. If Caddy keeps restarting or reports certificate
errors, DNS or port 80 is not reachable yet:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml logs --tail=50 caddy
```

Open `https://noradrenalin.tech` in the browser and sign in with Google.

### Health check (when the site is unreachable)

Run these **on the server**. They prove whether the app itself is healthy:

```bash
curl -fsS http://127.0.0.1:8000/health                  # backend: OK
curl -fsSI http://127.0.0.1:5173 | head -1               # frontend: 200
curl -sSI -H 'Host: noradrenalin.tech' http://127.0.0.1 | head -1
# caddy: 308 redirect to https (TLS only works after the certificate exists)
sudo ss -tlnp | grep -E ':(80|443) '                     # docker-proxy must listen
```

If all local checks pass but this times out **from your laptop**:

```bash
curl -I http://noradrenalin.tech
```

then the app is fine and the **Oracle VCN firewall** is still blocking.
Re-check [section 1.2](#12-open-ports-80-and-443): the Security List **and**
the NSG (if your subnet uses one) need ingress rules for TCP 80 and 443.
Caddy logs confirm this with `Timeout during connect (likely firewall problem)`.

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

7. If you later no longer need the password login, set
   `ADMIN_LOGIN_ENABLED=false`, rebuild the frontend and promote admins with
   Google + SQL role promotion instead.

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
| Backend does not start | Check that both model files exist under `/app/storage/models` and `.env` points to them with `MODERATION_ALLOW_FALLBACK=false`; inspect `docker compose logs backend`. |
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

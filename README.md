# Noradrenalin

Noradrenalin is a short-video application with a React frontend and a Rust/Axum backend. Users authenticate with Google, receive a JWT access token, load the protected feed, and upload videos directly to local MinIO, Cloudflare R2, or the local filesystem fallback. Uploaded videos are processed asynchronously into HLS. On top of that foundation the wave-1 feature set adds a score-ranked feed, likes/dislikes/shares/views with a dedicated stats endpoint, comments with mentions and image moderation, follows/friends, video search and trends, chat with delivery receipts, and live upload processing status over SSE. Wave 2 completes the playback path (local media URLs served by the backend itself, automatic repair of legacy media URLs at startup), unifies the shell tabs and the action rail (including Save/bookmarks and a share flow that only counts real shares), makes profiles editable with Videos/Liked/Saved tabs, gives Settings real backend persistence, and upgrades Messages/Friends with unread badges, user search, deep links, and DM-policy enforcement.

## Documentation map

- `README.md` — this file: setup, configuration, API surface, architecture notes.
- `DEPLOYMENT.md` — full production deployment guide (Oracle Cloud, domain/DNS, HTTPS via Caddy, Google login, R2, backups, troubleshooting).
- `DEPLOYMENT.de.md` — German quickstart for the same deployment.
- `.env.production.example` — copy to `.env` on the server and fill in the placeholders.
- `CONTRACTS.md` — historical wave-0 contract document (partially stale; see README for current routes).
- `PROJECT_WORKFLOW.md` — historical project workflow/status notes (partially stale).
- `ARCHITECTURE_AUDIT.md` — architecture review and best-practice roadmap (backend + frontend).
- `ERASER_DIAGRAM_PROMPT.md` — prompt for generating architecture diagrams.
- `backend/migrations/` — SQLite schema (source of truth for the DB model).
- `backend/src/core/openapi.rs` — OpenAPI document served at `/api-docs/openapi.json` (JWT-protected).

## Git workflow

The repository keeps source code, migrations, lockfiles, SQLx offline metadata, Dockerfiles, and CI configuration under version control. Local secrets, SQLite data, uploads, build output, dependency directories, logs, and IDE files are ignored.

Create your local configuration from the safe template:

```bash
cp .env.example .env
cp frontend/.env.example frontend/.env
```

Before the first commit, review what will be tracked:

```bash
git status
git diff -- . ':!backend/.sqlx'
git check-ignore -v .env storage/app.db backend/target frontend/node_modules
```

Use a feature branch and open a pull request against `main` (or `master`). Every pull request runs backend formatting, compilation, tests, frontend lint/tests/build, and Docker Compose validation through GitHub Actions. Dependabot checks Cargo, npm, and Docker dependencies weekly or monthly.

Never commit `.env`, access tokens, passwords, refresh cookies, SQLite databases, uploaded media, or generated build directories. If a secret is accidentally staged, remove it from the index and rotate it; deleting the file alone is not enough.

## Start the project locally (without Docker)

Use this mode when Rust, Node.js, FFmpeg, and the local filesystem fallback are
already available on the host. If the root `.env` points to MinIO, start the
Docker development stack instead; otherwise remove the S3 settings or use a
separate local configuration so the backend uses its filesystem fallback.

### 1. Install prerequisites

You need:

- Rust and Cargo
- Node.js and npm
- SQLite 3
- `ffmpeg` and `ffprobe` in `PATH`

Check the tools:

```bash
rustc --version
cargo --version
node --version
npm --version
sqlite3 --version
ffmpeg -version
ffprobe -version
```

### 2. Configure the backend

The repository ships only `.env.example`. Create your local configuration first:
```bash
cp .env.example .env
```
Then review `.env` before starting the server, especially:

```dotenv
DATABASE_URL=sqlite:////home/ole_lohmann/dev/Swipe/storage/app.db
GOOGLE_CLIENT_ID=your-google-web-client-id.apps.googleusercontent.com
JWT_SECRET=replace-this-in-development
COOKIE_SECURE=false
```

`DATABASE_URL` must point to the SQLite database you want to use. The backend creates the database file and runs all SQLx migrations automatically during startup.

For a real Google login, `GOOGLE_CLIENT_ID` must be the same Google OAuth Web Client ID that is used by the frontend. In Google Cloud Console, add this development origin to the OAuth client:

```text
http://localhost:5173
```

The bootstrap admin is optional. If both values are present and no admin exists yet, the backend creates one once:

```dotenv
ADMIN_EMAIL=admin@swipe.local
ADMIN_PASSWORD=use-a-unique-local-password-at-least-16-characters
```

The admin password is hashed with Argon2id and is never stored as plaintext. The bootstrap only runs when
`admin_users` is empty; changing `.env` later does not overwrite an existing admin. To recreate the
admin after a cleanup, wipe the DB (`rm storage/app.db` or `docker compose down -v`), set
`ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_LOGIN_ENABLED=true` plus `VITE_ENABLE_ADMIN_LOGIN=true`,
then start again. Use a unique password of at least 16 characters, and never use the example values
outside local development.

The password-based admin login (`POST /api/auth/admin/login`) is opt-in and disabled by default.
To enable it locally:

```dotenv
ADMIN_LOGIN_ENABLED=true
```

When disabled, the endpoint responds with `404` and the frontend hides the admin login toggle
(`VITE_ENABLE_ADMIN_LOGIN`, see step 3). There is no guest / bypass login.

Wave-1 features read further optional variables; `.env.example` lists them all with defaults:
`PUBLIC_APP_URL` (public share links), `LOCAL_MEDIA_BASE_URL` (base URL for
local-fallback media, default `http://localhost:{PORT}/media`),
`SSE_KEEPALIVE_SECS`, and `TICKET_SECRET` (signing key for the short-lived SSE/WebSocket tickets,
falls back to `JWT_SECRET` when unset). Landscape videos are supported (the old
`ALLOW_LANDSCAPE` portrait-only switch was removed).

### Environment variables (consolidated)

Backend (root `.env`):

| Variable | Required | Default | Notes |
|---|---|---|---|
| `BASE_DIR` | yes | — | Determines `storage/`, `uploads/`, i18n catalog location. Must be absolute. |
| `DATABASE_URL` | yes | — | SQLite URL, e.g. `sqlite:////abs/path/storage/app.db`. |
| `GOOGLE_CLIENT_ID` | yes | — | Same Web Client ID as the frontend. |
| `JWT_SECRET` | yes | — | Long random string; signs access + refresh tokens. |
| `HOST` / `PORT` | no | `0.0.0.0` / `8000` | Bind address. |
| `MAX_FILE_SIZE_MB` | no | `100` | Per-file upload cap. |
| `STORAGE_QUOTA_MB` | no | `0` | Hard storage cap in MiB (`0` = unlimited); uploads return 507 when full. |
| `UPLOAD_RATE_LIMIT_PER_MINUTE` | no | `10` | Per-user upload initiations per minute (`0` = unlimited). |
| `UPLOAD_SESSION_TTL_MINUTES` | no | `60` | Stale multipart sessions are expired and aborted in R2. |
| `VIDEO_SCORE_RECOMPUTE_INTERVAL_SECS` | no | `300` | Feed-score batch interval. |
| `TELEMETRY_RETENTION_DAYS` | no | `30` | Telemetry older than this is pruned. |
| `COOKIE_SECURE` | no | `false` | Set `true` behind HTTPS. |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | no | — | Bootstrap admin (created once). |
| `ADMIN_LOGIN_ENABLED` | no | `false` | Enables `POST /api/auth/admin/login`. |
| `R2_ACCOUNT_ID` | no | — | Present in examples but not consumed; endpoint/access/secret are what matter. |
| `R2_ENDPOINT_URL` | no | — | Set for R2/MinIO/Moto; unset = local fallback. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` | no | — | S3 credentials (server-side only). |
| `R2_BUCKET_NAME` | no | `swipe-videos` | |
| `R2_PUBLIC_URL_PREFIX` | no | `http://localhost:8000/media` | Public base for remote media. |
| `LOCAL_MEDIA_BASE_URL` | no | `http://localhost:{PORT}/media` | Local-fallback media base. |
| `LOCAL_S3_DATA_DIR` / `LOCAL_APP_DATA_DIR` | no | — | Docker dev bind mounts (keep on `/home`). |
| `MODERATION_NSFW_MODEL_PATH` / `MODERATION_VIOLENCE_MODEL_PATH` | no | — | ONNX model files. |
| `MODERATION_NSFW_THRESHOLD` / `MODERATION_VIOLENCE_THRESHOLD` | no | `0.6` | |
| `MODERATION_ALLOW_FALLBACK` | no | `false` | Dev-only escape hatch. |
| `FEED_W_LIKE` / `FEED_W_WATCH` / `FEED_W_SHARE` / `FOLLOW_BOOST` | no | `1.0`/`1.5`/`2.0`/`0.75` | Deprecated: kept for config compatibility; ranking is computed in SQL. |
| `PUBLIC_APP_URL` | no | — | Base for share deep links. |
| `SSE_KEEPALIVE_SECS` | no | `15` | SSE keep-alive interval. |
| `TICKET_SECRET` | no | `JWT_SECRET` | Signing key for SSE/WS tickets. |
| `I18N_CATALOG_PATH` | no | `{BASE_DIR}/frontend/src/i18n/catalog.json` | Build-time seed catalog. |
| `CORS_ALLOWED_ORIGINS` | no | — | Comma-separated exact non-local origins. |
| `RUST_LOG` | no | `backend=debug,tower_http=debug` | Tracing filter. |

Frontend (`frontend/.env`):

| Variable | Required | Notes |
|---|---|---|
| `VITE_GOOGLE_CLIENT_ID` | yes | Same Web Client ID as backend. |
| `VITE_BACKEND_URL` | no | Vite dev-proxy target (default `http://localhost:8000`). |
| `VITE_API_URL` | no | Direct API base; bypasses the Vite proxy. |
| `VITE_USE_MOCK_FEED` | no | Dev mock feed toggle. |
| `VITE_ENABLE_ADMIN_LOGIN` | no | Shows admin login toggle (backend must also allow it). |

### 3. Configure the frontend

From the project root:

```bash
cp frontend/.env.example frontend/.env
```

Edit `frontend/.env` and set the same Google Web Client ID as in the backend:

```dotenv
VITE_GOOGLE_CLIENT_ID=your-google-web-client-id.apps.googleusercontent.com
```

To show the admin password login toggle during local development, also set (the backend additionally
requires `ADMIN_LOGIN_ENABLED=true`):

```dotenv
VITE_ENABLE_ADMIN_LOGIN=true
```

The frontend uses Vite's development proxy. Requests to `/api` and `/health` are forwarded to `VITE_BACKEND_URL` (default `http://localhost:8000`). If your backend listens on another port, set this variable in `frontend/.env` before starting `npm run dev`.

### 4. Install frontend dependencies

```bash
cd frontend
npm install
cd ..
```

### 5. Start the backend

Open a terminal in the project root:

```bash
cargo run --manifest-path backend/Cargo.toml
```

The backend listens on:

```text
http://localhost:8000
```

At startup it:

1. loads `.env`,
2. creates the required storage directories,
3. connects to SQLite,
4. applies pending migrations,
5. initializes R2 or local storage,
6. bootstraps the optional admin user,
7. starts the background video-processing worker,
8. starts the Axum HTTP server.

Keep this terminal running.

### 6. Start the frontend

Open a second terminal:

```bash
cd frontend
npm run dev
```

Open the URL printed by Vite, normally:

```text
http://localhost:5173
```

The first screen is the Google sign-in screen. After successful authentication, the frontend stores the short-lived access token and shows the feed. If the access token expires, the client uses the HttpOnly refresh cookie and retries the failed request once.

## Recommended development start (native host + local S3)

This is the complete Docker-free development setup. The backend, frontend,
SQLite database, FFmpeg worker, and S3-compatible service run locally on the
host. The S3 service is Moto, a lightweight local S3 test server; all local
configuration and its runtime files live below
`/home/ole_lohmann/dev/Swipe/.data`, never below `/root`.

First create the directories and local configuration:

```bash
mkdir -p /home/ole_lohmann/dev/Swipe/.data/minio \
  /home/ole_lohmann/dev/Swipe/.data/app
cp .env.example .env
cp frontend/.env.example frontend/.env
```

Set `GOOGLE_CLIENT_ID`, `JWT_SECRET`, and the local admin credentials in the
root `.env`. The frontend `.env` must contain the same Google client ID.
Install and start the local S3 service in terminal 1:

```bash
python3 -m venv .data/moto/venv
.data/moto/venv/bin/pip install 'moto[server]'
.data/moto/venv/bin/python -m moto.server -H 127.0.0.1 -p 9200
```

In terminal 2, initialize the bucket once per service start:

```bash
python scripts/init-local-s3.py
```

The initialization script automatically uses the Moto virtual environment,
even when it is called with the system `python`.

Then start the backend and frontend in terminals 3 and 4:

```bash
cargo run --manifest-path backend/Cargo.toml
cd frontend && npm run dev
```

Open `http://localhost:5173`. The backend is at `http://localhost:8000`,
the local S3 API is at `http://localhost:9200`, and the bucket is
`swipe-videos`. The root `.env` keeps the Moto host URLs commented as an
optional S3-mode block (`R2_ENDPOINT_URL=http://localhost:9200`,
`R2_PUBLIC_URL_PREFIX=http://localhost:9200/swipe-videos`). By default the
backend runs the filesystem fallback; HLS files and thumbnails are then served
by the backend itself under `http://localhost:8000/media/...` (see
"Local media in fallback mode"), so Moto is not required for playback.

Moto is intentionally a development test service and keeps objects in
memory; restart it and rerun the bucket initialization if it is stopped.
For persistent S3 data, use a real Cloudflare R2 bucket or install a
persistent S3 server separately under `/home`.

Useful commands:

```bash
# Check the local S3 endpoint
curl -fsS http://127.0.0.1:9200/

# Check the backend process
curl -i http://localhost:8000/health
```

The existing `docker-compose.dev.yml` remains available for users who prefer
Docker, but it is not required for local testing. Do not redirect the local
data paths to `/root`.

## Uploading a video in the frontend

Video upload is implemented in the authenticated frontend. After signing in:

1. Select **Upload** in the left sidebar.
2. Choose or drag in an MP4/WebM video file.
3. Enter a caption and choose visibility and category.
4. Select **Upload video** and wait for the progress bar to reach 100%.
5. The upload page subscribes to the job event stream (SSE) and shows live
   status transitions until the video is `ready` or failed.

The browser does not send the complete file through one backend request. The
frontend first creates an authenticated upload session, then uploads 8 MiB
parts either directly to MinIO/R2 using presigned URLs or to the authenticated
local-part endpoint. It completes the session through the backend. The backend
creates an `upload_jobs` row plus an append-only `upload_job_events` log:
`GET /api/uploads/{id}/status` returns the current state and `GET
/api/uploads/{id}/events` streams catch-up plus live transitions (authenticated
by a short-lived `event-ticket`). The worker then downloads the raw object,
runs moderation, creates HLS output and a thumbnail with FFmpeg, uploads the
finalized files, deletes the raw object, and marks the video `ready`. Only
ready public videos appear in the feed.

During local development, moderation is allowed to fall back only when
`MODERATION_ALLOW_FALLBACK=true` is set. Without that setting and without the
ONNX model files, processing fails closed instead of publishing an unchecked
video. Uploads that fail or are rejected are shown through the backend
processing status and are not published.

### Development admin login

The active frontend provides Google sign-in and a development admin-login
toggle. Configure the bootstrap admin in the root `.env`, start the backend,
and either use that toggle or call the public auth endpoint directly:

```bash
curl -i -c /tmp/swipe-admin.cookies \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@swipe.local","password":"your-local-admin-password"}' \
  http://localhost:8000/api/auth/admin/login
```

Copy the `access_token` from the JSON response and use it on protected requests:

```bash
curl -i \
  -H 'Authorization: Bearer YOUR_ACCESS_TOKEN' \
  http://localhost:8000/api/feed
```

The admin endpoint does not bypass JWT authentication. It only exchanges the configured admin
credentials for the same short-lived access JWT and HttpOnly refresh cookie used by the application.
Do not expose the development server publicly, commit `.env`, or reuse development credentials in
production. The admin login currently has no brute-force rate limiter, so put it behind a trusted
network or reverse proxy before exposing it outside localhost.

### 7. Verify the server

`GET /health` is public and returns `200 OK`. Protected routes answer `401` without a JWT:

```bash
curl -i http://localhost:8000/health            # 200 OK
curl -i http://localhost:8000/api/feed          # 401 without a token
curl -i http://localhost:8000/api/videos/<id>   # 200 for a ready public video (share deep link, no JWT)
```

The refresh endpoint is public, but without a valid refresh cookie it also returns `401`:

```bash
curl -i -X POST http://localhost:8000/api/auth/refresh
```

API documentation is available at:

```text
http://localhost:8000/swagger-ui
```

Note: `SwaggerUi` is mounted behind the JWT-protected router, so the browser UI
cannot authenticate on its own. Fetch the spec with a bearer token instead:

```bash
curl -s -H 'Authorization: Bearer YOUR_ACCESS_TOKEN' \
  http://localhost:8000/api-docs/openapi.json | jq .
```

## Start with Docker

Docker is the easiest way to start the complete application without installing Rust, Node.js, SQLite, or FFmpeg on the host. Install Docker Desktop or Docker Engine with the Compose plugin first:

```bash
docker --version
docker compose version
```

### Docker configuration

Docker Compose reads the root `.env` file. Set at least:

```dotenv
GOOGLE_CLIENT_ID=your-google-web-client-id.apps.googleusercontent.com
JWT_SECRET=replace-this-with-a-long-random-secret
ADMIN_EMAIL=admin@swipe.local
ADMIN_PASSWORD=use-a-unique-local-password-at-least-16-characters
```

The frontend receives `GOOGLE_CLIENT_ID` at image-build time as `VITE_GOOGLE_CLIENT_ID`. Therefore rebuild the frontend after changing the Google client ID.

### Docker production-style start

From the project root:

```bash
docker compose up --build
```

Open:

```text
http://localhost:5173
```

The containers are:

```text
frontend  -> http://localhost:5173
backend   -> http://localhost:8000
```

The frontend Nginx container proxies these paths to the backend:

```text
/api/*
/media/videos/*
/swagger-ui/*
/api-docs/*
```

SQLite, raw files, HLS files, thumbnails, and local multipart parts are stored in the named Docker volume `swipe_storage`. Only finalized files under `storage/videos/` are served publicly through `/media/videos/*`; raw uploads and temporary multipart/processing files are not public. The data survives container restarts and `docker compose down`. To remove the data intentionally:

```bash
docker compose down -v
```

Do not use `down -v` if you want to keep the local database and uploaded files.

Useful commands:

```bash
# Start in the background
docker compose up -d --build

# Follow backend and frontend logs
docker compose logs -f backend frontend

# Stop containers but keep the storage volume
docker compose down

# Rebuild after changing frontend environment variables
docker compose build --no-cache frontend
docker compose up
```

### Docker development mode

Development mode mounts the source directories into the containers:

- Vite runs with HMR on port `5173`.
- Cargo runs the backend from the mounted source tree.
- Cargo and npm dependencies use named cache volumes.
- The development database and local application files use the
  `/home/ole_lohmann/dev/Swipe/.data/app` bind mount. MinIO objects use
  `/home/ole_lohmann/dev/Swipe/.data/minio`.
- The frontend proxy targets the Compose service name `backend`.

Start it with:

```bash
docker compose -f docker-compose.dev.yml up --build
```

Then open:

```text
http://localhost:5173
```

Follow logs:

```bash
docker compose -f docker-compose.dev.yml logs -f
```

Stop development mode while keeping its database and media:

```bash
docker compose -f docker-compose.dev.yml down
```

Reset development data and dependency caches:

```bash
docker compose -f docker-compose.dev.yml down -v
```

The Docker development backend uses `DATABASE_URL=sqlite:///app/storage/app.db`, so it is intentionally separate from the host database at `storage/app.db`. Migrations run automatically inside the container.

### Local S3 storage (MinIO)

The development Compose file includes an S3-compatible MinIO service. Its
object data is bind-mounted to `/home/ole_lohmann/dev/Swipe/.data/minio`, and
application data is bind-mounted to `/home/ole_lohmann/dev/Swipe/.data/app`;
neither uses a Docker volume on the root partition. Start it with:

```bash
mkdir -p /home/ole_lohmann/dev/Swipe/.data/minio /home/ole_lohmann/dev/Swipe/.data/app
docker compose -f docker-compose.dev.yml up -d minio minio-init backend frontend
```

The Docker MinIO service is available at `http://localhost:9200` when the
Compose setup is used. In the native setup above, Moto provides the S3 API at
`http://localhost:9200` and has no MinIO console. The development bucket is
`swipe-videos`; the backend uses presigned S3 multipart URLs instead of the
filesystem fallback.
Keep `LOCAL_S3_DATA_DIR` and `LOCAL_APP_DATA_DIR` on `/home` and never replace
them with a `/root` path.

### Docker with Cloudflare R2

The default Docker setup uses local storage fallback mode if R2 credentials are incomplete. To use Cloudflare R2, add the server-side values to the root `.env`:

```dotenv
R2_ACCOUNT_ID=your-account-id
R2_ENDPOINT_URL=https://your-account-id.r2.cloudflarestorage.com
R2_ACCESS_KEY_ID=your-access-key
R2_SECRET_ACCESS_KEY=your-secret-key
R2_BUCKET_NAME=swipe-videos
R2_PUBLIC_URL_PREFIX=https://media.example.com
```

Never put R2 secrets in `frontend/.env` or in a Vite `VITE_*` variable. Only the backend may receive R2 credentials; the browser receives presigned part URLs.

### Docker troubleshooting

If port `5173` or `8000` is already in use, change the host side of the mapping, for example:

```yaml
ports:
  - "5174:80"
```

If Google login reports that the origin is not allowed, add the exact URL you use (`http://localhost:5173` or another mapped port) to the Google OAuth Web Client's authorized JavaScript origins.

If the frontend still shows the old Google client ID after changing `.env`, rebuild it:

```bash
docker compose build --no-cache frontend
docker compose up
```

## Useful development commands

```bash
# Backend
cargo fmt --manifest-path backend/Cargo.toml
cargo check --manifest-path backend/Cargo.toml
cargo test --manifest-path backend/Cargo.toml

# Frontend
cd frontend
npm run lint
npm run build
npm test
```

### Migrations and compile-time query checks

`cargo build` / `cargo run` verify every SQL query against the `DATABASE_URL` database at compile time. If your local database predates newly pulled migrations, an online build fails with errors like `no such table: comments`. Apply the migrations first, or build against the committed offline metadata:

```bash
# from the repository root (reads DATABASE_URL from .env)
sqlx migrate run --source backend/migrations

# or compile without a database connection:
SQLX_OFFLINE=true cargo run --manifest-path backend/Cargo.toml
```

The app also applies pending migrations automatically on startup. In development you can always delete the local SQLite file and let the backend recreate it; for a database with data, repair any schema drift (missing columns) and update the recorded checksum in `_sqlx_migrations` if a pre-release migration file was edited after it had been applied.

## Repository structure

```text
backend/
  migrations/              SQLite/SQLx migrations (foundation + wave-1..4 schema)
  src/main.rs              application startup and server bootstrap
  src/core/
    config.rs              environment configuration and directories
    db.rs                  SQLite pool and automatic migrations (WAL, FKs)
    middleware.rs          CORS, tracing, timeout, JWT middleware
    router.rs              route topology (public + JWT-protected mounts)
    security.rs            JWT and refresh-token primitives
    openapi.rs             OpenAPI document for the Swagger UI
    storage/               R2/S3 client and local fallback (r2_client.rs)
    error/                 typed application errors and HTTP mapping
    moderation.rs          ONNX image moderation (ImageInspector trait)
    validation.rs          shared input validation helpers
    types.rs               shared core types
  src/features/
    auth/                  Google login, admin login, refresh tokens
    content/               score-ranked feed, discover, search, trends
    upload/                upload sessions, multipart completion, jobs + SSE
    processing/            worker, moderation, ffmpeg/HLS pipeline
    telemetry/             authenticated event ingestion, interest updates
    users/                 profiles, settings, saved/liked lists, avatar/banner
    social/                follows, friends, follow requests, user search
    interactions/          like/dislike/share/view/stats/save
    comments/              comments, mentions, comment likes, image moderation
    chat/                  conversations, messages, receipts, WebSocket hub, tickets
    i18n/                  languages/translations, catalog import, bundle
  tests/                   integration tests (require ffmpeg for pipeline tests)

frontend/
  src/main.tsx             React entry point
  src/App.tsx              auth gate and authenticated application
  src/core/                shared infrastructure (api client, auth, crypto, i18n,
                           media, playback, ui, layout, types, net, telemetry)
  src/features/            feature modules: feed, discover, interactions, comments,
                           friends, profile, settings, upload, chat
  src/pages/               routed pages (Feed, Discover, VideoDetail, Friends,
                           Messages, Upload, Profile, Settings)
  src/i18n/catalog.json    build-time seed catalog (DB is runtime master)
  scripts/                 dev helpers (init-local-s3.py, start-local-s3.sh)
```

## Authentication flow

Auth routes are intentionally outside the JWT-protected router:

```text
Browser
  -> Google Identity Services
  -> POST /api/auth/google with Google ID token
  -> backend validates Google token
  -> users row is created or updated
  -> access JWT is returned as JSON
  -> refresh token is stored as an HttpOnly cookie
```

For every protected request:

```text
Frontend reads access token
  -> Authorization: Bearer <JWT>
  -> require_jwt middleware validates signature and expiry
  -> claims.sub is parsed as UUID
  -> Extension<Uuid> is inserted into the request
  -> handler receives the authenticated user ID
```

The refresh flow is:

```text
protected request returns 401
  -> frontend POST /api/auth/refresh with credentials
  -> backend hashes the refresh cookie
  -> active database token is found
  -> old refresh token is revoked
  -> new access and refresh tokens are created
  -> original request is retried once
```

Access tokens are short-lived. Refresh tokens are stored hashed in `refresh_tokens`, never as raw values.

## Current API surface

All routes except the public ones below require a valid JWT. The JWT
subject is parsed as the authenticated user UUID and the middleware also
rejects deleted or banned users.

Public (no JWT): `POST /api/auth/google`, `POST /api/auth/admin/login`
(404 while `ADMIN_LOGIN_ENABLED` is false), `POST /api/auth/refresh`,
`GET /health`, `GET /api/videos/{id}` (share deep link), and the ticket-authenticated
stream/WebSocket routes `GET /api/uploads/{id}/events` and `GET /api/chat/ws`.

| Area | Endpoint | Purpose |
|---|---|---|
| Auth | `POST /api/auth/google` | Exchange a Google ID token for an access JWT and refresh cookie |
| Auth | `POST /api/auth/admin/login` | Development/admin login (opt-in, default disabled) |
| Auth | `POST /api/auth/refresh` | Rotate the refresh cookie and issue a new access JWT |
| Feed | `GET /api/feed?cursor=&limit=&mode=` | Score-ranked paginated feed of `ready` public videos; `mode=following` restricts it to followed creators |
| Feed | `GET /api/feed/discover` | Discover list of public `ready` videos |
| Feed | `GET /api/feed/discover/search` | Server-side video search |
| Feed | `GET /api/feed/discover/trends` | Tag trends derived from `video_tags` |
| Videos | `GET /api/videos/{id}` | Public video detail (share deep link); returns `404` for locked private accounts unless the viewer follows |
| Videos | `POST/DELETE /api/videos/{id}/like` | Toggle the caller's like (idempotent) |
| Videos | `POST/DELETE /api/videos/{id}/dislike` | Toggle the caller's dislike |
| Videos | `POST/DELETE /api/videos/{id}/save` | Toggle the caller's bookmark (saved videos) |
| Videos | `POST /api/videos/{id}/share` | Record a share and return the public share URL |
| Videos | `POST /api/videos/{id}/view` | Count a view (server-side dedup window per user/video) |
| Videos | `GET /api/videos/{id}/stats` | View/like/dislike/share/comment counters plus the caller's reaction and saved flag |
| Upload | `POST /api/videos/upload/initiate` | Create an owned multipart upload session |
| Upload | `PUT /api/videos/upload/local/{session}/{part}` | Upload a local-fallback multipart part |
| Upload | `POST /api/videos/upload/complete` | Complete the upload and enqueue processing |
| Upload | `POST /api/videos/upload/abort` | Abort an owned upload session |
| Upload jobs | `GET /api/uploads/{id}/status` | Current processing job status |
| Upload jobs | `POST /api/uploads/{id}/event-ticket` | Short-lived SSE ticket (15 min, reusable) |
| Upload jobs | `GET /api/uploads/{id}/events?ticket=` | SSE stream: catch-up from `upload_job_events`, then live transitions |
| Comments | `GET/POST /api/videos/{id}/comments` | List and create comments (`@username` mentions resolved server-side) |
| Comments | `DELETE /api/comments/{id}` | Soft-delete an own comment |
| Comments | `POST/DELETE /api/comments/{id}/like` | Toggle a comment like |
| Comments | `POST /api/comment-images/presign` | Comment image upload URL (presigned S3 or local PUT route, `comments/{userId}/{uuid}.{ext}`, 8 MB, jpeg/png/webp) |
| Comments | `PUT /api/comment-images/local/{key}` | Local-fallback comment image upload (moderated) |
| Social | `POST/DELETE /api/users/{id}/follow` | Follow / unfollow a user |
| Social | `GET /api/users/{id}/followers` | Follower list |
| Social | `GET /api/users/{id}/following` | Following list |
| Social | `GET /api/users/search` | User search |
| Social | `GET /api/friends` | Friend list |
| Social | `GET/POST /api/friends/requests` | List / send friend requests |
| Social | `POST /api/friends/requests/{id}/accept` | Accept a friend request |
| Social | `POST /api/friends/requests/{id}/decline` | Decline a friend request |
| Social | `GET /api/users/me/follow-requests` | List incoming follow requests (private accounts) |
| Social | `POST /api/users/me/follow-requests/{id}/accept` | Accept a follow request |
| Social | `POST /api/users/me/follow-requests/{id}/decline` | Decline a follow request |
| Users | `GET /api/users/me` | Current user profile |
| Users | `PATCH /api/users/me` | Update own profile fields (name, username, bio, avatar key, banner key; explicit `null` clears) |
| Users | `DELETE /api/users/me` | Soft-delete the own account (login/refresh blocked, public profile returns 404) |
| Users | `GET/PUT /api/users/me/settings` | Read/partially update settings (private account, DM policy, downloads, notifications, autoplay muted, autoplay, loop) |
| Users | `GET /api/users/me/saved` | Own saved videos in save order (paginated) |
| Users | `GET /api/users/me/liked` | Own liked videos (paginated) |
| Users | `POST /api/users/me/avatar/presign` | Avatar upload URL (presigned S3 or local PUT route) |
| Users | `PUT /api/users/me/avatar/local/{key}` | Local-fallback avatar upload (moderated) |
| Users | `POST /api/users/me/banner/presign` | Banner upload URL (presigned S3 or local PUT route, 8 MB, jpeg/png/webp) |
| Users | `PUT /api/users/me/banner/local/{key}` | Local-fallback banner upload (moderated) |
| Users | `POST /api/users/me/password` | Change password (current password required, revokes refresh tokens) |
| Users | `PUT /api/users/me/public-key` | Publish the caller's E2E identity public key (base64url, alg `ecdh-p256`) |
| Users | `GET /api/users/{id}/public-key` | E2E identity public key of a user (all fields `null` when unpublished) |
| Users | `GET /api/users/{id}` | Profile incl. follower counts and `is_following` |
| Users | `GET /api/users/me/videos` | Own videos |
| Users | `GET /api/users/{id}/videos` | Public videos of a user |
| Chat | `POST /api/chat/ws-ticket` | Short-lived single-use WebSocket ticket |
| Chat | `GET /api/chat/ws?ticket=` | WebSocket: messages, receipts, presence |
| Chat | `GET /api/chat/unread` | Unread message total for the sidebar badge |
| Chat | `GET/POST /api/chat/conversations` | List / create conversations (DM policy of the peer is enforced for new conversations) |
| Chat | `GET /api/chat/conversations/{id}` | Fetch a single conversation (deep links) |
| Chat | `GET/POST /api/chat/conversations/{id}/messages` | Message history / send a message |
| Chat | `POST /api/chat/messages/{id}/delivered` | Delivered receipt |
| Chat | `POST /api/chat/messages/{id}/read` | Read receipt |
| Telemetry | `POST /api/telemetry/batch` | Store authenticated view/like/skip/watch-time events (no counter side effects) |
| i18n | `GET /api/i18n/languages` | Active languages with `isDefault` flag (public) |
| i18n | `GET /api/i18n/bundle/{code}` | Flat `key → value` map with version, ETag, Cache-Control (public) |
| i18n | `GET /api/i18n/translations` | List/search translations (admin) |
| i18n | `PUT /api/i18n/translations` | Upsert `{key, language, value}` (admin) |
| i18n | `PUT /api/i18n/languages/{code}` | Activate/deactivate a language (admin) |

The old client-controlled raw-file upload endpoint is intentionally not
available. Video creation only happens after the server-created upload session
has been completed.

### Feed

```text
GET /api/feed?cursor=&limit=&mode=
  -> JWT middleware
  -> content handler
  -> score-ranked SQLite query over ready, public videos
     (video_stats counters + user_interests/tags + follow boost)
  -> user join for author information
  -> camelCase FeedResponse (tags, commentCount, shareCount, ...)
  -> frontend feed feature
  -> HLS player
```

Only videos with `status = 'ready'` and `visibility = 'public'` are returned. The feed contains the HLS playlist URL, thumbnail, duration, author, statistics, tags, and a pagination cursor. Ranking weights come from `FEED_W_LIKE`, `FEED_W_WATCH`, `FEED_W_SHARE`, and `FOLLOW_BOOST`. `user_interests` is maintained from telemetry events; interaction counters live in `video_stats` and are updated only by the interaction endpoints. `mode=following` restricts the feed to followed creators (deep link `/following` in the frontend).

The `/for-you` screen consumes this response directly. It renders the
returned `streamUrl` through the shared native-HLS/HLS.js player, uses
`thumbnailUrl` as the poster, and displays title, description, author,
duration, likes, and view counts. Keyboard `ArrowUp`/`ArrowDown` navigation
switches between loaded feed items.

### Discover, search and trends

The `/discover` screen consumes `GET /api/feed/discover` and renders the same
`Video` objects in a responsive card grid. Search runs server-side through
`GET /api/feed/discover/search`, and `GET /api/feed/discover/trends` provides
tag trends derived from the normalized `video_tags` table.

### Telemetry

```text
POST /api/telemetry/batch
  -> JWT middleware
  -> authenticated user ID
  -> missing event user IDs are filled from the JWT
  -> valid events are stored in telemetry_events
  -> interest increments feed user_interests (fire-and-forget)
```

Supported event types are `view`, `like`, `skip`, and `watch_time`. Telemetry no longer touches video counters: likes, dislikes, shares, and views are counted exclusively by the interaction endpoints. The frontend telemetry flush posts each buffered `view` event once per video and session to `POST /api/videos/{id}/view` (tracked in `sessionStorage`, failures are logged and never retried).

### Interactions and stats

`POST/DELETE /api/videos/{id}/like` and `/dislike` toggle the caller's
reaction (idempotent), `POST/DELETE /api/videos/{id}/save` toggles the
caller's bookmark, `POST /api/videos/{id}/share` records a share and returns
the public share URL (built from `PUBLIC_APP_URL`), `POST
/api/videos/{id}/view` counts a view (server-side dedup window per user/video;
the frontend calls it once per video and session), and `GET
/api/videos/{id}/stats` returns the aggregated counters plus the caller's
reaction and saved flag. `GET /api/videos/{id}` is public so share deep links
open for logged-out visitors.

### Comments

`GET/POST /api/videos/{id}/comments` list and create comments; authors can
soft-delete their own comment via `DELETE /api/comments/{id}` (`status ∈
{'visible','deleted'}`); `POST/DELETE /api/comments/{id}/like` toggles comment
likes. `@username` mentions are resolved server-side (case-insensitive,
unknown usernames are ignored). Image attachments use
`POST /api/comment-images/presign` (same contract as the avatar/banner
presign: `{mode, uploadUrl, key, publicUrl}`); the returned `publicUrl` is
sent as `imageUrl` when creating the comment, and the text may be empty when
an image is attached. Local (non-R2) uploads of comment images, avatars and
banners are moderated before storage: a flagged image is rejected with
`422 {"error":"image_rejected"}` and the object is removed. Remote presigned
uploads never pass through the backend and are the documented moderation
skip.

### Follows, friends and profiles

`POST/DELETE /api/users/{id}/follow` manages directed follows;
`/followers` and `/following` list them and `GET /api/users/search` finds
users. `GET /api/friends` plus `GET/POST /api/friends/requests` with
`/accept` and `/decline` implement friendships on canonical user pairs.
Profiles return follower/following counts and `is_following`. Following a
creator raises the creator's videos in the score-ranked feed
(`FOLLOW_BOOST`).

Wave 2 makes profiles editable through `PATCH /api/users/me` (name, username,
bio, avatar key; username conflicts answer `409`) and adds the own lists
`GET /api/users/me/saved` and `GET /api/users/me/liked`. `GET/PUT
/api/users/me/settings` persists the private-account flag, DM policy,
download/notification toggles, and the autoplay-muted preference.
`DELETE /api/users/me` soft-deletes the account (own profile `404`,
login/refresh blocked, feed hidden, chat history stays readable), and
`POST /api/users/me/password` rotates the password and revokes refresh tokens.

### Chat

WebSocket messaging runs on `GET /api/chat/ws?ticket=...` using short-lived
single-use tickets from `POST /api/chat/ws-ticket` (browser WebSockets cannot
send an `Authorization` header). REST endpoints list/create conversations and
send or fetch messages; `delivered` and `read` receipts are recorded and
pushed live. Offline messages are delivered when a client reconnects.

`GET /api/chat/unread` feeds the sidebar badge (only unread messages count).
Creating a new 1:1 conversation enforces the target's DM policy from
`user_settings`: `nobody` answers `403 This user does not accept messages`,
and `friends` requires an accepted friendship. Existing conversations remain
usable when the peer switches to `nobody` (Bestandsschutz). Wave-2 clients
also receive a `conversations-changed` server frame so new conversations
appear immediately, and `GET /api/chat/conversations/{id}` backs the
`/messages/:conversationId` deep link.

Wave 3 adds end-to-end encryption for text messages: the sender encrypts the
body client-side (sealed-box style: ephemeral ECDH P-256 → HKDF-SHA256 →
AES-256-GCM) and sends the opaque envelope
`enc:v1:<ephPubB64url>:<ivB64url>:<ciphertextB64url>` as `messages.body`. The
server stores and forwards only this ciphertext plus metadata (who, when, to
whom, length, receipts); it never parses, rewrites or logs bodies. Private
keys are non-extractable and stay in the browser (IndexedDB `swipe-crypto`);
identity public keys are published via `PUT /api/users/me/public-key` and
looked up through `GET /api/users/{id}/public-key`. Encrypted bubbles show a
lock badge; a body that cannot be decrypted on the current device renders as
"Encrypted message (cannot be decrypted on this device)". While the peer has
no published key, the composer hints "Not encrypted yet — …" and messages are
sent as plaintext. Own sent plaintexts are recalled from a local device-only
cache (the sealed box addresses only the recipient).

## Video upload and processing architecture

The backend supports a direct-to-storage multipart design. The browser should not send the complete video through the backend.

### Initiate

```text
POST /api/videos/upload/initiate
  -> validate MIME type and file size
  -> create uploads/{user_id}/{uuid}.ext
  -> create R2 multipart upload or local multipart session
  -> save upload_sessions row
  -> create one presigned URL per 8 MiB part
```

The response tells the frontend whether `local_mode` is active.

### Transfer parts

Remote R2 mode:

```text
Browser -> presigned R2 UploadPart URL
```

Local mode:

```text
Browser -> PUT /api/videos/upload/local/{session_id}/{part_number}
       -> backend writes storage/.multipart/{upload_id}/part_*
```

The browser must collect the ETag returned for every part.

### Complete

```text
POST /api/videos/upload/complete
  -> verify session ownership from JWT
  -> verify session is active and not expired
  -> complete R2 multipart upload or concatenate local parts
  -> mark upload session completed
  -> create videos row with status pending
  -> enqueue video UUID
```

The upload handler returns the pending `Video` object. Processing happens asynchronously.

### Processing worker

```text
pending
  -> Tokio MPSC queue
  -> worker loads video
  -> status processing
  -> download raw object from R2/local storage
  -> extract sample frames with ffmpeg
  -> evaluate optional ONNX moderation models
  -> rejected + raw object deleted if unsafe
  -> transcode to 720p fragmented MP4 HLS
  -> upload init.mp4, .m4s segments, playlist.m3u8, thumbnail.jpg
  -> delete raw source
  -> save public playlist and thumbnail URLs
  -> status ready
```

The frontend feed only displays `ready` videos. If R2 credentials are not configured, the same pipeline uses the local `storage/` directory for development.

## Browser video streaming

Streaming is implemented end to end for processed videos. The worker uploads
`playlist.m3u8`, `init.mp4`, and `.m4s` segments to the configured S3-compatible
storage and stores the public playlist and thumbnail URLs in `videos`.
`GET /api/feed` and `GET /api/feed/discover` return those URLs as
`streamUrl` and `thumbnailUrl`; they do not return raw upload bytes.

For Cloudflare R2, `R2_PUBLIC_URL_PREFIX` must point to a public bucket,
custom domain, or another browser-readable URL; `LOCAL_MEDIA_BASE_URL` is
ignored in remote mode. Remote presigned multipart PUTs require matching S3
CORS rules. The backend API CORS setting alone does not configure S3 CORS.

### Local media in fallback mode

Without complete R2 credentials the backend stores finalized HLS output under
`storage/videos/{video_id}/` and serves it through its own `/media/videos`
mount (including `Range` support for segments). Media URLs written to the
database use `LOCAL_MEDIA_BASE_URL`, which defaults to
`http://localhost:{PORT}/media`. On startup the processing worker repairs
ready videos whose stored media URLs still point at a legacy or wrong origin
(for example a stale local S3 prefix), so existing libraries keep playing
after switching storage modes.

The local Moto test service is in-memory and is suitable for development
contract testing, but it is not durable storage. A fresh Moto process loses
objects and requires a new bucket initialization.

## Database model

The migrations create these tables:

Foundation:

- `users`: Google users and roles
- `admin_users`: optional password-admin mapping
- `refresh_tokens`: hashed, revocable refresh tokens
- `videos`: metadata, upload key, processing status, HLS URL, thumbnail, duration, and error field
- `upload_sessions`: ownership, multipart identifiers, part configuration, status, and expiry
- `telemetry_events`: authenticated video interaction events

Wave 1:

- `video_stats`: aggregated view/like/dislike/share counters per video
- `video_tags`: normalized tags (lowercase, no `#`), maintained on upload and backfilled once
- `user_interests`: per-user tag weights for feed ranking
- `likes`, `dislikes`, `shares`: per-user reactions and share records
- `follows`: directed follow edges
- `friendships`: canonical user pairs with request status
- `comments`, `comment_likes`, `comment_mentions`: comments, comment likes, resolved mentions
- `conversations`, `conversation_members`, `messages`, `message_receipts`: chat
- `upload_jobs`, `upload_job_events`: processing job state and append-only event log for SSE

Wave 2:

- `saved_videos`: per-user bookmarks in save order (profile tab "Saved")
- `user_settings`: private account, DM policy, download/notification/autoplay preferences
- `users.bio` and `users.deleted_at`: editable biography and soft-delete marker

Wave 3:

- `users.identity_public_key`, `users.identity_key_alg`, `users.identity_key_updated_at`: the published E2E identity key material (public part only; private keys never leave the browser)

SQLite migrations are embedded through `sqlx::migrate!("./migrations")` and run when the backend starts.

## Storage configuration

Without complete R2 credentials, the backend logs that it is using local storage fallback mode.
Finalized media is then served by the backend under `/media/videos` and stored
with URLs based on `LOCAL_MEDIA_BASE_URL` (default
`http://localhost:{PORT}/media`); `R2_PUBLIC_URL_PREFIX` is ignored in this
mode. On startup ready videos with legacy media URLs are repaired
automatically (see "Local media in fallback mode"). Pin the base in local
development (`LOCAL_MEDIA_BASE_URL=http://localhost:8000/media`): the repair
rewrites stored URLs to the configured base, so starting the backend on a
different port would otherwise relocate all media URLs of ready videos.

For Cloudflare R2, configure:

```dotenv
R2_ACCOUNT_ID=...
R2_ENDPOINT_URL=https://<account-id>.r2.cloudflarestorage.com
R2_ACCESS_KEY_ID=...
R2_SECRET_ACCESS_KEY=...
R2_BUCKET_NAME=swipe-videos
R2_PUBLIC_URL_PREFIX=https://media.example.com
```

The backend uses the AWS S3 API against the R2 endpoint. Raw uploads are stored temporarily, HLS output is stored under `videos/{video_id}/`, and the raw input is deleted after successful processing.

Video processing fails closed when the configured ONNX moderation models are
missing or invalid. For local development without model files only, set
`MODERATION_ALLOW_FALLBACK=true`; do not enable this setting in production.

## Internationalization (i18n)

The UI ships in English (default, fallback) and German. The **database is the
runtime master**: the frontend renders whatever `GET /api/i18n/bundle/{code}`
returns. The JSON catalog (`frontend/src/i18n/catalog.json`) is a build-time
seed and the last-resort fallback per key.

Public endpoints (no JWT):

- `GET /api/i18n/languages` — active languages with the `isDefault` flag
- `GET /api/i18n/bundle/{code}` — flat `key → value` translations plus a
  version; answers with ETag/`Cache-Control` and `304` on revalidation. The
  frontend caches bundles in `localStorage` (`swipe.lang.bundle.<code>`) and
  re-fetches on version change.

Admin endpoints (JWT + `users.role = 'admin'`, otherwise `403`):

- `GET /api/i18n/translations` — list/search with `language`, `q`, `limit`
- `PUT /api/i18n/translations` — validated upsert of `{key, language, value}`
- `PUT /api/i18n/languages/{code}` — activate/deactivate a language (the
  default language cannot be deactivated)

Seed/import semantics: at startup the catalog file (`I18N_CATALOG_PATH`,
default `frontend/src/i18n/catalog.json`) is imported **additively** —
`INSERT OR IGNORE` only adds missing `(key, language)` pairs and never
overwrites existing rows. Runtime edits therefore survive restarts; to change
a value, use the admin API (or SQL). Deleting rows does not remove keys from
the catalog, so re-imports backfill them on the next start.

On the frontend, `t('area.component.element')` resolves bundle → catalog → key
(with a dev warning for missing keys), `<html lang>` follows the selection, and
the language switch under Settings → Language applies instantly without a
reload. The active language is persisted in `localStorage 'swipe.lang'`.

## Troubleshooting

- `no such table: ...` / migration checksum errors: apply pending migrations
  (`sqlx migrate run --source backend/migrations`) or delete the local SQLite file
  and let the backend recreate it. Never edit an already-applied migration file.
- Backend does not compile against the DB: set `SQLX_OFFLINE=true` or run
  `cargo sqlx prepare` against a migrated database.
- Upload stuck/failed with "ffmpeg not found": install `ffmpeg` and `ffprobe` and
  ensure they are on `PATH`.
- Uploads fail closed with moderation errors: set
  `MODERATION_ALLOW_FALLBACK=true` only in local development; in production
  provide the ONNX model files.
- Empty feed: the video must be `status = 'ready'` and `visibility = 'public'`,
  and the creator must not have a locked private account (or you must follow them).
- Media 404 in fallback mode: pin `LOCAL_MEDIA_BASE_URL` to the backend origin
  (e.g. `http://localhost:8000/media`); the startup repair rewrites stored URLs
  to the configured base.
- Moto restart loses objects: Moto is in-memory; rerun `scripts/init-local-s3.py`.
- Refresh-cookie failures with `COOKIE_SECURE`: set `COOKIE_SECURE=false` for
  plain-HTTP development, or terminate TLS in front of the backend.
- Blocked non-local origin: add it to `CORS_ALLOWED_ORIGINS` (comma-separated).
- "Encrypted message (cannot be decrypted on this device)": the browser profile
  or site data that held the E2E private key was cleared; old ciphertexts are
  unreadable by design.
- Admin login returns `404`: both `ADMIN_LOGIN_ENABLED=true` (backend) and
  `VITE_ENABLE_ADMIN_LOGIN=true` (frontend) must be set.

## Current scope and known limitations

The working foundation includes Google login and JWT authentication with
refresh-cookie rotation, protected routes, SQLite migrations, multipart upload,
asynchronous ffmpeg/HLS processing, optional ONNX moderation, and the
R2/local storage abstraction.

Wave 1 adds:

- score-ranked feed with a `mode=following` variant
- like/dislike/share/view endpoints and a dedicated stats endpoint
- comments with `@username` mentions, comment likes, and moderated image attachments
- persisted follows, friend requests, and user search
- server-side video search and tag trends
- chat with conversations, delivery/read receipts, and offline catch-up
- live upload processing status over SSE
- normalized `video_tags` and interest-based ranking

Wave 2 adds:

- local-first media URLs (`LOCAL_MEDIA_BASE_URL`, backend `/media/videos` mount with Range support) plus automatic startup repair of legacy media URLs
- Save/bookmarks: `saved_videos` table, rail button, idempotent `POST/DELETE /api/videos/{id}/save`, `saved` flag in the stats response, profile tab
- share flow that fires `POST /share` only for real share actions and uses full `PUBLIC_APP_URL` share links
- unified navigation: exactly one feed tab bar, sidebar/topbar states driven by the router location
- editable profiles (name, username, bio, avatar) with `409` on username conflicts and avatar presign/local upload
- real settings persistence (`user_settings`) with a single scroll screen, scroll-spy navigation, and DM-policy enforcement for new conversations (`nobody`/`friends` with Bestandsschutz for existing conversations)
- messages/friends overhaul: unread badge from `GET /api/chat/unread`, user-picker instead of raw UUIDs, `/messages/:conversationId` deep links, profile→DM button, conversation details endpoint
- soft-delete account flow (`users.deleted_at`): login/refresh blocked, public profile `404`, feed/discover hidden, chat history stays readable

Wave 3 adds:

- end-to-end encrypted 1:1 text messages: WebCrypto sealed box (ephemeral ECDH P-256 → HKDF-SHA256 → AES-256-GCM), `enc:v1:` envelopes stored opaquely in `messages.body` (server never parses, rewrites or logs bodies)
- E2E identity keys: non-extractable per-browser key pair (IndexedDB `swipe-crypto`), published via `PUT /api/users/me/public-key`, looked up via `GET /api/users/{id}/public-key`; key setup is idempotent per session
- chat UI: lock badge on encrypted bubbles, "cannot be decrypted on this device" placeholder for locked messages, composer hint while the peer has no published key (plaintext in that case)
- message body limit raised from 4000 to 8192 characters (character count, multibyte-safe)

Wave 4 adds:

- database-master i18n: `languages`/`translations` tables, additive catalog import at startup (`INSERT OR IGNORE` — existing rows are never overwritten), public `GET /api/i18n/languages` and `GET /api/i18n/bundle/{code}` (flat `key → value` map with version, ETag and `Cache-Control`)
- admin translation management: `GET/PUT /api/i18n/translations` (validated upsert of `{key, language, value}`) and `PUT /api/i18n/languages/{code}` behind JWT + `admin` role (403 otherwise); runtime edits are live immediately, no redeploy
- frontend i18n core: `I18nProvider` with `t()`/`tp()`, versioned `localStorage` bundle cache, instant language switching without reload, `<html lang>` update, language selector under Settings → Language
- full English/German string sweep across shell, auth, feed, discover, player, share, comments, upload, profile, settings, friends and chat (including the E2E hints), plus app-shell titles and the login screen
- post-merge polish: image-only comments accepted (backend), top-bar profile chip refreshes after profile/avatar edits, OpenAPI documents the wave-2 paths, dev CORS allows `PATCH`

Known limitations after wave 3:

- Comment replies/threads are not implemented; reply counts are rendered as text only.
- `.m4s` segments are served as `application/octet-stream` (`ServeDir` default). hls.js plays them fine; a custom content-type route is pending.
- Private accounts are enforced: a locked profile returns `404` for non-followers, and feed/discover/search/trends/video detail/comments hide content from non-followers. Follow requests (`GET /api/users/me/follow-requests`, accept/decline) gate access. The remaining gap is notification delivery for follow requests.
- There are no background notifications while the app is closed (chat delivers offline messages on reconnect), and live streaming is out of scope for this cycle.
- End-to-end encryption is an honest MVP: it covers text messages of one browser profile. There is no multi-device support (the identity key lives in one browser profile), no key verification (no safety numbers), no forward secrecy, and metadata (who, when, to whom, length, receipts) stays visible to the server. Losing the browser profile/site data makes old ciphertexts unreadable. Video messages stay unencrypted (video files are server-hosted), and while the peer has no published key text messages are sent as plaintext with a composer hint.

Known limitations after wave 4 (i18n):

- Active languages are English (default/fallback) and German. Adding a language needs the DB rows plus catalog values; the admin API can upsert them, but there is no admin UI for translations yet.
- Server/wire-layer error texts pass through in English; only frontend-owned copy is translated.
- Date/time formatting follows the browser locale via `Intl`; only literal labels (e.g. "Yesterday") come from the catalog.
- The JSON catalog is a seed only: it ships with the frontend build, the DB always wins at runtime, and new keys require a frontend rebuild (the additive import then backfills them).

The upload page follows processing live, but there is no persistent
processing-status history. A successful upload is queued immediately; the
feed displays it once the worker marks it `ready`.

## Security notes

- Never commit `.env` files or real credentials.
- Use a long random `JWT_SECRET` outside local development.
- Configure a unique admin password with at least 16 characters; it is stored only as an Argon2id hash.
- Admin bootstrap runs only once when no admin exists; changing environment variables does not replace an existing admin.
- Keep `/api/auth/admin/login` private or behind rate limiting before exposing it beyond a trusted development network.
- Set `COOKIE_SECURE=true` behind HTTPS.
- Restrict CORS origins to the real frontend origin.
- Keep R2 credentials server-side; the frontend receives only presigned upload URLs.
- Message bodies are opaque to the backend: they hold either plaintext or `enc:v1:` E2E ciphertext and are never parsed, rewritten or logged. E2E private keys are non-extractable and never leave the browser; published identity public keys are public by design.
- Do not trust a user ID supplied by the browser when the same identity is available from the JWT.

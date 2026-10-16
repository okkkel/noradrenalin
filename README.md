# Swipe

Swipe is a short-video application with a React frontend and a Rust/Axum backend. Users authenticate with Google, receive a JWT access token, load the protected feed, and upload videos directly to local MinIO, Cloudflare R2, or the local filesystem fallback. Uploaded videos are processed asynchronously into HLS.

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

The repository already contains a local development `.env` at the project root. Review it before starting the server, especially:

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
`admin_users` is empty; changing `.env` later does not overwrite an existing admin. Use a unique password
of at least 16 characters, and never use the example values outside local development.

The password-based admin login (`POST /api/auth/admin/login`) is a deliberate spec deviation and is
disabled by default. To opt in for local development, set:

```dotenv
ADMIN_LOGIN_ENABLED=true
```

When disabled, the endpoint responds with `404` and the frontend hides the admin login toggle
(`VITE_ENABLE_ADMIN_LOGIN`, see step 3).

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

The frontend uses Vite's development proxy. Requests to `/api` and `/health` are forwarded to `http://localhost:8000`.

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
`swipe-videos`. The root `.env` already contains these host URLs:
`R2_ENDPOINT_URL=http://localhost:9200` and
`R2_PUBLIC_URL_PREFIX=http://localhost:9200/swipe-videos`.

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
5. The UI reports that processing has started and returns to the feed.

The browser does not send the complete file through one backend request. The
frontend first creates an authenticated upload session, then uploads 8 MiB
parts either directly to MinIO/R2 using presigned URLs or to the authenticated
local-part endpoint. It completes the session through the backend. The worker
then downloads the raw object, runs moderation, creates HLS output and a
thumbnail with FFmpeg, uploads the finalized files, deletes the raw object,
and marks the video `ready`. Only ready public videos appear in the feed.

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

The following requests intentionally return `401` without a JWT because they are protected:

```bash
curl -i http://localhost:8000/health
curl -i http://localhost:8000/api/feed
```

The refresh endpoint is public, but without a valid refresh cookie it also returns `401`:

```bash
curl -i -X POST http://localhost:8000/api/auth/refresh
```

API documentation is available at:

```text
http://localhost:8000/swagger-ui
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

## Repository structure

```text
backend/
  migrations/              SQLite/SQLx migrations
  src/main.rs              application startup and router composition
  src/core/
    config.rs              environment configuration and directories
    db.rs                  SQLite pool and automatic migrations
    middleware.rs          CORS, tracing, timeout, JWT middleware
    security.rs            JWT and refresh-token primitives
    storage/r2_client.rs   R2/S3 client and local fallback
    error/                 typed application errors and HTTP mapping
  src/features/
    auth/                  Google login, admin login, refresh tokens
    content/               feed and discover endpoints
    upload/                upload sessions and multipart completion
    processing/            worker, moderation, ffmpeg/HLS pipeline
    telemetry/             authenticated event ingestion

frontend/
  src/main.tsx             React entry point
  src/App.tsx              auth gate and authenticated application
  src/api/client.ts        JWT headers, cookies, refresh-on-401
  src/features/auth/       Google Identity Services and auth state
  src/context/             feed state and reducer
  src/hooks/useFeed.ts     feed loading and pagination
  src/services/            feed and telemetry services
  src/components/feed/     feed UI and video player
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

## Backend request and response flow

## Current API surface

All routes except the authentication routes require a valid JWT. The JWT
subject is parsed as the authenticated user UUID and the middleware also
rejects deleted or banned users.

| Area | Endpoint | Purpose |
|---|---|---|
| Auth | `POST /api/auth/google` | Exchange a Google ID token for an access JWT and refresh cookie |
| Auth | `POST /api/auth/admin/login` | Development/admin login |
| Auth | `POST /api/auth/refresh` | Rotate the refresh cookie and issue a new access JWT |
| Content | `GET /api/feed` | Paginated public feed of `ready` videos |
| Content | `GET /api/feed/discover` | Discover list of public `ready` videos |
| Upload | `POST /api/videos/upload/initiate` | Create an owned multipart upload session |
| Upload | `PUT /api/videos/upload/local/{session}/{part}` | Upload a local-fallback multipart part |
| Upload | `POST /api/videos/upload/complete` | Complete the upload and enqueue processing |
| Upload | `POST /api/videos/upload/abort` | Abort an owned upload session |
| Telemetry | `POST /api/telemetry/batch` | Store authenticated view/like/skip/watch-time events |

The old client-controlled raw-file upload endpoint is intentionally not
available. Video creation only happens after the server-created upload session
has been completed.

### Feed

```text
GET /api/feed?cursor=&limit=
  -> JWT middleware
  -> content handler
  -> content service
  -> SQLite query for ready, public videos
  -> user join for author information
  -> camelCase FeedResponse
  -> frontend FeedProvider
  -> FeedScreen
  -> HTML video player
```

Only videos with `status = 'ready'` and `visibility = 'public'` are returned. The feed contains the HLS playlist URL, thumbnail, duration, author, statistics, and a pagination cursor.

The current `/for-you` screen consumes this response directly. It renders the
returned `streamUrl` through the shared native-HLS/HLS.js player, uses
`thumbnailUrl` as the poster, and displays title, description, author,
duration, likes, and view counts. Keyboard `ArrowUp`/`ArrowDown` navigation
switches between loaded feed items.

### Discover

The `/discover` screen consumes `GET /api/feed/discover`. It renders the same
`Video` objects in a responsive card grid with category filters. The filters
are currently client-side labels/search filters; they do not yet add category
query parameters to the backend.

### Telemetry

```text
POST /api/telemetry/batch
  -> JWT middleware
  -> authenticated user ID
  -> missing event user IDs are filled from the JWT
  -> valid events are stored in telemetry_events
```

Supported event types are `view`, `like`, `skip`, and `watch_time`.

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
custom domain, or another browser-readable URL. For local S3 testing, the
configured prefix is `http://localhost:9200/swipe-videos`. The browser must
be able to GET the playlist and every referenced HLS segment from that origin,
and remote presigned multipart PUTs require matching S3 CORS rules. The
backend API CORS setting alone does not configure S3 CORS.

The local Moto test service is in-memory and is suitable for development
contract testing, but it is not durable storage. A fresh Moto process loses
objects and requires a new bucket initialization.

## Database model

The migrations create these main tables:

- `users`: Google users and roles
- `admin_users`: optional password-admin mapping
- `refresh_tokens`: hashed, revocable refresh tokens
- `videos`: metadata, upload key, processing status, HLS URL, thumbnail, duration, and error field
- `upload_sessions`: ownership, multipart identifiers, part configuration, status, and expiry
- `telemetry_events`: authenticated video interaction events

SQLite migrations are embedded through `sqlx::migrate!("./migrations")` and run when the backend starts.

## Storage configuration

Without complete R2 credentials, the backend logs that it is using local storage fallback mode.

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

## Current scope and known limitations

The working foundation currently includes:

- Google login and JWT authentication
- refresh-cookie rotation
- protected API routes
- SQLite migrations
- authenticated feed
- telemetry ingestion
- R2/local storage abstraction
- backend multipart upload API
- asynchronous ffmpeg/HLS processing
- optional ONNX moderation
- native host development with local S3-compatible Moto on port `9200`
- responsive React/Tailwind shell with routed upload, For You, and Discover screens

The active frontend currently includes:

- Google sign-in and development admin sign-in
- authenticated feed and HLS playback
- Discover view
- Create/upload screen with multipart progress and error handling
- profile shell and sign-out
- telemetry for feed interactions

The following areas are still intentionally limited or not backed by complete
backend features: comments are currently display-only mock content, likes and
bookmarks are local UI state, follows and friends are not persisted, full
profile editing is unavailable, search is visual-only, and there is no
user-facing processing-status history. A successful upload is queued
immediately; the feed displays it after the asynchronous worker marks it
`ready`.

## Security notes

- Never commit `.env` files or real credentials.
- Use a long random `JWT_SECRET` outside local development.
- Configure a unique admin password with at least 16 characters; it is stored only as an Argon2id hash.
- Admin bootstrap runs only once when no admin exists; changing environment variables does not replace an existing admin.
- Keep `/api/auth/admin/login` private or behind rate limiting before exposing it beyond a trusted development network.
- Set `COOKIE_SECURE=true` behind HTTPS.
- Restrict CORS origins to the real frontend origin.
- Keep R2 credentials server-side; the frontend receives only presigned upload URLs.
- Do not trust a user ID supplied by the browser when the same identity is available from the JWT.

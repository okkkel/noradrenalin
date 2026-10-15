# Swipe - Project Workflow and Current Status

This document describes how Swipe is structured, how a request should move through
the system, and which parts are currently implemented or still incomplete.

## 1. Product idea

Swipe is a short-form video application. The intended user flow is:

1. A user signs in with Google.
2. The backend creates or updates the user account.
3. The backend returns a short-lived JWT access token and stores a refresh-token hash.
4. The frontend loads a personalized or public video feed.
5. The user watches, likes, skips, follows, comments on, or uploads videos.
6. Client-side telemetry is buffered and sent to the backend in batches.

The current repository is a work in progress. The feed UI and parts of the
authentication/security layer exist, but the complete end-to-end application is
not yet connected.

## 2. Repository layout

```text
/
├── backend/
│   ├── src/
│   │   ├── core/              Shared configuration, database, errors, security
│   │   ├── features/auth/     Google login and refresh-token flow
│   │   ├── features/content/  Feed routes and content layer
│   │   ├── features/upload/   Video creation and persistence
│   │   └── features/telemetry Telemetry routes and persistence
│   ├── migrations/            SQLite schema migrations
│   ├── Cargo.toml             Rust dependencies
│   └── .sqlx/                 SQLx query metadata
├── frontend/
│   ├── src/
│   │   ├── api/               Generic API client and feed/video APIs
│   │   ├── components/        Feed and layout UI
│   │   ├── context/           Global feed state and reducer
│   │   ├── features/          Auth, videos, comments, and profile areas
│   │   ├── hooks/             Feed, telemetry, debounce, and async hooks
│   │   ├── services/          Feed and telemetry orchestration
│   │   └── pages/routes/       Planned page and route structure
│   ├── package.json
│   └── vite.config.ts
├── storage/                   Local SQLite and media storage
└── .env                       Local development configuration
```

## 3. Complete system flowchart

The following diagram shows the complete intended path from application startup
to the most important user actions. Each arrow means that the component on the
left calls, creates, or hands control to the component on the right.

```mermaid
flowchart TD
    A[Start backend process] --> B[main.rs: main]
    B --> C[Load .env]
    C --> D[Config::from_env]
    D --> D1[Read host, port, database URL, JWT secret, Google client ID]
    D1 --> D2[Create storage and upload directories]
    D2 --> E[db::init_db_pool]
    E --> E1[Open SQLite connection pool]
    E1 --> E2[Enable SQLite foreign keys]
    E2 --> E3[Run SQLx migrations]
    E3 --> F[Create Google AsyncClient]
    F --> G[Create AppState]
    G --> H[Build public auth router]
    G --> I[Build protected router]
    I --> I1[/api/videos]
    I --> I2[/api/feed]
    I --> I3[/api/telemetry]
    I --> I4[/health, Swagger, OpenAPI]
    I1 --> J[require_jwt middleware]
    I2 --> J
    I3 --> J
    I4 --> J
    H --> K[Merge routers into Axum app]
    J --> K
    K --> L[apply_middleware]
    L --> L1[CORS]
    L --> L2[Request tracing]
    L --> L3[30 second timeout]
    L1 --> M[Bind 0.0.0.0:8000]
    L2 --> M
    L3 --> M
    M --> N[Server waits for HTTP requests]

    N --> O{Incoming request}
    O -->|POST /api/auth/google| P[Public Google login flow]
    O -->|POST /api/auth/refresh| Q[Public refresh flow]
    O -->|Protected API route| R[Read Authorization header]
    R --> S{JWT credentials present?}
    S -->|No| S1[Return 401]
    S -->|Yes| T[Validate JWT signature and exp]
    T --> U{JWT valid?}
    U -->|No| U1[Return 401]
    U -->|Yes| V[Parse claims.sub as UUID]
    V --> W[Insert UUID as Extension<Uuid>]
    W --> X[Call selected protected handler]
```

## 4. Frontend-to-backend request flow

```mermaid
sequenceDiagram
    participant Browser
    participant App as frontend/src/App.tsx
    participant Feed as FeedScreen/useFeed
    participant Service as feedService
    participant API as feedApi/apiClient
    participant Server as Axum server
    participant Auth as require_jwt
    participant Handler as Backend handler
    participant DB as SQLite

    Browser->>App: Load frontend
    App->>Feed: Render FeedProvider and FeedScreen
    Feed->>Feed: useFeed sees an empty feed
    Feed->>Service: loadBatch(cursor=null, limit=10)
    Service->>API: fetchBatch(...)
    API->>Server: GET /api/feed?limit=10
    Server->>Auth: Run JWT middleware
    Auth-->>Server: Reject with 401 or attach Extension<Uuid>
    Server->>Handler: Run feed handler
    Handler->>DB: Query ready videos
    DB-->>Handler: Feed rows
    Handler-->>API: JSON FeedResponse
    API-->>Service: Parsed response or empty fallback
    Service-->>Feed: videos and nextCursor
    Feed->>Feed: Reducer removes duplicates and caps at 50 videos
    Feed-->>Browser: Render current video and controls
```

If `USE_MOCK_FEED` is `true`, the flow stops inside `feedService`: mock data
is sliced locally and no backend request is made.

## 5. File-by-file execution map

### Backend startup

```text
backend/src/main.rs
  -> core::config::Config::from_env
  -> core::db::init_db_pool
  -> core::config::AppState
  -> features::<area>::router
  -> core::middleware::require_jwt
  -> core::middleware::apply_middleware
  -> axum::serve
```

### Protected request

```text
HTTP request
  -> main.rs router
  -> core/middleware.rs::require_jwt
  -> core/security.rs::validate_access_token
  -> claims.sub -> Uuid
  -> request Extension<Uuid>
  -> feature route
  -> feature handler
  -> feature service
  -> feature repository
  -> SQLite
  -> JSON response
```

### Upload request

```text
POST /api/videos/upload/initiate
  -> require_jwt
  -> upload/routes.rs
  -> upload/handler.rs::initiate_upload
  -> upload/service.rs::initiate_multipart_upload
  -> server-generated, user-owned storage key and upload session
  -> Return presigned part URLs or local upload mode

POST /api/videos/upload/complete
  -> require_jwt
  -> upload/handler.rs::complete_upload
  -> verify session ownership and complete the server-created object
  -> upload/service.rs::create_pending_video
  -> Create Video with status = pending
  -> upload/repository.rs::insert_video
  -> Queue processing and return 201 Created
```

### Google login request

```text
POST /api/auth/google
  -> auth/routes.rs
  -> auth/handler.rs::google_login
  -> auth/service.rs::authenticate_google_user
  -> Google AsyncClient validates id_token
  -> auth/repository.rs::get_or_create_user
  -> INSERT or UPDATE users
  -> security.rs::create_access_token
  -> security.rs::create_refresh_token
  -> security.rs::hash_token
  -> auth/repository.rs::save_refresh_token
  -> Set-Cookie refresh_token
  -> JSON access_token
```

### Refresh request

```text
POST /api/auth/refresh
  -> Read refresh_token cookie
  -> security.rs::hash_token
  -> auth/repository.rs::find_user_by_token_hash
  -> Check revoked = 0 and expires_at > now
  -> auth/repository.rs::revoke_refresh_token
  -> Create new access token
  -> Create and hash new refresh token
  -> Save new refresh-token hash
  -> Set replacement cookie
  -> Return new access token
```

### Frontend feed request

```text
frontend/src/main.tsx
  -> App.tsx
  -> FeedProvider
  -> FeedScreen
  -> useFeed
  -> feedService.loadBatch
  -> feedApi.fetchBatch
  -> apiClient.get
  -> GET /api/feed
  -> Backend feed handler
  -> FeedResponse
  -> feedReducer
  -> VideoPlayer and feed controls
```

### Telemetry request

```text
FeedScreen action or video change
  -> useTelemetry
  -> TelemetryService.track
  -> In-memory buffer
  -> Batch size reached
  -> TelemetryService.flush
  -> telemetryApi.sendBatch
  -> POST /api/telemetry/batch
  -> require_jwt
  -> telemetry handler
  -> telemetry service
  -> telemetry repository
  -> telemetry_events table
```

## 6. Backend startup flow

The backend starts in `backend/src/main.rs`:

1. `Config::from_env()` loads environment variables and `.env`.
2. Required storage directories are created.
3. A SQLite connection pool is opened.
4. SQLx migrations from `backend/migrations/` are applied.
5. A Google OAuth client and shared `AppState` are created.
6. Axum routers are assembled.
7. CORS, tracing, and a 30-second timeout are applied.
8. The server listens on `0.0.0.0:8000`.

The shared `AppState` contains:

- the SQLite pool,
- application configuration,
- the Google OAuth client.

## 7. Backend routes

| Route | Intended purpose | Current auth |
|---|---|---|
| `POST /api/auth/google` | Validate a Google ID token and issue tokens | Public |
| `POST /api/auth/refresh` | Rotate the refresh token and issue a new access token | Public |
| `POST /api/videos/upload/initiate` | Create an owned multipart upload session | JWT middleware |
| `PUT /api/videos/upload/local/{session_id}/{part_number}` | Store a local multipart part | JWT middleware |
| `POST /api/videos/upload/complete` | Complete upload and queue processing | JWT middleware |
| `POST /api/videos/upload/abort` | Abort an owned upload session | JWT middleware |
| `GET /api/feed/` | Load a feed batch | JWT middleware |
| `GET /api/feed/discover` | Load discover content | JWT middleware |
| `POST /api/telemetry/batch` | Persist telemetry events | JWT middleware |
| `GET /health` | Health check | Currently JWT middleware |
| `/swagger-ui` | Swagger UI | Currently JWT middleware |
| `/api-docs/openapi.json` | OpenAPI document | Currently JWT middleware |

The protected routers use `core::middleware::require_jwt`. The middleware:

1. reads the `Authorization` header,
2. requires a valid access-token header value,
3. verifies the JWT signature and expiration,
4. parses the `sub` claim as a UUID,
5. inserts that UUID as `Extension<Uuid>` into the request.

That is why an upload handler can receive the authenticated user:

```rust
pub async fn handle_upload_video(
    State(state): State<AppState>,
    Extension(user_id): Extension<Uuid>,
    Json(payload): Json<UploadVideoRequest>,
) -> Result<(StatusCode, Json<Video>), AppError> {
    let video = service::create_pending_video(&state.db, payload, user_id).await?;
    Ok((StatusCode::CREATED, Json(video)))
}
```

The authentication router is intentionally mounted outside the protected router
so that login and refresh can be called without an access token.

## 8. Authentication flow

### Google login

1. The frontend obtains a Google ID token.
2. The client sends it to `POST /api/auth/google`.
3. `auth::service::authenticate_google_user` validates it through Google.
4. `auth::repository::get_or_create_user` inserts or updates the user.
5. The backend creates a JWT access token.
6. A random refresh token is generated.
7. Only the SHA-256 hash of the refresh token is stored in SQLite.
8. The raw refresh token is returned as an HttpOnly cookie.
9. The access token is returned in the JSON response.

### Refresh

1. The browser sends the refresh cookie to `POST /api/auth/refresh`.
2. The backend hashes the cookie value.
3. It looks up an active, unexpired token hash.
4. The old token is revoked.
5. A new access token and refresh token are generated.
6. The new refresh-token hash is stored and the new cookie is returned.

### JWT claims

Access tokens contain:

- `sub`: user ID,
- `email`: user email,
- `iat`: issue time,
- `exp`: expiration time.

The current default access-token lifetime is configured through
`JWT_ACCESS_EXPIRATION_MINUTES`.

## 9. Video upload flow

The current upload endpoint does not upload binary video data. It expects a
JSON payload containing metadata and a storage key:

```json
{
  "title": "Example video",
  "description": "Description",
  "hashtags": ["example"],
  "visibility": "public",
  "allow_comments": true,
  "language": "en",
  "raw_file_key": "uploads/example.mp4",
  "custom_thumbnail_key": null
}
```

The flow is:

1. JWT middleware authenticates the request.
2. `Extension<Uuid>` supplies the creator ID.
3. The upload handler maps `AppState` to the SQLite pool.
4. The upload service creates a `Video` with `pending` status and timestamps.
5. The repository inserts the video row.
6. The endpoint returns the created video.

Actual multipart upload, file validation, transcoding, HLS generation, and
Cloudflare R2 integration are not implemented in the current route.

## 10. Feed flow in the frontend

The main frontend entry point renders `App`, which currently renders
`FeedProvider` and `FeedScreen`.

The feed flow is:

1. `FeedProvider` owns the reducer-backed feed state.
2. `useFeed` loads the first batch when the state is empty.
3. `feedService.loadBatch` either returns mock data or calls the backend.
4. `feedApi.fetchBatch` builds cursor and limit query parameters.
5. `apiClient` performs the HTTP request and normalizes the response.
6. The reducer removes duplicate video IDs and caps memory at 50 videos.
7. `FeedScreen` displays the current video, metadata, actions, and navigation.
8. Near the end of the loaded list, `useFeed` prefetches another batch.

The current setting is `USE_MOCK_FEED = false`, so the frontend attempts to use
the backend feed endpoint. The fallback path still exists for development.

## 11. Video playback flow

`VideoPlayer` uses the stream URL from the video object:

1. Native HLS playback is used when the browser supports it.
2. Otherwise, `hls.js` is used when supported.
3. The media element is muted, looped, and configured for inline playback.
4. React effects pause or start playback when the selected video changes.
5. HLS resources are destroyed during cleanup.

The backend currently does not provide a complete media-serving or transcoding
pipeline, so playback depends on valid existing stream URLs.

## 12. Telemetry flow

The frontend records `view`, `like`, `skip`, and `watch_time` events.

1. `FeedScreen` records a view when the current video changes.
2. User actions record likes and other telemetry through `useTelemetry`.
3. `TelemetryService` buffers events in memory.
4. Very short `watch_time` events are discarded.
5. Once the batch limit is reached, events are sent to
   `POST /api/telemetry/batch`.
6. The backend service attempts to persist each event and returns an accepted
   count.

The current backend repository still contains legacy table/query references and
an anonymous fallback user. This must be aligned with the current schema and
JWT identity before telemetry is production-ready.

## 13. Database model

The migration currently creates:

- `users`: Google identity, profile information, role, ban state, and timestamps.
- `refresh_tokens`: hashed refresh tokens, expiry, and revocation state.
- `videos`: video metadata, creator relation, processing status, media keys,
  counters, and timestamps.

The `videos.creator_id` and `refresh_tokens.user_id` columns reference
`users.id`. Foreign-key enforcement is enabled when the pool is initialized.

## 14. Error handling and infrastructure

- Domain errors are represented by `AppError` and sub-errors.
- Authentication errors map to HTTP 401 or 403.
- Storage validation errors map to HTTP 4xx responses.
- Unexpected errors are logged and returned as a generic HTTP 500 response.
- Tower tracing logs requests.
- Requests exceeding 30 seconds are returned as timeout responses.
- CORS currently allows `http://localhost:5173` and common API methods.

## 15. Current implementation status

### Implemented or substantially present

- React/Vite frontend shell and feed UI.
- Feed reducer, pagination state, prefetch, and mock-data mode.
- HLS video-player component.
- Rust/Axum server bootstrap.
- SQLite pool and migration startup.
- Google ID-token validation path.
- JWT creation and validation.
- Refresh-token hashing and rotation.
- JWT middleware with `Extension<Uuid>` propagation.
- Initial upload record creation.
- Telemetry buffering on the frontend.
- Basic frontend unit tests for feed state, telemetry buffering, and debounce.

### Incomplete or currently broken

- Several frontend auth, profile, comments, and upload feature files exist as
  scaffolding but are not wired into the rendered application.
- `AppRoutes` and `ProtectedRoute` are not currently used by `App`.
- The frontend API client does not automatically attach the JWT or refresh it.
- Feed API fallback paths and backend route names are inconsistent.
- Backend content and telemetry handler modules are empty or missing the
  functions referenced by their routes.
- OpenAPI references old module names and types that no longer exist.
- Telemetry persistence references a legacy `upload` table instead of the
  current `videos` table.
- SQLx compile-time metadata/schema is inconsistent with the migration.
- The backend does not currently compile cleanly.
- The upload route stores metadata only; binary upload and processing are absent.
- Health and Swagger are currently protected, which is often inconvenient for
  monitoring and API exploration.
- The refresh-cookie configuration uses `Secure`, which prevents the cookie from
  being sent over plain local HTTP.

## 16. Recommended order for finishing the system

1. Make the backend compile by aligning handlers, modules, OpenAPI references,
   SQLx metadata, and migration/table names.
2. Implement the feed and discover handlers against the `videos` table.
3. Implement the telemetry handler and use the authenticated JWT subject instead
   of the anonymous fallback user.
4. Decide whether health and Swagger should remain protected; normally health is
   public and Swagger is protected or disabled in production.
5. Add a frontend auth provider that stores the access token in memory and adds
   `Authorization: Bearer ...` to protected requests.
6. Add refresh-on-401 behavior through the refresh cookie.
7. Wire the existing route and feature scaffolding into `App`.
8. Implement multipart upload, storage validation, transcoding, HLS output, and
   media delivery.
9. Add backend integration tests for every protected endpoint:
   no token, malformed token, expired token, valid token, and wrong subject.
10. Run frontend tests/build and backend formatting/checks in CI.

## 17. Local development commands

Frontend:

```bash
cd frontend
npm install
npm run dev
npm run test
npm run build
npm run lint
```

Backend:

```bash
cd backend
cargo fmt
cargo check
cargo run
```

The backend requires the environment values used by `Config`, especially the
database URL, JWT secret, base directory, Google client ID, and token lifetimes.
The development JWT secret must never be reused in production.

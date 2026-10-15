# Eraser diagram prompt

Use this prompt in RustRover's AI Assistant after the Eraser MCP server is
connected and OAuth authorization has completed:

```text
Analyze the complete Swipe project in the current workspace and create a
professional, highly detailed Eraser flowchart named "Swipe - Complete
Application Flow".

Use a left-to-right layout with clearly separated containers or swimlanes:

1. Frontend
2. HTTP/API boundary
3. Backend startup and Axum routing
4. Authentication and JWT security
5. Feature handlers and services
6. SQLite database
7. Local storage and media pipeline
8. External services
9. Incomplete or broken integrations

Start the diagram at backend/src/main.rs::main and show every step in order:

- load dotenv configuration
- Config::from_env
- read host, port, database URL, JWT secret, base directory, Google client ID,
  and token lifetimes
- create storage and upload directories
- db::init_db_pool
- open SQLite pool
- enable SQLite foreign keys
- run migrations
- create google_oauth::AsyncClient
- construct AppState
- create public auth routes
- create protected video, feed, and telemetry routes
- attach require_jwt to protected routes
- attach CORS, tracing, and timeout middleware
- bind 0.0.0.0:8000
- start axum::serve

Then show the request decision flow:

- incoming request
- route matching
- public auth route versus protected route
- read Authorization header
- require Bearer access token
- missing or malformed token -> HTTP 401
- validate JWT signature and exp using core/security.rs
- invalid or expired token -> HTTP 401
- parse claims.sub as UUID
- insert Extension<Uuid>
- call the selected feature handler
- service layer
- repository layer
- SQLite query
- JSON response

Create a complete Google login sub-flow with exact file paths and functions:

- POST /api/auth/google
- auth/routes.rs::router
- auth/handler.rs::google_login
- auth/service.rs::authenticate_google_user
- google_client.validate_id_token
- auth/repository.rs::get_or_create_user
- users INSERT or UPDATE
- security::create_access_token
- security::create_refresh_token
- security::hash_token
- auth/repository.rs::save_refresh_token
- HttpOnly refresh_token cookie
- JSON access token response

Create a complete refresh sub-flow:

- POST /api/auth/refresh
- read refresh_token cookie
- hash cookie value
- find active token hash
- check revoked = 0 and expiration
- reject invalid or revoked token with HTTP 401
- revoke old token
- create replacement access token
- create replacement refresh token
- save replacement hash
- set replacement cookie
- return access token

Create a complete feed sub-flow:

- frontend/src/main.tsx
- frontend/src/App.tsx
- FeedProvider
- FeedScreen
- useFeed
- feedService.loadBatch
- USE_MOCK_FEED decision
- feedApi.fetchBatch
- apiClient.get
- GET /api/feed?cursor=...&limit=...
- JWT middleware
- backend feed handler
- feed service
- database query for ready videos
- FeedResponse
- feed reducer
- duplicate removal
- 50-video memory cap
- current video rendering
- prefetch when three videos remain

Create a complete video playback sub-flow:

- current video selected by useCurrentVideo
- VideoPlayer
- native HLS support decision
- hls.js fallback
- stream URL
- poster thumbnail
- autoplay/pause handling
- cleanup and HLS destruction

Create a complete upload sub-flow:

- authenticated frontend upload action
- POST /api/videos/
- JWT validation
- upload handler
- State<AppState>
- Extension<Uuid> as creator_id
- UploadVideoRequest JSON
- upload service
- Video with pending status
- upload repository
- INSERT INTO videos
- HTTP 201 response

Clearly mark that the current endpoint stores metadata and a storage key only.
Show the missing future steps separately:

- multipart binary upload
- storage validation
- Cloudflare R2 upload
- transcoding
- HLS generation
- thumbnail generation
- media delivery

Create a telemetry sub-flow:

- FeedScreen video change or user action
- useTelemetry
- TelemetryService.track
- in-memory buffer
- watch_time threshold filter
- batch-size decision
- flush
- telemetryApi.sendBatch
- POST /api/telemetry/batch
- JWT middleware
- telemetry handler
- telemetry service
- telemetry repository
- telemetry_events database write

Create a database section with these tables and relationships:

- users
- refresh_tokens -> users.id
- videos -> users.id through creator_id
- telemetry_events -> users and videos, but mark this relationship as currently
  inconsistent if the repository references a legacy table

Use colors consistently:

- blue: frontend
- purple: backend
- red: authentication/security
- green: database
- orange: external services
- gray: middleware/infrastructure
- yellow: incomplete or broken implementation

For every important node include:

- exact file path
- exact function, method, route, or table name
- HTTP method and route when applicable
- input and output shape when known

Use solid arrows for currently implemented calls and dashed red arrows for
planned, missing, or broken calls. Add explicit error branches for 401, 403,
404, timeout, database failure, and generic 500 responses.

Do not invent handlers, routes, tables, or frontend integrations. If a route is
referenced in code but its handler is missing, show it as a yellow broken node
with the label "Referenced but not implemented".
```

The source of truth for this prompt is `PROJECT_WORKFLOW.md`. The prompt is
intentionally explicit so Eraser can create a useful diagram without guessing
the architecture.

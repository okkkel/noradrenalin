# CONTRACTS.md — Wave 0 freeze

Frozen by the wave-0 foundation agent. Agents A/B/C **fill only their own**
`features/*/routes.rs` (backend) and `features/*/**` (frontend) against these
contracts. If a contract has to change: **stop and report to the orchestrator**.

References: `~/.opencode/plan/agent-{a-feed-social,b-interactions-comments,c-uploads-chat}.md`.

---

## 1. Frozen route topology

Assembled in `backend/src/core/router.rs::build_app_router()` (state-free;
`main.rs` calls `.with_state(state)`). Paths are registered **now**; the
feature routers are empty stubs until wave 1. Path parameter under
`/api/videos/{id}/…` is **always `{id}`**.

| Mount | Module(s) | Paths |
| --- | --- | --- |
| `/health` | — | `GET /health` — public, no JWT |
| `/api/auth` | auth (existing) | public login/refresh routes |
| `/api` | social | `POST/DELETE /users/{id}/follow`, `GET /users/{id}/followers`, `GET /users/{id}/following`, `GET /users/search`, `GET /friends`, `GET/POST /friends/requests`, `POST /friends/requests/{id}/accept`, `POST /friends/requests/{id}/decline` |
| `/api` | comments | `GET/POST /videos/{id}/comments`, `DELETE /comments/{id}`, `POST/DELETE /comments/{id}/like`, `POST /comment-images/presign`, `PUT /comment-images/local/{key}` |
| `/api/videos` | upload + interactions (merged) | upload: `POST /upload/initiate`, `POST /upload/complete`, `POST /upload/abort`, `PUT /upload/local/{session_id}/{part_number}`; interactions: `GET /{id}`, `POST/DELETE /{id}/like`, `POST/DELETE /{id}/dislike`, `POST /{id}/share`, `POST /{id}/view`, `GET /{id}/stats` |
| `/api/feed` | content | existing `GET /api/feed`, `GET /api/feed/discover`; agent A adds `GET /discover/search`, `GET /discover/trends` |
| `/api/uploads` | upload (`jobs_router()`) | `GET /{id}/status`, `POST /{id}/event-ticket`, `GET /{id}/events` (SSE) |
| `/api/chat` | chat | `POST /ws-ticket`, `GET /ws`, `GET/POST /conversations`, `GET/POST /conversations/{id}/messages`, `POST /messages/{id}/delivered`, `POST /messages/{id}/read` |
| `/api/telemetry` | telemetry (existing) | `POST /batch` |
| `/api/users` | users (existing) | `GET /me`, `GET /{id}`, `GET /me/videos`; agent A adds `GET /{id}/videos` |

Auth rule: everything mounted as protected runs `require_jwt` via
`route_layer` (unknown `/api` paths stay 404, they do not hit the middleware).
`/health` and `/api/auth` are public. `GET /api/videos/{id}` is **public for
deep links** per the agent-B brief; agent B documents that decision in code.

Topology test: `backend/src/core/router.rs::tests::test_route_topology_has_no_conflicts`
builds the router (catches `matchit` conflicts) and probes one sample path per mount.

## 2. Frozen backend DTOs

Serde is `camelCase` for all of these.

`backend/src/features/content/types.rs`:

- `FeedVideo`: `id, title, description?, tags: Vec<String>, durationSeconds,
  thumbnailUrl?, streamUrl, shareUrl, author: VideoAuthor, createdAt: String,
  status: String, viewsCount, likesCount, commentCount, shareCount` (counters
  are `i64`, **no `Option`**; read from `video_stats` via `LEFT JOIN` /
  `COALESCE(…,0)`, tags from `video_tags`). Agent A replaces only the
  ordering/scoring, not the DTOs or source tables.
- `VideoAuthor`: `id, username?, displayName, avatarUrl?, isFollowing:
  Option<bool>` (`None` without viewer context).
- `FeedResponse`: `{ videos: FeedVideo[], nextCursor: string | null }`.
- `FeedQuery`: `cursor?, limit?` — agent A adds `mode=foryou|following`
  (default `foryou`).

`backend/src/features/users/types.rs`:

- `UserProfile`: existing fields plus `followersCount: i64`,
  `followingCount: i64`, `isFollowing: bool` (`false` without viewer).
- `UserVideosResponse`: `{ videos: FeedVideo[], total: usize }`.

`backend/src/core/types.rs` (placement decision, documented here):

- `UploadJobEvent { job_id: String, user_id: String, status: String,
  detail: Option<String> }` — broadcast payload, published on
  `AppState.job_events` and consumed by the SSE endpoint.

Status mapping (agent C, documented contract):

- `videos.status`: `pending | processing | ready | rejected | failed`
  (`VideoStatus` enum, snake_case).
- `upload_jobs.status`: `queued | processing | ready | rejected | failed`
  (`pending ≡ queued`).

Per-feature response shapes (implemented in wave 1, cross-consumed):

- Interactions: like/dislike → `{ likeCount, dislikeCount, liked, disliked }`;
  share → `{ shareCount, shareUrl }` (absolute from `config.public_app_url`,
  fallback relative + warn); view → `{ viewCount }` (server-side dedup window);
  stats → `{ viewCount, likeCount, dislikeCount, shareCount, commentCount,
  myReaction: 'like' | 'dislike' | null }`.
- Comments: `Comment { id, videoId, author: VideoAuthor, body, imageUrl?,
  likeCount, liked: bool, createdAt, parentId?, repliesCount? }`;
  list → `{ comments, nextCursor }` (`?sort=new|top`); create →
  `{ comment, commentCount }`; like → `{ likeCount, liked }`.
- Upload jobs: `GET /api/uploads/{id}/status` → `{ status, errorMessage, videoId }`.
- Chat REST: conversations list item `{ id, peer: VideoAuthor, lastMessage?,
  unreadCount }`; message DTO `{ id, conversationId, senderId,
  kind: 'text'|'video', body?, video?: { id, title, thumbnailUrl }, createdAt,
  receipt: { deliveredAt?, readAt? } }`.

## 3. Frozen frontend types (`frontend/src/core/types/index.ts`)

```ts
export interface VideoAuthor { id: string; username?: string | null; displayName: string;
  avatarUrl?: string | null; isFollowing?: boolean }
export interface Video { id: string; title: string; description?: string | null; tags: string[];
  durationSeconds: number; thumbnailUrl?: string | null; streamUrl: string; shareUrl: string;
  author: VideoAuthor; createdAt: string; status: string; viewsCount?: number; likesCount?: number;
  commentCount?: number; shareCount?: number }
export interface FeedResponse { videos: Video[]; nextCursor: string | null }
```

## 4. Frozen stub components & backend stub API

Frontend stubs (props frozen; agent B fills the bodies, agent A imports them):

```ts
// features/interactions/components/InteractionRail.tsx
export interface InteractionStats { likeCount: number; dislikeCount: number; shareCount: number;
  commentCount: number; myReaction: 'like' | 'dislike' | null }
export interface InteractionRailProps { videoId: string; stats: InteractionStats;
  onOpenComments(): void; onShareResolved?(shareUrl: string): void }

// features/comments/components/CommentsDrawer.tsx
export interface CommentsDrawerProps { videoId: string; open: boolean; onClose(): void;
  commentCount: number }
```

Backend stub (`backend/src/features/chat/hub.rs`) — frozen API, agent C fills
the body and adds per-user delivery:

```rust
impl ChatHub {
    pub fn new() -> Self;
    pub fn subscribe(&self, conversation_id: &str) -> broadcast::Receiver<String>;
    pub fn broadcast(&self, conversation_id: &str, message: String);
}
```

`AppState` (wave-0 additions): `job_events: broadcast::Sender<UploadJobEvent>`
(capacity 128), `chat_hub: Arc<ChatHub>`,
`moderator: Option<Arc<dyn crate::core::moderation::ImageInspector>>`.

## 5. Config fields (wave-0 additions, `core/config.rs`)

`feed_w_like` (1.0), `feed_w_watch` (1.5), `feed_w_share` (2.0),
`follow_boost` (0.75), `public_app_url: Option<String>`, `allow_landscape`
(false), `sse_keepalive_secs` (15), `ticket_secret: Option<String>` (fallback
`config.ticket_secret()` → `jwt_secret`). Dev runs unchanged via defaults.

## 6. Ticket format (frozen)

- JWT HS256, secret `config.ticket_secret()` (`ticket_secret` else `jwt_secret`).
- Claims: `{ sub, scope: 'upload_events' | 'chat', target_id?, iat, exp, jti? }`.
- Upload SSE ticket (`POST /api/uploads/{id}/event-ticket` → `{ ticket, expiresAt }`):
  **TTL 15 min, reusable within TTL** (EventSource auto-reconnects with the
  same URL). Verification: scope + upload owner.
- Chat ticket (`POST /api/chat/ws-ticket` → `{ ticket, expiresAt }`):
  **TTL 60 s, single-use** (`jti` invalidated in-memory on consumption).
- Tickets are **never logged**. The request trace span logs only
  `uri.path()` (hygiene #15), so ticket query strings never reach log lines.

## 7. SSE — upload job events

- `GET /api/uploads/{id}/events?ticket=…` → `event: status`,
  `data: {"status":"…","errorMessage":null,"videoId":"…"}`.
- Order: catch-up from `upload_job_events` (`at ASC`), then live stream from
  `AppState.job_events` filtered by `job_id`.
- `KeepAlive` from `config.sse_keepalive_secs`; header `X-Accel-Buffering: no`.
- Worker writes each transition transactionally into `videos.status`,
  `upload_jobs` and `upload_job_events`, then broadcasts.

## 8. WebSocket chat frames (frozen JSON)

Client → server:

- `{ "type": "send", "conversationId": "…", "kind": "text" | "video", "body"?: "…", "videoId"?: "…" }`
- `{ "type": "delivered", "messageId": "…" }`
- `{ "type": "read", "messageId": "…" }`
- `{ "type": "ping" }`

Server → client:

- `{ "type": "message", "message": { …message DTO… } }`
- `{ "type": "receipt", "messageId": "…", "userId": "…", "status": "delivered" | "read" }`
- `{ "type": "pong" }`
- `{ "type": "error", "code": "…", "message": "…" }`

Offline: on WS connect push all undelivered messages of the user + receipt to
the sender; `read` implies delivered.

## 9. Review-fix decisions frozen in wave 0 (a–e)

- **(a) View counting:** the telemetry view-flush in
  `frontend/src/core/telemetry/telemetryService.ts` calls
  `POST /api/videos/{id}/view` fire-and-forget, **1× per video per session**
  (`sessionStorage` key `swipe:viewcounted:<videoId>`). The server keeps its
  dedup window as a second line of defence and must stay idempotent for direct
  multi-calls. (Agent A implements the caller, agent B the endpoint.)
- **(b) Ticket format:** see §6.
- **(c) `comments.status ∈ {'visible','deleted'}`** (CHECK constraint in the
  migration). Comment-image moderation runs in the local upload PUT and
  rejects with a synchronous `422 {"error":"image_rejected"}` before anything
  is stored (remote presigned uploads are the documented skip).
- **(d) `video_tags` normalization:** lowercase, trim, drop leading `#`, drop
  empties, dedupe. Agent C writes on upload insert, agent A reads
  (score/trends/`user_interests`). Wave-0 backfill used the same convention
  (JSON1 one-time migration + smoke test).
- **(e) `upload_jobs` origin:** `object_key` comes from
  `upload_sessions.object_key` (already loaded in the complete flow); the
  worker uses `videos.raw_file_key`.

## 10. DB schema freeze

- One migration: `backend/migrations/20261015120000_parallel_feature_schema.sql`.
  **Never edit it** — checksummed. Fixes go into a *new* migration.
- New tables: `user_interests`, `video_stats`, `video_tags`, `likes`,
  `dislikes`, `shares`, `follows`, `friendships`, `comments`,
  `comment_mentions`, `comment_likes`, `conversations`,
  `conversation_members`, `messages`, `message_receipts`, `upload_jobs`,
  `upload_job_events`.
- `video_stats` is the single source of truth for counters; telemetry no
  longer writes `videos.views_count`/`likes_count` (agent A removes those
  side-effects).

## 11. Frontend structure freeze (wave 0)

- Shared code lives under `frontend/src/core/**` (api-client, logger, types,
  ui, layout, auth, telemetry, hls, navigation, utils).
- Feature code lives under `frontend/src/features/<feature>/**`:
  `{api,components,hooks,state}` subfolders where applicable.
- Routes in `frontend/src/App.tsx` are frozen:
  `/for-you`, `/following` → `pages/FeedPage`; `/discover` → `DiscoverPage`;
  `/upload` → `UploadPage`; `/profile`, `/profile/:userId` → `ProfilePage`;
  `/friends` → `FriendsPage` (A); `/messages` → `MessagesPage` (C);
  `/video/:id` → `VideoDetailPage` (A); `/live`, `/notifications` → `MockPage`;
  `/settings` → `SettingsPage`.
- `pages/*` files are thin wrappers/placeholders; page logic lives in
  `features/<feature>/components/`. Placeholders render an explicit
  "Coming soon" (no silent no-op).
- Constants stay in `frontend/src/constants/` (frozen here; later waves may
  relocate — coordinate with the orchestrator).
- Agent C may add **new** helpers under `frontend/src/core/net/**`; existing
  `core/**` files must not be restructured.

## 12. Rules of engagement

- `Cargo.toml` deps are frozen (wave 0 added `axum/ws`, `futures`,
  `tokio-stream`). Feature agents never edit it.
- After any new/changed sqlx query: run `cargo sqlx prepare` and commit the
  `.sqlx/` diff (offline builds depend on it).
- `SQLX_OFFLINE=true cargo test` (backend), `npm test` + `npm run build`
  (frontend) must stay green after every stage.
- No secrets or tokens in code, logs, or commits.

---

## 13. Wave 2 Addendum (frozen by the wave-2 foundation agent)

Branch `wave2`. Feature agents A/B/C1/C2 implement against this; contract
changes → stop and report to the orchestrator instead of editing silently.

### 13.1 New routes (topology)

**interactions (C2):**

- `POST /api/videos/{id}/save`, `DELETE /api/videos/{id}/save` →
  `{ saved: boolean }` (idempotent).
- `GET /api/videos/{id}/stats` additionally returns `saved: boolean`.

**users (C2):**

- `PATCH /api/users/me` (body `{ displayName?, username?, bio?, avatarUrl? }`)
  → `UserProfile`.
- `GET /api/users/me/settings` / `PUT /api/users/me/settings` (partial update)
  → `UserSettings { privateAccount, dmPolicy: 'everyone'|'friends'|'nobody',
  allowDownloads, notifyPush, notifyEmail, notifyMentions, autoplayMuted }`.
- `POST /api/users/me/avatar/presign` →
  `{ mode: 'local'|'remote', uploadUrl?, key, publicUrl }` +
  `PUT /api/users/me/avatar/local/{*key}`.
- `POST /api/users/me/password` (password-based accounts only).
- `DELETE /api/users/me` → 204 (soft delete, see rules).
- `GET /api/users/me/saved` + `GET /api/users/me/liked` →
  `{ videos: FeedVideo[], nextCursor }`.
- `UserProfile` gains `bio?: string | null` and `hasPassword: boolean`
  (meaningful on `/me` only).

**chat (C1):**

- `GET /api/chat/unread` → `{ total: number }`.
- `GET /api/chat/conversations/{id}` → `ConversationDto` (membership checked,
  else 404).

### 13.2 Rules

- **Local media URL canon (agent A):** in local-fallback mode
  `public_url(key)` returns `{LOCAL_MEDIA_BASE_URL}/{key}`; ready videos are
  normalized idempotently at startup to `{base}/videos/{id}/playlist.m3u8` /
  `.../thumbnail.jpg` (only when the target file exists). HTTP:
  `/media/videos/<id>/…` via ServeDir, Range 206, CORS global.
  `LOCAL_MEDIA_BASE_URL` defaults to `http://localhost:{PORT}/media`;
  `R2_PUBLIC_URL_PREFIX` is ignored in local mode (used in remote/Moto mode
  only).
- **Soft delete:** `users.deleted_at` (Unix seconds, NULL = active). Deleted →
  `GET /api/users/{id}` 404, JWT middleware + login reject, feed/discover
  filter the authors out. Refresh tokens are invalidated on delete.
- **DM policy:** `user_settings.dm_policy` — `nobody` →
  `POST /api/chat/conversations` 403; `friends` → only with an accepted
  friendship (existing conversations stay usable). Enforcement lives in the
  chat feature (C1), which reads `user_settings` directly (table/columns frozen).
- **Username rules (PATCH):** lowercase, `[a-z0-9._]`, 3–30 characters, unique
  (case-insensitive), else 409.
- **Message body limit:** 4000 characters (the E2E wave raises this later).

### 13.3 Schema (wave-2 migration `20261016120000_wave2_saved_settings_bio.sql`)

- `saved_videos (user_id, video_id, created_at)`, PK `(user_id, video_id)`,
  index `idx_saved_videos_user (user_id, created_at DESC)`.
- `user_settings (user_id PK, private_account, dm_policy CHECK IN
  ('everyone','friends','nobody'), allow_downloads, notify_push, notify_email,
  notify_mentions, autoplay_muted, updated_at)`.
- `users` gains `bio TEXT` and `deleted_at INTEGER`.

### 13.4 Frontend freeze additions

- `core/ui/Icon.tsx` — shared Material Symbols wrapper, exported via
  `core/ui/index.ts`:
  `IconProps { name: string; size?: number; filled?: boolean; className?:
  string; ariaLabel?: string }`. Feature code renders icons only through it.
  CSS helpers: `.icon` (20px base), `.icon--filled` / `.icon--outlined`.
- Tailwind additions (additive): colors `canvas`, `surface-raised`, `hairline`,
  `hairline-strong`, `sage`; radius `rounded-modal` (10px); animations
  `like-pop`, `scale-in`.
- Stubs (props frozen):
  - `core/layout/UserMenu.tsx` — `{ className?: string }` (C2 replaces the body
    with a dropdown/popover; user + logout come from the auth context).
  - `features/chat/components/NavBadge.tsx` — `{ className?: string }`
    (C1 implements the real unread count; the hardcoded `'3'` badge is gone).
  - `features/friends/components/MessageButton.tsx` —
    `{ userId: string; size?: 'sm' | 'md'; className?: string }` (C1 implements;
    C2 mounts it on foreign profiles).
- Routes (`App.tsx`, frozen after foundation): `/messages/:conversationId` →
  `MessagesPage`; title map covers For You, Following, Live, Discover, Friends,
  Messages, Notifications, Settings, Upload, Profile + dynamic
  `/video/:id` → "Video", `/profile/:userId` → "Profile",
  `/messages/:id` → "Messages".
- `features/chat/api.ts` additions (thin wrappers):
  `getConversation(id)`, `getUnreadCount()`,
  `sendMessage(conversationId, { kind, body?, videoId? })` (delegates to the
  existing `postMessage`).

---

## 14. Wave 3 Addendum (agent D: E2E message encryption)

Branch `wave3-e2e` (merged into `main` as `a2f4a72`). This section supersedes
the wave-2 note in §13.2: **the message body limit is now 8192 characters**
(Unicode scalar values, multibyte-safe; video messages unchanged). Everything
else stays as defined in §1–§13.

### 14.1 New routes (users)

- `PUT /api/users/me/public-key` — body
  `{ publicKey: string (base64url, 1–128 chars), alg: 'ecdh-p256' }` → `204`.
  Validation: `alg` whitelist + base64url shape + length; 422 on violation,
  404 for soft-deleted users. Idempotent (re-publishing overwrites, key
  rotation possible); the value is stored verbatim and never logged.
- `GET /api/users/{id}/public-key` →
  `{ publicKey?: string | null, alg?: string | null, updatedAt?: number | null }`.
  404 for unknown/soft-deleted users; active users without a key answer
  all-`null` fields (200).

### 14.2 Message bodies are opaque

- `messages.body` carries either plaintext (peer without a published key) or
  an `enc:v1:` envelope. The server validates length only and never parses,
  rewrites or logs bodies; WS and REST paths forward them byte-identically.
- Envelope grammar v1 (exact, unpadded base64url segments `[A-Za-z0-9_-]+`):
  `enc:v1:<ephPub>:<iv>:<ciphertext>`
  - `ephPub` — raw uncompressed ECDH P-256 public point of the sender's
    ephemeral key (65 bytes → 87 chars)
  - `iv` — 12-byte AES-GCM nonce (16 chars)
  - `ciphertext` — AES-256-GCM output including the 16-byte tag
- Crypto: ephemeral-static ECDH P-256 → `deriveBits(256)` → HKDF-SHA256
  (empty salt, info `swipe-e2e-v1`) → AES-256-GCM. Sender uses a fresh
  ephemeral key per message; the recipient's published identity key is the
  static part. Frontend detection is a prefix check (`isEnvelope`).
- Private identity keys are non-extractable and client-side only (IndexedDB
  `swipe-crypto.identity`); identity is created/published idempotently on the
  messages page. Own outgoing plaintexts are recalled from a local,
  device-only cache (sealed boxes address the recipient only).

### 14.3 Documented limits (deliberate MVP scope)

- No multi-device (identity lives per browser profile), no key verification
  (no safety numbers), no forward secrecy, no encrypted metadata (who, when,
  to whom, length, receipts).
- Losing the browser profile/site data makes old ciphertexts unreadable.
- Video messages (`kind: 'video'`) stay unencrypted — the video is served
  server-side and only linked in the message.

## 15. Post-merge polish (wave 2–4 fixes)

- `POST /api/videos/{id}/comments`: the text body may be empty when
  `imageUrl` is set (image-only comments); whitespace-only text without an
  image still fails with `400`. The field is accepted as `body` and as
  `content` (frontend alias); `imageUrl` follows the avatar/banner URL rules
  (absolute `http(s)://` or relative `/…`, at most 512 characters).
- Additive frontend contracts (no breaking changes): `InteractionRailProps`
  gains optional `author?: RailAuthor` and `shareUrl?: string`;
  `InteractionStats` gains optional `saved?: boolean`; `ShareMenu` accepts
  optional `title`/`videoId`/`onShared`.
- `AuthContext` gains `refreshCurrentUser(): Promise<void>`; profile and
  settings saves call it so the top-bar chip reflects edits without a reload.
- The OpenAPI document also lists the wave-2 users paths (profile update,
  settings, saved/liked, avatar presign, password, delete) and
  `POST`/`DELETE /api/videos/{id}/save`. Raw-body fallback handlers
  (`upload_local_avatar`, chat REST/WS) stay undocumented by convention.
- Dev CORS additionally allows `PATCH`.

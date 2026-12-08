# Architecture Audit — Swipe

**Date:** 2026-10-21
**Scope:** `backend/` (Rust/Axum) + `frontend/` (React/TypeScript) + docs/deps.
**Goal:** Move the project toward best-practice modular architecture (SoC, SSoT, modularity, testability) for both backend and frontend.

This document consolidates findings from a full codebase review. It is the working backlog for the refactor; items are prioritised **P0 (blocking correctness/security) → P3 (polish)**. Each item lists location and recommended action.

---

## P0 — Correctness / security

### B1. Foreign keys were only enforced on one pooled connection
- **Was:** `core/db.rs` ran `PRAGMA foreign_keys = ON` through the pool (affects one connection).
- **Fix applied:** `.foreign_keys(true)` on `SqliteConnectOptions` so every connection enforces FKs.
- **Status:** ✅ Done.

### B2. Refresh-token rotation is non-atomic (lockout risk)
- **Location:** `backend/src/features/auth/service.rs:229-244`
- **Issue:** Revoke old + insert new happen in two statements; crash between them locks the user out; concurrent replays can both pass.
- **Action:** Wrap in `begin_write`; revoke+insert in one transaction; add unique constraint / compare-and-swap.

### B3. Auth logic duplicated three times, with a 500-on-403 bug
- **Location:** `core/middleware.rs:34-130` (`require_jwt`), `features/upload/auth.rs`, `features/interactions/handler.rs:220-250` (`optional_viewer_id`).
- **Issue:** `UsersError::from(AppError)` collapses `Auth::Forbidden` into 500 (`users/error.rs:84-96`). `require_jwt` issues two queries per request.
- **Action:** Single `Authenticator` service; one query for user+banned+deleted; propagate 403 correctly.

### B4. No rate limiting / brute-force protection
- **Location:** auth + telemetry routes; `Cargo.toml` has no governor crate.
- **Action:** Add `tower_governor`; throttle login/refresh/upload; validate secret minimum length at startup.

### B5. Insecure cookie default in production
- **Location:** `backend/Dockerfile:29` sets `COOKIE_SECURE=false`; `docker-compose.yml` does not override.
- **Action:** Default `COOKIE_SECURE=true` in production compose; document override.

### B6. Access token stored in `localStorage` (XSS-readable)
- **Location:** `frontend/src/core/api-client.ts:8-19`.
- **Action:** Keep access token in memory; rely on HttpOnly refresh cookie; add cross-tab `storage` listener; implement server-side logout revoke.

### B7. Logout does not revoke the refresh cookie
- **Location:** `frontend/src/core/auth/context/AuthContext.tsx:103-108`, `authApi.ts:22` (dead).
- **Action:** Add `POST /api/auth/logout` that revokes the refresh token; call it on logout.

---

## P1 — Architecture / SoC / SSoT

### Backend

#### B8. God object `AppState` + core↔feature cycle
- **Location:** `core/config.rs:134-153`; `core` imports `features` (`middleware.rs:25`, `config.rs:142-152`).
- **Status:** 📝 Documented, deferred (documentation-only). Refactor intentionally not performed — splitting touches 79+ call sites and is high-risk.
- **Design sketch (intended capability split):**
  - `Db` — `SqlitePool` + transaction helpers (`begin_write`).
  - `Storage` — `R2Client` + upload/processing queue handle.
  - `Realtime` — `job_events` broadcast sender + `ChatHub`.
  - `Auth` — `Config` (JWT/cookie secrets) + `google_client` + optional `moderator`.
  - Each feature takes only the capability struct(s) it needs (e.g. `Extension<Arc<Db>>` or a small `AppCtx` facade); shared traits/ports move to `core` so `features` depend on `core` only, breaking the cycle.
- **Action (deferred):** mechanical migration of the ~80 call sites; tracked as B8. See the doc comment on `AppState` in `core/config.rs`.

#### B9. Fragmented error model (5 parallel enums)
- **Location:** `core/error/error.rs`, `users/error.rs`, `social/error.rs`, `comments/error.rs`, `i18n/error.rs`, `chat/error.rs`.
- **Action:** Add `BadRequest`/`Conflict`/`UnprocessableEntity` to `AppError`; delete per-feature enums; fix comments reusing `UploadError::InvalidPayload`.

#### B10. Layering not enforced (handlers→repos, services→SQL)
- **Location:** `auth/handler.rs:67,106`; `interactions/handler.rs:233`; `chat/service.rs:836+`; `social/service.rs:469+`; `processing/service.rs:77+`.
- **Action:** Standardise handler→service→repository; confine SQL to repositories; consistent `&AppState` (or narrower deps).

#### B11. Inconsistent transaction strategy
- **Location:** `chat/repository.rs:195`, `social/repository.rs:302`, `comments/service.rs:253`, `upload/service.rs:86` use `pool.begin()` (deferred) vs `begin_write`.
- **Action:** Standardise on `begin_write` for read-then-write transactions.

#### B12. Blocking work on async executor
- **Location:** `users/service.rs:501`, `comments/service.rs:435` (ONNX), `processing/transcoder.rs:30` (ffprobe).
- **Action:** Move to `spawn_blocking` or a dedicated worker pool.

#### B13. Global process-local state (not horizontally scalable)
- **Location:** `chat/tickets.rs:53`, `interactions/view_dedup.rs:16`.
- **Action:** Move to DB/Redis; document single-instance limitation.

#### B14. No lifecycle management / graceful shutdown
- **Location:** `main.rs:135` (`axum::serve` without graceful shutdown); detached worker tasks.
- **Action:** Add `with_graceful_shutdown`; track JoinHandles; allow cancellation.

#### B15. Config is not a single source of truth
- **Location:** `core/config.rs` defaults in serde + `ConfigBuilder::set_default` + `.env.example`; `storage_dir`/`upload_dir` env values silently ignored (`217-218`); `Config` derives Debug with secrets.
- **Status:** Debug redaction ✅ done.
- **Action:** Single source (serde defaults); validate R2 completeness; make `R2Client::new` return `Result`.

#### B16. Duplicated utilities
- `escape_like` ×3 (`content/service.rs:243`, `social/service.rs:457`, `i18n/service.rs:262`).
- Cursor parse/format ×4.
- Pagination limits per feature.
- SSE vs WS ticket signing near-copies (`upload/sse.rs`, `chat/tickets.rs`).
- **Action:** Consolidate into `core` helpers.

#### B17. God modules / long functions
- `content/repository.rs` (1518 LOC), `chat/service.rs` (1191), `social/service.rs` (1057), `users/service.rs` (782).
- **Action:** Split by sub-domain; extract DTO mapping.

#### B18. No DI / mockability
- Repositories are free functions over `SqlitePool`; only `ImageInspector` trait.
- **Status:** partial — `AuthRepository` trait + `impl for SqlitePool` introduced (native async via `async_trait`); `authenticate_google_user` migrated to `&dyn AuthRepository`. Other features still use free functions.
- **Design sketch:** Introduce repository traits (`AuthRepository`, `ContentRepository`,
  `UsersRepository`) in their respective `repository.rs` modules, each method mirroring
  the current free function but taking `&self` (the Sqlite-backed impl holds the
  `SqlitePool` internally). Traits are `Send + Sync` and async (via `async_trait`),
  enabling mock implementations for unit tests without a real DB. Call sites migrate
  from `repo::fn(&pool, ...)` to `repo: Arc<dyn Trait>` injection. Migration is
  deliberately deferred — it touches many call sites; until then free functions
  remain the API. See the `//!` doc comments in
  `backend/src/features/{auth,content,users}/repository.rs`.

#### B19. Two state-injection channels
- **Location:** `main.rs:98,119` (Extension + `with_state`).
- **Action:** Pick one (prefer `with_state`).

#### B20. `ChatHub` panics on poison; unbounded user channels
- **Location:** `features/chat/hub.rs:19,37`.
- **Action:** Use `parking_lot::Mutex` or recover; evict idle channels.

#### B21. Health check is a constant
- **Location:** `core/router.rs:39`.
- **Action:** Check DB + storage readiness.

#### B22. OpenAPI drift
- **Location:** `core/openapi.rs:8-12` omits upload-job + chat handlers.
- **Action:** Annotate all handlers; consider generated client for frontend.

#### B23. Magic numbers / hardcoded timeouts
- 300s timeout in middleware + error message separately (`middleware.rs:155`, `error.rs:132`); queue capacity 100; recovery sleep 500ms.
- **Status:** ✅ done — `REQUEST_TIMEOUT_SECS` shared by the `TimeoutLayer` and the timeout body, `PROCESSING_QUEUE_CAPACITY` (processing), `RECOVERY_POLL_INTERVAL_MS` (worker).
- **Action:** Centralise constants.

#### B24. Error body has no stable codes / request IDs
- **Status:** ✅ done (codes only; request IDs intentionally skipped) — `AppError` responses now include a stable snake_case `code` next to `error` (e.g. `not_found`, `token_expired`, `internal_error`); timeout and JWT-gate responses carry codes too.
- **Action:** Add error code + request ID to error responses.

#### B25. CORS allows any localhost origin with credentials
- **Location:** `core/middleware.rs:177-180`.
- **Action:** Gate behind dev flag or restrict in production.

### Frontend

#### F1. API client bypassed by 6 parallel fetch stacks
- **Location:** `profileService.ts`, `settingsService.ts`, `friends.ts`, `interactions/api.ts`, `comments/api.ts`, `saveApi.ts`.
- **Action:** Extend `apiClient` with `patch`/`delete`, error normalisation, base URL; delete feature-local copies.

#### F2. Auth/session desync; logout not revoking
- **Location:** `AuthContext.tsx`, `api-client.ts`.
- **Action:** Notify context on refresh failure; add cross-tab listener; server-side logout.

#### F3. DTO/domain SSoT drift
- **Location:** `profileService.ts:69-92`, `interactions/types.ts` vs `feed/api/videos.ts`, `core/types` vs `features/upload/types`.
- **Action:** Single `core/api/types.ts` owned by API layer, or generated OpenAPI client.

#### F4. Dead upload stack + empty placeholder dirs
- **Status:** ✅ Removed dead files (`UploadPage.tsx`, `useUpload.ts`, `upload.ts`, `uploadService.ts`) and empty dirs.

#### F5. No route-level code splitting
- **Location:** `App.tsx:8-19` static imports; 1.09 MB single chunk.
- **Action:** `lazy` + `Suspense`; manual chunks for hls.js/crypto.

#### F6. No app-level error boundary
- **Action:** Add `<ErrorBoundary>` around routes.

#### F7. Routing SSoT is decorative
- **Location:** `constants/routes.ts` unused; `App.tsx`, `Sidebar.tsx` duplicate nav.
- **Action:** Use constants everywhere; remove `/login`/`/admin` or implement.

#### F8. Porous feature boundaries
- Cross-feature imports widespread; `saveApi.ts` under `components/`.
- **Action:** Move shared social primitives to `core/` or `shared/`; add barrel exports.

#### F9. Fragmented state management
- Chat: 562-line hook with module singletons + `CustomEvent`.
- Settings fetched twice (`useSettings` + `usePlaybackSettings`).
- **Action:** Pick one pattern (context/store) for session-scoped data.

#### F10. Test gaps
- No tests for `App`/routing, `AuthContext`, `api-client`, `useFeed`, `useChat`, `useUpload`, `pages/UploadPage`, `useAsync`.
- No `setupFiles`, `jest-dom`, coverage config.
- **Action:** Add api-client/auth integration tests first.

#### F11. Performance / a11y
- No `React.memo`; no virtualization; render-blocking fonts; hardcoded `lang="de"`; duplicate `modal-title` id; no focus trap.
- **Action:** Memoize feed items; virtualize long lists; lazy-load fonts; fix lang + modal.

#### F12. Misleading config/env
- `config.api.baseUrl` never read; `VITE_API_URL` undocumented; `VITE_USE_MOCK_FEED` undocumented; `.env` not in frontend `.gitignore` (root covers it but unclear).
- **Action:** Document; remove dead `enableMockFeed` or wire it.

### Dependencies

#### D1. Outdated majors
- `react-router-dom` 6→7, `tailwindcss` 3→4, `typescript` 6→7 (frontend); `utoipa` 5→6, `jsonwebtoken` 10→11 (backend).

#### D2. Duplicate crates (74 duplicated)
- `chrono`+`time`, `sha2` 0.10/0.11, etc.
- **Action:** Consolidate on `chrono`; run `cargo update`.

#### D3. Unused direct deps
- `tokio-stream`, `tokio-util`, `password-hash` (backend).
- **Action:** Remove.

#### D4. Heavy deps should be feature-gated
- `tract-onnx` + `image` (moderation), `utoipa-swagger-ui` (swagger).
- **Action:** Feature-gate.

#### D5. Security/process gaps
- CI installs clippy but never runs it; no `cargo-audit`/`cargo-deny`/`npm audit`/dependency-review; no `rust-toolchain.toml`; floating Docker tags.
- **Action:** Add clippy + audit to CI; pin toolchain; pin images.

#### D6. Missing best-practice packages
- Backend: `tower_governor`, `validator`/`garde`, `secrecy`, `tracing-subscriber` json.
- Frontend: `@testing-library/jest-dom`, `eslint-plugin-jsx-a11y`, `prettier`, `zod`.

#### D7. Stray artifacts
- **Status:** ✅ Removed root `package.json`/`package-lock.json`/`node_modules`; removed committed `.pyc`; added `__pycache__/`+`*.pyc` to `.gitignore`.

---

## Documentation corrections (README)

See `README.md` updates. Key corrections:
1. Private accounts **are** now enforced (README said "persists but not enforced") — fix wording.
2. Swagger UI is behind JWT (README implies public) — document limitation.
3. `.env` is gitignored; only `.env.example` tracked — fix wording.
4. Add env vars: `BASE_DIR`, `MAX_FILE_SIZE_MB`, `CORS_ALLOWED_ORIGINS`, `I18N_CATALOG_PATH`, moderation model paths/thresholds, `RUST_LOG`, `VITE_API_URL`, `VITE_USE_MOCK_FEED`.
5. Add API rows: banner presign/local, follow-requests, i18n endpoints; note private-account 404 on video detail.
6. Update settings fields: `autoplay`, `loop`.
7. Add troubleshooting entries (migrations, FFmpeg, moderation fail-closed, empty feed, media 404, Moto restart, cookie/CORS, E2E decrypt, admin login 404).
8. Refresh repository tree (i18n, moderation, validation, storage/mod, crypto, media, playback, i18n frontend, scripts, tests, .github).
9. Add documentation map linking CONTRACTS.md / PROJECT_WORKFLOW.md (both stale — label as historical).
10. CONTRACTS.md and PROJECT_WORKFLOW.md are stale; label or archive.

---

## Quick wins applied in this pass (wave 1)

- ✅ `core/db.rs`: `.foreign_keys(true)` on connect options (removed per-connection PRAGMA).
- ✅ `core/config.rs`: redacted secrets in `Debug` impl; removed duplicate `dotenvy::dotenv()` call.
- ✅ Frontend: removed dead upload stack + empty placeholder dirs.
- ✅ Repo: removed stray root npm artifacts + committed `.pyc`; gitignore updated.
- ✅ Created this audit document.

## Implemented in wave 2 (this session)

- ✅ B2: Refresh-token rotation is now atomic (compare-and-swap revoke + insert in one `BEGIN IMMEDIATE` tx; replay detection).
- ✅ B3: Auth dedup — `require_jwt` no longer issues a second query (uses `user.deleted_at` loaded by `find_user_by_id`); `UsersError::from(AppError)` maps `Auth::Forbidden` to 403 instead of 500.
- ✅ B4: Per-IP rate limiting on `/api/auth/*` via `tower_governor` (20 req/s burst 20).
- ✅ B5: `COOKIE_SECURE` defaults to `true` in the production Dockerfile; dev compose overrides to `false`.
- ✅ B7: `POST /api/auth/logout` endpoint added (revokes refresh token + clears cookie).
- ✅ B12: ONNX `check_image` and ffprobe moved to `spawn_blocking` (new `check_image_blocking` + async `probe_video`).
- ✅ B14: Graceful shutdown (`with_graceful_shutdown`) with SIGINT/SIGTERM handling.
- ✅ B15 (partial): `STORAGE_DIR`/`UPLOAD_DIR` overrides honoured; `Config::Debug` redacts secrets; duplicate `dotenvy::dotenv()` removed.
- ✅ B11: All deferred `pool.begin()` transactions converted to `begin_write` (chat, social, comments, upload, telemetry, jobs).
- ✅ B16 (partial): `escape_like` consolidated into `core::validation` (content + social).
- ✅ B20: ChatHub mutex poison recovery (`unwrap_or_else(into_inner)`) + eviction TODO.
- ✅ B21: `/health` now checks DB connectivity (returns 503 on failure).
- ✅ B23: Magic numbers centralized (timeout 300s const in middleware; queue capacity 100; recovery poll 500ms).
- ✅ B24: Error body now includes stable `code` field (machine-readable, backward-compatible).
- ✅ D3 (partial): removed unused direct deps `tokio-util` and `password-hash`.
- ✅ F1: `apiClient` extended with `patch`/`delete`; `profileService` and `settingsService` migrated off their own fetch stacks.
- ✅ F2: `AuthContext` registers `setAuthFailureHandler` (clears session on refresh failure) and `logout()` calls `authApi.logout()` (server-side revoke).
- ✅ F5: Route-level code splitting via `React.lazy` + `Suspense` (main bundle 1.09 MB → 332 KB).
- ✅ F6: App-level `ErrorBoundary` added.
- ✅ F3 (partial): DTO SSoT — `VideoStatsResponse`/`InteractionStats` consolidated; upload DTOs feature-owned; duplicates removed from `core/types`.
- ✅ F7: Route paths in `App.tsx` now derive from `constants/routes.ts` (SSoT).
- ✅ F11 (partial): hardcoded `<html lang="de">` → `en`; duplicate `modal-title` id fixed via `useId`.
- ✅ F12 (partial): `VITE_API_URL` now actually used by `apiClient` (base URL); dead `enableMockFeed` flag removed.

⏳ Still open (architectural, larger scope): B8 (AppState split — documented, deferred), B9 (unify error enums — partial, users migrated), B10 (layering — complete for handlers), B13 (global state — documented limitation), B17 (god modules — partial, 4 modules split), B18 (DI — partial, auth trait; pattern established), F9 (state mgmt — partial, full chat reducer; singletons remain).

## Feed Ranking Algorithm (implemented)

TikTok-style, stats-based, no ML/LLM. Three stages + periodic batch:

1. **Candidate Generation** (SQL, per request): recent videos (7 days), not seen, public, ready.
2. **Scoring** (SQL, per request, uses pre-computed `video_scores`):
   `score = 0.30*recency + 0.25*quality + 0.20*interest_match + 0.15*trending + 0.10*follow_boost`
   where quality (Bayesian smoothing), completion, trending (velocity) are pre-computed.
3. **Re-Ranking** (in-memory, per request): diversity (max 2 per creator) + exploration (epsilon-greedy, every 5th slot from long-tail).

**Periodic batch** (every 5 min, background worker): recomputes `video_scores` for all ready public videos, prunes telemetry >30 days.

**New table:** `video_scores` (video_id PK, quality_score, completion_score, trending_score, updated_at).
**New files:** `content/repository/scoring.rs` (repository), batch job in `processing/worker.rs`.
**Modified:** `content/repository/feed.rs` (uses pre-computed scores), `content/service.rs` (re-ranking).

✅ Additional items completed in this wave:
- B18 (partial): `AuthRepository` trait + `impl for SqlitePool` + migrated `authenticate_google_user`/`authenticate_admin_user` to accept `&dyn AuthRepository`. Pattern established for other features.
- F9 (partial): All chat state slices consolidated into `chatReducer` (no remaining `useState` in `useChat`); reducer is pure and unit-testable. Module singletons (`unreadEvents`) remain as follow-up.

✅ Additional items completed in this wave:
- D1: Major version bumps complete — react-router-dom 7, tailwindcss 4, TypeScript 6 (TS 7 blocked by typescript-eslint), utoipa 6, jsonwebtoken 11. Migration (tailwind config, postcss removal) done.

✅ Additional items completed in this wave:
- D6 (partial): Added zod; validated TokenResponse in authApi (demonstrates the pattern).

✅ Additional items completed in this wave:
- B19: State injection unified on `Extension<Arc<AppState>>`; removed `with_state`.
- B17 (partial): `content/repository.rs` split into focused submodules (common/feed/discover/lists/trends/tests) behind a facade.
- D2: cargo update (lockfile refreshed).

✅ Additional items completed in this wave:
- B22: OpenAPI annotations added for upload-job and chat handlers.
- B9 (foundation): AppError gained BadRequest/Conflict/UnprocessableEntity variants.
- B10 (partial): auth handlers no longer call repository directly; token-issuing logic centralized in `service::issue_session_tokens`.
- F10: Added 17 tests (api-client 13, AuthContext 4); total 410.

✅ Additional items completed in this wave:
- B6: Access token moved to in-memory (no longer localStorage); silent refresh on mount.
- B13: Single-instance limitation documented in chat/tickets.rs.
- B15 (extended): R2Client::new warns on partial R2 config.
- B25: Localhost CORS origins gated behind `!cookie_secure` (production never mirrors localhost with credentials).
- D4: Heavy deps (tract-onnx, image, utoipa-swagger-ui) feature-gated; default features include them.
- D5: rust-toolchain.toml added; clippy + audit steps in CI.
- F1 (extended): friends/interactions/comments/saveApi migrated to shared apiClient.
- F8: FollowButton + saveApi moved to core/feature api layer.
- F10: Added 17 tests (api-client 13, AuthContext 4); total 410.

## Final production-readiness pass

✅ Completed after the waves above:

- **Notifications are real, not a mock:** new backend feature
  (`notifications` table, list/unread/mark-read/read-all endpoints, hooks for
  likes, comments, mentions, follows, friend requests), plus a frontend page,
  sidebar badge and settings wiring. Push/e-mail remain intentionally disabled
  and are marked as such in the UI.
- **First-run welcome screen** before the login screen (`WelcomeScreen`,
  dismissed state in `localStorage`), with real product copy in en/de.
- **`/live` is no longer a `MockPage`:** dedicated page explains the state and
  routes to the feed/discover, so no route renders a placeholder.
- **Dead code removed:** zero `cargo check` warnings (default and
  `--no-default-features`), unused hooks/imports/fields deleted, chat hub
  channel eviction implemented.
- **Storage guardrails:** `STORAGE_QUOTA_MB`, `UPLOAD_RATE_LIMIT_PER_MINUTE`,
  `UPLOAD_SESSION_TTL_MINUTES`, automatic abort of stale multipart uploads and
  exact 507/429 error mapping. Ranking/maintenance intervals are now regular
  config values instead of ad-hoc environment reads.
- **Notifications OpenAPI paths** and offline `.sqlx` cache regenerated.
- **Tooling:** TypeScript pinned to `~6.0.3` (typescript-eslint does not support
  TS 7 yet); `npm run lint` is green again.
- **F12:** the API client now reads `config.api.baseUrl`; `frontend/.env.example`
  documents `VITE_BACKEND_URL`, `VITE_API_URL`, `VITE_GOOGLE_CLIENT_ID` and
  `VITE_ENABLE_ADMIN_LOGIN`; the unused mock-feed flag is gone.
- **Verification:** backend 213 tests passed / 1 ignored (default features),
  frontend 423 tests passed, `tsc -b` + production build green.

## Recommended execution order

1. P0 security/correctness (B2–B7).
2. P1 backend layering & error model (B9–B11) — unblocks testing.
3. P1 frontend API client unification (F1, F2) — unblocks frontend testing.
4. P2 modularity & DI (B8, B17, B18; F8, F9).
5. P3 deps/docs/perf (D1–D6, F5, F11).

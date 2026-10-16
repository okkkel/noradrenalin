# Swipe frontend

React + TypeScript + Vite single-page app for Swipe.

## Scripts

- `npm run dev` — Vite dev server (default `http://localhost:5173`)
- `npm run build` — type-check (`tsc -b`) + production build
- `npm test` — Vitest suite
- `npm run lint` — ESLint

## Configuration

Copy `.env.example` to `.env`. Variables:

- `VITE_BACKEND_URL` — backend origin for the Vite dev proxy (`/api`, `/health`); default `http://localhost:8000`
- `VITE_GOOGLE_CLIENT_ID` — the same Google Web Client ID as the backend
- `VITE_ENABLE_ADMIN_LOGIN` — shows the admin password login toggle (the backend additionally requires `ADMIN_LOGIN_ENABLED=true`)
- `VITE_USE_MOCK_FEED` — dev-only mock feed flag

Only `VITE_*` values are exposed to the browser. Never put secrets (R2, JWT, ticket secrets) in this file.

## Structure

- `src/core/` — shared infrastructure (api client with refresh-on-401, auth context, SSE/WS net helpers, telemetry, ui, layout, store, types)
- `src/features/` — feature modules: `auth`, `feed`, `discover`, `videos`, `interactions`, `comments`, `friends`, `profile`, `settings`, `upload`, `chat`
- `src/pages/` — routed pages (Feed, Discover, VideoDetail, Friends, Messages, Upload, Profile, Settings)
- `src/routes/` — route table

See the root `README.md` for the full project setup (backend, database, storage, Docker).

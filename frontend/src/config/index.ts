/**
 * Frontend Configuration
 * Single source of truth for all environment-dependent values.
 */
export const config = {
  /** Base URL for API requests (proxied via Vite in dev, direct in prod) */
  api: {
    baseUrl: import.meta.env.VITE_API_URL ?? 'http://localhost:8000',
  },

  /** Authentication configuration */
  auth: {
    googleClientId: import.meta.env.VITE_GOOGLE_CLIENT_ID,
  },

  /** Feature flags */
  features: {
    enableMockFeed: import.meta.env.VITE_USE_MOCK_FEED === 'true',
    /** Shows the admin password login toggle (backend additionally requires ADMIN_LOGIN_ENABLED=true). */
    enableAdminLogin: import.meta.env.VITE_ENABLE_ADMIN_LOGIN === 'true',
  },
} as const;

export type Config = typeof config;
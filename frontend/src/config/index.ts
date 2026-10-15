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
  },
} as const;

export type Config = typeof config;
/**
 * Frontend Configuration
 * Single source of truth for all environment-dependent values.
 */
export const config = {
  /**
   * Optional API origin (VITE_API_URL). Empty by default: requests stay
   * relative and go through the Vite proxy in dev / nginx in production.
   */
  api: {
    baseUrl: (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, ''),
  },

  /** Authentication configuration */
  auth: {
    googleClientId: import.meta.env.VITE_GOOGLE_CLIENT_ID,
  },

  /** Feature flags */
  features: {
    /** Shows the admin password login toggle (backend additionally requires ADMIN_LOGIN_ENABLED=true). */
    enableAdminLogin: import.meta.env.VITE_ENABLE_ADMIN_LOGIN === 'true',
  },
} as const;

export type Config = typeof config;
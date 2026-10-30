import { z } from 'zod';

/**
 * Schema for the token payload returned by the auth endpoints
 * (`/api/auth/admin/login`, `/api/auth/google`).
 *
 * Used to validate API responses at the auth boundary before trusting them.
 */
export const TokenResponseSchema = z.object({
  access_token: z.string(),
  token_type: z.literal('Bearer'),
});

export type TokenResponse = z.infer<typeof TokenResponseSchema>;

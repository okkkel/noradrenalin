-- Wave 3 (agent D): end-to-end encryption for 1:1 chat messages.
--
-- Scope: the users table gains one ECDH P-256 identity public key per account.
-- Message *contents* are stored as opaque `enc:v1:…` envelopes in
-- `messages.body`; the server never sees the private key nor the plaintext.
-- Multi-device, key verification and forward secrecy are explicitly out of
-- scope (see README/CONTRACTS notes).
--
-- Never edit previous migrations (checksummed); follow-ups go into new files.

ALTER TABLE users ADD COLUMN identity_public_key TEXT;
ALTER TABLE users ADD COLUMN identity_key_alg TEXT;
ALTER TABLE users ADD COLUMN identity_key_updated_at INTEGER;

/**
 * Wave-3 E2E orchestration for the chat feature.
 *
 * Wraps the environment-agnostic crypto core (`core/crypto/e2e`) with the
 * feature-level concerns:
 * - **Identity lifecycle**: load-or-create the local identity (IndexedDB) and
 *   publish its public key once per session (`ensureIdentityPublished`).
 * - **Peer keys**: cached lookup of a peer's published key (`getPeerPublicKey`);
 *   `null` means the peer has not enabled encryption.
 * - **Send/receive**: `encryptChatBody` (sealed-box envelope or `null` for the
 *   plaintext fallback) and `decryptChatBody` (own sent messages via the local
 *   plaintext recall, incoming messages via the identity private key; `null`
 *   while the message is locked on this device).
 *
 * Sending policy (no silent plaintext downgrade):
 * - peer has no published key → plaintext, the composer shows a hint;
 * - peer key state unknown (lookup failed) or encryption fails → the message
 *   is **not** sent and the error is surfaced.
 */

import {
  E2E_ALG,
  decryptEnvelope,
  encryptFor,
  generateIdentityKeyPair,
  isEnvelope,
  loadStoredIdentity,
  recallOutgoingPlaintext,
  rememberOutgoingPlaintext,
  saveStoredIdentity,
  type IdentityKeyPair,
} from '../../core/crypto/e2e';
import { logger } from '../../core/logger';
import { fetchUserPublicKey, publishMyPublicKey } from './api';

/** Character budget of `messages.body` on the server (wave 3). */
export const MAX_MESSAGE_CHARS = 8192;
// Keep in sync with `MAX_MESSAGE_CHARS` in `backend/src/features/chat/service.rs`.

/**
 * Counts Unicode scalar values (the server validates with Rust
 * `chars().count()`, which is code points — not UTF-16 code units).
 */
export function countMessageChars(text: string): number {
  return [...text].length;
}

/** True when `text` fits the server's per-message character budget. */
export function fitsMessageLimit(text: string): boolean {
  return countMessageChars(text) <= MAX_MESSAGE_CHARS;
}

/** Composer hint while the peer has not enabled encryption. */
export function notEncryptedHint(peerName: string): string {
  return `Not encrypted yet — ${peerName} hasn't enabled encryption.`;
}

/** Error copy (surfaced through the chat error banner). */
export const TOO_LONG_MESSAGE = `Messages are limited to ${MAX_MESSAGE_CHARS} characters.`;
export const TOO_LONG_ENCRYPTED_MESSAGE =
  `This message is too long to send encrypted (limit ${MAX_MESSAGE_CHARS} characters). ` +
  'Try a shorter message.';
export const ENCRYPTION_FAILED_MESSAGE =
  'This message could not be encrypted and was not sent.';
export const PEER_KEY_UNKNOWN_MESSAGE =
  "Could not verify the recipient's encryption key — the message was not sent.";

// ---------------------------------------------------------------------------
// Identity lifecycle
// ---------------------------------------------------------------------------

let identityPromise: Promise<IdentityKeyPair> | null = null;
let identityOverride: IdentityKeyPair | null = null;
let publishedForUserId: string | null = null;

/**
 * Loads the stored identity (DB `swipe-crypto` → store `identity`) or creates
 * and persists a fresh one. Cached per session; failures are not cached.
 *
 * Throws `E2EError('unsupported')` without IndexedDB/WebCrypto.
 */
export async function ensureIdentity(): Promise<IdentityKeyPair> {
  if (identityOverride) return identityOverride;
  if (!identityPromise) {
    identityPromise = (async () => {
      const stored = await loadStoredIdentity();
      if (stored) {
        // Identities are only ever stored with the current algorithm.
        return { ...stored, alg: E2E_ALG };
      }
      const generated = await generateIdentityKeyPair();
      await saveStoredIdentity(generated);
      return generated;
    })();
    identityPromise = identityPromise.catch((error) => {
      identityPromise = null;
      throw error;
    });
  }
  return identityPromise;
}

/**
 * Publishes the local identity public key once per session (`GET` self key,
 * `PUT` only when the server copy differs or is missing). Idempotent.
 */
export async function ensureIdentityPublished(selfUserId: string): Promise<void> {
  if (!selfUserId || publishedForUserId === selfUserId) return;
  const identity = await ensureIdentity();
  const remote = await fetchUserPublicKey(selfUserId);
  if (remote.publicKey === identity.publicKeyRaw && remote.alg === E2E_ALG) {
    publishedForUserId = selfUserId;
    logger.debug('chat: E2E public key already published');
    return;
  }
  await publishMyPublicKey(identity.publicKeyRaw, E2E_ALG);
  publishedForUserId = selfUserId;
  logger.info('chat: E2E public key published');
}

// ---------------------------------------------------------------------------
// Peer keys
// ---------------------------------------------------------------------------

const peerKeyCache = new Map<string, string | null>();

/**
 * Returns the peer's raw identity public key, or `null` when the peer has not
 * enabled encryption. Results are cached per session; `refresh` re-fetches
 * (used when a conversation is opened so a freshly published key is picked
 * up). Lookup failures propagate and are never cached.
 */
export async function getPeerPublicKey(
  userId: string,
  options: { refresh?: boolean } = {},
): Promise<string | null> {
  if (!options.refresh) {
    const cached = peerKeyCache.get(userId);
    if (cached !== undefined) return cached;
  }
  const response = await fetchUserPublicKey(userId);
  const key = response.publicKey && response.alg === E2E_ALG ? response.publicKey : null;
  peerKeyCache.set(userId, key);
  return key;
}

// ---------------------------------------------------------------------------
// Send / receive
// ---------------------------------------------------------------------------

/**
 * Encrypts `text` for `peerId`.
 *
 * Returns the `enc:v1:` envelope to send as `body`, or `null` when the peer
 * has no published key (the caller falls back to plaintext with a UI hint).
 * Throws an `Error` with user-facing copy when the peer key cannot be
 * verified or the encrypted envelope would exceed the server limit.
 */
export async function encryptChatBody(peerId: string, text: string): Promise<string | null> {
  let peerKey: string | null;
  try {
    peerKey = await getPeerPublicKey(peerId);
  } catch (error) {
    logger.warn('chat: peer public key lookup failed', error);
    throw new Error(PEER_KEY_UNKNOWN_MESSAGE, { cause: error });
  }
  if (!peerKey) return null;

  let envelope: string;
  try {
    envelope = await encryptFor(peerKey, text);
  } catch (error) {
    logger.warn('chat: message encryption failed', error);
    throw new Error(ENCRYPTION_FAILED_MESSAGE, { cause: error });
  }
  if (!fitsMessageLimit(envelope)) {
    throw new Error(TOO_LONG_ENCRYPTED_MESSAGE);
  }

  await rememberOutgoingPlaintext(envelope, text);
  return envelope;
}

/**
 * Resolves a message body for display.
 *
 * Plaintext bodies pass through unchanged. Envelopes are resolved from the
 * local recall cache of own sent messages first (the sealed box addresses the
 * recipient, so the sender cannot decrypt its own ciphertext), then with the
 * identity private key. Returns `null` when the message is locked on this
 * device — the UI renders a placeholder instead of crashing.
 */
export async function decryptChatBody(body: string): Promise<string | null> {
  if (!isEnvelope(body)) return body;

  const recalled = await recallOutgoingPlaintext(body);
  if (recalled !== null) return recalled;

  try {
    const identity = await ensureIdentity();
    return await decryptEnvelope(identity.privateKey, body);
  } catch (error) {
    logger.debug('chat: envelope is locked on this device', error);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Test seams
// ---------------------------------------------------------------------------

/** Test only: injects an identity when IndexedDB is unavailable (jsdom). */
export function setIdentityForTests(identity: IdentityKeyPair | null): void {
  identityOverride = identity;
}

/** Test only: clears all module-level caches (identity, publish guard, keys). */
export function resetE2EStateForTests(): void {
  identityPromise = null;
  identityOverride = null;
  publishedForUserId = null;
  peerKeyCache.clear();
}

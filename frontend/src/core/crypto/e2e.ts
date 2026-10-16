/**
 * Wave-3 end-to-end encryption core (WebCrypto, no new dependencies).
 *
 * Scheme: ephemeral-static ECDH P-256 ("sealed box" style).
 * - Every user owns one **identity key pair** (ECDH P-256). The private key is
 *   non-extractable and lives in IndexedDB (`swipe-crypto` → `identity`); the
 *   raw public key (base64url) is published to the server.
 * - Encryption generates a fresh **ephemeral** P-256 key pair, derives a 256-bit
 *   shared secret against the recipient's public key, runs HKDF-SHA256 and
 *   encrypts with AES-256-GCM.
 * - Envelope grammar (v1): `enc:v1:<ephPubB64url>:<ivB64url>:<ciphertextB64url>`
 *   with unpadded base64url segments and a 12-byte AES-GCM IV.
 *
 * Honest MVP limits (documented in README/CONTRACTS): no multi-device support
 * (the identity lives per browser profile), no key verification (no safety
 * numbers), no forward secrecy, no encrypted metadata. Losing the browser
 * profile/site data makes old ciphertexts unreadable.
 *
 * This module is deliberately environment-agnostic: the crypto core works in
 * any WebCrypto runtime (browser, Node ≥ 18), while the IndexedDB helpers
 * degrade to explicit errors when no IDB is available (e.g. unit tests).
 */

/** Envelope prefix of the v1 format. */
export const ENVELOPE_PREFIX = 'enc:v1:';

/** Wire algorithm identifier accepted by the backend (`identity_key_alg`). */
export const E2E_ALG = 'ecdh-p256';

/** Domain separation for the HKDF key derivation. */
const HKDF_INFO = 'swipe-e2e-v1';

/** AES-GCM initialization vector length (bytes). */
const IV_BYTES = 12;

/** Stable machine-readable failure codes of this module. */
export type E2EErrorCode =
  | 'unsupported'
  | 'invalid-envelope'
  | 'invalid-key'
  | 'decrypt-failed'
  | 'too-long';

/** Controlled error thrown by the E2E core (never carries plaintext). */
export class E2EError extends Error {
  readonly code: E2EErrorCode;

  constructor(code: E2EErrorCode, message: string) {
    super(message);
    this.name = 'E2EError';
    this.code = code;
  }
}

/** One user's identity key pair plus its exportable public part. */
export interface IdentityKeyPair {
  /** Non-extractable ECDH private key (exported PKCS#8 → re-imported). */
  privateKey: CryptoKey;
  /** Extractable ECDH public key. */
  publicKey: CryptoKey;
  /** Raw uncompressed point (65 bytes) as unpadded base64url. */
  publicKeyRaw: string;
  alg: typeof E2E_ALG;
  createdAt: number;
}

/** Parsed segments of an `enc:v1:` envelope. */
export interface EnvelopeParts {
  /** Ephemeral sender public key (base64url). */
  ephPub: string;
  /** AES-GCM IV (base64url). */
  iv: string;
  /** Ciphertext incl. GCM tag (base64url). */
  ciphertext: string;
}

// ---------------------------------------------------------------------------
// Environment helpers
// ---------------------------------------------------------------------------

function requireSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new E2EError('unsupported', 'WebCrypto is not available in this environment');
  }
  return subtle;
}

const BASE64URL_RE = /^[A-Za-z0-9_-]*$/;

/** Encodes bytes as unpadded base64url. */
export function toBase64Url(input: ArrayBuffer | Uint8Array): string {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Decodes unpadded base64url; throws a controlled error on invalid input. */
export function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  if (!BASE64URL_RE.test(value)) {
    throw new E2EError('invalid-envelope', 'Segment is not valid base64url');
  }
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  } catch {
    throw new E2EError('invalid-envelope', 'Segment is not valid base64url');
  }
}

// ---------------------------------------------------------------------------
// Envelope grammar
// ---------------------------------------------------------------------------

/** `true` when `body` is an `enc:v1:` envelope (format detection). */
export function isEnvelope(body: string | null | undefined): body is string {
  return typeof body === 'string' && body.startsWith(ENVELOPE_PREFIX);
}

/**
 * Parses an envelope into its three segments.
 *
 * Throws [`E2EError`] with code `invalid-envelope` for malformed input (wrong
 * prefix, wrong segment count, empty segments, non-base64url characters).
 */
export function parseEnvelope(body: string): EnvelopeParts {
  if (!isEnvelope(body)) {
    throw new E2EError('invalid-envelope', 'Not an enc:v1 envelope');
  }
  const segments = body.slice(ENVELOPE_PREFIX.length).split(':');
  if (segments.length !== 3) {
    throw new E2EError('invalid-envelope', 'Envelope must have three segments');
  }
  const [ephPub, iv, ciphertext] = segments;
  if (!ephPub || !iv || !ciphertext) {
    throw new E2EError('invalid-envelope', 'Envelope segments must not be empty');
  }
  for (const segment of [ephPub, iv, ciphertext]) {
    if (!BASE64URL_RE.test(segment)) {
      throw new E2EError('invalid-envelope', 'Segment is not valid base64url');
    }
  }
  return { ephPub, iv, ciphertext };
}

/** Formats the envelope string of the parsed parts (inverse of {@link parseEnvelope}). */
export function formatEnvelope(parts: EnvelopeParts): string {
  return `${ENVELOPE_PREFIX}${parts.ephPub}:${parts.iv}:${parts.ciphertext}`;
}

// ---------------------------------------------------------------------------
// Key handling
// ---------------------------------------------------------------------------

/** Imports a raw (uncompressed) P-256 public key from base64url. */
export async function importPublicKeyRaw(raw: string): Promise<CryptoKey> {
  const bytes = fromBase64Url(raw);
  try {
    return await requireSubtle().importKey(
      'raw',
      bytes,
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      [],
    );
  } catch {
    throw new E2EError('invalid-key', 'Not a valid ECDH P-256 raw public key');
  }
}

/**
 * Generates a fresh identity key pair.
 *
 * WebCrypto cannot mix "public extractable / private non-extractable" in one
 * `generateKey` call, so the private key is exported once (PKCS#8) and
 * re-imported as a non-extractable key. Only the non-extractable copy is kept.
 */
export async function generateIdentityKeyPair(): Promise<IdentityKeyPair> {
  const subtle = requireSubtle();
  const generated = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ]);

  const privatePkcs8 = await subtle.exportKey('pkcs8', generated.privateKey);
  const privateKey = await subtle.importKey(
    'pkcs8',
    privatePkcs8,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits'],
  );

  const publicKeyRaw = toBase64Url(await subtle.exportKey('raw', generated.publicKey));

  return {
    privateKey,
    publicKey: generated.publicKey,
    publicKeyRaw,
    alg: E2E_ALG,
    createdAt: Date.now(),
  };
}

// ---------------------------------------------------------------------------
// Encryption / decryption
// ---------------------------------------------------------------------------

/** HKDF-SHA256(shared secret) → AES-256-GCM key (both sides derive identically). */
async function deriveAesKey(sharedSecret: ArrayBuffer): Promise<CryptoKey> {
  const subtle = requireSubtle();
  const hkdfKey = await subtle.importKey('raw', sharedSecret, 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(0),
      info: new TextEncoder().encode(HKDF_INFO),
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/**
 * Encrypts `plaintext` for the recipient's raw public key.
 *
 * Returns the complete `enc:v1:` envelope string. Throws `invalid-key` when
 * the recipient key is malformed and `unsupported` without WebCrypto.
 */
export async function encryptFor(
  recipientPublicKeyRaw: string,
  plaintext: string,
): Promise<string> {
  const subtle = requireSubtle();
  const recipientKey = await importPublicKeyRaw(recipientPublicKeyRaw);

  const ephemeral = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ]);
  const shared = await subtle.deriveBits(
    { name: 'ECDH', public: recipientKey },
    ephemeral.privateKey,
    256,
  );
  const aesKey = await deriveAesKey(shared);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ciphertext = await subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    new TextEncoder().encode(plaintext),
  );
  const ephPub = toBase64Url(await subtle.exportKey('raw', ephemeral.publicKey));

  return formatEnvelope({
    ephPub,
    iv: toBase64Url(iv),
    ciphertext: toBase64Url(ciphertext),
  });
}

/**
 * Decrypts an `enc:v1:` envelope with the recipient's private key.
 *
 * Throws `invalid-envelope` for malformed envelopes and `decrypt-failed` when
 * the key does not match (wrong device, tampered ciphertext, …). The thrown
 * errors never contain plaintext.
 */
export async function decryptEnvelope(
  privateKey: CryptoKey,
  envelope: string,
): Promise<string> {
  const subtle = requireSubtle();
  const parts = parseEnvelope(envelope);

  let ephemeralPublicKey: CryptoKey;
  try {
    ephemeralPublicKey = await importPublicKeyRaw(parts.ephPub);
  } catch {
    throw new E2EError('invalid-envelope', 'Ephemeral key is not a valid P-256 point');
  }

  const shared = await subtle.deriveBits(
    { name: 'ECDH', public: ephemeralPublicKey },
    privateKey,
    256,
  );
  const aesKey = await deriveAesKey(shared);

  try {
    const plaintext = await subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64Url(parts.iv) },
      aesKey,
      fromBase64Url(parts.ciphertext),
    );
    return new TextDecoder().decode(plaintext);
  } catch {
    throw new E2EError('decrypt-failed', 'Message could not be decrypted with this identity key');
  }
}

// ---------------------------------------------------------------------------
// Identity persistence (IndexedDB, DB `swipe-crypto`, store `identity`)
// ---------------------------------------------------------------------------

const DB_NAME = 'swipe-crypto';
const IDENTITY_STORE = 'identity';
const IDENTITY_KEY = 'me';

/** Persisted identity record (CryptoKeys are structured-cloneable). */
export interface StoredIdentity {
  privateKey: CryptoKey;
  publicKey: CryptoKey;
  publicKeyRaw: string;
  alg: string;
  createdAt: number;
}

function indexedDbFactory(): IDBFactory {
  const factory = globalThis.indexedDB;
  if (!factory) {
    throw new E2EError('unsupported', 'IndexedDB is not available in this environment');
  }
  return factory;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDbFactory().open(DB_NAME, 1);
    } catch {
      reject(new E2EError('unsupported', 'Could not open the crypto database'));
      return;
    }
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(IDENTITY_STORE)) {
        database.createObjectStore(IDENTITY_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(new E2EError('unsupported', 'Could not open the crypto database'));
  });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(new E2EError('unsupported', 'IndexedDB request failed'));
  });
}

/** Loads the stored identity, or `null` when none was created on this device. */
export async function loadStoredIdentity(): Promise<StoredIdentity | null> {
  const database = await openDatabase();
  try {
    const store = database.transaction(IDENTITY_STORE, 'readonly').objectStore(IDENTITY_STORE);
    const record = await requestResult<StoredIdentity | undefined>(store.get(IDENTITY_KEY));
    return record ?? null;
  } finally {
    database.close();
  }
}

/** Persists the identity (private key stays non-extractable). */
export async function saveStoredIdentity(identity: StoredIdentity): Promise<void> {
  const database = await openDatabase();
  try {
    const store = database.transaction(IDENTITY_STORE, 'readwrite').objectStore(IDENTITY_STORE);
    await requestResult(store.put(identity, IDENTITY_KEY));
  } finally {
    database.close();
  }
}

// ---------------------------------------------------------------------------
// Outgoing plaintext recall
// ---------------------------------------------------------------------------

/**
 * Local plaintext recall for the user's **own** sent messages.
 *
 * The sealed-box scheme addresses only the recipient, so the sender cannot
 * decrypt its own ciphertext with the identity key. The UI therefore recalls
 * outgoing plaintexts from this local cache (in-memory first, persisted
 * best-effort in `swipe-crypto` → `outgoing`). Nothing leaves the device.
 */
const OUTGOING_STORE = 'outgoing';
const outgoingMemory = new Map<string, string>();
const OUTGOING_MEMORY_LIMIT = 512;

function openOutgoingDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDbFactory().open(DB_NAME, 2);
    } catch {
      reject(new E2EError('unsupported', 'Could not open the crypto database'));
      return;
    }
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(IDENTITY_STORE)) {
        database.createObjectStore(IDENTITY_STORE);
      }
      if (!database.objectStoreNames.contains(OUTGOING_STORE)) {
        database.createObjectStore(OUTGOING_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(new E2EError('unsupported', 'Could not open the crypto database'));
  });
}

function rememberInMemory(envelope: string, plaintext: string): void {
  outgoingMemory.delete(envelope);
  outgoingMemory.set(envelope, plaintext);
  while (outgoingMemory.size > OUTGOING_MEMORY_LIMIT) {
    const oldest = outgoingMemory.keys().next().value;
    if (oldest === undefined) break;
    outgoingMemory.delete(oldest);
  }
}

/** Remembers the plaintext of an outgoing envelope (best-effort persistence). */
export async function rememberOutgoingPlaintext(
  envelope: string,
  plaintext: string,
): Promise<void> {
  rememberInMemory(envelope, plaintext);
  try {
    const database = await openOutgoingDatabase();
    try {
      const store = database
        .transaction(OUTGOING_STORE, 'readwrite')
        .objectStore(OUTGOING_STORE);
      await requestResult(store.put(plaintext, envelope));
    } finally {
      database.close();
    }
  } catch {
    // No IndexedDB (SSR, tests, private mode): the in-memory cache suffices
    // for the current session.
  }
}

/** Recalls the plaintext of an envelope the user sent, or `null`. */
export async function recallOutgoingPlaintext(envelope: string): Promise<string | null> {
  const inMemory = outgoingMemory.get(envelope);
  if (inMemory !== undefined) return inMemory;
  try {
    const database = await openOutgoingDatabase();
    try {
      const store = database
        .transaction(OUTGOING_STORE, 'readonly')
        .objectStore(OUTGOING_STORE);
      const record = await requestResult<string | undefined>(store.get(envelope));
      if (record !== undefined) {
        rememberInMemory(envelope, record);
        return record;
      }
      return null;
    } finally {
      database.close();
    }
  } catch {
    return null;
  }
}

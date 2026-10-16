/**
 * Unit tests for the wave-3 E2E crypto core.
 *
 * Runs in the default node environment: WebCrypto and base64 helpers are
 * available, IndexedDB is not — the IDB helpers must degrade with controlled
 * errors (covered below).
 */

import { describe, expect, it } from 'vitest';

import {
  ENVELOPE_PREFIX,
  E2EError,
  type E2EErrorCode,
  decryptEnvelope,
  encryptFor,
  formatEnvelope,
  fromBase64Url,
  generateIdentityKeyPair,
  importPublicKeyRaw,
  isEnvelope,
  loadStoredIdentity,
  parseEnvelope,
  recallOutgoingPlaintext,
  rememberOutgoingPlaintext,
  toBase64Url,
} from './e2e';

/** Asserts that `run` throws an `E2EError` with the given code. */
function expectCode(run: () => unknown, code: E2EErrorCode): void {
  let caught: unknown;
  try {
    run();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(E2EError);
  expect((caught as E2EError).code).toBe(code);
}

/** Async variant of {@link expectCode}. */
async function expectCodeAsync(run: Promise<unknown>, code: E2EErrorCode): Promise<void> {
  let caught: unknown;
  try {
    await run;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(E2EError);
  expect((caught as E2EError).code).toBe(code);
}

describe('base64url helpers', () => {
  it('round-trips raw bytes without padding', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 255, 62, 63]);
    const encoded = toBase64Url(bytes);
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(encoded).not.toContain('=');
    expect(Array.from(fromBase64Url(encoded))).toEqual(Array.from(bytes));
  });

  it('rejects non-base64url input with a controlled error', () => {
    expectCode(() => fromBase64Url('not+valid'), 'invalid-envelope');
    expectCode(() => fromBase64Url('a=b'), 'invalid-envelope');
  });
});

describe('envelope grammar', () => {
  it('detects the v1 prefix only', () => {
    expect(isEnvelope(`${ENVELOPE_PREFIX}AAAA:BBBB:CCCC`)).toBe(true);
    expect(isEnvelope('hello')).toBe(false);
    expect(isEnvelope('enc:v2:a:b:c')).toBe(false);
    expect(isEnvelope(null)).toBe(false);
    expect(isEnvelope(undefined)).toBe(false);
  });

  it('parses and re-formats envelopes', () => {
    const parts = { ephPub: 'AAAA', iv: 'BBBB', ciphertext: 'CCCC' };
    expect(parseEnvelope(formatEnvelope(parts))).toEqual(parts);
  });

  it('rejects malformed envelopes with controlled errors', () => {
    expectCode(() => parseEnvelope('plain text'), 'invalid-envelope');
    expectCode(() => parseEnvelope(`${ENVELOPE_PREFIX}AAAA:BBBB`), 'invalid-envelope');
    expectCode(() => parseEnvelope(`${ENVELOPE_PREFIX}AAAA:BBBB:CCCC:DDDD`), 'invalid-envelope');
    expectCode(() => parseEnvelope(`${ENVELOPE_PREFIX}AAAA::CCCC`), 'invalid-envelope');
    expectCode(() => parseEnvelope(`${ENVELOPE_PREFIX}AAAA:BBBB:CC+C`), 'invalid-envelope');
  });
});

describe('identity key pairs', () => {
  it('generates a non-extractable private key with an 87-char raw public key', async () => {
    const identity = await generateIdentityKeyPair();
    // Uncompressed P-256 point: 65 bytes → 87 unpadded base64url characters.
    expect(identity.publicKeyRaw).toMatch(/^[A-Za-z0-9_-]{87}$/);
    expect(identity.privateKey.extractable).toBe(false);
    expect(identity.alg).toBe('ecdh-p256');
  });
});

describe('encryptFor / decryptEnvelope', () => {
  it('round-trips plaintext through the sealed box', async () => {
    const recipient = await generateIdentityKeyPair();
    const envelope = await encryptFor(recipient.publicKeyRaw, 'hello 🎉\nsecond line');
    expect(isEnvelope(envelope)).toBe(true);
    expect(await decryptEnvelope(recipient.privateKey, envelope)).toBe('hello 🎉\nsecond line');
  });

  it('handles an empty plaintext', async () => {
    const recipient = await generateIdentityKeyPair();
    const envelope = await encryptFor(recipient.publicKeyRaw, '');
    expect(await decryptEnvelope(recipient.privateKey, envelope)).toBe('');
  });

  it('uses a fresh ephemeral key and IV per message', async () => {
    const recipient = await generateIdentityKeyPair();
    const first = await encryptFor(recipient.publicKeyRaw, 'same text');
    const second = await encryptFor(recipient.publicKeyRaw, 'same text');
    expect(first).not.toBe(second);
    expect(parseEnvelope(first).ephPub).not.toBe(parseEnvelope(second).ephPub);
  });

  it('fails controlled with the wrong private key', async () => {
    const recipient = await generateIdentityKeyPair();
    const other = await generateIdentityKeyPair();
    const envelope = await encryptFor(recipient.publicKeyRaw, 'secret');
    await expectCodeAsync(decryptEnvelope(other.privateKey, envelope), 'decrypt-failed');
  });

  it('fails controlled when the ciphertext is tampered with', async () => {
    const recipient = await generateIdentityKeyPair();
    const parts = parseEnvelope(await encryptFor(recipient.publicKeyRaw, 'secret'));
    const flipped = (parts.ciphertext.startsWith('A') ? 'B' : 'A') + parts.ciphertext.slice(1);
    await expectCodeAsync(
      decryptEnvelope(recipient.privateKey, formatEnvelope({ ...parts, ciphertext: flipped })),
      'decrypt-failed',
    );
  });

  it('rejects malformed recipient keys', async () => {
    await expectCodeAsync(encryptFor('AAAA', 'x'), 'invalid-key');
    await expectCodeAsync(importPublicKeyRaw('a+b'), 'invalid-envelope');
  });
});

describe('outgoing plaintext recall', () => {
  it('remembers and recalls plaintexts in memory (no IndexedDB)', async () => {
    const envelope = `${ENVELOPE_PREFIX}AAAA:BBBB:CCCC`;
    expect(await recallOutgoingPlaintext(envelope)).toBeNull();
    await rememberOutgoingPlaintext(envelope, 'my own words');
    expect(await recallOutgoingPlaintext(envelope)).toBe('my own words');
  });
});

describe('IndexedDB degradation', () => {
  it('reports a controlled error without IndexedDB', async () => {
    await expectCodeAsync(loadStoredIdentity(), 'unsupported');
  });
});

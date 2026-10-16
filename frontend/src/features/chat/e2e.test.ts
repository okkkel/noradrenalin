/**
 * Tests for the chat E2E orchestration layer (`features/chat/e2e.ts`).
 *
 * Runs in the default node environment: WebCrypto is available, IndexedDB is
 * not — identity-dependent paths use the test seam instead.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  E2E_ALG,
  decryptEnvelope,
  encryptFor,
  generateIdentityKeyPair,
  isEnvelope,
  recallOutgoingPlaintext,
} from '../../core/crypto/e2e';
import { fetchUserPublicKey, publishMyPublicKey } from './api';
import {
  MAX_MESSAGE_CHARS,
  TOO_LONG_ENCRYPTED_MESSAGE,
  countMessageChars,
  decryptChatBody,
  encryptChatBody,
  ensureIdentityPublished,
  fitsMessageLimit,
  getPeerPublicKey,
  notEncryptedHint,
  resetE2EStateForTests,
  setIdentityForTests,
} from './e2e';

vi.mock('./api', () => ({
  fetchUserPublicKey: vi.fn(),
  publishMyPublicKey: vi.fn(),
}));

const fetchKey = vi.mocked(fetchUserPublicKey);
const publishKey = vi.mocked(publishMyPublicKey);

function keyResponse(publicKey: string | null) {
  return { publicKey, alg: publicKey ? E2E_ALG : null, updatedAt: publicKey ? 1 : null };
}

beforeEach(() => {
  resetE2EStateForTests();
  fetchKey.mockReset();
  publishKey.mockReset();
  publishKey.mockResolvedValue(undefined);
});

afterEach(() => {
  resetE2EStateForTests();
});

describe('message limit helpers', () => {
  it('counts Unicode scalar values like the Rust backend', () => {
    expect(countMessageChars('abc')).toBe(3);
    expect(countMessageChars('😀')).toBe(1);
    expect(fitsMessageLimit('a'.repeat(MAX_MESSAGE_CHARS))).toBe(true);
    expect(fitsMessageLimit('a'.repeat(MAX_MESSAGE_CHARS + 1))).toBe(false);
    expect(fitsMessageLimit('😀'.repeat(MAX_MESSAGE_CHARS))).toBe(true);
    expect(fitsMessageLimit('😀'.repeat(MAX_MESSAGE_CHARS + 1))).toBe(false);
  });

  it('builds the composer hint for peers without a key', () => {
    expect(notEncryptedHint('Bob')).toBe("Not encrypted yet — Bob hasn't enabled encryption.");
  });
});

describe('getPeerPublicKey', () => {
  it('caches lookups per session and refreshes on demand', async () => {
    fetchKey
      .mockResolvedValueOnce(keyResponse('key-1'))
      .mockResolvedValueOnce(keyResponse('key-2'));

    expect(await getPeerPublicKey('u2')).toBe('key-1');
    expect(await getPeerPublicKey('u2')).toBe('key-1');
    expect(fetchKey).toHaveBeenCalledTimes(1);

    expect(await getPeerPublicKey('u2', { refresh: true })).toBe('key-2');
    expect(fetchKey).toHaveBeenCalledTimes(2);
  });

  it('treats missing or unknown-algorithm keys as "no key"', async () => {
    fetchKey.mockResolvedValueOnce(keyResponse(null));
    expect(await getPeerPublicKey('u2')).toBeNull();

    fetchKey.mockResolvedValueOnce({ publicKey: 'some-key', alg: 'future-alg', updatedAt: 1 });
    expect(await getPeerPublicKey('u3')).toBeNull();
  });

  it('propagates lookup failures without caching them', async () => {
    fetchKey.mockRejectedValueOnce(new Error('network down'));
    await expect(getPeerPublicKey('u2')).rejects.toThrow('network down');

    fetchKey.mockResolvedValueOnce(keyResponse('key'));
    expect(await getPeerPublicKey('u2')).toBe('key');
  });
});

describe('encryptChatBody', () => {
  it('returns a decryptable envelope and recalls the plaintext locally', async () => {
    const peer = await generateIdentityKeyPair();
    fetchKey.mockResolvedValue(keyResponse(peer.publicKeyRaw));

    const envelope = await encryptChatBody('u2', 'hello e2e');
    expect(envelope).not.toBeNull();
    expect(isEnvelope(envelope as string)).toBe(true);
    expect(await decryptEnvelope(peer.privateKey, envelope as string)).toBe('hello e2e');
    expect(await recallOutgoingPlaintext(envelope as string)).toBe('hello e2e');
  });

  it('accepts long plaintexts whose envelope still fits the limit', async () => {
    const peer = await generateIdentityKeyPair();
    fetchKey.mockResolvedValue(keyResponse(peer.publicKeyRaw));

    const envelope = await encryptChatBody('u2', 'a'.repeat(5000));
    expect(envelope).not.toBeNull();
    expect((envelope as string).length).toBeLessThanOrEqual(MAX_MESSAGE_CHARS);
  });

  it('refuses envelopes that would exceed the server limit', async () => {
    const peer = await generateIdentityKeyPair();
    fetchKey.mockResolvedValue(keyResponse(peer.publicKeyRaw));

    await expect(encryptChatBody('u2', 'a'.repeat(7000))).rejects.toThrow(
      TOO_LONG_ENCRYPTED_MESSAGE,
    );
  });

  it('returns null when the peer has no published key', async () => {
    fetchKey.mockResolvedValue(keyResponse(null));
    expect(await encryptChatBody('u2', 'plain fallback')).toBeNull();
  });

  it('surfaces a controlled error when the peer key cannot be verified', async () => {
    fetchKey.mockRejectedValue(new Error('down'));
    await expect(encryptChatBody('u2', 'hi')).rejects.toThrow(
      "Could not verify the recipient's encryption key — the message was not sent.",
    );
  });
});

describe('decryptChatBody', () => {
  it('passes plaintext bodies through unchanged', async () => {
    expect(await decryptChatBody('plain hello')).toBe('plain hello');
  });

  it('recalls own sent envelopes from the local cache', async () => {
    const peer = await generateIdentityKeyPair();
    fetchKey.mockResolvedValue(keyResponse(peer.publicKeyRaw));

    const envelope = (await encryptChatBody('u2', 'my own words')) as string;
    expect(await decryptChatBody(envelope)).toBe('my own words');
  });

  it('decrypts incoming envelopes with the identity private key', async () => {
    const me = await generateIdentityKeyPair();
    setIdentityForTests(me);

    const envelope = await encryptFor(me.publicKeyRaw, 'incoming secret');
    expect(await decryptChatBody(envelope)).toBe('incoming secret');
  });

  it('returns null (locked) when the identity key does not match', async () => {
    const other = await generateIdentityKeyPair();
    setIdentityForTests(await generateIdentityKeyPair());

    const envelope = await encryptFor(other.publicKeyRaw, 'not mine');
    expect(await decryptChatBody(envelope)).toBeNull();
  });

  it('returns null (locked) without an identity instead of throwing', async () => {
    const other = await generateIdentityKeyPair();
    const envelope = await encryptFor(other.publicKeyRaw, 'locked');
    expect(await decryptChatBody(envelope)).toBeNull();
  });
});

describe('ensureIdentityPublished', () => {
  it('does not publish when the server copy already matches', async () => {
    const me = await generateIdentityKeyPair();
    setIdentityForTests(me);
    fetchKey.mockResolvedValue(keyResponse(me.publicKeyRaw));

    await ensureIdentityPublished('me');
    expect(fetchKey).toHaveBeenCalledWith('me');
    expect(publishKey).not.toHaveBeenCalled();
  });

  it('publishes once per session when the server has no key', async () => {
    const me = await generateIdentityKeyPair();
    setIdentityForTests(me);
    fetchKey.mockResolvedValue(keyResponse(null));

    await ensureIdentityPublished('me');
    expect(publishKey).toHaveBeenCalledWith(me.publicKeyRaw, E2E_ALG);

    await ensureIdentityPublished('me');
    expect(fetchKey).toHaveBeenCalledTimes(1);
    expect(publishKey).toHaveBeenCalledTimes(1);
  });

  it('replaces a stale server key and ignores an empty user id', async () => {
    const me = await generateIdentityKeyPair();
    setIdentityForTests(me);
    fetchKey.mockResolvedValue(keyResponse('stale-key'));

    await ensureIdentityPublished('me');
    expect(publishKey).toHaveBeenCalledWith(me.publicKeyRaw, E2E_ALG);

    await ensureIdentityPublished('');
    expect(fetchKey).toHaveBeenCalledTimes(1);
  });

  it('does not cache failures so a retry re-attempts the lookup', async () => {
    const me = await generateIdentityKeyPair();
    setIdentityForTests(me);
    fetchKey.mockRejectedValueOnce(new Error('down'));

    await expect(ensureIdentityPublished('me')).rejects.toThrow('down');

    fetchKey.mockResolvedValueOnce(keyResponse(me.publicKeyRaw));
    await ensureIdentityPublished('me');
    expect(fetchKey).toHaveBeenCalledTimes(2);
    expect(publishKey).not.toHaveBeenCalled();
  });
});

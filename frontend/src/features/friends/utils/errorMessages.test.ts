import { describe, expect, it } from 'vitest';
import { apiErrorMessage, parseApiErrorMessage, type Translator } from './errorMessages';

/** Translator stub that echoes keys and interpolates nothing. */
const t: Translator = (key) => `t:${key}`;

describe('parseApiErrorMessage', () => {
  it('unwraps JSON `{ error }` bodies (the raw-JSON-inline bug)', () => {
    expect(parseApiErrorMessage('{"error":"Cannot start a conversation with yourself"}')).toBe(
      'Cannot start a conversation with yourself'
    );
  });

  it('accepts Error instances and plain text', () => {
    expect(parseApiErrorMessage(new Error('network down'))).toBe('network down');
    expect(parseApiErrorMessage('  plain text  ')).toBe('plain text');
  });

  it('returns null for empty input and the generic client fallback', () => {
    expect(parseApiErrorMessage('')).toBeNull();
    expect(parseApiErrorMessage(undefined)).toBeNull();
    expect(parseApiErrorMessage('Request failed (500)')).toBeNull();
  });

  it('keeps malformed JSON as its raw text', () => {
    expect(parseApiErrorMessage('{oops')).toBe('{oops');
    expect(parseApiErrorMessage('{"other":1}')).toBe('{"other":1}');
  });
});

describe('apiErrorMessage', () => {
  it('maps known backend texts onto translated keys', () => {
    expect(apiErrorMessage(t, '{"error":"Cannot start a conversation with yourself"}', 'chat.error.start_conversation')).toEqual({
      message: 't:chat.error.self_conversation',
    });
    expect(apiErrorMessage(t, 'This user does not accept messages', 'chat.error.start_conversation').message).toBe(
      't:chat.error.dm_policy_nobody'
    );
    expect(
      apiErrorMessage(t, 'This user only accepts messages from friends', 'chat.error.start_conversation').message
    ).toBe('t:chat.error.dm_policy_friends');
  });

  it('falls back to the generic key plus the raw server detail', () => {
    expect(apiErrorMessage(t, 'Frobnicator exploded', 'chat.error.start_conversation')).toEqual({
      message: 't:chat.error.start_conversation',
      details: 'Frobnicator exploded',
    });
  });

  it('omits details when the server sent no usable message', () => {
    expect(apiErrorMessage(t, 'Request failed (502)', 'friends.follow.error')).toEqual({
      message: 't:friends.follow.error',
    });
  });
});

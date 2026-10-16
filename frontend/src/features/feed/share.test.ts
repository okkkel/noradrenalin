// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { absoluteShareUrl, shareExternally, tryNativeShare } from './share';

/** Installs (or removes) a Web Share API stub. */
function setNavigatorShare(value: ((data: ShareData) => Promise<void>) | undefined): void {
  Object.defineProperty(navigator, 'share', { configurable: true, value, writable: true });
}

/** Installs (or removes) a `navigator.canShare` stub. */
function setNavigatorCanShare(value: ((data: ShareData) => boolean) | undefined): void {
  Object.defineProperty(navigator, 'canShare', { configurable: true, value, writable: true });
}

afterEach(() => {
  setNavigatorShare(undefined);
  setNavigatorCanShare(undefined);
  vi.restoreAllMocks();
});

describe('absoluteShareUrl', () => {
  it('resolves relative deep links against the given origin', () => {
    expect(absoluteShareUrl('/video/v1', 'https://app.example')).toBe(
      'https://app.example/video/v1',
    );
  });

  it('keeps absolute URLs untouched', () => {
    expect(absoluteShareUrl('https://cdn.example/video/v1', 'https://app.example')).toBe(
      'https://cdn.example/video/v1',
    );
  });

  it('falls back to the current window origin', () => {
    expect(absoluteShareUrl('/video/v1')).toBe(`${window.location.origin}/video/v1`);
  });
});

describe('tryNativeShare', () => {
  it('reports "unavailable" when the Web Share API is missing', async () => {
    await expect(tryNativeShare('https://app.example/video/v1')).resolves.toBe('unavailable');
  });

  it('reports "shared" when the native sheet resolves', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    setNavigatorShare(share);

    await expect(tryNativeShare('https://app.example/video/v1', 'Clip')).resolves.toBe('shared');
    expect(share).toHaveBeenCalledWith({ title: 'Clip', url: 'https://app.example/video/v1' });
  });

  it('reports "cancelled" for a user abort (AbortError)', async () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    setNavigatorShare(vi.fn().mockRejectedValue(abort));

    await expect(tryNativeShare('https://app.example/video/v1')).resolves.toBe('cancelled');
  });

  it('reports "unavailable" for other share failures', async () => {
    setNavigatorShare(vi.fn().mockRejectedValue(new Error('boom')));

    await expect(tryNativeShare('https://app.example/video/v1')).resolves.toBe('unavailable');
  });

  it('reports "unavailable" when canShare rejects the payload', async () => {
    setNavigatorShare(vi.fn().mockResolvedValue(undefined));
    setNavigatorCanShare(vi.fn().mockReturnValue(false));

    await expect(tryNativeShare('https://app.example/video/v1')).resolves.toBe('unavailable');
  });
});

describe('shareExternally', () => {
  it('counts exactly once when the native sheet resolved', async () => {
    setNavigatorShare(vi.fn().mockResolvedValue(undefined));
    const countShare = vi.fn().mockResolvedValue(undefined);
    const openFallback = vi.fn();

    const result = await shareExternally({
      url: 'https://app.example/video/v1',
      title: 'Clip',
      countShare,
      openFallback,
    });

    expect(result).toBe('counted');
    expect(countShare).toHaveBeenCalledTimes(1);
    expect(openFallback).not.toHaveBeenCalled();
  });

  it('does not count a cancelled native share and does not open the fallback', async () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    setNavigatorShare(vi.fn().mockRejectedValue(abort));
    const countShare = vi.fn();
    const openFallback = vi.fn();

    const result = await shareExternally({
      url: 'https://app.example/video/v1',
      countShare,
      openFallback,
    });

    expect(result).toBe('cancelled');
    expect(countShare).not.toHaveBeenCalled();
    expect(openFallback).not.toHaveBeenCalled();
  });

  it('opens the fallback without counting when native sharing is unavailable', async () => {
    const countShare = vi.fn();
    const openFallback = vi.fn();

    const result = await shareExternally({
      url: 'https://app.example/video/v1',
      countShare,
      openFallback,
    });

    expect(result).toBe('fallback');
    expect(countShare).not.toHaveBeenCalled();
    expect(openFallback).toHaveBeenCalledTimes(1);
  });
});

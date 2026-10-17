// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MAX_TOASTS, TOAST_DURATIONS, ToastHost, clearToasts, toast, useToast } from './Toast';

afterEach(cleanup);

/** Tiny harness: mounts the viewport and offers buttons to fire toasts. */
function Harness() {
  const api = useToast();
  return (
    <div>
      <button type="button" onClick={() => api.success('Saved')}>
        fire-success
      </button>
      <button type="button" onClick={() => api.error('Boom', { details: 'server said no' })}>
        fire-error
      </button>
      <button type="button" onClick={() => api.info('Heads up')}>
        fire-info
      </button>
      <ToastHost />
    </div>
  );
}

describe('toast system', () => {
  beforeEach(() => {
    clearToasts();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    clearToasts();
  });

  it('renders a success toast with role=status and auto-dismisses it', async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'fire-success' }));

    const status = screen.getByRole('status');
    expect(status.textContent).toContain('Saved');
    expect(status.className).toContain('toast--success');

    act(() => {
      vi.advanceTimersByTime(TOAST_DURATIONS.success + 10);
    });
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByTestId('toast-viewport')).toBeNull();
  });

  it('renders errors with role=alert, details line and a longer lifetime', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'fire-error' }));

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Boom');
    expect(alert.textContent).toContain('server said no');
    expect(alert.className).toContain('toast--error');

    act(() => {
      vi.advanceTimersByTime(TOAST_DURATIONS.success + 10);
    });
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('stacks toasts and caps the stack at MAX_TOASTS', () => {
    render(<Harness />);
    for (let index = 0; index < MAX_TOASTS + 2; index += 1) {
      fireEvent.click(screen.getByRole('button', { name: 'fire-info' }));
    }
    expect(screen.getAllByRole('status').length).toBe(MAX_TOASTS);
  });

  it('dismisses a toast through the close button', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'fire-success' }));

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('keeps toasts until dismissed when the duration is zero', () => {
    render(<Harness />);
    act(() => {
      toast.success('Pinned', { durationMs: 0 });
    });

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByRole('status').textContent).toContain('Pinned');
  });

  it('drops pending toasts when the host unmounts', () => {
    const { unmount } = render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'fire-error' }));
    expect(screen.getByRole('alert')).toBeTruthy();

    unmount();
    act(() => {
      vi.runOnlyPendingTimers();
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

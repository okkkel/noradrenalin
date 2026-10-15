// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useDebounce } from '../hooks/useDebounce';

describe('useDebounce', () => {
  it('should return initial value immediately and update only after delay', () => {
    vi.useFakeTimers();

    const { result, rerender } = renderHook(
      ({ value, delay }: { value: string; delay: number }) => useDebounce(value, delay),
      { initialProps: { value: 'initial', delay: 300 } }
    );

    expect(result.current).toBe('initial');

    // Update input prop
    rerender({ value: 'updated', delay: 300 });

    // Should still be 'initial' immediately
    expect(result.current).toBe('initial');

    // Advance 200ms -> still 'initial'
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(result.current).toBe('initial');

    // Advance remaining 100ms -> now 'updated'
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(result.current).toBe('updated');

    vi.useRealTimers();
  });
});

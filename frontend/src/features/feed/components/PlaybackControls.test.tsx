// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MuteToggle, SeekBar } from './PlaybackControls';

// Vitest globals are disabled, so @testing-library's auto-cleanup is not
// registered; unmount between tests explicitly.
afterEach(cleanup);

/** jsdom rects are all zero — give the slider a real geometry. */
function mockRect(element: Element, width: number, left = 0): void {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
    x: left,
    y: 0,
    top: 0,
    left,
    right: left + width,
    bottom: 20,
    width,
    height: 20,
    toJSON: () => ({}),
  } as DOMRect);
}

describe('SeekBar', () => {
  it('seeks to the clicked position', () => {
    const onSeek = vi.fn();
    render(<SeekBar currentTime={0} duration={100} onSeek={onSeek} />);

    const slider = screen.getByRole('slider', { name: 'Seek' });
    mockRect(slider, 200);
    fireEvent.click(slider, { clientX: 50 });

    expect(onSeek).toHaveBeenCalledWith(25);
  });

  it('supports keyboard seeking (arrows, Home, End)', () => {
    const onSeek = vi.fn();
    render(<SeekBar currentTime={30} duration={100} onSeek={onSeek} />);

    const slider = screen.getByRole('slider', { name: 'Seek' });
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(onSeek).toHaveBeenCalledWith(35);

    fireEvent.keyDown(slider, { key: 'ArrowLeft' });
    expect(onSeek).toHaveBeenCalledWith(25);

    fireEvent.keyDown(slider, { key: 'Home' });
    expect(onSeek).toHaveBeenCalledWith(0);

    fireEvent.keyDown(slider, { key: 'End' });
    expect(onSeek).toHaveBeenCalledWith(100);
  });

  it('ignores clicks while the duration is unknown', () => {
    const onSeek = vi.fn();
    render(<SeekBar currentTime={0} duration={0} onSeek={onSeek} />);

    fireEvent.click(screen.getByRole('slider', { name: 'Seek' }), { clientX: 50 });

    expect(onSeek).not.toHaveBeenCalled();
  });

  it('scrubs with a pointer drag: down seeks at once, move follows, up finalises', () => {
    const onSeek = vi.fn();
    render(<SeekBar currentTime={0} duration={100} onSeek={onSeek} />);

    const slider = screen.getByRole('slider', { name: 'Seek' });
    mockRect(slider, 200);

    // Pointerdown sets the position immediately (live preview).
    fireEvent.pointerDown(slider, { clientX: 20, pointerId: 1 });
    expect(onSeek).toHaveBeenLastCalledWith(10);

    // Pointermove keeps scrubbing.
    fireEvent.pointerMove(slider, { clientX: 100, pointerId: 1 });
    expect(onSeek).toHaveBeenLastCalledWith(50);

    // Beyond the right edge clamps to the duration.
    fireEvent.pointerMove(slider, { clientX: 260, pointerId: 1 });
    expect(onSeek).toHaveBeenLastCalledWith(100);

    // Pointerup finalises the last position ("let go").
    fireEvent.pointerUp(slider, { clientX: 260, pointerId: 1 });
    expect(onSeek).toHaveBeenLastCalledWith(100);
    expect(onSeek).toHaveBeenCalledTimes(4);
  });

  it('does not seek on pointer moves without an active drag', () => {
    const onSeek = vi.fn();
    render(<SeekBar currentTime={0} duration={100} onSeek={onSeek} />);

    const slider = screen.getByRole('slider', { name: 'Seek' });
    mockRect(slider, 200);

    fireEvent.pointerMove(slider, { clientX: 100, pointerId: 1 });
    fireEvent.pointerUp(slider, { clientX: 100, pointerId: 1 });

    expect(onSeek).not.toHaveBeenCalled();
  });

  it('ignores drags while the duration is unknown', () => {
    const onSeek = vi.fn();
    render(<SeekBar currentTime={0} duration={0} onSeek={onSeek} />);

    const slider = screen.getByRole('slider', { name: 'Seek' });
    mockRect(slider, 200);

    fireEvent.pointerDown(slider, { clientX: 20, pointerId: 1 });
    fireEvent.pointerMove(slider, { clientX: 100, pointerId: 1 });
    fireEvent.pointerUp(slider, { clientX: 100, pointerId: 1 });

    expect(onSeek).not.toHaveBeenCalled();
  });

  it('disables native touch panning so the feed does not scroll while dragging', () => {
    render(<SeekBar currentTime={0} duration={100} onSeek={vi.fn()} />);

    const slider = screen.getByRole('slider', { name: 'Seek' });
    expect(slider.className).toContain('touch-none');
  });
});

describe('MuteToggle', () => {
  it('exposes the mute state and toggles', () => {
    const onToggle = vi.fn();
    const { rerender } = render(<MuteToggle muted onToggle={onToggle} />);

    fireEvent.click(screen.getByRole('button', { name: 'Unmute' }));
    expect(onToggle).toHaveBeenCalledTimes(1);

    rerender(<MuteToggle muted={false} onToggle={onToggle} />);
    expect(screen.getByRole('button', { name: 'Mute' })).toBeTruthy();
  });
});

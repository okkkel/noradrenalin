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

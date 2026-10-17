// @vitest-environment jsdom
/**
 * Tests of the core tabs: ARIA wiring, click selection and keyboard
 * navigation (Arrow keys with wrap-around, Home/End, disabled tabs skipped).
 * All visual states live in the `.tabs*` classes of `src/index.css`.
 */

import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { Tabs, type TabItem } from './Tabs';

afterEach(cleanup);

const items = [
  { id: 'videos', label: 'Videos' },
  { id: 'liked', label: 'Liked' },
  { id: 'saved', label: 'Saved' },
] as const;

/** Uncontrolled wrapper that mirrors the real (stateful) usage. */
function ControlledTabs({ tabs = items as readonly TabItem[] }: { tabs?: readonly TabItem[] }) {
  const [value, setValue] = useState(tabs[0].id);
  return <Tabs items={tabs} value={value} onChange={setValue} />;
}

describe('Tabs', () => {
  it('renders a tablist with the selected tab and calls onChange on click', () => {
    const onChange = vi.fn();
    render(<Tabs items={items} value="videos" onChange={onChange} ariaLabel="Profile" />);

    expect(screen.getByRole('tablist', { name: 'Profile' })).toBeTruthy();
    expect(screen.getAllByRole('tab')).toHaveLength(3);
    expect(screen.getByRole('tab', { name: 'Videos' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tab', { name: 'Liked' }).getAttribute('aria-selected')).toBe('false');

    fireEvent.click(screen.getByRole('tab', { name: 'Saved' }));
    expect(onChange).toHaveBeenCalledWith('saved');
  });

  it('keeps only the selected tab in the tab order (roving tabindex)', () => {
    render(<Tabs items={items} value="liked" onChange={vi.fn()} />);

    expect(screen.getByRole('tab', { name: 'Videos' }).getAttribute('tabindex')).toBe('-1');
    expect(screen.getByRole('tab', { name: 'Liked' }).getAttribute('tabindex')).toBe('0');
    expect(screen.getByRole('tab', { name: 'Saved' }).getAttribute('tabindex')).toBe('-1');
  });

  it('moves selection with ArrowRight/ArrowLeft and wraps around', () => {
    render(<ControlledTabs />);

    const list = screen.getByRole('tablist');
    fireEvent.keyDown(list, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Liked' }).getAttribute('aria-selected')).toBe('true');

    fireEvent.keyDown(list, { key: 'ArrowLeft' });
    expect(screen.getByRole('tab', { name: 'Videos' }).getAttribute('aria-selected')).toBe('true');

    // Wrap-around from the first tab to the last one.
    fireEvent.keyDown(list, { key: 'ArrowLeft' });
    expect(screen.getByRole('tab', { name: 'Saved' }).getAttribute('aria-selected')).toBe('true');
  });

  it('supports Home/End and skips disabled tabs', () => {
    render(
      <ControlledTabs
        tabs={[items[0], { ...items[1], disabled: true }, items[2]]}
      />
    );

    const list = screen.getByRole('tablist');
    // ArrowRight skips the disabled "Liked" tab.
    fireEvent.keyDown(list, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Saved' }).getAttribute('aria-selected')).toBe('true');

    fireEvent.keyDown(list, { key: 'End' });
    expect(screen.getByRole('tab', { name: 'Saved' }).getAttribute('aria-selected')).toBe('true');

    fireEvent.keyDown(list, { key: 'Home' });
    expect(screen.getByRole('tab', { name: 'Videos' }).getAttribute('aria-selected')).toBe('true');
  });

  it('wires aria-controls when a panel id is provided', () => {
    render(
      <Tabs
        items={[{ id: 'videos', label: 'Videos', panelId: 'panel-videos' }]}
        value="videos"
        onChange={vi.fn()}
      />
    );

    expect(screen.getByRole('tab', { name: 'Videos' }).getAttribute('aria-controls')).toBe(
      'panel-videos'
    );
  });
});

// @vitest-environment jsdom
/**
 * Tests of the core themed select: popover rendering, ARIA wiring, click and
 * keyboard selection, Escape/outside-click closing. All visual states live in
 * the `.select-*` classes of `src/index.css`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { Select } from './Select';

afterEach(cleanup);

const options = [
  { value: 'everyone', label: 'Everyone' },
  { value: 'friends', label: 'Friends only' },
  { value: 'nobody', label: 'Nobody' },
] as const;

describe('Select', () => {
  it('opens the themed listbox and selects an option by click', async () => {
    const onChange = vi.fn();
    render(
      <Select options={options} value="everyone" onChange={onChange} ariaLabel="Direct messages" />
    );

    const trigger = screen.getByRole('combobox', { name: 'Direct messages' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('listbox', { name: 'Direct messages' })).toBeTruthy();
    expect(screen.getAllByRole('option')).toHaveLength(3);
    expect(screen.getByRole('option', { name: 'Everyone' }).getAttribute('aria-selected')).toBe(
      'true'
    );

    fireEvent.click(screen.getByRole('option', { name: 'Friends only' }));
    expect(onChange).toHaveBeenCalledWith('friends');
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
  });

  it('selects with the keyboard (ArrowDown/ArrowUp + Enter)', () => {
    const onChange = vi.fn();
    render(
      <Select options={options} value="everyone" onChange={onChange} ariaLabel="Direct messages" />
    );

    const trigger = screen.getByRole('combobox', { name: 'Direct messages' });
    fireEvent.keyDown(trigger, { key: 'ArrowDown' }); // opens on the selected option
    expect(trigger.getAttribute('aria-activedescendant')).toContain('-option-0');

    fireEvent.keyDown(trigger, { key: 'ArrowDown' }); // moves to "Friends only"
    fireEvent.keyDown(trigger, { key: 'Enter' }); // picks it
    expect(onChange).toHaveBeenCalledWith('friends');
  });

  it('closes on Escape and on outside clicks', async () => {
    render(<Select options={options} value="everyone" onChange={vi.fn()} ariaLabel="DM policy" />);

    const trigger = screen.getByRole('combobox', { name: 'DM policy' });
    fireEvent.click(trigger);
    fireEvent.keyDown(trigger, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());

    fireEvent.click(trigger);
    fireEvent.mouseDown(document.body);
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
  });

  it('supports a visible label as accessible name', () => {
    render(<Select label="App language" options={options} value="everyone" onChange={vi.fn()} />);

    const trigger = screen.getByRole('combobox', { name: 'App language' });
    const labelId = trigger.id ? `${trigger.id}-label` : '';
    expect(document.getElementById(labelId)?.textContent).toBe('App language');
  });
});

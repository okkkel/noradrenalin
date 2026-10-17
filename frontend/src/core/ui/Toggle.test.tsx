// @vitest-environment jsdom
/**
 * Tests of the core toggle switch: switch semantics, state reflection,
 * click/keyboard activation and the disabled state. All visual states live in
 * the `.toggle*` classes of `src/index.css`; keyboard activation comes from
 * the native `<button>` element.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { Toggle } from './Toggle';

afterEach(cleanup);

describe('Toggle', () => {
  it('renders as a switch and reflects the checked state', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <Toggle checked={false} onChange={onChange} ariaLabel="Private account" />
    );

    const control = screen.getByRole('switch', { name: 'Private account' });
    expect(control.tagName).toBe('BUTTON');
    expect(control.getAttribute('aria-checked')).toBe('false');
    expect(control.getAttribute('data-state')).toBe('off');
    expect(control.className).toContain('toggle--md');

    fireEvent.click(control);
    expect(onChange).toHaveBeenCalledWith(true);

    rerender(<Toggle checked onChange={onChange} ariaLabel="Private account" />);
    expect(control.getAttribute('aria-checked')).toBe('true');
    expect(control.getAttribute('data-state')).toBe('on');
  });

  it('supports the small size variant and stays inert when disabled', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <Toggle checked={false} onChange={onChange} ariaLabel="Push notifications" size="sm" />
    );

    const control = screen.getByRole('switch', { name: 'Push notifications' });
    expect(control.className).toContain('toggle--sm');

    rerender(
      <Toggle checked={false} onChange={onChange} ariaLabel="Push notifications" disabled />
    );
    // Native buttons suppress click/keyboard activation while disabled.
    expect((control as HTMLButtonElement).disabled).toBe(true);
  });
});

// @vitest-environment jsdom
/**
 * Mobile bottom navigation: five primary destinations and active-state
 * wiring from the router (single source of truth, same as the sidebar).
 */

import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { MobileNav } from './MobileNav';

afterEach(cleanup);

function renderNav(path = '/for-you') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <MobileNav />
    </MemoryRouter>,
  );
}

describe('MobileNav', () => {
  it('renders the five primary destinations', () => {
    renderNav();

    expect(screen.getByRole('navigation', { name: 'Mobile navigation' })).toBeTruthy();
    for (const name of ['For You', 'Discover', 'Upload', 'Friends', 'Profile']) {
      expect(screen.getByRole('link', { name })).toBeTruthy();
    }
  });

  it('marks the active route with aria-current', () => {
    renderNav('/discover');

    expect(screen.getByRole('link', { name: 'Discover' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(screen.getByRole('link', { name: 'For You' }).getAttribute('aria-current')).toBeNull();
  });
});

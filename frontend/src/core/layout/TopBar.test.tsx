// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { TopBar } from './TopBar';
import { NavigationProvider } from '../navigation/NavigationContext';

// Vitest globals are disabled, so @testing-library's auto-cleanup is not
// registered; unmount between tests explicitly.
afterEach(cleanup);

/** Renders the pathname so navigation effects are observable. */
function LocationProbe() {
  const location = useLocation();
  return <span data-testid="probe-path">{location.pathname}</span>;
}

function renderTopBar(path: string, title = 'For You') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <NavigationProvider>
        <TopBar title={title} />
        <LocationProbe />
      </NavigationProvider>
    </MemoryRouter>,
  );
}

describe('TopBar', () => {
  it('renders the tab strip on the For You route', () => {
    renderTopBar('/for-you');

    const tablist = screen.getByRole('tablist', { name: 'Feed selection' });
    expect(tablist).toBeTruthy();

    const forYou = screen.getByRole('tab', { name: 'For You' });
    const following = screen.getByRole('tab', { name: 'Following' });
    expect(forYou.getAttribute('aria-selected')).toBe('true');
    expect(following.getAttribute('aria-selected')).toBe('false');
  });

  it('marks Following active on the following route', () => {
    renderTopBar('/following', 'Following');

    expect(screen.getByRole('tab', { name: 'Following' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(screen.getByRole('tab', { name: 'For You' }).getAttribute('aria-selected')).toBe(
      'false',
    );
  });

  it('renders no tabs on non-feed routes', () => {
    renderTopBar('/discover', 'Discover');

    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.getByText('Discover')).toBeTruthy();
  });

  it('renders no profile avatar link anymore (own profile lives in the sidebar chip)', () => {
    renderTopBar('/discover', 'Discover');

    expect(screen.queryByRole('link')).toBeNull();
  });

  it('navigates to the tab route on click', () => {
    renderTopBar('/for-you');

    fireEvent.click(screen.getByRole('tab', { name: 'Following' }));

    expect(screen.getByTestId('probe-path').textContent).toBe('/following');
  });

  it('opens the mobile drawer from the menu button', () => {
    const onMenuClick = vi.fn();
    render(
      <MemoryRouter initialEntries={['/discover']}>
        <NavigationProvider>
          <TopBar menuOpen={false} onMenuClick={onMenuClick} title="Discover" />
        </NavigationProvider>
      </MemoryRouter>,
    );

    const button = screen.getByRole('button', { name: 'Open navigation' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button);
    expect(onMenuClick).toHaveBeenCalledTimes(1);
  });
});

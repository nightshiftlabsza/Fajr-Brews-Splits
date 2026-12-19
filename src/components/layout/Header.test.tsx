/** @vitest-environment jsdom */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockStoreState = {
  user: { email: 'owner@example.com' },
  signOut: vi.fn(),
};

vi.mock('../../store/appStore', () => ({
  useAppStore: () => mockStoreState,
}));

import { Header } from './Header';

describe('Header navigation', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.clearAllMocks();
    mockStoreState.signOut = vi.fn();
  });

  it('shows Orders and Past Orders without a separate invoice tab', () => {
    act(() => {
      root.render(<Header currentTab="order" onTabChange={() => undefined} />);
    });

    const labels = Array.from(container.querySelectorAll('button'))
      .map((button) => button.textContent?.trim())
      .filter(Boolean);

    expect(labels).toContain('Active Orders');
    expect(labels).toContain('My Stats');
    expect(labels).toContain('Past Orders');
    expect(labels).toContain('Settings');
    expect(labels).not.toContain('People');
    expect(labels).not.toContain('Invoices');
  });

  it('shows My Stats and My Orders for participant-only navigation', () => {
    act(() => {
      root.render(<Header currentTab="my-stats" onTabChange={() => undefined} participantOnly />);
    });

    const labels = Array.from(container.querySelectorAll('button'))
      .map((button) => button.textContent?.trim())
      .filter(Boolean);

    expect(labels).toContain('My Stats');
    expect(labels).toContain('My Orders');
    expect(labels).not.toContain('Order');
    expect(labels).not.toContain('People');
  });

  it('opens the profile menu in the top-right and signs out from there', async () => {
    act(() => {
      root.render(<Header currentTab="order" onTabChange={() => undefined} />);
    });

    const trigger = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.includes('owner@example.com'));
    expect(trigger).toBeTruthy();

    act(() => {
      trigger!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    const logoutButton = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Sign out');
    expect(logoutButton).toBeTruthy();

    act(() => {
      logoutButton!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(mockStoreState.signOut).toHaveBeenCalledTimes(1);
  });

  it('triggers onTabChange when desktop tab is clicked', () => {
    const handleTabChange = vi.fn();
    act(() => {
      root.render(<Header currentTab="order" onTabChange={handleTabChange} />);
    });

    const settingsTab = container.querySelector('.nav-desktop-tabs button:last-child');
    expect(settingsTab).toBeTruthy();

    act(() => {
      settingsTab!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(handleTabChange).toHaveBeenCalledWith('settings');
  });

  it('renders the realtime sync dot and brand typography', () => {
    act(() => {
      root.render(<Header currentTab="order" onTabChange={() => undefined} />);
    });

    const syncDot = container.querySelector('.realtime-dot');
    expect(syncDot).toBeTruthy();
    expect(syncDot?.getAttribute('title')).toBe('Realtime sync active');

    const lockup = container.querySelector('.splits-lockup');
    expect(lockup).toBeTruthy();

    const brandName = container.querySelector('.splits-brand-name');
    expect(brandName?.textContent).toBe('Splits.');

    const attribution = container.querySelector('.splits-attribution');
    expect(attribution?.textContent).toBe('by Fajr Brews');
  });

  it('maintains accessible aria-expanded and disclosure controls on user profile trigger', () => {
    act(() => {
      root.render(<Header currentTab="order" onTabChange={() => undefined} />);
    });

    const trigger = container.querySelector('.nav-user-trigger');
    expect(trigger?.getAttribute('aria-haspopup')).toBeNull();
    expect(trigger?.getAttribute('aria-expanded')).toBe('false');

    act(() => {
      trigger!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(trigger?.getAttribute('aria-expanded')).toBe('true');
    expect(trigger?.getAttribute('aria-controls')).toBe('account-options');
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(trigger?.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });

  it('renders floating mobile bottom navigation with aria-current on active tab', () => {
    act(() => {
      root.render(<Header currentTab="my-stats" onTabChange={() => undefined} />);
    });

    const bottomNav = container.querySelector('.nav-bottom');
    expect(bottomNav).toBeTruthy();
    expect(bottomNav?.getAttribute('aria-label')).toBe('Primary navigation');

    const activeBottomTab = bottomNav?.querySelector('.nav-bottom-tab.active');
    expect(activeBottomTab?.getAttribute('aria-current')).toBe('page');
    expect(activeBottomTab?.textContent).toContain('My Stats');
  });

  it('verifies required tokens.css definitions for M2 milestone', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const tokensContent = fs.readFileSync(path.resolve(__dirname, '../../styles/tokens.css'), 'utf-8');

    expect(tokensContent).toContain('--content-max-width: 1200px;');
    expect(tokensContent).toContain('--color-warning:        #813807;');
    expect(tokensContent).toContain('--color-warning-bg:     #fef3c7;');
    expect(tokensContent).toContain('--color-warning:        #FFCE6B;');
    expect(tokensContent).toContain('--color-warning-bg:     #48230F;');
  });
});

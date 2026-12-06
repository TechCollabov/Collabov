/**
 * Feature: Navbar — public site navigation.
 * The mobile panel is always in the DOM (translated off-screen), so link queries
 * are scoped to the desktop area or the mobile panel.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Navbar from '@/components/layout/Navbar';
import { renderWithRouter, createMockUser, createMockAuthValue } from '../../test-utils';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: vi.fn() }));
import { useAuth } from '@/contexts/AuthContext';

const mobilePanel = (c: HTMLElement) => c.querySelector('.fixed.inset-0') as HTMLElement;
const desktop = (c: HTMLElement) => c.querySelector('header > div') as HTMLElement;

describe('Feature: Navbar', () => {
  beforeEach(() => vi.mocked(useAuth).mockReturnValue(createMockAuthValue() as never));

  it('links the logo home', () => {
    const { container } = renderWithRouter(<Navbar />);
    expect(within(container.querySelector('header')!).getAllByRole('link', { name: /collabov/i })[0]).toHaveAttribute('href', '/');
  });

  it('shows the product links and no marketplace links', () => {
    const { container } = renderWithRouter(<Navbar />);
    const d = within(desktop(container));
    expect(d.getByRole('link', { name: 'How it works' })).toHaveAttribute('href', '/how-it-works');
    expect(d.getByRole('link', { name: 'How we use AI' })).toHaveAttribute('href', '/ai-use');
    expect(d.getByRole('link', { name: 'Security' })).toHaveAttribute('href', '/security');
    expect(d.getByRole('link', { name: 'About' })).toHaveAttribute('href', '/about');
    expect(d.getByRole('link', { name: 'Contact' })).toHaveAttribute('href', '/contact');
    for (const gone of [/packages/i, /tenders/i, /jobs/i, /post a job/i, /outsource/i, /calculator/i, /ir35/i]) {
      expect(screen.queryByRole('link', { name: gone })).toBeNull();
    }
  });

  it('offers sign in and the free pilot when signed out', () => {
    const { container } = renderWithRouter(<Navbar />);
    for (const area of [desktop(container), mobilePanel(container)]) {
      expect(within(area).getByRole('link', { name: /^sign in$/i, hidden: true })).toHaveAttribute('href', '/signin');
      expect(within(area).getByRole('link', { name: /start free pilot/i, hidden: true })).toHaveAttribute('href', '/signup');
    }
  });

  it('offers the workspace and sign out when signed in', async () => {
    const auth = createMockAuthValue({ user: createMockUser() });
    vi.mocked(useAuth).mockReturnValue(auth as never);
    const { container } = renderWithRouter(<Navbar />);
    const d = within(desktop(container));
    expect(d.getByRole('link', { name: /open workspace/i })).toHaveAttribute('href', '/app');
    expect(d.queryByRole('link', { name: /^sign in$/i })).toBeNull();
    await userEvent.click(d.getByRole('button', { name: /sign out/i }));
    expect(auth.signOut).toHaveBeenCalled();
  });

  it('opens and closes the mobile menu', async () => {
    const { container } = renderWithRouter(<Navbar />);
    const toggle = screen.getByRole('button', { name: /toggle menu/i });
    expect(mobilePanel(container)).toHaveClass('translate-x-full');
    await userEvent.click(toggle);
    expect(mobilePanel(container)).toHaveClass('translate-x-0');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(screen.getByRole('button', { name: /close menu/i }));
    expect(mobilePanel(container)).toHaveClass('translate-x-full');
  });
});

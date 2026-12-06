/** Feature: sign in and sign up. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import SignInPage, { friendlyAuthError } from '@/pages/SignInPage';
import SignUpPage from '@/pages/SignUpPage';
import { renderWithRouter, createMockUser, createMockAuthValue } from '../../test-utils';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: vi.fn() }));
vi.mock('@/governance/live/identityApi', () => ({ startSso: vi.fn() }));
import { startSso } from '@/governance/live/identityApi';
import { useAuth } from '@/contexts/AuthContext';

function renderAt(path: string, auth: Record<string, unknown> = {}, state?: unknown) {
  const value = createMockAuthValue(auth);
  vi.mocked(useAuth).mockReturnValue(value as never);
  renderWithRouter(
    <HelmetProvider>
      <Routes>
        <Route path="/signin" element={<SignInPage />} />
        <Route path="/signup" element={<SignUpPage />} />
        <Route path="/app/*" element={<p>workspace home</p>} />
      </Routes>
    </HelmetProvider>,
    { routerProps: { initialEntries: [{ pathname: path, state }] } },
  );
  return value;
}

describe('Feature: Sign in', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders the form with links to reset and sign up', () => {
    renderAt('/signin');
    expect(screen.getByPlaceholderText('Enter your email')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Enter your password')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /forgot password/i })).toHaveAttribute('href', '/forgot-password');
    expect(screen.getByRole('link', { name: /^sign up$/i })).toHaveAttribute('href', '/signup');
  });

  it('offers single sign-on and falls back to the password when the domain has none', async () => {
    vi.mocked(startSso).mockResolvedValue(false);
    renderAt('/signin');
    await userEvent.click(screen.getByRole('button', { name: /single sign-on/i }));
    const go = screen.getByRole('button', { name: /continue with single sign-on/i });
    expect(go).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Work email'), 'priya@halden.co.uk');
    await userEvent.click(go);
    await waitFor(() => expect(startSso).toHaveBeenCalledWith('priya@halden.co.uk'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/does not use single sign-on/);
    await userEvent.click(screen.getByRole('button', { name: /password instead/i }));
    expect(screen.getByPlaceholderText('Enter your password')).toBeInTheDocument();
  });

  it('validates before calling sign in', async () => {
    const auth = renderAt('/signin');
    await userEvent.click(screen.getByRole('button', { name: /^sign in$/i }));
    expect(await screen.findByText('Valid email is required')).toBeInTheDocument();
    expect(screen.getByText('Password is required')).toBeInTheDocument();
    expect(auth.signIn).not.toHaveBeenCalled();
  });

  it('submits the credentials', async () => {
    const auth = renderAt('/signin');
    await userEvent.type(screen.getByLabelText('Email address'), 'priya@halden.co.uk');
    await userEvent.type(screen.getByLabelText('Password'), 'secret-pass-1');
    await userEvent.click(screen.getByRole('button', { name: /^sign in$/i }));
    await waitFor(() => expect(auth.signIn).toHaveBeenCalledWith('priya@halden.co.uk', 'secret-pass-1'));
  });

  it('shows a friendly message when sign in fails', async () => {
    renderAt('/signin', { signIn: vi.fn().mockRejectedValue(new Error('Invalid login credentials')) });
    await userEvent.type(screen.getByLabelText('Email address'), 'priya@halden.co.uk');
    await userEvent.type(screen.getByLabelText('Password'), 'wrong');
    await userEvent.click(screen.getByRole('button', { name: /^sign in$/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect email or password.');
  });

  it('sends a signed-in user to the workspace', async () => {
    renderAt('/signin', { user: createMockUser() });
    expect(await screen.findByText('workspace home')).toBeInTheDocument();
  });

  it('ignores a return path outside the workspace', async () => {
    renderAt('/signin', { user: createMockUser() }, { from: { pathname: '/admin' } });
    expect(await screen.findByText('workspace home')).toBeInTheDocument();
  });

  it('maps auth errors to plain English', () => {
    expect(friendlyAuthError('Email not confirmed')).toMatch(/confirm your email/i);
    expect(friendlyAuthError('Too many requests')).toMatch(/too many attempts/i);
    expect(friendlyAuthError('')).toBe('Sign-in failed. Try again.');
  });
});

describe('Feature: Sign up', () => {
  beforeEach(() => vi.clearAllMocks());

  async function fill(password = 'governance42') {
    await userEvent.type(screen.getByLabelText('Your name'), 'Priya Shah');
    await userEvent.type(screen.getByLabelText('Work email'), 'priya@halden.co.uk');
    await userEvent.type(screen.getByLabelText('Organisation'), 'Halden Group');
    await userEvent.type(screen.getByLabelText('Password'), password);
    await userEvent.click(screen.getByRole('button', { name: /create account/i }));
  }

  it('rejects a weak password', async () => {
    const auth = renderAt('/signup');
    await fill('short');
    expect(await screen.findByText('Use at least 10 characters')).toBeInTheDocument();
    expect(auth.signUp).not.toHaveBeenCalled();
  });

  it('asks the user to confirm their email when no session is returned', async () => {
    const auth = renderAt('/signup');
    await fill();
    expect(await screen.findByText('Check your email')).toBeInTheDocument();
    expect(auth.signUp).toHaveBeenCalledWith({
      fullName: 'Priya Shah', email: 'priya@halden.co.uk', organisation: 'Halden Group', password: 'governance42',
    });
  });

  it('goes straight to the workspace when a session is returned', async () => {
    renderAt('/signup', { signUp: vi.fn().mockResolvedValue({ hasSession: true }) });
    await fill();
    expect(await screen.findByText('workspace home')).toBeInTheDocument();
  });

  it('explains an existing account', async () => {
    renderAt('/signup', { signUp: vi.fn().mockRejectedValue(new Error('An account with this email already exists.')) });
    await fill();
    expect(await screen.findByRole('alert')).toHaveTextContent(/already exists/i);
  });
});

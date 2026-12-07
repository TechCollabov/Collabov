/** Feature: sign in and sign up with an emailed one-time code. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import SignInPage from '@/pages/SignInPage';
import SignUpPage from '@/pages/SignUpPage';
import { friendlyAuthError } from '@/lib/authErrors';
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
    { routerProps: { initialEntries: [{ pathname: path.split('?')[0], search: path.includes('?') ? `?${path.split('?')[1]}` : '', state }] } },
  );
  return value;
}

describe('Feature: Sign in with an emailed code', () => {
  beforeEach(() => vi.clearAllMocks());

  it('asks only for a work email: no password, no reset link', () => {
    renderAt('/signin');
    expect(screen.getByLabelText('Work email')).toBeInTheDocument();
    expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /forgot/i })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /start a free pilot/i })).toHaveAttribute('href', '/signup');
  });

  it('checks the email before sending a code', async () => {
    const auth = renderAt('/signin');
    await userEvent.click(screen.getByRole('button', { name: /email me a code/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter your work email.');
    expect(auth.sendCode).not.toHaveBeenCalled();
  });

  it('sends a code to an existing account, then signs in with it', async () => {
    const auth = renderAt('/signin');
    await userEvent.type(screen.getByLabelText('Work email'), 'priya@halden.co.uk');
    await userEvent.click(screen.getByRole('button', { name: /email me a code/i }));
    await waitFor(() => expect(auth.sendCode).toHaveBeenCalledWith('priya@halden.co.uk'));
    expect(await screen.findByText('Check your email')).toBeInTheDocument();
    const go = screen.getByRole('button', { name: /^sign in$/i });
    expect(go).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Code from the email'), '482913');
    await userEvent.click(go);
    await waitFor(() => expect(auth.verifyCode).toHaveBeenCalledWith('priya@halden.co.uk', '482913'));
  });

  it('explains a wrong or expired code', async () => {
    renderAt('/signin', { verifyCode: vi.fn().mockRejectedValue(new Error('Token has expired or is invalid')) });
    await userEvent.type(screen.getByLabelText('Work email'), 'priya@halden.co.uk');
    await userEvent.click(screen.getByRole('button', { name: /email me a code/i }));
    await userEvent.type(await screen.findByLabelText('Code from the email'), '000000');
    await userEvent.click(screen.getByRole('button', { name: /^sign in$/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/wrong or has expired/);
  });

  it('points someone without an account to the pilot sign-up', async () => {
    renderAt('/signin', { sendCode: vi.fn().mockRejectedValue(new Error('Signups not allowed for otp')) });
    await userEvent.type(screen.getByLabelText('Work email'), 'new@elsewhere.co.uk');
    await userEvent.click(screen.getByRole('button', { name: /email me a code/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/no Collabov account for this email/);
  });

  it('offers single sign-on and falls back to an emailed code when the domain has none', async () => {
    vi.mocked(startSso).mockResolvedValue(false);
    renderAt('/signin');
    await userEvent.click(screen.getByRole('button', { name: /single sign-on/i }));
    const go = screen.getByRole('button', { name: /continue with single sign-on/i });
    expect(go).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Work email'), 'priya@halden.co.uk');
    await userEvent.click(go);
    await waitFor(() => expect(startSso).toHaveBeenCalledWith('priya@halden.co.uk'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/does not use single sign-on/);
    await userEvent.click(screen.getByRole('button', { name: /email me a code instead/i }));
    expect(screen.getByRole('button', { name: /email me a code/i })).toBeInTheDocument();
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
    expect(friendlyAuthError('For security purposes, you can only request this after 42 seconds.')).toMatch(/too many attempts/i);
    expect(friendlyAuthError('Too many requests')).toMatch(/too many attempts/i);
    expect(friendlyAuthError('')).toBe('Sign-in failed. Try again.');
  });
});

describe('Feature: Start a pilot (sign up)', () => {
  beforeEach(() => vi.clearAllMocks());

  async function fill() {
    await userEvent.type(screen.getByLabelText('Your name'), 'Priya Shah');
    await userEvent.type(screen.getByLabelText('Work email'), 'priya@halden.co.uk');
    await userEvent.type(screen.getByLabelText('Organisation'), 'Halden Group');
    await userEvent.click(screen.getByRole('button', { name: /email me a code/i }));
  }

  it('asks for name, work email and organisation, with no password', async () => {
    const auth = renderAt('/signup');
    expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /email me a code/i }));
    expect(await screen.findByText('Enter your name')).toBeInTheDocument();
    expect(auth.sendCode).not.toHaveBeenCalled();
  });

  it('sends a code that creates the account, then signs in with it', async () => {
    const auth = renderAt('/signup');
    await fill();
    await waitFor(() => expect(auth.sendCode).toHaveBeenCalledWith('priya@halden.co.uk', { fullName: 'Priya Shah', organisation: 'Halden Group' }));
    await userEvent.type(await screen.findByLabelText('Code from the email'), '123456');
    await userEvent.click(screen.getByRole('button', { name: /^sign in$/i }));
    await waitFor(() => expect(auth.verifyCode).toHaveBeenCalledWith('priya@halden.co.uk', '123456'));
  });

  it('fills in the email and organisation from an invitation link', () => {
    renderAt('/signup?email=sam%40northbridge.co.uk&org=Northbridge%20IT');
    expect(screen.getByLabelText('Work email')).toHaveValue('sam@northbridge.co.uk');
    expect(screen.getByLabelText('Organisation')).toHaveValue('Northbridge IT');
  });
});

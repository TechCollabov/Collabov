/** Feature: RequireAuth — guards the workspace at /app. */
import { describe, it, expect, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { RequireAuth } from '@/components/auth/ProtectedRoute';
import { renderWithRouter, createMockUser, createMockAuthValue } from '../../test-utils';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: vi.fn() }));
import { useAuth } from '@/contexts/AuthContext';

function From() {
  const state = useLocation().state as { from?: { pathname: string } } | null;
  return <p>from:{state?.from?.pathname}</p>;
}

function renderAt(path: string, auth: Record<string, unknown>) {
  vi.mocked(useAuth).mockReturnValue(createMockAuthValue(auth) as never);
  return renderWithRouter(
    <Routes>
      <Route path="/app/*" element={<RequireAuth><p>workspace</p></RequireAuth>} />
      <Route path="/signin" element={<><p>sign in page</p><From /></>} />
      <Route path="/mfa-challenge" element={<><p>mfa page</p><From /></>} />
      <Route path="/mfa-setup" element={<><p>mfa setup page</p><From /></>} />
    </Routes>,
    { routerProps: { initialEntries: [path] } },
  );
}

describe('Feature: RequireAuth', () => {
  it('shows a spinner while the session loads', () => {
    renderAt('/app', { loading: true });
    expect(screen.getByRole('status', { name: /loading/i })).toBeInTheDocument();
    expect(screen.queryByText('workspace')).toBeNull();
  });

  it('sends a signed-out visitor to sign in, remembering where they were going', () => {
    renderAt('/app/contracts', {});
    expect(screen.getByText('sign in page')).toBeInTheDocument();
    expect(screen.getByText('from:/app/contracts')).toBeInTheDocument();
  });

  it('sends a user with a pending second factor to the MFA challenge', () => {
    renderAt('/app', { user: createMockUser(), needsMfaChallenge: true });
    expect(screen.getByText('mfa page')).toBeInTheDocument();
  });

  it('sends a user with no second factor to set one up before any screen', () => {
    renderAt('/app/approvals', { user: createMockUser(), needsMfaEnrolment: true });
    expect(screen.getByText('mfa setup page')).toBeInTheDocument();
    expect(screen.getByText('from:/app/approvals')).toBeInTheDocument();
    expect(screen.queryByText('workspace')).toBeNull();
  });

  it('renders the workspace for a signed-in user', () => {
    renderAt('/app', { user: createMockUser() });
    expect(screen.getByText('workspace')).toBeInTheDocument();
  });
});

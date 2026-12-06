/** Feature: every account sets up an authenticator before reaching the workspace. */
import { describe, it, expect, vi } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import MfaSetupPage from '@/pages/MfaSetupPage';
import { renderWithRouter, createMockUser, createMockAuthValue } from '../../test-utils';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: vi.fn() }));
import { useAuth } from '@/contexts/AuthContext';

function renderSetup(auth: Record<string, unknown>) {
  const value = createMockAuthValue({ user: createMockUser(), needsMfaEnrolment: true, ...auth });
  vi.mocked(useAuth).mockReturnValue(value as never);
  renderWithRouter(
    <Routes>
      <Route path="/mfa-setup" element={<MfaSetupPage />} />
      <Route path="/app/*" element={<p>workspace</p>} />
    </Routes>,
    { routerProps: { initialEntries: [{ pathname: '/mfa-setup', state: { from: { pathname: '/app/approvals' } } }] } },
  );
  return value;
}

describe('Feature: MFA set-up', () => {
  it('shows a QR code and the set-up key, then turns MFA on with a valid code', async () => {
    const auth = renderSetup({});
    expect(await screen.findByAltText(/qr code/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /show the set-up key/i }));
    expect(screen.getByLabelText('Set-up key')).toHaveTextContent('JBSWY3DPEHPK3PXP');
    fireEvent.change(screen.getByLabelText('6-digit code'), { target: { value: '12 34 56' } });
    fireEvent.click(screen.getByRole('button', { name: /turn on and continue/i }));
    await waitFor(() => expect(auth.confirmMfaEnrolment).toHaveBeenCalledWith('f-1', '123456'));
    expect(await screen.findByText('workspace')).toBeInTheDocument();
  });

  it('keeps the person on the page when the code is wrong', async () => {
    renderSetup({ confirmMfaEnrolment: vi.fn().mockRejectedValue(new Error('Invalid TOTP code entered')) });
    await screen.findByAltText(/qr code/i);
    fireEvent.change(screen.getByLabelText('6-digit code'), { target: { value: '000000' } });
    fireEvent.click(screen.getByRole('button', { name: /turn on and continue/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/invalid totp/i);
    expect(screen.queryByText('workspace')).toBeNull();
  });

  it('skips set-up for someone who already has MFA', () => {
    renderSetup({ needsMfaEnrolment: false });
    expect(screen.getByText('workspace')).toBeInTheDocument();
  });
});

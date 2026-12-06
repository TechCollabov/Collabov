import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';

/** Renders children only for a signed-in user who has passed any second-factor check. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading, needsMfaChallenge, needsMfaEnrolment } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center" role="status" aria-label="Loading">
        <div className="h-10 w-10 animate-spin rounded-full border-b-2 border-blue-600" />
      </div>
    );
  }
  if (!user) return <Navigate to="/signin" state={{ from: location }} replace />;
  if (needsMfaChallenge) return <Navigate to="/mfa-challenge" state={{ from: location }} replace />;
  // No screen is reachable without a second factor (spec security test 3).
  if (needsMfaEnrolment) return <Navigate to="/mfa-setup" state={{ from: location }} replace />;
  return <>{children}</>;
}

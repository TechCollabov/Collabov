import { RequireAuth } from '../components/auth/ProtectedRoute';
import GovernanceApp from './GovernanceApp';
import { WorkspaceGate } from './workspace';

/** /app/*: signed-in users only, inside one of their organisations. */
export default function GovernanceRoot() {
  return (
    <RequireAuth>
      <WorkspaceGate>
        <GovernanceApp />
      </WorkspaceGate>
    </RequireAuth>
  );
}

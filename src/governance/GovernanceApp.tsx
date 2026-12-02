import { Navigate, Route, Routes } from 'react-router-dom';
import Shell from './Shell';
import Start from './screens/Start';
import CommandCentre from './screens/CommandCentre';
import AddSupplier from './screens/AddSupplier';
import { ContractReview, ImportContracts } from './screens/Contracts';
import Engagement from './screens/Engagement';
import { Approvals, ExceptionDetail, KeyDates, ServiceReview } from './screens/Governance';
import { DecisionCompass, Intake } from './screens/Demand';
import Suppliers from './screens/Suppliers';
import EvidenceReview from './screens/EvidenceReview';
import { InviteCustomer, SupplierHome } from './screens/Supplier';

/**
 * Phase 1 governance workspace — UI only.
 * Mounted at /app/* from App.tsx. Screens use example data from ./data and do
 * not call Supabase; wire them to the backend in a later phase.
 */
export default function GovernanceApp() {
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<CommandCentre />} />
        <Route path="start" element={<Start />} />
        <Route path="suppliers" element={<Suppliers />} />
        <Route path="suppliers/add" element={<AddSupplier />} />
        <Route path="contracts" element={<Navigate to="import" replace />} />
        <Route path="contracts/import" element={<ImportContracts />} />
        <Route path="contracts/review" element={<ContractReview />} />
        <Route path="engagements/northbridge/:tab?" element={<Engagement />} />
        <Route path="delivery/milestone-2" element={<EvidenceReview />} />
        <Route path="exceptions/EX-0142" element={<ExceptionDetail />} />
        <Route path="approvals" element={<Approvals />} />
        <Route path="key-dates" element={<KeyDates />} />
        <Route path="demand/new" element={<Intake />} />
        <Route path="demand/compass" element={<DecisionCompass />} />
        <Route path="governance/december-review" element={<ServiceReview />} />
        <Route path="supplier" element={<SupplierHome />} />
        <Route path="supplier/invite" element={<InviteCustomer />} />
        <Route path="supplier/evidence" element={<EvidenceReview supplierView />} />
        <Route path="*" element={<Navigate to="/app" replace />} />
      </Route>
    </Routes>
  );
}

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
import { Commitments, CreditClaim, InvoiceDetail, Invoices, SpendValue } from './screens/phase2/Money';
import { ChangeRequest, DisputeRecord, SupplierChangeResponse } from './screens/phase2/Change';
import { Compliance, Licences, SupplierIncident } from './screens/phase2/Risk';
import { Renewal, Sourcing } from './screens/phase2/Lifecycle';
import { ReviewSupplier, SupplierImprove, SupplierInvoices } from './screens/phase2/Reputation';
import PrivacySettings from './screens/PrivacySettings';
import Architecture from './screens/Architecture';
import PlanUsage from './screens/PlanUsage';

/**
 * Governance workspace (Phase 1 and Phase 2 screens). Mounted at /app/* through
 * GovernanceRoot, which requires sign-in and an organisation. Screens not yet
 * connected to the backend show example data from ./data.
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
        <Route path="contracts/review/:documentId" element={<ContractReview />} />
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

        {/* Phase 2 — money, change, disputes, risk, lifecycle, sourcing, reputation */}
        <Route path="commitments" element={<Commitments />} />
        <Route path="invoices" element={<Invoices />} />
        <Route path="invoices/NB-2026-12" element={<InvoiceDetail />} />
        <Route path="credits/CC-014" element={<CreditClaim />} />
        <Route path="spend" element={<SpendValue />} />
        <Route path="changes/CR-007" element={<ChangeRequest />} />
        <Route path="disputes/DS-003" element={<DisputeRecord />} />
        <Route path="risk/arden-incident" element={<SupplierIncident />} />
        <Route path="compliance" element={<Compliance />} />
        <Route path="licences" element={<Licences />} />
        <Route path="renewals/northbridge/:tab?" element={<Renewal />} />
        <Route path="sourcing/azure-migration/:tab?" element={<Sourcing />} />
        <Route path="suppliers/pixel-forge/review" element={<ReviewSupplier />} />
        <Route path="supplier/invoices" element={<SupplierInvoices />} />
        <Route path="supplier/changes/CR-011" element={<SupplierChangeResponse />} />
        <Route path="supplier/improve" element={<SupplierImprove />} />
        {/* Settings */}
        <Route path="settings/privacy/:tab?" element={<PrivacySettings />} />
        <Route path="settings/plan" element={<PlanUsage />} />

        {/* Reference */}
        <Route path="reference/architecture/:tab?" element={<Architecture />} />

        <Route path="*" element={<Navigate to="/app" replace />} />
      </Route>
    </Routes>
  );
}

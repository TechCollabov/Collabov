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
import { useWorkspace } from './workspace';
import LiveHome from './live/Home';
import LiveApprovals from './live/Approvals';
import LiveKeyDates from './live/KeyDates';
import LiveExceptions, { ExceptionDetail as LiveExceptionDetail } from './live/Exceptions';
import People from './live/People';
import OrgSettings from './live/OrgSettings';
import LiveSuppliers, { AddSupplierLive, SupplierDetail } from './live/Suppliers';
import LiveEngagements, { EngagementDetail, NewEngagement } from './live/Engagements';
import LiveRisks from './live/Risks';
import { ByocEditor, Customers, SupplierEngagementView, SupplierHome as LiveSupplierHome } from './live/SupplierPortal';
import Profile, { PlatformVerifications } from './live/Profile';
import Directory from './live/Directory';
import Demands, { DemandDetail, NewDemand } from './live/Demands';
import CompassPage from './live/Compass';
import { AiSettings, AskContracts, Connectors } from './live/Integrations';
import { IdentitySettings, PlatformSsoPage } from './live/Identity';
import { SupportDeskPage } from './live/Support';
import { EmailSettings } from './live/Onboarding';
import Messages, { NewThread, ThreadView } from './live/Messages';
import Reports from './live/Reports';
import { LargeScreenOnly } from './ui';
import { Billing, Privacy, SupportDesk } from './live/Account';
import { ChangeDetailPage, ChangesPage, CreditsPage } from './live/Change';
import { DisputeDetailPage, DisputesPage, FinanceExportsPage, InvoiceDetailPage, InvoicesPage, SpendValuePage } from './live/Finance';
import { CompliancePage, IncidentDetailPage, IncidentsPage, LicencesPage } from './live/RiskCompliance';
import { ExitPlanDetailPage, RenewalDetailPage, RenewalsPage } from './live/Lifecycle';
import { SourcingDetailPage, SourcingPage, SupplierRfxDetail, SupplierRfxList } from './live/Sourcing';
import { PlatformReviewsPage, SupplierReputation } from './live/Reviews';
import { HelpPage, ImprovePage, PlatformHealthPage, PlatformMetricsPage } from './live/Insights';

/**
 * Governance workspace (Phase 1 and Phase 2 screens). Mounted at /app/* through
 * GovernanceRoot, which requires sign-in and an organisation. In a workspace
 * only live screens are routed; without one (tests, previews) the example
 * screens with data from ./data are shown.
 */
export default function GovernanceApp() {
  const ws = useWorkspace();
  return ws ? (ws.workspace.kind === 'supplier' ? <SupplierApp /> : <LiveApp />) : <PreviewApp />;
}

/** A supplier organisation's workspace. */
function SupplierApp() {
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<LiveSupplierHome />} />
        <Route path="customers" element={<Customers />} />
        <Route path="customers/byoc/new" element={<ByocEditor />} />
        <Route path="customers/byoc/:id" element={<ByocEditor />} />
        <Route path="customers/engagements/:id/:tab?" element={<SupplierEngagementView />} />
        <Route path="profile" element={<Profile />} />
        <Route path="settings/people" element={<People />} />
        <Route path="settings/billing" element={<Billing />} />
        <Route path="messages" element={<Messages />} />
        <Route path="messages/new" element={<NewThread />} />
        <Route path="messages/:id" element={<ThreadView />} />
        <Route path="rfx" element={<SupplierRfxList />} />
        <Route path="rfx/:id" element={<SupplierRfxDetail />} />
        <Route path="reputation" element={<SupplierReputation />} />
        <Route path="improve" element={<ImprovePage />} />
        <Route path="help" element={<HelpPage />} />
        <Route path="platform/metrics" element={<PlatformMetricsPage />} />
        <Route path="platform/health" element={<PlatformHealthPage />} />
        <Route path="platform/sso" element={<PlatformSsoPage />} />
        <Route path="platform/support-desk" element={<SupportDeskPage />} />
        <Route path="settings/emails" element={<EmailSettings />} />
        <Route path="platform/verifications" element={<PlatformVerifications />} />
        <Route path="platform/reviews" element={<PlatformReviewsPage />} />
        <Route path="platform/support" element={<SupportDesk />} />
        <Route path="*" element={<Navigate to="/app" replace />} />
      </Route>
    </Routes>
  );
}

/** A real workspace: only screens backed by the database. */
function LiveApp() {
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<LiveHome />} />
        <Route path="contracts" element={<Navigate to="import" replace />} />
        <Route path="contracts/import" element={<ImportContracts />} />
        <Route path="contracts/review" element={<LargeScreenOnly what="review extracted items"><ContractReview /></LargeScreenOnly>} />
        <Route path="contracts/review/:documentId" element={<LargeScreenOnly what="review extracted items"><ContractReview /></LargeScreenOnly>} />
        <Route path="approvals" element={<LiveApprovals />} />
        <Route path="approvals/:id" element={<LiveApprovals />} />
        <Route path="key-dates" element={<LiveKeyDates />} />
        <Route path="exceptions" element={<LiveExceptions />} />
        <Route path="exceptions/:id" element={<LiveExceptionDetail />} />
        <Route path="risks" element={<LiveRisks />} />
        <Route path="suppliers" element={<LiveSuppliers />} />
        <Route path="suppliers/new" element={<AddSupplierLive />} />
        <Route path="suppliers/:id" element={<SupplierDetail />} />
        <Route path="engagements" element={<LiveEngagements />} />
        <Route path="engagements/new" element={<NewEngagement />} />
        <Route path="engagements/:id/:tab?" element={<EngagementDetail />} />
        <Route path="directory" element={<Directory />} />
        <Route path="demands" element={<Demands />} />
        <Route path="demands/new" element={<NewDemand />} />
        <Route path="demands/:id" element={<DemandDetail />} />
        <Route path="compass" element={<CompassPage />} />
        <Route path="ask" element={<AskContracts />} />
        <Route path="platform/verifications" element={<PlatformVerifications />} />
        <Route path="settings/people" element={<People />} />
        <Route path="settings/organisation" element={<OrgSettings />} />
        <Route path="settings/connectors" element={<Connectors />} />
        <Route path="settings/sign-in" element={<IdentitySettings />} />
        <Route path="settings/ai" element={<AiSettings />} />
        <Route path="settings/billing" element={<Billing />} />
        <Route path="settings/privacy" element={<Privacy />} />
        <Route path="messages" element={<Messages />} />
        <Route path="messages/new" element={<NewThread />} />
        <Route path="messages/:id" element={<ThreadView />} />
        <Route path="reports" element={<LargeScreenOnly what="build and export reports"><Reports /></LargeScreenOnly>} />
        <Route path="changes" element={<ChangesPage />} />
        <Route path="changes/:id" element={<ChangeDetailPage />} />
        <Route path="credits" element={<CreditsPage />} />
        <Route path="invoices" element={<InvoicesPage />} />
        <Route path="invoices/:id" element={<InvoiceDetailPage />} />
        <Route path="finance/exports" element={<FinanceExportsPage />} />
        <Route path="spend" element={<SpendValuePage />} />
        <Route path="disputes" element={<DisputesPage />} />
        <Route path="disputes/:id" element={<DisputeDetailPage />} />
        <Route path="incidents" element={<IncidentsPage />} />
        <Route path="incidents/:id" element={<IncidentDetailPage />} />
        <Route path="compliance" element={<CompliancePage />} />
        <Route path="licences" element={<LicencesPage />} />
        <Route path="renewals" element={<RenewalsPage />} />
        <Route path="renewals/:id" element={<RenewalDetailPage />} />
        <Route path="exits/:id" element={<ExitPlanDetailPage />} />
        <Route path="sourcing" element={<SourcingPage />} />
        <Route path="sourcing/:id/:tab?" element={<SourcingDetailPage />} />
        <Route path="help" element={<HelpPage />} />
        <Route path="platform/metrics" element={<PlatformMetricsPage />} />
        <Route path="platform/health" element={<PlatformHealthPage />} />
        <Route path="platform/sso" element={<PlatformSsoPage />} />
        <Route path="platform/support-desk" element={<SupportDeskPage />} />
        <Route path="settings/emails" element={<EmailSettings />} />
        <Route path="platform/reviews" element={<PlatformReviewsPage />} />
        <Route path="platform/support" element={<SupportDesk />} />
        <Route path="*" element={<Navigate to="/app" replace />} />
      </Route>
    </Routes>
  );
}

/** The clickable UI preview with example data (no workspace). */
function PreviewApp() {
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

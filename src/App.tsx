import React, { Suspense, lazy, useEffect, useState } from 'react';
import { Routes, Route, useLocation } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthContext';
import { supabase } from './lib/supabase';
import MaintenanceModePage from './pages/MaintenanceModePage';
import { BuyerRoute, VendorRoute, AdminRoute } from './components/auth/ProtectedRoute';
import Navbar from './components/layout/Navbar';
import Footer from './components/layout/Footer';
import HomePage from './pages/HomePage';
import AboutPage from './pages/AboutPage';
import AiCalculatorPage from './pages/AiCalculatorPage';
import HowItWorksPage from './pages/HowItWorksPage';
import ContactPage from './pages/ContactPage';
import ComingSoonPage from './pages/ComingSoonPage';
import BuyerTeamPage from './pages/buyer/BuyerTeamPage';
import BuyerBillingPage from './pages/buyer/BuyerBillingPage';
import UserTypeSelection from './pages/UserTypeSelection';
import BuyerSignup from './pages/BuyerSignup';
import SignInPage from './pages/SignInPage';
import MfaChallengePage from './pages/MfaChallengePage';
import ForgotPasswordPage from './pages/ForgotPasswordPage';
import ResetPasswordPage from './pages/ResetPasswordPage';
import ResultsPage from './pages/ResultsPage';
import VendorProfilePage from './pages/VendorProfilePage';
import ComparePage from './pages/ComparePage';
import PackagesPage from './pages/PackagesPage';
import TendersPage from './pages/TendersPage';
import JobsPage from './pages/JobsPage';
import BuyerDashboard from './pages/buyer/BuyerDashboard';
import BuyerTaxPage from './pages/buyer/BuyerTaxPage';
import BuyerKycPage from './pages/buyer/BuyerKycPage';
import BuyerCalendarPage from './pages/buyer/BuyerCalendarPage';
import PostJobPage from './pages/buyer/PostJobPage';
import BYOVPage from './pages/buyer/BYOVPage';
import AdminLogin from './pages/admin/AdminLogin';
import AdminLayout from './components/admin/AdminLayout';
import AdminDashboard from './pages/admin/AdminDashboard';
import AdminVerification from './pages/admin/AdminVerification';
import AdminBuyerKyc from './pages/admin/AdminBuyerKyc';
import AdminBriefs from './pages/admin/AdminBriefs';
import AdminUsers from './pages/admin/AdminUsers';
import AdminDisputes from './pages/admin/AdminDisputes';
import AdminPayments from './pages/admin/AdminPayments';
import AdminAnalytics from './pages/admin/AdminAnalytics';
import AdminContent from './pages/admin/AdminContent';
import AdminSettings from './pages/admin/AdminSettings';
import VendorSignup from './pages/vendor/VendorSignup';
import VendorDashboard from './pages/vendor/VendorDashboard';
import OAuthConsentPage from './pages/OAuthConsentPage';
import TermsPage from './pages/TermsPage';
import PrivacyPage from './pages/PrivacyPage';
import IR35GuidancePage from './pages/IR35GuidancePage';
import PlaceholderPage from './pages/PlaceholderPage';
import NotFoundPage from './pages/NotFoundPage';
import DataRightsPage from './pages/DataRightsPage';
import AiUsePage from './pages/AiUsePage';
import CookieConsent from './components/legal/CookieConsent';
import MessagingPage from './pages/MessagingPage';
import ProposalTriagePage from './pages/ProposalTriagePage';
import DiscoveryBriefPage from './pages/DiscoveryBriefPage';
import SOWWizardPage from './pages/SOWWizardPage';
import EngagementWorkspacePage from './pages/EngagementWorkspacePage';
import MyVendorsPage from './pages/buyer/MyVendorsPage';
import ShortlistPage from './pages/buyer/ShortlistPage';
import BuyerPayments from './pages/buyer/BuyerPayments';
import BuyerGovernance from './pages/buyer/BuyerGovernance';
import BuyerRiskPage from './pages/buyer/BuyerRiskPage';
import BuyerSettings from './pages/buyer/BuyerSettings';
import TalkToExpertPage from './pages/buyer/TalkToExpertPage';

// Phase 1 governance workspace (UI only, example data). Lazy so the marketing site stays light.
const GovernanceApp = lazy(() => import('./governance/GovernanceApp'));

const hideNavbarFooterPaths = [
  '/app',
  '/admin',
  '/vendor/dashboard',
  '/signin',
  '/mfa-challenge',
  '/forgot-password',
  '/reset-password',
  '/user-type',
  '/signup',
  '/buyer/post-job',
  '/buyer/dashboard',
  '/oauth/consent',
  '/messages',
  '/proposals',
  '/sow-wizard',
  '/discovery-brief',
  '/engagement',
];

function AppContent() {
  const location = useLocation();
  const [maintenanceMode, setMaintenanceMode] = useState(false);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);

  useEffect(() => {
    supabase.from('platform_settings').select('maintenance_mode').eq('id', true).maybeSingle()
      .then(({ data }) => setMaintenanceMode(!!data?.maintenance_mode));
  }, []);

  const hideChrome = hideNavbarFooterPaths.some(p => location.pathname.startsWith(p));
  const isAdminRoute = location.pathname.startsWith('/admin');

  if (maintenanceMode && !isAdminRoute) {
    return <MaintenanceModePage />;
  }

  // overflow-x-clip is a safety net against sideways scroll on phones. Unlike overflow-hidden it
  // doesn't create a scroll container, so the sticky navbar keeps working.
  return (
    <div className="flex flex-col min-h-screen overflow-x-clip">
      {!hideChrome && <Navbar />}
      <main className="flex-grow">
        <Routes>
          {/* Public */}
          <Route path="/" element={<HomePage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/ai-calculator" element={<AiCalculatorPage />} />
          <Route path="/how-it-works" element={<HowItWorksPage />} />
          <Route path="/contact" element={<ContactPage />} />
          <Route path="/results" element={<ResultsPage />} />
          <Route path="/vendor/profile/:vendorId" element={<VendorProfilePage />} />
          <Route path="/compare" element={<ComparePage />} />
          <Route path="/packages" element={<PackagesPage />} />
          <Route path="/tenders" element={<TendersPage />} />
          <Route path="/jobs" element={<JobsPage />} />

          {/* Sprint 2 — Proposal & Contract flows */}
          <Route path="/proposals" element={<BuyerRoute><ProposalTriagePage /></BuyerRoute>} />
          <Route path="/discovery-brief" element={<BuyerRoute><DiscoveryBriefPage /></BuyerRoute>} />
          <Route path="/sow-wizard" element={<BuyerRoute><SOWWizardPage /></BuyerRoute>} />
          <Route path="/messages" element={<MessagingPage />} />

          {/* Sprint 3 — Engagement flows */}
          <Route path="/engagement/:engagementId" element={<EngagementWorkspacePage />} />
          <Route path="/buyer/my-vendors" element={<BuyerRoute><MyVendorsPage /></BuyerRoute>} />
          <Route path="/buyer/shortlist" element={<BuyerRoute><ShortlistPage /></BuyerRoute>} />
          <Route path="/buyer/payments" element={<BuyerRoute><BuyerPayments /></BuyerRoute>} />
          <Route path="/buyer/governance" element={<BuyerRoute><BuyerGovernance /></BuyerRoute>} />
          <Route path="/buyer/settings" element={<BuyerRoute><BuyerSettings /></BuyerRoute>} />

          {/* Legal & Info */}
          <Route path="/terms" element={<TermsPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/ir35-guidance" element={<IR35GuidancePage />} />
          <Route path="/ir35" element={<IR35GuidancePage />} />
          <Route path="/data-rights" element={<DataRightsPage />} />
          <Route path="/ai-use" element={<AiUsePage />} />

          {/* Placeholder pages */}
          <Route path="/careers" element={<PlaceholderPage title="Careers at Collabov" description="We're building the team. Check back soon for open roles." />} />
          <Route path="/blog" element={<PlaceholderPage title="Collabov Blog" description="Insights on IT outsourcing, IR35, and building remote teams. Coming soon." />} />
          <Route path="/help" element={<PlaceholderPage title="Help Centre" description="Our help centre is being built. For urgent support, email support@collabov.com" />} />
          <Route path="/faq" element={<PlaceholderPage title="Frequently Asked Questions" description="Common questions about Collabov, answered." />} />
          <Route path="/partner" element={<PlaceholderPage title="Partner Programme" description="Our partner programme is launching soon. Register your interest at partners@collabov.com" />} />
          <Route path="/security" element={<PlaceholderPage title="Security at Collabov" description="We take platform security seriously. Full security documentation coming soon." />} />
          <Route path="/coming-soon" element={<ComingSoonPage />} />

          {/* Coming Soon */}
          <Route path="/freelancers" element={<ComingSoonPage />} />
          <Route path="/market-insight" element={<ComingSoonPage />} />
          <Route path="/ai-services" element={<ComingSoonPage />} />

          {/* Auth */}
          <Route path="/user-type" element={<UserTypeSelection />} />
          <Route path="/signup/buyer" element={<BuyerSignup />} />
          <Route path="/vendor/signup" element={<VendorSignup />} />
          <Route path="/vendor/signup/:type" element={<VendorSignup />} />
          <Route path="/signin" element={<SignInPage />} />
          <Route path="/mfa-challenge" element={<MfaChallengePage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/oauth/consent" element={<OAuthConsentPage />} />

          {/* Buyer */}
          <Route path="/buyer/dashboard" element={<BuyerRoute><BuyerDashboard /></BuyerRoute>} />
          <Route path="/buyer/post-job" element={<BuyerRoute><PostJobPage /></BuyerRoute>} />
          <Route path="/buyer/byov" element={<BuyerRoute><BYOVPage /></BuyerRoute>} />
          <Route path="/buyer/team" element={<BuyerRoute><BuyerTeamPage /></BuyerRoute>} />
          <Route path="/buyer/calendar" element={<BuyerRoute><BuyerCalendarPage /></BuyerRoute>} />
          <Route path="/buyer/billing" element={<BuyerRoute><BuyerBillingPage /></BuyerRoute>} />
          <Route path="/buyer/tax" element={<BuyerRoute><BuyerTaxPage /></BuyerRoute>} />
          <Route path="/buyer/kyc" element={<BuyerRoute><BuyerKycPage /></BuyerRoute>} />
          <Route path="/buyer/risk" element={<BuyerRoute><BuyerRiskPage /></BuyerRoute>} />
          <Route path="/buyer/talk-to-expert" element={<BuyerRoute><TalkToExpertPage /></BuyerRoute>} />

          {/* Vendor */}
          <Route path="/vendor/dashboard/*" element={<VendorRoute><VendorDashboard /></VendorRoute>} />

          {/* Phase 1 governance workspace — UI screens only, no backend yet */}
          <Route path="/app/*" element={<Suspense fallback={null}><GovernanceApp /></Suspense>} />

          {/* Admin */}
          <Route path="/admin/login" element={<AdminLogin />} />
          <Route path="/admin" element={<AdminRoute><AdminLayout /></AdminRoute>}>
            <Route index element={<AdminDashboard />} />
            <Route path="verification" element={<AdminVerification />} />
            <Route path="buyer-kyc" element={<AdminBuyerKyc />} />
            <Route path="briefs" element={<AdminBriefs />} />
            <Route path="users" element={<AdminUsers />} />
            <Route path="disputes" element={<AdminDisputes />} />
            <Route path="payments" element={<AdminPayments />} />
            <Route path="analytics" element={<AdminAnalytics />} />
            <Route path="content" element={<AdminContent />} />
            <Route path="settings" element={<AdminSettings />} />
          </Route>

          {/* Anything else */}
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </main>
      {!hideChrome && <Footer />}
      {/* Public site only: the workspace and admin set no non-essential cookies. */}
      {!isAdminRoute && !location.pathname.startsWith('/app') && <CookieConsent />}
    </div>
  );
}

function App() {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
}

export default App;

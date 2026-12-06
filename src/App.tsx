import { Suspense, lazy, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { CONSENT_EVENT } from './lib/cookieConsent';
import { trackPageView, watchConsent } from './lib/analytics';
import Navbar from './components/layout/Navbar';
import Footer from './components/layout/Footer';
import HomePage from './pages/HomePage';
import AboutPage from './pages/AboutPage';
import AiCalculatorPage from './pages/AiCalculatorPage';
import HowItWorksPage from './pages/HowItWorksPage';
import ContactPage from './pages/ContactPage';
import ComingSoonPage from './pages/ComingSoonPage';
import SignInPage from './pages/SignInPage';
import SsoCallbackPage from './pages/SsoCallbackPage';
import SignUpPage from './pages/SignUpPage';
import MfaChallengePage from './pages/MfaChallengePage';
import MfaSetupPage from './pages/MfaSetupPage';
import ForgotPasswordPage from './pages/ForgotPasswordPage';
import ResetPasswordPage from './pages/ResetPasswordPage';
import OAuthConsentPage from './pages/OAuthConsentPage';
import PrivacyPage from './pages/PrivacyPage';
const StatusPage = lazy(() => import('./pages/StatusPage'));
const LegalPage = lazy(() => import('./pages/LegalPage'));
const LegalIndex = lazy(() => import('./pages/LegalPage').then(m => ({ default: m.LegalIndex })));
import IR35GuidancePage from './pages/IR35GuidancePage';
import PlaceholderPage from './pages/PlaceholderPage';
import NotFoundPage from './pages/NotFoundPage';
import DataRightsPage from './pages/DataRightsPage';
import AiUsePage from './pages/AiUsePage';
import CookieConsent from './components/legal/CookieConsent';

// Governance workspace: sign-in, organisation and all workspace screens. Lazy so the public site stays light.
const GovernanceRoot = lazy(() => import('./governance/GovernanceRoot'));
const JoinPage = lazy(() => import('./governance/live/Join'));
const SupplierInviteLanding = lazy(() => import('./governance/live/Links').then(m => ({ default: m.SupplierInviteLanding })));
const PublicCompass = lazy(() => import('./governance/live/Compass').then(m => ({ default: m.PublicCompass })));
const ByocLanding = lazy(() => import('./governance/live/Links').then(m => ({ default: m.ByocLanding })));

/** Pages that bring their own full-screen layout. */
const hideNavbarFooterPaths = ['/app', '/signin', '/sso/callback', '/signup', '/mfa-challenge', '/mfa-setup', '/forgot-password', '/reset-password', '/oauth/consent'];

/** Addresses from the retired marketplace, sent somewhere useful instead of a 404. */
const RETIRED: [string, string][] = [
  ['/user-type', '/signup'],
  ['/signup/buyer', '/signup'],
  ['/vendor/signup', '/signup'],
  ['/vendor/signup/:type', '/signup'],
  ['/buyer/*', '/app'],
  ['/vendor/*', '/app'],
  ['/admin/*', '/app'],
  ['/results', '/how-it-works'],
  ['/packages', '/how-it-works'],
  ['/compare', '/how-it-works'],
  ['/tenders', '/how-it-works'],
  ['/jobs', '/how-it-works'],
  ['/proposals', '/app'],
  ['/discovery-brief', '/app/demand/new'],
  ['/sow-wizard', '/app/contracts/import'],
  ['/messages', '/app'],
  ['/engagement/*', '/app'],
];

function AppContent() {
  const location = useLocation();

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);

  const { user } = useAuth();
  const isWorkspacePath = location.pathname === '/app' || location.pathname.startsWith('/app/');
  const signedIn = !!user;
  // Public page views, only with analytics consent (checked inside trackPageView).
  useEffect(() => {
    if (!isWorkspacePath) trackPageView(location.pathname, signedIn);
  }, [location.pathname, isWorkspacePath, signedIn]);
  useEffect(() => {
    const stop = watchConsent();
    const onConsent = () => { if (!isWorkspacePath) trackPageView(window.location.pathname, signedIn); };
    window.addEventListener(CONSENT_EVENT, onConsent);
    return () => { stop(); window.removeEventListener(CONSENT_EVENT, onConsent); };
  }, [isWorkspacePath, signedIn]);

  const hideChrome = hideNavbarFooterPaths.some(p => location.pathname === p || location.pathname.startsWith(`${p}/`));
  const inWorkspace = location.pathname === '/app' || location.pathname.startsWith('/app/');

  // overflow-x-clip is a safety net against sideways scroll on phones. Unlike overflow-hidden it
  // doesn't create a scroll container, so the sticky navbar keeps working.
  return (
    <div className="flex min-h-screen flex-col overflow-x-clip">
      {!hideChrome && <Navbar />}
      <main className="flex-grow">
        <Routes>
          {/* Public */}
          <Route path="/" element={<HomePage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/ai-calculator" element={<AiCalculatorPage />} />
          <Route path="/how-it-works" element={<HowItWorksPage />} />
          <Route path="/contact" element={<ContactPage />} />

          {/* Legal and information */}
          <Route path="/terms" element={<Suspense fallback={null}><LegalPage slug="terms" /></Suspense>} />
          <Route path="/legal" element={<Suspense fallback={null}><LegalIndex /></Suspense>} />
          <Route path="/legal/:slug" element={<Suspense fallback={null}><LegalPage /></Suspense>} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/status" element={<Suspense fallback={null}><StatusPage /></Suspense>} />
          <Route path="/ir35-guidance" element={<IR35GuidancePage />} />
          <Route path="/ir35" element={<IR35GuidancePage />} />
          <Route path="/data-rights" element={<DataRightsPage />} />
          <Route path="/ai-use" element={<AiUsePage />} />

          {/* Placeholder pages */}
          <Route path="/careers" element={<PlaceholderPage title="Careers at Collabov" description="We're building the team. Check back soon for open roles." />} />
          <Route path="/blog" element={<PlaceholderPage title="Collabov Blog" description="Insights on governing IT suppliers. Coming soon." />} />
          <Route path="/help" element={<PlaceholderPage title="Help Centre" description="Our help centre is being built. For urgent support, email support@collabov.com" />} />
          <Route path="/faq" element={<PlaceholderPage title="Frequently Asked Questions" description="Common questions about Collabov, answered." />} />
          <Route path="/partner" element={<PlaceholderPage title="Partner Programme" description="Our partner programme is launching soon. Register your interest at partners@collabov.com" />} />
          <Route path="/security" element={<Suspense fallback={null}><LegalPage slug="security" /></Suspense>} />
          <Route path="/coming-soon" element={<ComingSoonPage />} />
          <Route path="/market-insight" element={<ComingSoonPage />} />

          {/* Accounts */}
          <Route path="/signup" element={<SignUpPage />} />
          <Route path="/signin" element={<SignInPage />} />
          <Route path="/sso/callback" element={<SsoCallbackPage />} />
          <Route path="/mfa-challenge" element={<MfaChallengePage />} />
          <Route path="/mfa-setup" element={<MfaSetupPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/oauth/consent" element={<OAuthConsentPage />} />
          <Route path="/join/:token" element={<Suspense fallback={null}><JoinPage /></Suspense>} />
          <Route path="/supplier-invite/:token" element={<Suspense fallback={null}><SupplierInviteLanding /></Suspense>} />
          <Route path="/byoc/:token" element={<Suspense fallback={null}><ByocLanding /></Suspense>} />
          <Route path="/compass" element={<Suspense fallback={null}><PublicCompass /></Suspense>} />

          {/* Governance workspace */}
          <Route path="/app/*" element={<Suspense fallback={null}><GovernanceRoot /></Suspense>} />

          {RETIRED.map(([from, to]) => (
            <Route key={from} path={from} element={<Navigate to={to} replace />} />
          ))}

          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </main>
      {!hideChrome && <Footer />}
      {/* Public site only: the workspace sets no non-essential cookies. */}
      {!inWorkspace && <CookieConsent />}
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

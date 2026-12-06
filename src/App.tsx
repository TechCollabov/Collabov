import { Suspense, lazy, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { CONSENT_EVENT } from './lib/cookieConsent';
import { trackPageView, watchConsent } from './lib/analytics';
import Navbar from './components/layout/Navbar';
import Footer from './components/layout/Footer';
import HomePage from './pages/HomePage';
import AboutPage from './pages/AboutPage';
import HowItWorksPage from './pages/HowItWorksPage';
import ContactPage from './pages/ContactPage';
import SignInPage from './pages/SignInPage';
import SsoCallbackPage from './pages/SsoCallbackPage';
import SignUpPage from './pages/SignUpPage';
import MfaChallengePage from './pages/MfaChallengePage';
import MfaSetupPage from './pages/MfaSetupPage';
import OAuthConsentPage from './pages/OAuthConsentPage';
import PrivacyPage from './pages/PrivacyPage';
const StatusPage = lazy(() => import('./pages/StatusPage'));
const LegalPage = lazy(() => import('./pages/LegalPage'));
const LegalIndex = lazy(() => import('./pages/LegalPage').then(m => ({ default: m.LegalIndex })));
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
const hideNavbarFooterPaths = ['/app', '/signin', '/sso/callback', '/signup', '/mfa-challenge', '/mfa-setup', '/oauth/consent'];

/** Addresses from the retired marketplace, sent somewhere useful instead of a 404. */
const RETIRED: [string, string][] = [
  // Sign-in is by emailed code now (stage 10k): no passwords to reset.
  ['/forgot-password', '/signin'],
  ['/reset-password', '/signin'],
  // Marketplace-era pages (home page rebuild).
  ['/ai-calculator', '/'],
  ['/ir35-guidance', '/'],
  ['/ir35', '/'],
  ['/careers', '/about'],
  ['/blog', '/'],
  ['/partner', '/contact'],
  ['/help', '/contact'],
  ['/faq', '/how-it-works'],
  ['/coming-soon', '/'],
  ['/market-insight', '/'],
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
          <Route path="/how-it-works" element={<HowItWorksPage />} />
          <Route path="/contact" element={<ContactPage />} />

          {/* Legal and information */}
          <Route path="/terms" element={<Suspense fallback={null}><LegalPage slug="terms" /></Suspense>} />
          <Route path="/legal" element={<Suspense fallback={null}><LegalIndex /></Suspense>} />
          <Route path="/legal/:slug" element={<Suspense fallback={null}><LegalPage /></Suspense>} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/status" element={<Suspense fallback={null}><StatusPage /></Suspense>} />
          <Route path="/data-rights" element={<DataRightsPage />} />
          <Route path="/ai-use" element={<AiUsePage />} />
          <Route path="/security" element={<Suspense fallback={null}><LegalPage slug="security" /></Suspense>} />

          {/* Accounts */}
          <Route path="/signup" element={<SignUpPage />} />
          <Route path="/signin" element={<SignInPage />} />
          <Route path="/sso/callback" element={<SsoCallbackPage />} />
          <Route path="/mfa-challenge" element={<MfaChallengePage />} />
          <Route path="/mfa-setup" element={<MfaSetupPage />} />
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

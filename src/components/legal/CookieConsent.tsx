import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Cookie, X } from 'lucide-react';
import { OPEN_SETTINGS_EVENT, readConsent, saveConsent } from '../../lib/cookieConsent';

const CATEGORIES = [
  { key: 'essential', title: 'Essential', body: 'Keep you signed in and protect the site from abuse. The site cannot work without these, so they are always on.', locked: true },
  { key: 'analytics', title: 'Analytics', body: 'Show us which pages are used and where people get stuck, so we can improve the site. Off unless you turn them on.', locked: false },
  { key: 'marketing', title: 'Marketing', body: 'Measure whether our adverts on other sites work. Off unless you turn them on.', locked: false },
] as const;

/**
 * Cookie banner and settings dialog for the public site.
 * "Reject non-essential" is as prominent as "Accept all", as the ICO expects.
 */
export default function CookieConsent() {
  const [bannerOpen, setBannerOpen] = useState(() => readConsent() === null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const saved = readConsent();
  const [analytics, setAnalytics] = useState(saved?.analytics ?? false);
  const [marketing, setMarketing] = useState(saved?.marketing ?? false);

  useEffect(() => {
    const open = () => {
      const current = readConsent();
      setAnalytics(current?.analytics ?? false);
      setMarketing(current?.marketing ?? false);
      setSettingsOpen(true);
    };
    window.addEventListener(OPEN_SETTINGS_EVENT, open);
    return () => window.removeEventListener(OPEN_SETTINGS_EVENT, open);
  }, []);

  useEffect(() => {
    if (!settingsOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setSettingsOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [settingsOpen]);

  const decide = (choice: { analytics: boolean; marketing: boolean }) => {
    saveConsent(choice);
    setBannerOpen(false);
    setSettingsOpen(false);
  };

  return (
    <>
      <AnimatePresence>
        {bannerOpen && !settingsOpen && (
          <motion.section
            role="region"
            aria-label="Cookie consent"
            initial={{ y: 24, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 24, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 320, damping: 30 }}
            className="fixed inset-x-0 bottom-0 z-[70] px-4 pb-[calc(16px+env(safe-area-inset-bottom,0px))]"
          >
            <div className="mx-auto flex max-w-4xl flex-col gap-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-2xl md:flex-row md:items-center">
              <Cookie className="hidden h-8 w-8 flex-none text-[#0070F3] md:block" aria-hidden />
              <p className="m-0 flex-1 text-sm leading-relaxed text-gray-700">
                We use essential cookies to run this site. With your permission we'd also like to use analytics cookies to improve it.
                {' '}<Link to="/privacy#cookies" className="font-medium text-[#0070F3] underline-offset-2 hover:underline">How we use cookies</Link>
              </p>
              {/* Reject and Accept always sit side by side at the same size. */}
              <div className="grid grid-cols-2 gap-2 md:flex md:items-center">
                <button type="button" onClick={() => setSettingsOpen(true)} className="order-last col-span-2 rounded-lg px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100 md:order-first">Choose</button>
                <button type="button" onClick={() => decide({ analytics: false, marketing: false })} className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-semibold text-gray-900 hover:bg-gray-50">Reject non-essential</button>
                <button type="button" onClick={() => decide({ analytics: true, marketing: true })} className="rounded-lg border border-[#0070F3] bg-[#0070F3] px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700">Accept all</button>
              </div>
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {settingsOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[80] flex items-end justify-center bg-black/40 px-4 pb-4 backdrop-blur-sm md:items-center"
            onMouseDown={e => e.target === e.currentTarget && setSettingsOpen(false)}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="cookie-settings-title"
              initial={{ y: 30, scale: 0.97, opacity: 0 }}
              animate={{ y: 0, scale: 1, opacity: 1 }}
              exit={{ y: 20, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 320, damping: 30 }}
              className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl"
            >
              <div className="mb-4 flex items-start justify-between gap-3">
                <h2 id="cookie-settings-title" className="!text-xl font-semibold text-gray-900">Cookie settings</h2>
                <button type="button" aria-label="Close cookie settings" onClick={() => setSettingsOpen(false)} className="rounded-md p-1 text-gray-500 hover:bg-gray-100"><X className="h-5 w-5" /></button>
              </div>
              <ul className="flex flex-col divide-y divide-gray-100">
                {CATEGORIES.map(c => {
                  const checked = c.key === 'essential' ? true : c.key === 'analytics' ? analytics : marketing;
                  const set = c.key === 'analytics' ? setAnalytics : setMarketing;
                  return (
                    <li key={c.key} className="flex items-start justify-between gap-4 py-3">
                      <div>
                        <div className="font-medium text-gray-900">{c.title}</div>
                        <p className="m-0 text-sm text-gray-600">{c.body}</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={checked}
                        aria-label={`${c.title} cookies`}
                        disabled={c.locked}
                        onClick={() => !c.locked && set(!checked)}
                        className={`relative mt-1 h-6 w-11 flex-none rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${checked ? 'bg-[#0070F3]' : 'bg-gray-300'}`}
                      >
                        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-5' : 'translate-x-0.5'}`} />
                      </button>
                    </li>
                  );
                })}
              </ul>
              <div className="mt-5 flex flex-wrap justify-end gap-2">
                <button type="button" onClick={() => decide({ analytics: false, marketing: false })} className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-semibold text-gray-900 hover:bg-gray-50">Reject non-essential</button>
                <button type="button" onClick={() => decide({ analytics, marketing })} className="rounded-lg bg-[#0070F3] px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700">Save choices</button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

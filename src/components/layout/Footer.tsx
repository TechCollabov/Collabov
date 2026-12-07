import { Link } from 'react-router-dom';
import { openCookieSettings } from '../../lib/cookieConsent';
import BrandMark from './BrandMark';
import '../../styles/public.css';

const COLUMNS: { title: string; links: [string, string][] }[] = [
  { title: 'Product', links: [['/how-it-works', 'How it works'], ['/ai-use', 'How we use AI'], ['/compass', 'Decision Compass'], ['/signup', 'Start a free pilot']] },
  { title: 'Trust', links: [['/security', 'Security'], ['/status', 'Service status'], ['/legal/subprocessors', 'Sub-processors'], ['/data-rights', 'Your data rights']] },
  { title: 'Company', links: [['/about', 'About'], ['/contact', 'Contact'], ['/legal', 'Legal and policies'], ['/privacy', 'Privacy notice']] },
];

const Footer = () => (
  <footer className="pub border-t border-[color:var(--gv-line)] bg-[#f3efe6] text-sm text-gv-fg2">
    <div className="mx-auto grid max-w-[1180px] grid-cols-2 gap-8 px-4 py-12 sm:px-8 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
      <div className="col-span-2 lg:col-span-1">
        <Link to="/" aria-label="Collabov home"><BrandMark /></Link>
        <p className="mt-3 max-w-xs">Supplier governance for UK IT and procurement teams.</p>
      </div>
      {COLUMNS.map(col => (
        <div key={col.title}>
          <h2 className="!mb-3 !text-sm font-semibold text-gv-fg">{col.title}</h2>
          <ul className="space-y-2">
            {col.links.map(([to, label]) => <li key={to}><Link to={to} className="hover:text-gv-fg">{label}</Link></li>)}
            {col.title === 'Company' && (
              <li><button type="button" onClick={openCookieSettings} className="hover:text-gv-fg">Cookie settings</button></li>
            )}
          </ul>
        </div>
      ))}
    </div>
    <div className="mx-auto max-w-[1180px] border-t border-[color:var(--gv-line)] px-4 py-6 text-[13px] text-gv-fg3 sm:px-8">
      © {new Date().getFullYear()} Rapman Services Private Limited. All rights reserved.
    </div>
  </footer>
);

export default Footer;

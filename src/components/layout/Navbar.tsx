import { useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { LayoutDashboard, Menu, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import BrandMark from './BrandMark';
import '../../styles/public.css';

const LINKS: [string, string][] = [
  ['/how-it-works', 'How it works'],
  ['/ai-use', 'How we use AI'],
  ['/security', 'Security'],
  ['/about', 'About'],
  ['/contact', 'Contact'],
];

const linkClass = ({ isActive }: { isActive: boolean }) =>
  `text-[15px] font-medium transition-colors hover:text-gv-fg ${isActive ? 'text-gv-fg' : 'text-gv-fg2'}`;
const primary = 'inline-flex items-center gap-1.5 rounded-xl bg-gv-accent px-4 py-2.5 text-[15px] font-semibold text-gv-accent-ink transition hover:brightness-110';
const secondary = 'inline-flex items-center gap-1.5 rounded-xl bg-gv-card px-4 py-2.5 text-[15px] font-semibold text-gv-fg ring-1 ring-[color:var(--gv-line2)] transition hover:bg-gv-sunk';

const Navbar = () => {
  const [isOpen, setIsOpen] = useState(false);
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const closeMenu = () => setIsOpen(false);

  const handleSignOut = async () => {
    closeMenu();
    await signOut();
    navigate('/');
  };

  return (
    <header className="pub sticky top-0 z-50 border-b border-[color:var(--gv-line)] bg-[#f3efe6]/85 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1180px] items-center gap-6 px-4 py-3 sm:px-8">
        <Link to="/" onClick={closeMenu} aria-label="Collabov home"><BrandMark /></Link>

        <nav className="ml-4 hidden items-center gap-6 lg:flex" aria-label="Main">
          {LINKS.map(([to, label]) => <NavLink key={to} to={to} className={linkClass}>{label}</NavLink>)}
        </nav>

        <div className="ml-auto hidden items-center gap-2 lg:flex">
          {user ? (
            <>
              <button onClick={handleSignOut} className={secondary}>Sign out</button>
              <Link to="/app" className={primary}><LayoutDashboard className="h-4 w-4" aria-hidden />Open workspace</Link>
            </>
          ) : (
            <>
              <Link to="/signin" className={secondary}>Sign in</Link>
              <Link to="/signup" className={primary}>Start free pilot</Link>
            </>
          )}
        </div>

        <button className="ml-auto text-gv-fg lg:hidden" onClick={() => setIsOpen(o => !o)} aria-label="Toggle menu" aria-expanded={isOpen}>
          {isOpen ? <X size={24} /> : <Menu size={24} />}
        </button>
      </div>

      {/* Mobile panel */}
      <div className={`pub fixed inset-0 z-50 flex flex-col bg-[#f3efe6] transition-transform duration-300 ease-in-out lg:hidden ${isOpen ? 'translate-x-0' : 'translate-x-full'}`} aria-hidden={!isOpen}>
        <div className="flex items-center justify-between border-b border-[color:var(--gv-line)] px-4 py-3">
          <Link to="/" onClick={closeMenu} tabIndex={isOpen ? 0 : -1}><BrandMark /></Link>
          <button className="text-gv-fg" onClick={closeMenu} aria-label="Close menu" tabIndex={isOpen ? 0 : -1}><X size={24} /></button>
        </div>
        <nav className="flex-1 space-y-1 overflow-y-auto px-4 py-6" aria-label="Main">
          {LINKS.map(([to, label]) => (
            <Link key={to} to={to} className="block rounded-xl px-3 py-3 font-medium text-gv-fg hover:bg-gv-card" onClick={closeMenu} tabIndex={isOpen ? 0 : -1}>{label}</Link>
          ))}
        </nav>
        <div className="space-y-3 border-t border-[color:var(--gv-line)] px-4 pb-8 pt-4">
          {user ? (
            <>
              <Link to="/app" className={`${primary} w-full justify-center py-3`} onClick={closeMenu} tabIndex={isOpen ? 0 : -1}>Open workspace</Link>
              <button onClick={handleSignOut} className={`${secondary} w-full justify-center py-3`} tabIndex={isOpen ? 0 : -1}>Sign out</button>
            </>
          ) : (
            <>
              <Link to="/signup" className={`${primary} w-full justify-center py-3`} onClick={closeMenu} tabIndex={isOpen ? 0 : -1}>Start free pilot</Link>
              <Link to="/signin" className={`${secondary} w-full justify-center py-3`} onClick={closeMenu} tabIndex={isOpen ? 0 : -1}>Sign in</Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
};

export default Navbar;

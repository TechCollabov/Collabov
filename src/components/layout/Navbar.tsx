import { useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { Globe, LayoutDashboard, LogIn, LogOut, Menu, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';

const LINKS: [string, string][] = [
  ['/how-it-works', 'How it works'],
  ['/ai-calculator', 'Savings calculator'],
  ['/about', 'About'],
  ['/contact', 'Contact'],
];

const linkClass = ({ isActive }: { isActive: boolean }) =>
  `font-medium transition-colors duration-200 hover:text-[#0070F3] ${isActive ? 'text-[#0070F3]' : 'text-[#0B2D59]'}`;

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
    <header className="sticky top-0 z-50 bg-white shadow-sm">
      <div className="container mx-auto px-4 py-5 sm:px-8">
        <div className="flex items-center justify-between">
          <Link to="/" className="flex items-center space-x-2" onClick={closeMenu}>
            <Globe className="h-8 w-8 text-[#0070F3]" />
            <span className="text-xl font-bold text-[#0B2D59]">Collabov</span>
          </Link>

          {/* Desktop */}
          <div className="hidden items-center gap-8 lg:flex">
            <nav className="flex items-center gap-8" aria-label="Main">
              {LINKS.map(([to, label]) => <NavLink key={to} to={to} className={linkClass}>{label}</NavLink>)}
            </nav>
            <div className="flex items-center gap-2">
              {user ? (
                <>
                  <Link to="/app" className="flex items-center gap-1 rounded-lg bg-[#0070F3] px-4 py-2 font-medium text-white transition-colors hover:bg-blue-700">
                    <LayoutDashboard className="h-4 w-4" />Open workspace
                  </Link>
                  <button onClick={handleSignOut} className="flex items-center gap-1 rounded-lg border-2 border-[#0070F3] bg-white px-4 py-2 font-medium text-[#0070F3] transition-colors hover:bg-blue-50">
                    <LogOut className="h-4 w-4" />Sign Out
                  </button>
                </>
              ) : (
                <>
                  <Link to="/signin" className="flex items-center gap-1 rounded-lg border-2 border-[#0070F3] bg-white px-4 py-2 font-medium text-[#0070F3] transition-colors hover:bg-blue-50">
                    <LogIn className="h-4 w-4" />Sign In
                  </Link>
                  <Link to="/signup" className="rounded-lg bg-[#0070F3] px-4 py-2 font-medium text-white transition-colors hover:bg-blue-700">
                    Sign Up
                  </Link>
                </>
              )}
            </div>
          </div>

          {/* Mobile toggle */}
          <button className="text-[#0B2D59] focus:outline-none lg:hidden" onClick={() => setIsOpen(o => !o)} aria-label="Toggle menu" aria-expanded={isOpen}>
            {isOpen ? <X size={24} /> : <Menu size={24} />}
          </button>

          {/* Mobile panel */}
          <div className={`fixed inset-0 z-50 flex flex-col bg-white transition-transform duration-300 ease-in-out lg:hidden ${isOpen ? 'translate-x-0' : 'translate-x-full'}`} aria-hidden={!isOpen}>
            <div className="container flex items-center justify-between border-b border-gray-100 px-4 py-5">
              <Link to="/" className="flex items-center space-x-2" onClick={closeMenu} tabIndex={isOpen ? 0 : -1}>
                <Globe className="h-8 w-8 text-[#0070F3]" />
                <span className="text-xl font-bold text-[#0B2D59]">Collabov</span>
              </Link>
              <button className="text-[#0B2D59] focus:outline-none" onClick={closeMenu} aria-label="Close menu" tabIndex={isOpen ? 0 : -1}><X size={24} /></button>
            </div>
            <nav className="container flex-1 space-y-1 overflow-y-auto px-4 py-6" aria-label="Main">
              {LINKS.map(([to, label]) => (
                <Link key={to} to={to} className="block rounded-lg px-3 py-3 font-medium text-[#0B2D59] hover:bg-blue-50 hover:text-[#0070F3]" onClick={closeMenu} tabIndex={isOpen ? 0 : -1}>{label}</Link>
              ))}
            </nav>
            <div className="container space-y-3 border-t border-gray-100 px-4 pb-8 pt-4">
              {user ? (
                <>
                  <Link to="/app" className="block w-full rounded-lg bg-[#0070F3] py-3 text-center font-semibold text-white" onClick={closeMenu} tabIndex={isOpen ? 0 : -1}>Open workspace</Link>
                  <button onClick={handleSignOut} className="block w-full rounded-lg border-2 border-[#0070F3] py-3 text-center font-semibold text-[#0070F3]" tabIndex={isOpen ? 0 : -1}>Sign Out</button>
                </>
              ) : (
                <>
                  <Link to="/signup" className="block w-full rounded-lg bg-[#0070F3] py-3 text-center font-semibold text-white" onClick={closeMenu} tabIndex={isOpen ? 0 : -1}>Sign Up</Link>
                  <Link to="/signin" className="block w-full rounded-lg border-2 border-[#0070F3] py-3 text-center font-semibold text-[#0070F3]" onClick={closeMenu} tabIndex={isOpen ? 0 : -1}>Sign In</Link>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </header>
  );
};

export default Navbar;

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useOutlet } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Home, LayoutGrid, Users, FileText, KanbanSquare, LineChart, AlertTriangle, CheckSquare, Calendar,
  Plus, Sparkles, Compass, Landmark, ArrowRight, Search, Bell, Menu, X, ChevronDown, Send, Check,
  Sun, Moon, Monitor, Target, Receipt, BadgePercent, PieChart, GitPullRequestArrow, Scale, ShieldAlert,
  ShieldCheck, KeyRound, RefreshCw, Gavel, Star, TrendingUp, Lock, Workflow,
} from 'lucide-react';
import { ShellContext, type InspectorContent, type ShellApi } from './context';
import { P, isSupplierPath } from './paths';
import { SUPPLIER_CUSTOMERS } from './data';
import { Avatar, Epi } from './ui';
import { cx, spring, softSpring } from './lib';
import './theme.css';

/* ---------- navigation model ---------- */

interface NavItem { to: string; label: string; icon: typeof Home; badge?: number; hot?: boolean; match?: string }
/** [group label, items, phase tag]. Phase 2 groups are tagged so reviewers can see the release split. */
type NavGroup = [string, NavItem[], string?];
const NAV_CUSTOMER: NavGroup[] = [
  ['Workspace', [
    { to: P.home, label: 'Home', icon: Home },
    { to: P.engagement('summary'), label: 'Engagements', icon: LayoutGrid, match: '/app/engagements/northbridge/(summary|sow|governance|documents|history|exceptions)' },
    { to: P.suppliers, label: 'Suppliers', icon: Users },
    { to: P.importContracts, label: 'Contracts', icon: FileText, match: '/app/contracts' },
    { to: P.engagement('delivery'), label: 'Delivery', icon: KanbanSquare, match: '/app/(engagements/northbridge/delivery|delivery)' },
    { to: P.engagement('service-levels'), label: 'Service levels', icon: LineChart },
    { to: P.exception, label: 'Exceptions', icon: AlertTriangle, badge: 4, hot: true },
    { to: P.approvals, label: 'Approvals', icon: CheckSquare },
    { to: P.keyDates, label: 'Key dates', icon: Calendar },
  ]],
  ['Start something', [
    { to: P.addSupplier, label: 'Add existing supplier', icon: Plus },
    { to: P.intake, label: 'Describe a new need', icon: Sparkles },
    { to: P.compass, label: 'Decision Compass', icon: Compass },
    { to: P.serviceReview, label: 'Service review', icon: Landmark },
  ]],
  ['Money', [
    { to: P.commitments, label: 'Commitments', icon: Target },
    { to: P.invoices, label: 'Invoices', icon: Receipt, badge: 4, match: '/app/invoices' },
    { to: P.creditClaim, label: 'Service credits', icon: BadgePercent },
    { to: P.spend, label: 'Spend and value', icon: PieChart },
  ], 'Phase 2'],
  ['Lifecycle', [
    { to: P.change, label: 'Change requests', icon: GitPullRequestArrow },
    { to: P.dispute, label: 'Disputes', icon: Scale },
    { to: P.renewal('decision'), label: 'Renewals and exit', icon: RefreshCw, match: '/app/renewals' },
    { to: P.sourcing('evaluation'), label: 'Sourcing', icon: Gavel, match: '/app/sourcing' },
    { to: P.review, label: 'Reviews', icon: Star },
  ], 'Phase 2'],
  ['Risk', [
    { to: P.incident, label: 'Supplier incident', icon: ShieldAlert, badge: 1, hot: true },
    { to: P.compliance, label: 'Compliance', icon: ShieldCheck },
    { to: P.licences, label: 'Licences', icon: KeyRound },
  ], 'Phase 2'],
  ['Settings', [{ to: P.privacySettings('requests'), label: 'Privacy and data', icon: Lock, match: '/app/settings/privacy' }]],
  ['Reference', [{ to: P.architecture('workflows'), label: 'Workflows and architecture', icon: Workflow, match: '/app/reference/architecture' }]],
  ['Get started', [{ to: P.start, label: 'Onboarding routes', icon: ArrowRight }]],
];
const NAV_SUPPLIER: NavGroup[] = [
  ['Pixel Forge', [
    { to: P.supplierHome, label: 'Home', icon: Home },
    { to: P.inviteCustomer, label: 'Bring a customer', icon: Plus },
    { to: P.supplierEvidence, label: 'Evidence due', icon: KanbanSquare, badge: 2 },
  ]],
  ['Money and change', [
    { to: P.supplierInvoices, label: 'Invoices', icon: Receipt },
    { to: P.supplierChange, label: 'Change requests', icon: GitPullRequestArrow, badge: 1 },
    { to: P.supplierImprove, label: 'Improve', icon: TrendingUp },
  ], 'Phase 2'],
  ['Reference', [{ to: P.architecture('workflows'), label: 'Workflows and architecture', icon: Workflow, match: '/app/reference/architecture' }]],
  ['Get started', [{ to: P.start, label: 'Onboarding routes', icon: ArrowRight }]],
];

/** Titles for the toolbar and the ⌘K palette. Order = palette order. */
const SCREENS: { path: string; title: string; crumb?: string; hint?: string }[] = [
  { path: P.home, title: 'Command centre', crumb: 'Halden Group' },
  { path: P.addSupplier, title: 'Add a supplier you already use', crumb: 'Suppliers', hint: 'BYOV' },
  { path: P.importContracts, title: 'Import contracts', crumb: 'Contracts' },
  { path: P.reviewContract, title: 'Review extracted items', crumb: 'Contracts · Northbridge MSA' },
  { path: '/app/engagements/northbridge', title: 'Northbridge IT', crumb: 'Engagements' },
  { path: P.engagement('service-levels'), title: 'Service levels', crumb: 'Northbridge IT' },
  { path: P.exception, title: 'EX-0142 · SLA breach', crumb: 'Exceptions' },
  { path: P.evidence, title: 'Milestone 2 acceptance', crumb: 'Pixel Forge · Evidence' },
  { path: P.approvals, title: 'Approvals' },
  { path: P.keyDates, title: 'Key dates and renewals' },
  { path: P.serviceReview, title: 'Monthly service review', crumb: 'Northbridge IT · Governance' },
  { path: P.intake, title: 'New IT need', crumb: 'Demand' },
  { path: P.compass, title: 'Decision Compass', crumb: 'Demand · Azure finance migration' },
  { path: P.suppliers, title: 'Suppliers' },
  { path: P.inviteCustomer, title: 'Bring a customer', crumb: 'Pixel Forge', hint: 'BYOC' },
  { path: P.supplierEvidence, title: 'Milestone 2 evidence', crumb: 'Pixel Forge' },
  { path: P.supplierHome, title: 'Home', crumb: 'Pixel Forge', hint: 'Supplier view' },
  { path: P.start, title: 'Get started' },
  // Phase 2
  { path: P.commitments, title: 'Commitments', hint: 'Phase 2' },
  { path: P.invoices, title: 'Invoices', hint: 'Phase 2' },
  { path: P.invoice, title: 'Invoice NB-2026-12', crumb: 'Invoices', hint: 'Phase 2' },
  { path: P.creditClaim, title: 'Credit claim CC-014', crumb: 'Service credits', hint: 'Phase 2' },
  { path: P.spend, title: 'Spend and value', hint: 'Phase 2' },
  { path: P.change, title: 'CR-007 · Change request', crumb: 'Change requests', hint: 'Phase 2' },
  { path: P.dispute, title: 'DS-003 · Dispute', crumb: 'Disputes', hint: 'Phase 2' },
  { path: '/app/renewals/northbridge', title: 'Northbridge renewal', crumb: 'Renewals and exit', hint: 'Phase 2' },
  { path: '/app/sourcing/azure-migration', title: 'Azure finance migration', crumb: 'Sourcing', hint: 'Phase 2' },
  { path: P.review, title: 'Review Pixel Forge', crumb: 'Reviews', hint: 'Phase 2' },
  { path: P.incident, title: 'Arden Security incident', crumb: 'Risk', hint: 'Phase 2' },
  { path: P.compliance, title: 'Compliance', hint: 'Phase 2' },
  { path: P.licences, title: 'Licences', hint: 'Phase 2' },
  { path: P.supplierInvoices, title: 'Invoices', crumb: 'Pixel Forge', hint: 'Supplier · Phase 2' },
  { path: P.supplierChange, title: 'CR-011 · Change request', crumb: 'Pixel Forge', hint: 'Supplier · Phase 2' },
  { path: P.supplierImprove, title: 'Improve', crumb: 'Pixel Forge', hint: 'Supplier · Phase 2' },
  { path: '/app/settings/privacy', title: 'Privacy and data', crumb: 'Settings' },
  { path: '/app/reference/architecture', title: 'Workflows and architecture', crumb: 'Reference' },
];
const screenFor = (pathname: string) =>
  SCREENS.find(s => s.path === pathname) ?? SCREENS.find(s => s.path !== P.home && pathname.startsWith(s.path)) ?? SCREENS[0];

/** Suggested questions in the Ask panel, by area. Answers are placeholders until the backend exists. */
const ASK: [RegExp, [string, string][]][] = [
  [/contracts\/review/, [['Which items are risky to confirm?', 'The notice period (conflict) and the liability cap (medium confidence). Payment and liability items must be confirmed one by one.']]],
  [/engagements/, [['Summarise Northbridge performance this year', '11 of 12 months met availability; misses in Jun (99.4%) and Nov (99.2%).']]],
  [/exceptions/, [['What does the contract allow here?', 'Schedule 2 clause 2.4 allows a remediation plan within 10 business days. Service credits apply from Phase 2.']]],
  [/invoices/, [['Why did line 2 fail?', 'It bills £680 a day; rate line RL-07 in Schedule 4 says £650. Variance £360.00 over 12 days.']]],
  [/sourcing/, [['How were the prices normalised?', 'All quotes are converted to 3 years including support. Each added cost is listed as an assumption.']]],
  [/^\/app$/, [['What changed since Monday?', '2 SLA results, 1 new exception, 4 contract items proposed.'], ['Which renewals need a decision this quarter?', 'Northbridge IT · action-by 31 Dec.']]],
];
const askFor = (pathname: string): [string, string][] =>
  ASK.find(([re]) => re.test(pathname))?.[1] ?? [['What can I ask?', 'Ask about your contracts, obligations, dates and suppliers. Every answer cites its source.']];

type ThemePref = 'system' | 'light' | 'dark';
const THEME_KEY = 'collabov.gv.theme';
function readTheme(): ThemePref {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

/* ---------- shell ---------- */

export default function Shell() {
  const location = useLocation();
  const navigate = useNavigate();
  const outlet = useOutlet();
  const supplier = isSupplierPath(location.pathname);

  const [toastMsg, setToastMsg] = useState<{ id: number; text: string } | null>(null);
  const [inspector, setInspector] = useState<InspectorContent | null>(null);
  const [approvalsWaiting, setApprovalsWaiting] = useState(3);
  const [supplierCustomer, setSupplierCustomer] = useState('Marlow & Finch');
  const [askOpen, setAskOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [theme, setTheme] = useState<ThemePref>(readTheme);
  const scrollRef = useRef<HTMLDivElement>(null);

  const toast = useCallback((text: string) => setToastMsg({ id: Date.now(), text }), []);
  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 2600);
    return () => clearTimeout(t);
  }, [toastMsg]);

  // Close transient UI on navigation.
  useEffect(() => {
    setInspector(null);
    setNavOpen(false);
    setBellOpen(false);
    setSwitcherOpen(false);
    scrollRef.current?.scrollTo({ top: 0 });
  }, [location.pathname]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen(true);
      }
      if (e.key === 'Escape') {
        setInspector(null);
        setBellOpen(false);
        setSwitcherOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const cycleTheme = () => {
    const next: ThemePref = theme === 'system' ? 'light' : theme === 'light' ? 'dark' : 'system';
    setTheme(next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      /* storage unavailable: preference lasts for this visit only */
    }
  };

  const api: ShellApi = useMemo(
    () => ({ toast, openInspector: setInspector, closeInspector: () => setInspector(null), approvalsWaiting, setApprovalsWaiting, supplierCustomer, setSupplierCustomer }),
    [toast, approvalsWaiting, supplierCustomer],
  );

  const screen = screenFor(location.pathname);
  const title = supplier && location.pathname === P.supplierHome ? `Home · ${supplierCustomer}` : screen.title;
  // Engagement tabs change the URL but should not re-animate the whole screen.
  const transitionKey = ['/app/engagements/northbridge', '/app/renewals/northbridge', '/app/sourcing/azure-migration', '/app/settings/privacy', '/app/reference/architecture'].find(p => location.pathname.startsWith(p)) ?? location.pathname;

  return (
    <ShellContext.Provider value={api}>
      <div className="gv fixed inset-0 overflow-hidden md:px-4 md:py-5" data-theme={theme === 'system' ? undefined : theme}>
        <motion.div
          initial={{ opacity: 0, y: 14, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={softSpring}
          className="gv-glass-blur relative mx-auto grid h-full max-w-[1440px] grid-cols-1 overflow-hidden bg-gv-win shadow-gv md:grid-cols-[232px_minmax(0,1fr)] md:rounded-[18px]"
        >
          {/* Sidebar */}
          <aside
            aria-label="Navigation"
            className={cx(
              'z-30 flex min-w-0 flex-col gap-1.5 overflow-y-auto border-r-[0.5px] border-gv-line bg-gv-side px-2.5 py-3.5',
              'max-md:backdrop-blur-2xl max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:w-[270px] max-md:bg-gv-glass-strong max-md:transition-transform max-md:duration-500 max-md:ease-spring',
              navOpen ? 'max-md:translate-x-0 max-md:shadow-gv' : 'max-md:-translate-x-[102%]',
            )}
          >
            <div className="flex gap-2 px-2 pb-3 pt-0.5" aria-hidden>
              <i className="block h-3 w-3 rounded-full bg-[#ff5f57]" />
              <i className="block h-3 w-3 rounded-full bg-[#febc2e]" />
              <i className="block h-3 w-3 rounded-full bg-[#28c840]" />
            </div>

            <div className="relative">
              <button
                type="button"
                onClick={() => (supplier ? setSwitcherOpen(o => !o) : navigate(P.home))}
                aria-haspopup={supplier ? 'menu' : undefined}
                aria-expanded={supplier ? switcherOpen : undefined}
                className="flex w-full items-center gap-2.5 rounded-[10px] p-2 text-left hover:bg-gv-glass"
              >
                <span className={cx('grid h-[30px] w-[30px] place-items-center rounded-lg text-[13px] font-bold text-white', supplier ? 'bg-gradient-to-br from-[#d0705a] to-[#a2445a]' : 'bg-gradient-to-br from-[#1E3A5F] to-[#2E86AB]')}>
                  {supplier ? 'PF' : 'H'}
                </span>
                <span className="min-w-0 flex-1">
                  <b className="block text-[13px]">{supplier ? 'Pixel Forge' : 'Halden Group'}</b>
                  <small className="text-[11.5px] text-gv-fg2">{supplier ? `Supplier · viewing ${supplierCustomer}` : 'Customer workspace'}</small>
                </span>
                <ChevronDown className="h-3.5 w-3.5 text-gv-fg3" aria-hidden />
              </button>
              <AnimatePresence>
                {switcherOpen && (
                  <CustomerSwitcher
                    onPick={name => {
                      setSupplierCustomer(name);
                      setSwitcherOpen(false);
                      navigate(P.supplierHome);
                    }}
                    onClose={() => setSwitcherOpen(false)}
                  />
                )}
              </AnimatePresence>
            </div>

            {/* Customer / Supplier view switch */}
            <div className="relative mx-1 mb-2 mt-1 grid grid-cols-2 rounded-[9px] bg-gv-sunk p-0.5" role="group" aria-label="View as">
              {(['customer', 'supplier'] as const).map(m => {
                const active = (m === 'supplier') === supplier;
                return (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={active}
                    onClick={() => !active && navigate(m === 'customer' ? P.home : P.supplierHome)}
                    className={cx('relative rounded-[7px] py-[5px] text-[12px] font-medium capitalize transition-colors', active ? 'text-gv-fg' : 'text-gv-fg2')}
                  >
                    {active && <motion.span layoutId="mode-thumb" transition={spring} className="absolute inset-0 rounded-[7px] bg-gv-card shadow-gv-sm" />}
                    <span className="relative">{m}</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="mx-1 mb-2 flex items-center gap-2 rounded-lg bg-gv-sunk px-2.5 py-1.5 text-left text-[12.5px] text-gv-fg3"
            >
              <Search className="h-3.5 w-3.5" aria-hidden />
              Search or jump to…
              <kbd className="ml-auto font-sans text-[11px]">⌘K</kbd>
            </button>

            {(supplier ? NAV_SUPPLIER : NAV_CUSTOMER).map(([group, items, phase]) => (
              <div key={group}>
                <div className="flex items-center gap-1.5 px-2.5 pb-1 pt-2.5 text-[11px] font-semibold tracking-[0.02em] text-gv-fg3">
                  {group}
                  {phase && <span className="rounded px-1 py-px text-[9.5px] font-semibold uppercase tracking-[0.04em] ring-1 ring-gv-line2">{phase}</span>}
                </div>
                <nav className="flex flex-col">
                  {items.map(item => (
                    <SideLink key={item.label} item={item} pathname={location.pathname} badge={item.label === 'Approvals' ? approvalsWaiting : item.badge} />
                  ))}
                </nav>
              </div>
            ))}

            <div className="mt-auto flex items-center justify-between gap-2 p-2.5 text-[11.5px] text-gv-fg3">
              <span>UI preview · example data</span>
              <button type="button" onClick={cycleTheme} className="grid h-7 w-7 place-items-center rounded-md hover:bg-gv-glass" aria-label={`Theme: ${theme}. Change theme`} title={`Theme: ${theme}`}>
                {theme === 'light' ? <Sun className="h-4 w-4" /> : theme === 'dark' ? <Moon className="h-4 w-4" /> : <Monitor className="h-4 w-4" />}
              </button>
            </div>
          </aside>
          {navOpen && <button type="button" aria-label="Close navigation" className="fixed inset-0 z-20 bg-black/20 md:hidden" onClick={() => setNavOpen(false)} />}

          {/* Main column */}
          <div className="relative flex min-h-0 min-w-0 flex-col">
            <header className="gv-glass-blur relative z-[3] flex h-[52px] flex-none items-center gap-2 border-b-[0.5px] border-gv-line bg-gv-glass pl-2.5 pr-2.5 md:pl-[18px] md:pr-3.5">
              <ToolbarButton label="Open navigation" className="md:hidden" onClick={() => setNavOpen(true)}><Menu /></ToolbarButton>
              {screen.crumb && <span className="hidden whitespace-nowrap text-[13px] text-gv-fg3 md:inline">{screen.crumb} ›</span>}
              <h1 className="gv-display truncate text-[15px] font-semibold tracking-normal">{title}</h1>
              <span className="flex-1" />
              <ToolbarButton label="Search (⌘K)" onClick={() => setPaletteOpen(true)}><Search /></ToolbarButton>
              {!supplier && (
                <ToolbarButton label={`${approvalsWaiting} approvals waiting`} onClick={() => navigate(P.approvals)}>
                  <CheckSquare />
                  <span className="hidden tabular-nums md:inline">{approvalsWaiting}</span>
                </ToolbarButton>
              )}
              <div className="relative">
                <ToolbarButton label="Notifications" onClick={() => setBellOpen(o => !o)} aria-expanded={bellOpen}>
                  <Bell />
                  <span className="absolute right-1.5 top-[5px] h-[7px] w-[7px] rounded-full bg-gv-bad shadow-[0_0_0_2px_var(--gv-win)]" />
                </ToolbarButton>
                <AnimatePresence>{bellOpen && <Notifications supplier={supplier} onClose={() => setBellOpen(false)} />}</AnimatePresence>
              </div>
              <button
                type="button"
                aria-pressed={askOpen}
                onClick={() => setAskOpen(o => !o)}
                className={cx('gv-press inline-flex h-[30px] items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-medium', askOpen ? 'bg-gv-ai text-white' : 'bg-gv-ai-soft text-gv-ai')}
              >
                <Sparkles className="h-4 w-4" aria-hidden />
                <span className="hidden md:inline">Ask Collabov</span>
                <span className="sr-only md:hidden">Ask Collabov</span>
              </button>
              <span title={supplier ? 'Mia Rhodes, Supplier admin' : 'Priya Shah, Contract manager'}>
                <Avatar initials={supplier ? 'MR' : 'PS'} />
              </span>
            </header>

            <div className="relative flex min-h-0 flex-1">
              <div ref={scrollRef} className="min-w-0 flex-1 overflow-y-auto overscroll-contain">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.main
                    key={transitionKey}
                    initial={{ opacity: 0, y: 8, scale: 0.995 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.99, transition: { duration: 0.14 } }}
                    transition={softSpring}
                    className="mx-auto max-w-[1180px] px-4 pb-16 pt-[18px] md:px-[30px] md:pt-[26px]"
                  >
                    {outlet}
                  </motion.main>
                </AnimatePresence>
              </div>

              <AskPanel open={askOpen} onClose={() => setAskOpen(false)} questions={askFor(location.pathname)} />

              <AnimatePresence>
                {inspector && (
                  <motion.aside
                    key="inspector"
                    initial={{ x: '105%' }}
                    animate={{ x: 0 }}
                    exit={{ x: '105%' }}
                    transition={spring}
                    className="gv-glass-blur absolute inset-y-0 right-0 z-[5] flex w-full max-w-[440px] flex-col border-l-[0.5px] border-gv-line bg-gv-glass-strong shadow-[-20px_0_60px_-30px_rgba(0,0,0,0.35)]"
                    aria-label={inspector.title}
                  >
                    <div className="flex items-center gap-2.5 border-b-[0.5px] border-gv-line px-4 py-3.5">
                      <div className="min-w-0 flex-1">
                        <div className="text-[14px] font-semibold">{inspector.title}</div>
                        {inspector.subtitle && <div className="text-[12px] text-gv-fg3">{inspector.subtitle}</div>}
                      </div>
                      <ToolbarButton label="Close" onClick={() => setInspector(null)}><X /></ToolbarButton>
                    </div>
                    <div className="flex-1 overflow-y-auto p-4">{inspector.body}</div>
                  </motion.aside>
                )}
              </AnimatePresence>
            </div>
          </div>
        </motion.div>

        <AnimatePresence>{paletteOpen && <Palette onClose={() => setPaletteOpen(false)} onGo={p => { setPaletteOpen(false); navigate(p); }} />}</AnimatePresence>

        <AnimatePresence>
          {toastMsg && (
            <motion.div
              key={toastMsg.id}
              role="status"
              initial={{ opacity: 0, y: 20, scale: 0.95, x: '-50%' }}
              animate={{ opacity: 1, y: 0, scale: 1, x: '-50%' }}
              exit={{ opacity: 0, y: 10, x: '-50%' }}
              transition={spring}
              className="gv-glass-blur fixed bottom-6 left-1/2 z-[60] flex max-w-[calc(100%-32px)] items-center gap-2.5 rounded-[14px] bg-gv-glass-strong px-4 py-2.5 font-medium shadow-gv"
            >
              <Check className="h-[18px] w-[18px] flex-none text-gv-good" aria-hidden />
              {toastMsg.text}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </ShellContext.Provider>
  );
}

/* ---------- pieces ---------- */

function SideLink({ item, pathname, badge }: { item: NavItem; pathname: string; badge?: number }) {
  const Icon = item.icon;
  const active = item.match ? new RegExp(`^${item.match}`).test(pathname) : pathname === item.to;
  return (
    <Link
      to={item.to}
      aria-current={active ? 'page' : undefined}
      className={cx('relative flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] transition-colors', active ? 'font-semibold text-gv-accent' : 'text-gv-fg hover:bg-gv-glass')}
    >
      {active && <motion.span layoutId="nav-active" transition={spring} className="absolute inset-0 rounded-lg bg-gv-accent-soft" />}
      <Icon className="relative h-4 w-4 flex-none opacity-85" aria-hidden />
      <span className="relative">{item.label}</span>
      {badge ? (
        <span className={cx('relative ml-auto rounded-full px-1.5 text-[11px] font-semibold', item.hot ? 'bg-gv-bad text-white' : 'bg-gv-line text-gv-fg2')}>{badge}</span>
      ) : null}
    </Link>
  );
}

function ToolbarButton({ label, children, className, ...rest }: { label: string; children: ReactNode; className?: string; onClick?: () => void; 'aria-expanded'?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cx('relative inline-flex h-[30px] min-w-[30px] items-center justify-center gap-1.5 rounded-lg px-2 text-[12.5px] font-medium text-gv-fg2 hover:bg-gv-line [&_svg]:h-[17px] [&_svg]:w-[17px]', className)}
      {...rest}
    >
      {children}
    </button>
  );
}

const popMotion = {
  initial: { opacity: 0, scale: 0.92, y: -4 },
  animate: { opacity: 1, scale: 1, y: 0 },
  exit: { opacity: 0, scale: 0.96, transition: { duration: 0.12 } },
  transition: spring,
};

function useOutsideClose(onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const t = setTimeout(() => document.addEventListener('mousedown', h), 0);
    return () => {
      clearTimeout(t);
      document.removeEventListener('mousedown', h);
    };
  }, [onClose]);
  return ref;
}

function Notifications({ supplier, onClose }: { supplier: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const ref = useOutsideClose(onClose);
  const items: [string, string, string][] = supplier
    ? [[P.supplierEvidence, 'Evidence marked insufficient', 'PF-1182 needs a production deploy timestamp'], [P.supplierHome, 'New evidence request', 'Deployment record · due 10 Dec']]
    : [[P.exception, 'SLA breach raised', 'Northbridge · availability 99.2%'], [P.evidence, 'Evidence submitted', 'Pixel Forge · deployment record'], [P.keyDates, 'Key date has no owner', 'Arden · insurance expiry']];
  return (
    <motion.div ref={ref} {...popMotion} style={{ transformOrigin: 'top right' }} className="gv-glass-blur absolute right-0 top-[38px] z-20 w-[300px] max-w-[calc(100vw-24px)] rounded-xl bg-gv-glass-strong p-1.5 shadow-gv" role="menu">
      <div className="px-2.5 py-1.5 text-[11px] text-gv-fg3">Notifications</div>
      {items.map(([to, t, s]) => (
        <button key={t} type="button" role="menuitem" onClick={() => { onClose(); navigate(to); }} className="group flex w-full flex-col rounded-lg px-2.5 py-2 text-left hover:bg-gv-accent hover:text-gv-accent-ink">
          <b>{t}</b>
          <small className="text-gv-fg3 group-hover:text-current group-hover:opacity-80">{s}</small>
        </button>
      ))}
    </motion.div>
  );
}

function CustomerSwitcher({ onPick, onClose }: { onPick: (name: string) => void; onClose: () => void }) {
  const ref = useOutsideClose(onClose);
  return (
    <motion.div ref={ref} {...popMotion} style={{ transformOrigin: 'top left' }} className="gv-glass-blur absolute left-0 right-0 top-[52px] z-20 rounded-xl bg-gv-glass-strong p-1.5 shadow-gv" role="menu">
      <div className="px-2.5 py-1.5 text-[11px] text-gv-fg3">Customers you serve</div>
      {SUPPLIER_CUSTOMERS.map(([name, sub]) => (
        <button key={name} type="button" role="menuitem" onClick={() => onPick(name)} className="group flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-gv-accent hover:text-gv-accent-ink">
          <span className="grid h-6 w-6 place-items-center rounded-md bg-gv-accent text-[10px] font-bold text-white">{name[0]}</span>
          <span>
            <b className="block">{name}</b>
            <small className="text-gv-fg3 group-hover:text-current group-hover:opacity-80">{sub}</small>
          </span>
        </button>
      ))}
    </motion.div>
  );
}

function AskPanel({ open, onClose, questions }: { open: boolean; onClose: () => void; questions: [string, string][] }) {
  const [extra, setExtra] = useState<{ q: string; pending: boolean }[]>([]);
  const [q, setQ] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const v = q.trim();
    if (!v) return;
    setQ('');
    setExtra(x => [...x, { q: v, pending: true }]);
    setTimeout(() => setExtra(x => x.map(i => (i.q === v ? { ...i, pending: false } : i))), 900);
  };
  return (
    <motion.aside
      aria-label="Ask Collabov"
      aria-hidden={!open}
      initial={false}
      animate={{ width: open ? 340 : 0 }}
      transition={spring}
      className={cx('gv-glass-blur flex-none overflow-hidden bg-gv-glass-strong max-md:absolute max-md:inset-y-0 max-md:right-0 max-md:z-[6]', open && 'border-l-[0.5px] border-gv-line max-md:!w-full')}
    >
      <div className="h-full w-[340px] overflow-y-auto p-4 max-md:w-full">
        <div className="mb-3 flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-gv-ai"><Sparkles className="h-[13px] w-[13px]" aria-hidden />Ask Collabov</span>
          <ToolbarButton label="Close assistant" onClick={onClose}><X /></ToolbarButton>
        </div>
        <div className="flex flex-col gap-3" aria-live="polite">
          {[...questions.map(([qq, a]) => ({ q: qq, a, pending: false })), ...extra.map(e => ({ q: e.q, a: 'In the full product this answer comes from your own contracts, with citations. This screen has no backend yet.', pending: e.pending }))].map((m, i) => (
            <div key={i} className="flex flex-col gap-1.5">
              <div className="self-end rounded-[18px] rounded-br-md bg-gv-accent px-3.5 py-2.5 text-gv-accent-ink">{m.q}</div>
              {m.pending ? (
                <div className="gv-typing inline-flex gap-1 self-start rounded-[18px] rounded-bl-md bg-gv-sunk px-3.5 py-3"><i /><i /><i /></div>
              ) : (
                <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={spring} className="origin-bottom-left rounded-[18px] rounded-bl-md bg-gv-sunk px-3.5 py-2.5">
                  {m.a}
                  <div className="mt-2 flex gap-1.5"><Epi kind="inferred" /><span className="rounded-md bg-gv-card px-2 py-0.5 text-[11.5px] text-gv-fg2">Source</span></div>
                </motion.div>
              )}
            </div>
          ))}
        </div>
        <form onSubmit={submit} className="mt-3.5 flex gap-2">
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Ask about your contracts…" aria-label="Ask a question" className="h-[34px] min-w-0 flex-1 rounded-[9px] border-[0.5px] border-gv-line2 bg-gv-card px-3 outline-none focus:border-gv-accent" />
          <button type="submit" aria-label="Ask" className="gv-press grid h-[34px] w-[34px] place-items-center rounded-[9px] bg-gv-accent text-gv-accent-ink"><Send className="h-4 w-4" /></button>
        </form>
        <p className="mt-2.5 text-[11.5px] text-gv-fg3">
          AI proposes, people decide. Nothing is sent to a supplier without your approval.{' '}
          <a href="/ai-use" target="_blank" rel="noopener noreferrer" className="font-medium text-gv-accent hover:underline">How Collabov uses AI</a>
        </p>
      </div>
    </motion.aside>
  );
}

function Palette({ onClose, onGo }: { onClose: () => void; onGo: (path: string) => void }) {
  const [q, setQ] = useState('');
  const [act, setAct] = useState(0);
  const list = SCREENS.filter(s => `${s.title} ${s.crumb ?? ''} ${s.hint ?? ''}`.toLowerCase().includes(q.toLowerCase())).map(s =>
    s.path === '/app/engagements/northbridge' ? { ...s, path: P.engagement('summary') }
      : s.path === '/app/renewals/northbridge' ? { ...s, path: P.renewal('decision') }
      : s.path === '/app/sourcing/azure-migration' ? { ...s, path: P.sourcing('evaluation') }
      : s.path === '/app/settings/privacy' ? { ...s, path: P.privacySettings('requests') }
      : s.path === '/app/reference/architecture' ? { ...s, path: P.architecture('workflows') }
      : s,
  );
  const idx = Math.min(act, Math.max(0, list.length - 1));
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-40 flex items-start justify-center bg-[rgba(10,15,25,0.25)] px-4 pt-[14vh] backdrop-blur-[3px]"
      onMouseDown={e => e.target === e.currentTarget && onClose()}
    >
      <motion.div
        role="dialog"
        aria-label="Jump to a screen"
        initial={{ opacity: 0, scale: 0.94, y: -6 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97 }}
        transition={spring}
        className="gv-glass-blur w-full max-w-[600px] overflow-hidden rounded-2xl bg-gv-glass-strong shadow-gv"
      >
        <input
          autoFocus
          value={q}
          onChange={e => { setQ(e.target.value); setAct(0); }}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setAct(Math.min(list.length - 1, idx + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setAct(Math.max(0, idx - 1)); }
            else if (e.key === 'Enter' && list[idx]) onGo(list[idx].path);
            else if (e.key === 'Escape') onClose();
          }}
          placeholder="Jump to a screen…"
          aria-label="Search screens"
          className="w-full border-0 border-b-[0.5px] border-gv-line bg-transparent px-[18px] py-4 text-[17px] outline-none"
        />
        <div className="max-h-[50vh] overflow-y-auto p-1.5">
          {list.length === 0 && <div className="p-3 text-gv-fg3">No screens match</div>}
          {list.map((s, i) => (
            <button
              key={s.path}
              type="button"
              onMouseEnter={() => setAct(i)}
              onClick={() => onGo(s.path)}
              className={cx('flex w-full items-center gap-3 rounded-[9px] px-3 py-2 text-left', i === idx && 'bg-gv-accent text-gv-accent-ink')}
            >
              {s.title}
              <small className={cx('ml-auto', i === idx ? 'opacity-80' : 'text-gv-fg3')}>{s.hint ?? s.crumb ?? ''}</small>
            </button>
          ))}
        </div>
      </motion.div>
    </motion.div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useOutlet } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Home, LayoutGrid, Users, FileText, KanbanSquare, LineChart, AlertTriangle, CheckSquare, Calendar,
  Plus, Sparkles, Compass, Landmark, ArrowRight, Search, Bell, Menu, X, ChevronDown, ChevronRight, Send, Check,
  Sun, Moon, Monitor, Target, Receipt, BadgePercent, PieChart, GitPullRequestArrow, Scale, ShieldAlert,
  ShieldCheck, KeyRound, RefreshCw, Gavel, Star, TrendingUp, Lock, Workflow, Upload, MoreHorizontal, CreditCard, Wallet, LogOut,
} from 'lucide-react';
import { ShellContext, type InspectorContent, type ShellApi } from './context';
import { P, isSupplierPath } from './paths';
import { SUPPLIER_CUSTOMERS } from './data';
import { Avatar, Epi } from './ui';
import { gov, useWorkspace } from './workspace';
import { cx, spring, softSpring } from './lib';
import { CREATE_LIVE, CREATE_SUPPLIER_LIVE, LIVE_SCREENS, MORE_LIVE, MORE_SUPPLIER_LIVE, NAV_LIVE, NAV_SUPPLIER_LIVE, HEALTH_LEAF, METRICS_LEAF, SSO_LEAF, PLATFORM_LEAF, REVIEWS_LEAF, SUPPLIER_SCREENS, SUPPORT_LEAF, DESK_LEAF } from './live/nav';
import { BillingBanner } from './live/Account';
import { platformRole, usageState, type Usage } from './live/opsApi';
import { isPlatformAdmin } from './live/supplierSideApi';
import { useIdleSignOut } from '../lib/sessionLimits';
import { rememberScreen } from './live/supportApi';
import { LiveNotifications } from './live/Notifications';
import './theme.css';

/* ---------- navigation model ---------- */

interface NavLeaf { to: string; label: string; icon: typeof Home; badge?: number; hot?: boolean; match?: string; phase2?: boolean }
interface NavEntry extends NavLeaf { children?: NavLeaf[] }

/**
 * About eight top-level items, like the tools people already know; everything else sits
 * one level down. Groups open automatically when one of their screens is active.
 */
const NAV_CUSTOMER: NavEntry[] = [
  { to: P.home, label: 'Home', icon: Home },
  {
    to: P.engagement('summary'), label: 'Engagements', icon: LayoutGrid, children: [
      { to: P.engagement('summary'), label: 'Northbridge IT', icon: LayoutGrid, match: '/app/engagements/northbridge/(summary|sow|governance|documents|history|exceptions)' },
      { to: P.engagement('delivery'), label: 'Delivery', icon: KanbanSquare, match: '/app/(engagements/northbridge/delivery|delivery)' },
      { to: P.engagement('service-levels'), label: 'Service levels', icon: LineChart },
      { to: P.serviceReview, label: 'Service review', icon: Landmark },
      { to: P.commitments, label: 'Commitments', icon: Target, phase2: true },
    ],
  },
  {
    to: P.suppliers, label: 'Suppliers', icon: Users, children: [
      { to: P.suppliers, label: 'Directory', icon: Users },
      { to: P.addSupplier, label: 'Add existing supplier', icon: Plus },
      { to: P.review, label: 'Reviews', icon: Star, phase2: true },
    ],
  },
  { to: P.importContracts, label: 'Contracts', icon: FileText, match: '/app/contracts' },
  { to: P.approvals, label: 'Approvals', icon: CheckSquare },
  {
    to: P.exception, label: 'Risk', icon: ShieldAlert, hot: true, children: [
      { to: P.exception, label: 'Exceptions', icon: AlertTriangle, badge: 4, hot: true },
      { to: P.keyDates, label: 'Key dates', icon: Calendar },
      { to: P.incident, label: 'Supplier incident', icon: ShieldAlert, badge: 1, hot: true, phase2: true },
      { to: P.compliance, label: 'Compliance', icon: ShieldCheck, phase2: true },
      { to: P.licences, label: 'Licences', icon: KeyRound, phase2: true },
    ],
  },
  {
    to: P.invoices, label: 'Money', icon: Wallet, phase2: true, children: [
      { to: P.invoices, label: 'Invoices', icon: Receipt, badge: 4, match: '/app/invoices' },
      { to: P.creditClaim, label: 'Service credits', icon: BadgePercent },
      { to: P.spend, label: 'Spend and value', icon: PieChart },
    ],
  },
  {
    to: P.change, label: 'Lifecycle', icon: RefreshCw, phase2: true, children: [
      { to: P.change, label: 'Change requests', icon: GitPullRequestArrow },
      { to: P.dispute, label: 'Disputes', icon: Scale },
      { to: P.renewal('decision'), label: 'Renewals and exit', icon: RefreshCw, match: '/app/renewals' },
      { to: P.sourcing('evaluation'), label: 'Sourcing', icon: Gavel, match: '/app/sourcing' },
    ],
  },
];
const MORE_CUSTOMER: NavLeaf[] = [
  { to: P.compass, label: 'Decision Compass', icon: Compass },
  { to: P.plan, label: 'Plan and usage', icon: CreditCard },
  { to: P.privacySettings('requests'), label: 'Privacy and data', icon: Lock, match: '/app/settings/privacy' },
  { to: P.architecture('workflows'), label: 'Workflows and architecture', icon: Workflow, match: '/app/reference/architecture' },
  { to: P.start, label: 'Get started', icon: ArrowRight },
];
const NAV_SUPPLIER: NavEntry[] = [
  { to: P.supplierHome, label: 'Home', icon: Home },
  { to: P.supplierEvidence, label: 'Evidence due', icon: KanbanSquare, badge: 2 },
  { to: P.supplierInvoices, label: 'Invoices', icon: Receipt, phase2: true },
  { to: P.supplierChange, label: 'Change requests', icon: GitPullRequestArrow, badge: 1, phase2: true },
  { to: P.supplierImprove, label: 'Improve', icon: TrendingUp, phase2: true },
];
const MORE_SUPPLIER: NavLeaf[] = [
  { to: P.inviteCustomer, label: 'Bring a customer', icon: Plus },
  { to: P.architecture('workflows'), label: 'Workflows and architecture', icon: Workflow, match: '/app/reference/architecture' },
  { to: P.start, label: 'Get started', icon: ArrowRight },
];

/** Starting actions behind the Create button and in the command bar. */
interface CreateAction { to: string; label: string; hint: string; icon: typeof Home; phase2?: boolean }
const CREATE_CUSTOMER: CreateAction[] = [
  { to: P.addSupplier, label: 'Add a supplier you already use', hint: 'Bring an existing relationship under control', icon: Users },
  { to: P.importContracts, label: 'Import a contract', hint: 'Upload what you signed; confirm what AI finds', icon: Upload },
  { to: P.intake, label: 'Describe a new need', hint: 'Plain words in, a brief out', icon: Sparkles },
  { to: P.compass, label: 'Compare delivery options', hint: 'Decision Compass', icon: Compass },
  { to: P.change, label: 'Raise a change request', hint: 'Scope, time or price', icon: GitPullRequestArrow, phase2: true },
];
const CREATE_SUPPLIER: CreateAction[] = [
  { to: P.inviteCustomer, label: 'Bring a customer', hint: 'Invite a client you already serve', icon: Send },
  { to: P.supplierInvoices, label: 'Submit an invoice', hint: 'Checked against what was agreed', icon: Receipt, phase2: true },
];

/** Titles for the toolbar and the command bar. Order = command bar order. */
const SCREENS: { path: string; title: string; crumb?: string; hint?: string }[] = [
  { path: P.home, title: 'Command centre', crumb: 'Halden Group' },
  { path: P.addSupplier, title: 'Add a supplier you already use', crumb: 'Suppliers', hint: 'BYOV' },
  { path: P.importContracts, title: 'Import contracts', crumb: 'Contracts' },
  { path: P.reviewContract, title: 'Review extracted items', crumb: 'Contracts' },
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
  { path: P.plan, title: 'Plan and usage', crumb: 'Settings' },
  { path: '/app/settings/privacy', title: 'Privacy and data', crumb: 'Settings' },
  { path: '/app/reference/architecture', title: 'Workflows and architecture', crumb: 'Reference' },
];
const screenFor = (pathname: string, list = SCREENS) =>
  list.find(s => s.path === pathname) ?? list.find(s => s.path !== P.home && pathname.startsWith(s.path)) ?? list[0];
/** Screens with tabs are listed once by their base path; open them on their first tab. */
const TAB_ROOTS: Record<string, string> = {
  '/app/engagements/northbridge': P.engagement('summary'),
  '/app/renewals/northbridge': P.renewal('decision'),
  '/app/sourcing/azure-migration': P.sourcing('evaluation'),
  '/app/settings/privacy': P.privacySettings('requests'),
  '/app/reference/architecture': P.architecture('workflows'),
};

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

const isActive = (item: NavLeaf, pathname: string) => (item.match ? new RegExp(`^${item.match}`).test(pathname) : pathname === item.to);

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
  const ws = useWorkspace();
  // In the preview, /app/supplier/* shows the example supplier view.
  const supplier = !ws && isSupplierPath(location.pathname);
  const liveSupplier = ws?.workspace.kind === 'supplier';
  const [platformStaff, setPlatformStaff] = useState(false);
  const [supportStaff, setSupportStaff] = useState(false);
  useEffect(() => {
    if (!ws) return;
    void isPlatformAdmin().then(setPlatformStaff).catch(() => {});
    void platformRole().then(r => setSupportStaff(r === 'support' || r === 'admin')).catch(() => {});
  }, [ws]);
  const [usage, setUsage] = useState<Usage | null>(null);
  const usageTenant = ws?.workspace.id;
  useEffect(() => {
    if (!usageTenant) return;
    let live = true;
    usageState(usageTenant).then(u => { if (live) setUsage(u); }).catch(() => {});
    return () => { live = false; };
  }, [usageTenant]);
  const liveNav = liveSupplier ? NAV_SUPPLIER_LIVE : NAV_LIVE;
  const liveMore = [...(liveSupplier ? MORE_SUPPLIER_LIVE : MORE_LIVE), ...(platformStaff ? [PLATFORM_LEAF, REVIEWS_LEAF, METRICS_LEAF, HEALTH_LEAF, SSO_LEAF] : []), ...(supportStaff ? [SUPPORT_LEAF, DESK_LEAF] : [])];
  const liveScreens = liveSupplier ? [...SUPPLIER_SCREENS, ...LIVE_SCREENS.filter(x => x.path.startsWith('/app/platform'))] : LIVE_SCREENS;
  const orgName = ws?.workspace.name ?? 'Halden Group';
  const [accountOpen, setAccountOpen] = useState(false);

  const [toastMsg, setToastMsg] = useState<{ id: number; text: string } | null>(null);
  const [inspector, setInspector] = useState<InspectorContent | null>(null);
  // Admin roles: signed out after 30 minutes without activity (spec: authentication).
  // The help page guesses which module a support request is about from the last screen.
  useEffect(() => { rememberScreen(location.pathname); }, [location.pathname]);
  const adminSession = !!ws && (ws.workspaces.some(w => w.roles.includes('org_admin')) || platformStaff || supportStaff);
  useIdleSignOut(
    adminSession,
    () => { void ws?.signOut().finally(() => navigate('/signin?reason=idle', { replace: true })); },
    () => setToastMsg({ id: Date.now(), text: 'You will be signed out in 2 minutes unless you carry on working.' }),
  );
  // Real workspace: counts come from the database; the badges in the nav data are sample data.
  const sample = !ws;
  const [approvalsWaiting, setApprovalsWaiting] = useState(sample ? 3 : 0);
  const tenantId = ws?.workspace.id;
  useEffect(() => {
    if (!tenantId) return;
    let cancelled = false;
    // Waiting for me: pending, my role (or org admin), not my own request.
    gov.from('approval_requests').select('approver_role, requested_by').eq('tenant_id', tenantId).eq('status', 'pending')
      .then(({ data }) => {
        if (cancelled || !data || !ws) return;
        const mine = (data as { approver_role: string; requested_by: string }[])
          .filter(r => r.requested_by !== ws.userId && (ws.workspace.roles.includes(r.approver_role as never) || ws.workspace.roles.includes('org_admin')));
        setApprovalsWaiting(mine.length);
      });
    return () => { cancelled = true; };
  }, [tenantId, location.pathname]);
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    if (!tenantId) return;
    let cancelled = false;
    gov.from('notifications').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).is('read_at', null)
      .then(({ count }) => { if (!cancelled && count != null) setUnread(count); });
    return () => { cancelled = true; };
  }, [tenantId, location.pathname]);
  const [supplierCustomer, setSupplierCustomer] = useState('Marlow & Finch');
  const [askOpen, setAskOpen] = useState(false);
  const [askQuestion, setAskQuestion] = useState<{ id: number; q: string } | null>(null);
  const [commandOpen, setCommandOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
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
    setCreateOpen(false);
    setAccountOpen(false);
    scrollRef.current?.scrollTo({ top: 0 });
  }, [location.pathname]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen(true);
      }
      if (e.key === 'Escape') {
        setInspector(null);
        setBellOpen(false);
        setSwitcherOpen(false);
        setCreateOpen(false);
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

  const screen = screenFor(location.pathname, sample ? SCREENS : liveScreens);
  const title = supplier && location.pathname === P.supplierHome ? `Home · ${supplierCustomer}` : screen.title;
  // Tabbed screens change the URL but should not re-animate the whole screen.
  const transitionKey = Object.keys(TAB_ROOTS).find(p => location.pathname.startsWith(p)) ?? location.pathname;
  const createActions = supplier ? CREATE_SUPPLIER : sample ? CREATE_CUSTOMER : liveSupplier ? CREATE_SUPPLIER_LIVE : CREATE_LIVE;

  const ask = (q: string) => {
    setCommandOpen(false);
    setAskOpen(true);
    if (q.trim()) setAskQuestion({ id: Date.now(), q: q.trim() });
  };

  return (
    <ShellContext.Provider value={api}>
      <div
        className="gv fixed inset-0 grid grid-cols-1 overflow-hidden md:grid-cols-[256px_minmax(0,1fr)]"
        data-theme={theme === 'system' ? undefined : theme}
      >
        {/* Sidebar */}
        <aside
          aria-label="Navigation"
          className={cx(
            'z-30 flex min-w-0 flex-col gap-1 overflow-y-auto border-r-[0.5px] border-gv-line bg-gv-side px-3 py-3',
            'max-md:backdrop-blur-2xl max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:w-[286px] max-md:bg-gv-glass-strong max-md:transition-transform max-md:duration-500 max-md:ease-spring',
            navOpen ? 'max-md:translate-x-0 max-md:shadow-gv' : 'max-md:-translate-x-[102%]',
          )}
        >
          <div className="relative">
            <button
              type="button"
              onClick={() => (supplier ? setSwitcherOpen(o => !o) : navigate(P.home))}
              aria-haspopup={supplier ? 'menu' : undefined}
              aria-expanded={supplier ? switcherOpen : undefined}
              className="flex w-full items-center gap-2.5 rounded-[10px] p-2 text-left hover:bg-gv-glass"
            >
              <span className={cx('grid h-8 w-8 place-items-center rounded-lg text-[14px] font-bold text-white', supplier ? 'bg-gradient-to-br from-[#d0705a] to-[#a2445a]' : 'bg-gradient-to-br from-[#1E3A5F] to-[#2E86AB]')}>
                {supplier ? 'PF' : (orgName[0] ?? 'H').toUpperCase()}
              </span>
              <span className="min-w-0 flex-1">
                <b className="block truncate text-[15px]">{supplier ? 'Pixel Forge' : orgName}</b>
                <small className="block truncate text-[13px] text-gv-fg2">{supplier ? `Supplier · viewing ${supplierCustomer}` : liveSupplier ? 'Supplier workspace' : 'Customer workspace'}</small>
              </span>
              <ChevronDown className="h-4 w-4 text-gv-fg3" aria-hidden />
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

          {/* Customer / Supplier view switch (UI preview only) */}
          {sample && <div className="relative mx-1 mb-1 mt-1 grid grid-cols-2 rounded-[10px] bg-gv-sunk p-0.5" role="group" aria-label="View as">
            {(['customer', 'supplier'] as const).map(m => {
              const active = (m === 'supplier') === supplier;
              return (
                <button
                  key={m}
                  type="button"
                  aria-pressed={active}
                  onClick={() => !active && navigate(m === 'customer' ? P.home : P.supplierHome)}
                  className={cx('relative rounded-[8px] py-1.5 text-[13.5px] font-medium capitalize transition-colors', active ? 'text-gv-fg' : 'text-gv-fg2')}
                >
                  {active && <motion.span layoutId="mode-thumb" transition={spring} className="absolute inset-0 rounded-[8px] bg-gv-card shadow-gv-sm" />}
                  <span className="relative">{m}</span>
                </button>
              );
            })}
          </div>}

          {/* Create */}
          <div className="relative mx-1 mb-2 mt-1">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={createOpen}
              onClick={() => setCreateOpen(o => !o)}
              className="gv-press flex h-10 w-full items-center justify-center gap-2 rounded-[10px] bg-gv-accent text-[15px] font-semibold text-gv-accent-ink shadow-[0_6px_16px_-6px_var(--gv-accent)] hover:brightness-110"
            >
              <Plus className="h-[18px] w-[18px]" aria-hidden />Create
            </button>
            <AnimatePresence>
              {createOpen && <CreateMenu actions={createActions} onPick={to => { setCreateOpen(false); navigate(to); }} onClose={() => setCreateOpen(false)} />}
            </AnimatePresence>
          </div>

          <SideNav
            key={supplier || liveSupplier ? 'supplier' : 'customer'}
            entries={supplier ? NAV_SUPPLIER : sample ? NAV_CUSTOMER : liveNav}
            more={supplier ? MORE_SUPPLIER : sample ? MORE_CUSTOMER : liveMore}
            pathname={location.pathname}
            approvalsWaiting={approvalsWaiting}
            sample={sample}
          />

          <div className="mt-auto flex flex-col gap-2.5 border-t-[0.5px] border-gv-line px-2 pb-1 pt-3 text-[13px]">
            {!supplier && sample && (
              <Link to={P.plan} className="group flex flex-col gap-1.5 rounded-lg p-1.5 hover:bg-gv-glass">
                <span className="flex items-center justify-between"><span className="text-gv-fg2">Suppliers governed</span><b className="tabular-nums">4 / 10</b></span>
                <span className="h-1.5 overflow-hidden rounded-full bg-gv-sunk"><span className="block h-full w-[40%] rounded-full bg-gv-accent" /></span>
                <span className="text-gv-fg3">Pilot ends 2 Jan · <span className="font-medium text-gv-accent group-hover:underline">Plan and usage</span></span>
              </Link>
            )}
            <div className="flex items-center justify-between gap-2 px-1.5 text-gv-fg3">
              <span>{ws ? `${ws.workspace.name}` : 'UI preview · example data'}</span>
              <button type="button" onClick={cycleTheme} className="grid h-8 w-8 place-items-center rounded-md hover:bg-gv-glass" aria-label={`Theme: ${theme}. Change theme`} title={`Theme: ${theme}`}>
                {theme === 'light' ? <Sun className="h-4 w-4" /> : theme === 'dark' ? <Moon className="h-4 w-4" /> : <Monitor className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </aside>
        {navOpen && <button type="button" aria-label="Close navigation" className="fixed inset-0 z-20 bg-black/20 md:hidden" onClick={() => setNavOpen(false)} />}

        {/* Main column */}
        <div className="relative flex min-h-0 min-w-0 flex-col bg-gv-win">
          <header className="gv-glass-blur relative z-[3] flex h-[60px] flex-none items-center gap-2 border-b-[0.5px] border-gv-line bg-gv-glass px-3 md:px-6">
            <ToolbarButton label="Open navigation" className="md:hidden" onClick={() => setNavOpen(true)}><Menu /></ToolbarButton>
            <div className="hidden min-w-0 flex-1 items-baseline gap-1.5 md:flex">
              {screen.crumb && <span className="whitespace-nowrap text-[14px] text-gv-fg3">{screen.crumb} ›</span>}
              <h1 className="gv-display truncate text-[17px] font-semibold tracking-normal">{title}</h1>
            </div>
            <h1 className="gv-display min-w-0 flex-1 truncate text-[17px] font-semibold tracking-normal md:hidden">{title}</h1>

            {/* One place to search, ask and create */}
            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              className="flex h-10 items-center gap-2.5 rounded-[10px] border-[0.5px] border-gv-line2 bg-gv-card px-3 text-left text-[14.5px] text-gv-fg3 shadow-gv-sm transition-colors hover:border-gv-accent max-md:w-10 max-md:justify-center max-md:px-0 md:w-[min(420px,36vw)]"
              aria-label="Search, ask or do (Command K)"
            >
              <Search className="h-[18px] w-[18px] flex-none" aria-hidden />
              <span className="hidden flex-1 truncate md:inline">Search, ask or do…</span>
              <kbd className="hidden rounded-md bg-gv-sunk px-1.5 py-0.5 font-sans text-[12px] text-gv-fg2 md:inline">⌘K</kbd>
            </button>

            {!supplier && (
              <ToolbarButton label={`${approvalsWaiting} approvals waiting`} onClick={() => navigate(P.approvals)}>
                <CheckSquare />
                {approvalsWaiting > 0 && <span className="hidden tabular-nums md:inline">{approvalsWaiting}</span>}
              </ToolbarButton>
            )}
            <div className="relative" data-gv-bell>
              <ToolbarButton label={unread ? `Notifications, ${unread} unread` : 'Notifications'} onClick={() => setBellOpen(o => !o)} aria-expanded={bellOpen}>
                <Bell />
                {(sample || unread > 0) && <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-gv-bad shadow-[0_0_0_2px_var(--gv-win)]" />}
              </ToolbarButton>
              <AnimatePresence>{bellOpen && (ws
                ? <LiveNotifications tenant={ws.workspace.id} onClose={() => setBellOpen(false)} onRead={() => setUnread(0)} />
                : <Notifications supplier={supplier} onClose={() => setBellOpen(false)} />)}</AnimatePresence>
            </div>
            {ws ? (
              <div className="relative max-sm:hidden">
                <button type="button" onClick={() => setAccountOpen(o => !o)} aria-haspopup="menu" aria-expanded={accountOpen} aria-label={`Account: ${ws.userName}`} className="rounded-full">
                  <Avatar initials={ws.initials} size={32} />
                </button>
                <AnimatePresence>
                  {accountOpen && (
                    <motion.div
                      role="menu"
                      initial={{ opacity: 0, y: -6, scale: 0.97 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -6, scale: 0.97, transition: { duration: 0.12 } }}
                      transition={softSpring}
                      className="gv-glass-blur absolute right-0 top-11 z-40 w-[260px] rounded-xl border-[0.5px] border-gv-line bg-gv-glass-strong p-1.5 shadow-gv"
                    >
                      <div className="border-b-[0.5px] border-gv-line px-2.5 pb-2 pt-1.5">
                        <b className="block truncate text-[14.5px]">{ws.userName}</b>
                        <span className="block truncate text-[13px] text-gv-fg3">{ws.workspace.name} · {ws.workspace.roles.map(r => r.replace(/_/g, ' ')).join(', ')}</span>
                      </div>
                      {ws.workspaces.length > 1 && ws.workspaces.map(w => (
                        <button key={w.id} type="button" role="menuitem" onClick={() => { ws.switchTo(w.id); setAccountOpen(false); navigate(P.home); }} className={cx('block w-full truncate rounded-lg px-2.5 py-2 text-left text-[14px] hover:bg-gv-glass', w.id === ws.workspace.id && 'font-semibold')}>
                          {w.name}
                        </button>
                      ))}
                      <button type="button" role="menuitem" onClick={async () => { setAccountOpen(false); await ws.signOut(); navigate('/'); }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[14px] hover:bg-gv-glass">
                        <LogOut className="h-4 w-4" aria-hidden />Sign out
                      </button>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            ) : (
              <span className="max-sm:hidden" title={supplier ? 'Mia Rhodes, Supplier admin' : 'Priya Shah, Contract manager'}>
                <Avatar initials={supplier ? 'MR' : 'PS'} size={32} />
              </span>
            )}
          </header>

          <div className="relative flex min-h-0 flex-1">
            <div ref={scrollRef} className="min-w-0 flex-1 overflow-y-auto overscroll-contain">
              {/* No exit animation: waiting for the old page to leave could hang when it
                  held a shared-layout element (the tab indicator), leaving it on screen. */}
                <motion.main
                  key={transitionKey}
                  initial={{ opacity: 0, y: 8, scale: 0.995 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={softSpring}
                  className="mx-auto max-w-[1240px] px-4 pb-16 pt-5 md:px-8 md:pt-7"
                >
                  {ws && !location.pathname.startsWith('/app/settings/billing') && <BillingBanner usage={usage} />}
                  {outlet}
                </motion.main>
            </div>

            <AskPanel open={askOpen} onClose={() => setAskOpen(false)} questions={askFor(location.pathname)} incoming={askQuestion} />

            <AnimatePresence>
              {inspector && (
                <motion.aside
                  key="inspector"
                  initial={{ x: '105%' }}
                  animate={{ x: 0 }}
                  exit={{ x: '105%' }}
                  transition={spring}
                  className="gv-glass-blur absolute inset-y-0 right-0 z-[5] flex w-full max-w-[460px] flex-col border-l-[0.5px] border-gv-line bg-gv-glass-strong shadow-[-20px_0_60px_-30px_rgba(0,0,0,0.35)]"
                  aria-label={inspector.title}
                >
                  <div className="flex items-center gap-2.5 border-b-[0.5px] border-gv-line px-5 py-4">
                    <div className="min-w-0 flex-1">
                      <div className="text-[16px] font-semibold">{inspector.title}</div>
                      {inspector.subtitle && <div className="text-[13.5px] text-gv-fg3">{inspector.subtitle}</div>}
                    </div>
                    <ToolbarButton label="Close" onClick={() => setInspector(null)}><X /></ToolbarButton>
                  </div>
                  <div className="flex-1 overflow-y-auto p-5">{inspector.body}</div>
                </motion.aside>
              )}
            </AnimatePresence>
          </div>
        </div>

        <AnimatePresence>
          {commandOpen && (
            <CommandBar
              screens={sample ? SCREENS : liveScreens}
              actions={createActions}
              onClose={() => setCommandOpen(false)}
              onGo={p => { setCommandOpen(false); navigate(p); }}
              onAsk={ask}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {toastMsg && (
            <motion.div
              key={toastMsg.id}
              role="status"
              initial={{ opacity: 0, y: 20, scale: 0.95, x: '-50%' }}
              animate={{ opacity: 1, y: 0, scale: 1, x: '-50%' }}
              exit={{ opacity: 0, y: 10, x: '-50%' }}
              transition={spring}
              className="gv-glass-blur fixed bottom-6 left-1/2 z-[60] flex max-w-[calc(100%-32px)] items-center gap-2.5 rounded-[14px] bg-gv-glass-strong px-4 py-3 text-[15px] font-medium shadow-gv"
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

/* ---------- navigation ---------- */

function Phase2Tag() {
  return <span className="relative rounded px-1 py-px text-[10.5px] font-semibold uppercase tracking-[0.04em] text-gv-fg3 ring-1 ring-gv-line2">P2</span>;
}

function SideNav({ entries, more, pathname, approvalsWaiting, sample }: { entries: NavEntry[]; more: NavLeaf[]; pathname: string; approvalsWaiting: number; sample: boolean }) {
  const activeGroup = entries.find(e => e.children?.some(c => isActive(c, pathname)))?.label;
  const moreActive = more.some(m => isActive(m, pathname));
  const [open, setOpen] = useState<Set<string>>(() => new Set([activeGroup, moreActive ? 'More' : undefined].filter(Boolean) as string[]));

  // Open the group that holds the current screen.
  useEffect(() => {
    setOpen(prev => {
      const next = new Set(prev);
      if (activeGroup) next.add(activeGroup);
      if (moreActive) next.add('More');
      return next.size === prev.size ? prev : next;
    });
  }, [activeGroup, moreActive]);

  const toggle = (label: string) => setOpen(prev => {
    const next = new Set(prev);
    if (next.has(label)) next.delete(label);
    else next.add(label);
    return next;
  });

  const group = (label: string, icon: typeof Home, children: NavLeaf[], opts: { phase2?: boolean; hot?: boolean } = {}) => {
    const isOpen = open.has(label);
    const containsActive = children.some(c => isActive(c, pathname));
    const Icon = icon;
    return (
      <div key={label}>
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() => toggle(label)}
          className={cx('flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-[15px] transition-colors hover:bg-gv-glass', containsActive ? 'font-semibold text-gv-fg' : 'text-gv-fg')}
        >
          <Icon className="h-[18px] w-[18px] flex-none opacity-85" aria-hidden />
          <span className="flex-1">{label}</span>
          {opts.phase2 && <Phase2Tag />}
          {sample && opts.hot && !isOpen && <span className="h-2 w-2 rounded-full bg-gv-bad" aria-label="Needs attention" />}
          <motion.span animate={{ rotate: isOpen ? 90 : 0 }} transition={spring} className="text-gv-fg3"><ChevronRight className="h-4 w-4" aria-hidden /></motion.span>
        </button>
        <AnimatePresence initial={false}>
          {isOpen && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={softSpring} className="overflow-hidden">
              <div className="ml-[19px] flex flex-col border-l-[1.5px] border-gv-line py-0.5 pl-2">
                {children.map(c => <NavLink key={c.label} item={c} pathname={pathname} sample={sample} child />)}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  };

  return (
    <>
      <nav className="flex flex-col gap-0.5" aria-label="Main">
        {entries.map(e =>
          e.children ? group(e.label, e.icon, e.children, { phase2: e.phase2, hot: e.hot }) : (
            <NavLink key={e.label} item={e} pathname={pathname} sample={sample} badge={e.label === 'Approvals' ? approvalsWaiting : undefined} />
          ),
        )}
      </nav>
      <div className="mt-2 border-t-[0.5px] border-gv-line pt-2">{group('More', MoreHorizontal, more)}</div>
    </>
  );
}

function NavLink({ item, pathname, badge, child, sample }: { item: NavLeaf; pathname: string; badge?: number; child?: boolean; sample: boolean }) {
  const Icon = item.icon;
  const active = isActive(item, pathname);
  const count = badge ?? (sample ? item.badge : undefined);
  return (
    <Link
      to={item.to}
      aria-current={active ? 'page' : undefined}
      className={cx(
        'relative flex items-center gap-3 rounded-lg px-2.5 transition-colors',
        child ? 'py-1.5 text-[14.5px]' : 'py-2 text-[15px]',
        active ? 'font-semibold text-gv-accent' : 'text-gv-fg hover:bg-gv-glass',
      )}
    >
      {active && <motion.span layoutId="nav-active" transition={spring} className="absolute inset-0 rounded-lg bg-gv-accent-soft" />}
      {!child && <Icon className="relative h-[18px] w-[18px] flex-none opacity-85" aria-hidden />}
      <span className="relative flex-1">{item.label}</span>
      {item.phase2 && <Phase2Tag />}
      {count ? <span className={cx('relative rounded-full px-2 text-[12.5px] font-semibold', item.hot && sample ? 'bg-gv-bad text-white' : 'bg-gv-line text-gv-fg2')}>{count}</span> : null}
    </Link>
  );
}

function ToolbarButton({ label, children, className, ...rest }: { label: string; children: ReactNode; className?: string; onClick?: () => void; 'aria-expanded'?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cx('relative inline-flex h-10 min-w-10 items-center justify-center gap-1.5 rounded-lg px-2.5 text-[14px] font-medium text-gv-fg2 hover:bg-gv-line [&_svg]:h-5 [&_svg]:w-5', className)}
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

function CreateMenu({ actions, onPick, onClose }: { actions: CreateAction[]; onPick: (to: string) => void; onClose: () => void }) {
  const ref = useOutsideClose(onClose);
  return (
    <motion.div ref={ref} {...popMotion} style={{ transformOrigin: 'top center' }} className="gv-glass-blur absolute left-0 right-0 top-12 z-20 min-w-[280px] rounded-xl bg-gv-glass-strong p-1.5 shadow-gv max-md:right-auto" role="menu" aria-label="Create">
      {actions.map(a => (
        <button key={a.label} type="button" role="menuitem" onClick={() => onPick(a.to)} className="group flex w-full items-start gap-3 rounded-lg px-2.5 py-2.5 text-left hover:bg-gv-accent hover:text-gv-accent-ink">
          <span className="mt-0.5 grid h-8 w-8 flex-none place-items-center rounded-lg bg-gv-accent-soft text-gv-accent group-hover:bg-white/20 group-hover:text-current"><a.icon className="h-4 w-4" aria-hidden /></span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2 font-semibold">{a.label}{a.phase2 && <Phase2Tag />}</span>
            <small className="block text-[13px] text-gv-fg3 group-hover:text-current group-hover:opacity-85">{a.hint}</small>
          </span>
        </button>
      ))}
    </motion.div>
  );
}

function Notifications({ supplier, onClose }: { supplier: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const ref = useOutsideClose(onClose);
  const items: [string, string, string][] = supplier
    ? [[P.supplierEvidence, 'Evidence marked insufficient', 'PF-1182 needs a production deploy timestamp'], [P.supplierHome, 'New evidence request', 'Deployment record · due 10 Dec']]
    : [[P.exception, 'SLA breach raised', 'Northbridge · availability 99.2%'], [P.evidence, 'Evidence submitted', 'Pixel Forge · deployment record'], [P.keyDates, 'Key date has no owner', 'Arden · insurance expiry']];
  return (
    <motion.div ref={ref} {...popMotion} style={{ transformOrigin: 'top right' }} className="gv-glass-blur absolute right-0 top-[46px] z-20 w-[320px] max-w-[calc(100vw-24px)] rounded-xl bg-gv-glass-strong p-1.5 shadow-gv" role="menu">
      <div className="px-2.5 py-1.5 text-[13px] text-gv-fg3">Notifications</div>
      {items.map(([to, t, s]) => (
        <button key={t} type="button" role="menuitem" onClick={() => { onClose(); navigate(to); }} className="group flex w-full flex-col rounded-lg px-2.5 py-2 text-left hover:bg-gv-accent hover:text-gv-accent-ink">
          <b>{t}</b>
          <small className="text-[13px] text-gv-fg3 group-hover:text-current group-hover:opacity-80">{s}</small>
        </button>
      ))}
    </motion.div>
  );
}

function CustomerSwitcher({ onPick, onClose }: { onPick: (name: string) => void; onClose: () => void }) {
  const ref = useOutsideClose(onClose);
  return (
    <motion.div ref={ref} {...popMotion} style={{ transformOrigin: 'top left' }} className="gv-glass-blur absolute left-0 right-0 top-[56px] z-20 rounded-xl bg-gv-glass-strong p-1.5 shadow-gv" role="menu">
      <div className="px-2.5 py-1.5 text-[13px] text-gv-fg3">Customers you serve</div>
      {SUPPLIER_CUSTOMERS.map(([name, sub]) => (
        <button key={name} type="button" role="menuitem" onClick={() => onPick(name)} className="group flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-gv-accent hover:text-gv-accent-ink">
          <span className="grid h-7 w-7 place-items-center rounded-md bg-gv-accent text-[12px] font-bold text-white">{name[0]}</span>
          <span>
            <b className="block">{name}</b>
            <small className="text-[13px] text-gv-fg3 group-hover:text-current group-hover:opacity-80">{sub}</small>
          </span>
        </button>
      ))}
    </motion.div>
  );
}

function AskPanel({ open, onClose, questions, incoming }: { open: boolean; onClose: () => void; questions: [string, string][]; incoming: { id: number; q: string } | null }) {
  const [extra, setExtra] = useState<{ q: string; pending: boolean }[]>([]);
  const [q, setQ] = useState('');
  const send = useCallback((v: string) => {
    setExtra(x => [...x, { q: v, pending: true }]);
    setTimeout(() => setExtra(x => x.map(i => (i.q === v ? { ...i, pending: false } : i))), 900);
  }, []);
  // A question typed in the command bar arrives here.
  useEffect(() => {
    if (incoming) send(incoming.q);
  }, [incoming, send]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const v = q.trim();
    if (!v) return;
    setQ('');
    send(v);
  };
  return (
    <motion.aside
      aria-label="Ask Collabov"
      aria-hidden={!open}
      initial={false}
      animate={{ width: open ? 360 : 0 }}
      transition={spring}
      className={cx('gv-glass-blur flex-none overflow-hidden bg-gv-glass-strong max-md:absolute max-md:inset-y-0 max-md:right-0 max-md:z-[6]', open && 'border-l-[0.5px] border-gv-line max-md:!w-full')}
    >
      <div className="h-full w-[360px] overflow-y-auto p-4 max-md:w-full">
        <div className="mb-3 flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-[14.5px] font-semibold text-gv-ai"><Sparkles className="h-4 w-4" aria-hidden />Ask Collabov</span>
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
                  <div className="mt-2 flex gap-1.5"><Epi kind="inferred" /><span className="rounded-md bg-gv-card px-2 py-0.5 text-[13px] text-gv-fg2">Source</span></div>
                </motion.div>
              )}
            </div>
          ))}
        </div>
        <form onSubmit={submit} className="mt-3.5 flex gap-2">
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Ask about your contracts…" aria-label="Ask a question" className="h-10 min-w-0 flex-1 rounded-[10px] border-[0.5px] border-gv-line2 bg-gv-card px-3 outline-none focus:border-gv-accent" />
          <button type="submit" aria-label="Ask" className="gv-press grid h-10 w-10 place-items-center rounded-[10px] bg-gv-accent text-gv-accent-ink"><Send className="h-4 w-4" /></button>
        </form>
        <p className="mt-2.5 text-[13px] text-gv-fg3">
          AI proposes, people decide. Nothing is sent to a supplier without your approval.{' '}
          <a href="/ai-use" target="_blank" rel="noopener noreferrer" className="font-medium text-gv-accent hover:underline">How Collabov uses AI</a>
        </p>
      </div>
    </motion.aside>
  );
}

type CommandRow =
  | { kind: 'ask'; label: string; q: string }
  | { kind: 'create'; label: string; hint: string; to: string }
  | { kind: 'go'; label: string; hint: string; to: string };

/** One bar for everything: ask the assistant, start something, or jump to a screen. */
function CommandBar({ screens, actions, onClose, onGo, onAsk }: { screens: typeof SCREENS; actions: CreateAction[]; onClose: () => void; onGo: (path: string) => void; onAsk: (q: string) => void }) {
  const [q, setQ] = useState('');
  const [act, setAct] = useState(0);
  const query = q.trim().toLowerCase();
  const matches = (s: string) => !query || s.toLowerCase().includes(query);

  const rows: CommandRow[] = [
    { kind: 'ask', label: q.trim() ? `Ask Collabov: “${q.trim()}”` : 'Ask Collabov a question', q },
    ...actions.filter(a => matches(`${a.label} ${a.hint}`)).map(a => ({ kind: 'create' as const, label: a.label, hint: a.hint, to: a.to })),
    ...screens.filter(s => matches(`${s.title} ${s.crumb ?? ''} ${s.hint ?? ''}`)).map(s => ({ kind: 'go' as const, label: s.title, hint: s.hint ?? s.crumb ?? '', to: TAB_ROOTS[s.path] ?? s.path })),
  ];
  // When the words look like a screen name, put the screens first and asking last.
  const ordered = query && rows.length > 1 ? [...rows.slice(1), rows[0]] : rows;
  const idx = Math.min(act, ordered.length - 1);
  const run = (r: CommandRow) => (r.kind === 'ask' ? onAsk(r.q) : onGo(r.to));

  const section = (kind: CommandRow['kind']) => ({ ask: 'Ask', create: 'Create', go: 'Go to' })[kind];
  let lastKind: CommandRow['kind'] | null = null;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-40 flex items-start justify-center bg-[rgba(10,15,25,0.3)] px-4 pt-[12vh] backdrop-blur-[3px]"
      onMouseDown={e => e.target === e.currentTarget && onClose()}
    >
      <motion.div
        role="dialog"
        aria-label="Search, ask or do"
        initial={{ opacity: 0, scale: 0.94, y: -6 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97 }}
        transition={spring}
        className="gv-glass-blur w-full max-w-[640px] overflow-hidden rounded-2xl bg-gv-glass-strong shadow-gv"
      >
        <div className="flex items-center gap-3 border-b-[0.5px] border-gv-line px-[18px]">
          <Search className="h-5 w-5 flex-none text-gv-fg3" aria-hidden />
          <input
            autoFocus
            value={q}
            onChange={e => { setQ(e.target.value); setAct(0); }}
            onKeyDown={e => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setAct(Math.min(ordered.length - 1, idx + 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setAct(Math.max(0, idx - 1)); }
              else if (e.key === 'Enter' && ordered[idx]) run(ordered[idx]);
              else if (e.key === 'Escape') onClose();
            }}
            placeholder="Search screens, ask a question or start something…"
            aria-label="Search, ask or do"
            className="h-14 w-full border-0 bg-transparent text-[17px] text-gv-fg outline-none focus-visible:outline-none"
          />
        </div>
        <div className="max-h-[55vh] overflow-y-auto p-1.5" role="listbox">
          {ordered.map((r, i) => {
            const header = r.kind !== lastKind ? section(r.kind) : null;
            lastKind = r.kind;
            const Icon = r.kind === 'ask' ? Sparkles : r.kind === 'create' ? Plus : ArrowRight;
            return (
              <div key={`${r.kind}-${r.label}-${i}`}>
                {header && <div className="px-3 pb-1 pt-2.5 text-[12.5px] font-semibold uppercase tracking-[0.04em] text-gv-fg3">{header}</div>}
                <button
                  type="button"
                  role="option"
                  aria-selected={i === idx}
                  onMouseEnter={() => setAct(i)}
                  onClick={() => run(r)}
                  className={cx('flex w-full items-center gap-3 rounded-[10px] px-3 py-2.5 text-left text-[15px]', i === idx && 'bg-gv-accent text-gv-accent-ink')}
                >
                  <Icon className={cx('h-4 w-4 flex-none', i === idx ? '' : r.kind === 'ask' ? 'text-gv-ai' : 'text-gv-fg3')} aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{r.label}</span>
                  {r.kind !== 'ask' && <small className={cx('ml-auto truncate text-[13px]', i === idx ? 'opacity-80' : 'text-gv-fg3')}>{r.hint}</small>}
                </button>
              </div>
            );
          })}
        </div>
        <div className="flex gap-4 border-t-[0.5px] border-gv-line px-4 py-2 text-[12.5px] text-gv-fg3">
          <span>↑↓ to move</span><span>Enter to open</span><span>Esc to close</span>
        </div>
      </motion.div>
    </motion.div>
  );
}

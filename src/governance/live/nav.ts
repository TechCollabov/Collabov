import {
  Home, FileText, Building2, Briefcase, Search, ShieldCheck, Send, BadgeCheck, CheckSquare, Calendar, AlertTriangle, ShieldAlert, Users, Settings, Upload, UserPlus, Gauge, Lightbulb, Compass, MessageSquareText, Plug, Sparkles, MessagesSquare, FileBarChart, CreditCard, Lock, LifeBuoy, Receipt, GitPullRequestArrow, PiggyBank, Scale, FileSpreadsheet, BadgePercent, Wallet, Siren, ClipboardCheck, KeyRound, RefreshCcw, Gavel, Star, Inbox, HelpCircle, Mail, TrendingUp, BarChart3, Activity, Fingerprint,
} from 'lucide-react';

/* Navigation for a real workspace. It lists only screens backed by the
 * database; the example screens stay in the UI preview. */

export interface LiveLeaf { to: string; label: string; icon: typeof Home; match?: string; phase2?: boolean }
export interface LiveEntry extends LiveLeaf { children?: LiveLeaf[] }

export const NAV_LIVE: LiveEntry[] = [
  { to: '/app', label: 'Home', icon: Home },
  { to: '/app/demands', label: 'Demand', icon: Lightbulb, match: '/app/demands' },
  { to: '/app/suppliers', label: 'Suppliers', icon: Building2, match: '/app/suppliers' },
  { to: '/app/engagements', label: 'Engagements', icon: Briefcase, match: '/app/engagements' },
  { to: '/app/contracts/import', label: 'Contracts', icon: FileText, match: '/app/contracts' },
  { to: '/app/ask', label: 'Ask your contracts', icon: MessageSquareText },
  { to: '/app/approvals', label: 'Approvals', icon: CheckSquare, match: '/app/approvals' },
  { to: '/app/messages', label: 'Messages', icon: MessagesSquare, match: '/app/messages' },
  { to: '/app/changes', label: 'Changes', icon: GitPullRequestArrow, match: '/app/changes' },
  { to: '/app/sourcing', label: 'Sourcing', icon: Gavel, match: '/app/sourcing' },
  { to: '/app/renewals', label: 'Renewals and exits', icon: RefreshCcw, match: '/app/renewals' },
  {
    to: '/app/invoices', label: 'Money', icon: Wallet, children: [
      { to: '/app/invoices', label: 'Invoices', icon: Receipt, match: '/app/invoices' },
      { to: '/app/credits', label: 'Service credits', icon: BadgePercent },
      { to: '/app/finance/exports', label: 'Finance handoff', icon: FileSpreadsheet },
      { to: '/app/spend', label: 'Spend and value', icon: PiggyBank },
      { to: '/app/disputes', label: 'Disputes', icon: Scale, match: '/app/disputes' },
    ],
  },
  {
    to: '/app/exceptions', label: 'Risk', icon: ShieldAlert, children: [
      { to: '/app/exceptions', label: 'Exceptions', icon: AlertTriangle, match: '/app/exceptions' },
      { to: '/app/risks', label: 'Risks', icon: Gauge, match: '/app/risks' },
      { to: '/app/incidents', label: 'Supplier incidents', icon: Siren, match: '/app/incidents' },
      { to: '/app/compliance', label: 'Compliance', icon: ClipboardCheck },
      { to: '/app/licences', label: 'Licences', icon: KeyRound },
      { to: '/app/key-dates', label: 'Key dates', icon: Calendar },
    ],
  },
];

export const MORE_LIVE: LiveLeaf[] = [
  { to: '/app/directory', label: 'Supplier directory', icon: Search },
  { to: '/app/compass', label: 'Decision Compass', icon: Compass },
  { to: '/app/reports', label: 'Reports', icon: FileBarChart },
  { to: '/app/settings/people', label: 'People and roles', icon: Users },
  { to: '/app/settings/organisation', label: 'Organisation and approvals', icon: Settings },
  { to: '/app/settings/connectors', label: 'Connectors', icon: Plug },
  { to: '/app/settings/sign-in', label: 'Single sign-on', icon: Fingerprint },
  { to: '/app/settings/ai', label: 'AI', icon: Sparkles },
  { to: '/app/settings/billing', label: 'Plan and billing', icon: CreditCard },
  { to: '/app/settings/privacy', label: 'Privacy and support access', icon: Lock },
  { to: '/app/settings/emails', label: 'Email settings', icon: Mail },
  { to: '/app/help', label: 'Help and support', icon: HelpCircle },
];

export const CREATE_LIVE: { to: string; label: string; hint: string; icon: typeof Home }[] = [
  { to: '/app/demands/new', label: 'Describe a need', hint: 'Turn it into a brief, then route it', icon: Lightbulb },
  { to: '/app/suppliers/new', label: 'Add a supplier', hint: 'Existing suppliers go straight to active', icon: Building2 },
  { to: '/app/engagements/new', label: 'New engagement', hint: 'Scope, work orders and go-live', icon: Briefcase },
  { to: '/app/contracts/import', label: 'Import a contract', hint: 'Upload what you signed; confirm what Collabov finds', icon: Upload },
  { to: '/app/invoices?new=1', label: 'Add an invoice', hint: 'Checked line by line against the contract', icon: Receipt },
  { to: '/app/exceptions?new=1', label: 'Raise an exception', hint: 'Something slipped; give it an owner', icon: AlertTriangle },
  { to: '/app/settings/people', label: 'Invite a colleague', hint: 'Single-use link, 7 days', icon: UserPlus },
];

/** Titles for the toolbar and the command bar in a real workspace. */
export const LIVE_SCREENS: { path: string; title: string; crumb?: string; hint?: string }[] = [
  { path: '/app', title: 'Home' },
  { path: '/app/suppliers', title: 'Suppliers' },
  { path: '/app/directory', title: 'Supplier directory', crumb: 'Suppliers' },
  { path: '/app/platform/verifications', title: 'Supplier verifications', crumb: 'Collabov staff' },
  { path: '/app/suppliers/new', title: 'Add a supplier', crumb: 'Suppliers' },
  { path: '/app/engagements', title: 'Engagements' },
  { path: '/app/engagements/new', title: 'New engagement', crumb: 'Engagements' },
  { path: '/app/contracts/import', title: 'Import contracts', crumb: 'Contracts' },
  { path: '/app/contracts/review', title: 'Review extracted items', crumb: 'Contracts' },
  { path: '/app/approvals', title: 'Approvals' },
  { path: '/app/exceptions', title: 'Exceptions', crumb: 'Risk' },
  { path: '/app/key-dates', title: 'Key dates and renewals', crumb: 'Risk' },
  { path: '/app/risks', title: 'Risks', crumb: 'Risk' },
  { path: '/app/demands', title: 'Demand' },
  { path: '/app/demands/new', title: 'Describe a need', crumb: 'Demand' },
  { path: '/app/compass', title: 'Decision Compass', crumb: 'Demand' },
  { path: '/app/ask', title: 'Ask your contracts', crumb: 'Contracts' },
  { path: '/app/settings/people', title: 'People and roles', crumb: 'Settings' },
  { path: '/app/settings/organisation', title: 'Organisation and approvals', crumb: 'Settings' },
  { path: '/app/settings/connectors', title: 'Connectors', crumb: 'Settings' },
  { path: '/app/settings/sign-in', title: 'Single sign-on and provisioning', crumb: 'Settings' },
  { path: '/app/settings/ai', title: 'AI', crumb: 'Settings' },
  { path: '/app/messages', title: 'Messages' },
  { path: '/app/messages/new', title: 'New message', crumb: 'Messages' },
  { path: '/app/reports', title: 'Reports' },
  { path: '/app/settings/billing', title: 'Plan and billing', crumb: 'Settings' },
  { path: '/app/settings/privacy', title: 'Privacy and support access', crumb: 'Settings' },
  { path: '/app/platform/support', title: 'Support sessions', crumb: 'Collabov staff' },
  { path: '/app/platform/support-desk', title: 'Support desk and status', crumb: 'Collabov staff' },
  { path: '/app/changes', title: 'Changes' },
  { path: '/app/invoices', title: 'Invoices', crumb: 'Money' },
  { path: '/app/credits', title: 'Service credits', crumb: 'Money' },
  { path: '/app/finance/exports', title: 'Finance handoff', crumb: 'Money' },
  { path: '/app/spend', title: 'Spend and value', crumb: 'Money' },
  { path: '/app/disputes', title: 'Disputes', crumb: 'Money' },
  { path: '/app/incidents', title: 'Supplier incidents', crumb: 'Risk' },
  { path: '/app/compliance', title: 'Compliance', crumb: 'Risk' },
  { path: '/app/licences', title: 'Licences', crumb: 'Risk' },
  { path: '/app/renewals', title: 'Renewals and exits' },
  { path: '/app/sourcing', title: 'Sourcing' },
  { path: '/app/platform/reviews', title: 'Review moderation', crumb: 'Collabov staff' },
  { path: '/app/platform/metrics', title: 'Product metrics', crumb: 'Collabov staff' },
  { path: '/app/platform/health', title: 'Service health', crumb: 'Collabov staff' },
  { path: '/app/platform/sso', title: 'SSO registrations', crumb: 'Collabov staff' },
  { path: '/app/settings/emails', title: 'Email settings', crumb: 'Settings' },
  { path: '/app/help', title: 'Help and support' },
];

/* A supplier organisation's workspace. */
export const NAV_SUPPLIER_LIVE: LiveEntry[] = [
  { to: '/app', label: 'Home', icon: Home },
  { to: '/app/customers', label: 'Customers', icon: Briefcase, match: '/app/customers' },
  { to: '/app/rfx', label: 'Invitations to bid', icon: Inbox, match: '/app/rfx' },
  { to: '/app/messages', label: 'Messages', icon: MessagesSquare, match: '/app/messages' },
  { to: '/app/profile', label: 'Profile and verification', icon: BadgeCheck },
  { to: '/app/reputation', label: 'Reviews and grade', icon: Star },
  { to: '/app/improve', label: 'Improve', icon: TrendingUp },
];
export const MORE_SUPPLIER_LIVE: LiveLeaf[] = [
  { to: '/app/settings/people', label: 'People and roles', icon: Users },
  { to: '/app/settings/billing', label: 'Plan and billing', icon: CreditCard },
  { to: '/app/settings/emails', label: 'Email settings', icon: Mail },
  { to: '/app/help', label: 'Help and support', icon: HelpCircle },
];
export const CREATE_SUPPLIER_LIVE: { to: string; label: string; hint: string; icon: typeof Home }[] = [
  { to: '/app/customers/byoc/new', label: 'Bring a customer', hint: 'Prepare the engagement; they accept section by section', icon: Send },
  { to: '/app/settings/people', label: 'Invite a colleague', hint: 'Single-use link, 7 days', icon: UserPlus },
];
export const SUPPLIER_SCREENS: { path: string; title: string; crumb?: string; hint?: string }[] = [
  { path: '/app', title: 'Home' },
  { path: '/app/customers', title: 'Customers' },
  { path: '/app/customers/byoc/new', title: 'Bring a customer', crumb: 'Customers' },
  { path: '/app/profile', title: 'Profile and verification' },
  { path: '/app/rfx', title: 'Invitations to bid' },
  { path: '/app/reputation', title: 'Reviews and grade' },
  { path: '/app/settings/people', title: 'People and roles', crumb: 'Settings' },
  { path: '/app/messages', title: 'Messages' },
  { path: '/app/messages/new', title: 'New message', crumb: 'Messages' },
  { path: '/app/settings/billing', title: 'Plan and billing', crumb: 'Settings' },
  { path: '/app/improve', title: 'Improve' },
  { path: '/app/settings/emails', title: 'Email settings', crumb: 'Settings' },
  { path: '/app/help', title: 'Help and support' },
];

/** Collabov staff only. */
export const PLATFORM_LEAF: LiveLeaf = { to: '/app/platform/verifications', label: 'Verifications (Collabov staff)', icon: ShieldCheck };

export const REVIEWS_LEAF: LiveLeaf = { to: '/app/platform/reviews', label: 'Review moderation (Collabov staff)', icon: Star };

export const SUPPORT_LEAF: LiveLeaf = { to: '/app/platform/support', label: 'Support sessions (Collabov staff)', icon: LifeBuoy };
export const DESK_LEAF: LiveLeaf = { to: '/app/platform/support-desk', label: 'Support desk and status (Collabov staff)', icon: Inbox };

export const METRICS_LEAF: LiveLeaf = { to: '/app/platform/metrics', label: 'Product metrics (Collabov staff)', icon: BarChart3 };
export const HEALTH_LEAF: LiveLeaf = { to: '/app/platform/health', label: 'Service health (Collabov staff)', icon: Activity };
export const SSO_LEAF: LiveLeaf = { to: '/app/platform/sso', label: 'SSO registrations (Collabov staff)', icon: Fingerprint };

import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Mail } from 'lucide-react';
import { gov, useWorkspace } from '../workspace';
import { Chip, Note, PageHeader, Panel } from '../ui';
import { cx, inputClass } from '../lib';
import { fail, fmtDate, useLoad } from './api';
import { Loaded } from './parts';
import { cohortBenchmark, mySnapshots } from './moneyApi';
import { track } from '../../lib/analytics';

/* In-app help and support, the supplier Improve area (M16-R07) and the
 * launch-metric dashboard for Collabov staff. */

/* ---------------------------------- Help ---------------------------------- */

type Side = 'customer' | 'supplier' | 'both';
interface Article { slug: string; title: string; side: Side; group: string; body: string[] }

export const HELP_ARTICLES: Article[] = [
  { slug: 'start-customer', group: 'Getting started', side: 'customer', title: 'Getting started as a customer', body: [
    'Three steps get you to value: invite a colleague, add your first supplier and import a signed contract.',
    'Collabov reads the contract and suggests key dates, obligations and rates. Nothing counts until a person confirms it.'] },
  { slug: 'start-supplier', group: 'Getting started', side: 'supplier', title: 'Getting started as a supplier', body: [
    'Complete your profile, answer the due diligence questions and upload what your customer asks for.',
    'Your customer sees your profile, the evidence you submit and the work items you report. They never see other customers’ data, and you never see theirs.'] },
  { slug: 'add-supplier', group: 'Suppliers', side: 'customer', title: 'Adding a supplier you already use', body: [
    'Choose Add a supplier and tick that you already work with them. Existing suppliers go straight to active, with the relationship start date you give.',
    'You can invite them to Collabov later. Until they join, you record evidence and reports on their behalf.'] },
  { slug: 'invite-supplier', group: 'Suppliers', side: 'customer', title: 'Inviting a supplier to Collabov', body: [
    'From the supplier page, choose Invite. The link works once and expires after 14 days.',
    'When they accept, they see only the engagements you share with them.'] },
  { slug: 'bring-customer', group: 'Customers', side: 'supplier', title: 'Bringing a customer (BYOC)', body: [
    'Prepare the engagement, scope and service levels, then send it to your customer contact. They accept or change it section by section.',
    'Nothing is binding until they accept. Their organisation keeps control of approvals.'] },
  { slug: 'import-contracts', group: 'Contracts', side: 'customer', title: 'Importing contracts', body: [
    'Upload PDF or Word files up to 20 MB. Collabov extracts parties, dates, notice periods, obligations and rate cards.',
    'Scanned files work, with lower confidence. Each suggestion shows the clause it came from.'] },
  { slug: 'review-extracted', group: 'Contracts', side: 'customer', title: 'Reviewing extracted items', body: [
    'Every suggestion starts as under review. Confirm it, edit it or reject it; only confirmed items create key dates, obligations and checks.',
    'Give each confirmed key date an owner so reminders reach a person.'] },
  { slug: 'sow-lines', group: 'Delivery', side: 'both', title: 'Building statement of work lines', body: [
    'Each line is a deliverable, milestone, service or time-and-materials item with acceptance criteria and, where agreed, an amount.',
    'Approved lines are versioned. Changing a baselined line goes through change control.'] },
  { slug: 'service-levels', group: 'Delivery', side: 'both', title: 'Setting up service levels', body: [
    'Define the measure, target, measurement period and any service credit. Collabov works out met or breached from the reports you upload.',
    'A breach can raise an exception and, where the contract allows, a service credit claim.'] },
  { slug: 'service-reports', group: 'Delivery', side: 'both', title: 'Uploading service reports', body: [
    'Suppliers upload the period report; the customer reviews it. Figures you enter are checked against each service level.'] },
  { slug: 'evidence', group: 'Delivery', side: 'both', title: 'Evidence and acceptance', body: [
    'Customers request evidence with a due date. Suppliers upload files and a note; the customer accepts or asks for more.',
    'Deliverables are accepted against their criteria. Accepted work can be receipted for invoicing.'] },
  { slug: 'timesheets', group: 'Delivery', side: 'both', title: 'Timesheets', body: [
    'Suppliers submit hours per person per week against time-and-materials lines. The customer approves or returns them with a reason.'] },
  { slug: 'exceptions', group: 'Governance', side: 'customer', title: 'Exceptions and escalation', body: [
    'Raise an exception when something slips. It needs an owner, a severity and a due date, and escalates when it goes overdue.'] },
  { slug: 'governance-meetings', group: 'Governance', side: 'both', title: 'Governance meetings', body: [
    'Schedule reviews per engagement. Collabov drafts a pack from the period’s data; you record decisions and actions.'] },
  { slug: 'approvals', group: 'Governance', side: 'customer', title: 'Approvals and delegation of authority', body: [
    'Set approval thresholds per organisation. Whoever raises a request cannot approve it, and one person cannot approve two levels of the same request.'] },
  { slug: 'roles', group: 'Settings', side: 'both', title: 'Roles and permissions', body: [
    'Each person can hold several roles. Org admins manage people; finance sees money; viewers can read but not change anything.'] },
  { slug: 'sso', group: 'Settings', side: 'customer', title: 'Single sign-on with Entra ID or Okta', body: [
    'Org admins can connect Microsoft Entra ID or Okta under Settings, Connectors. Once active, people from your domain sign in through your identity provider.'] },
  { slug: 'jira-docusign', group: 'Settings', side: 'customer', title: 'Connecting Jira and DocuSign', body: [
    'Connect Jira to link work items to issues, and DocuSign to send change notes and contracts for signature. Both are under Settings, Connectors.'] },
  { slug: 'screening', group: 'Suppliers', side: 'customer', title: 'Screening results', body: [
    'Collabov checks company registration and sanctions lists when a supplier is added and every month after. Possible matches need a person to clear or confirm them.'] },
  { slug: 'reports', group: 'Reports', side: 'both', title: 'Reports and exports', body: [
    'Export registers and reports as CSV or PDF. Every export is logged with who made it and when.'] },
  { slug: 'notifications', group: 'Settings', side: 'both', title: 'Notification settings', body: [
    'Choose which alerts reach you by email and which stay in the app. Approvals and overdue items always notify.'] },
  { slug: 'billing', group: 'Settings', side: 'both', title: 'Billing and plans', body: [
    'Plans are per organisation. Org admins change the plan and see invoices under Settings, Plan and billing.'] },
  { slug: 'data-export-deletion', group: 'Settings', side: 'both', title: 'Data export and deletion', body: [
    'Org admins can request a full export or deletion of the organisation’s data under Settings, Privacy. Requests are completed within 30 days.'] },
  { slug: 'security', group: 'Trust', side: 'both', title: 'Security overview', body: [
    'Data is encrypted in transit and at rest and isolated per organisation at the database. Collabov staff see your records only through a time-limited support session your org admin grants.'] },
  { slug: 'ai', group: 'Trust', side: 'both', title: 'AI and how its suggestions work', body: [
    'AI suggests; people decide. Every suggestion cites its source and stays a draft until someone accepts it.',
    'Your data is not used to train models.'] },
  { slug: 'invoices', group: 'Money', side: 'both', title: 'Invoices and invoice checks', body: [
    'Each invoice line is checked against the rate card, accepted work, approved changes and earlier invoices. Mismatches become exceptions for a person to resolve.',
    'Collabov checks and exports; it never pays or moves money.'] },
  { slug: 'credits', group: 'Money', side: 'both', title: 'Service credits', body: [
    'A breached service level with a credit in the contract creates a draft claim. The supplier can accept or dispute it.'] },
  { slug: 'change-requests', group: 'Money', side: 'both', title: 'Change requests', body: [
    'Either side can raise a change. It is assessed for cost, schedule and risk, approved, then signed before it takes effect.'] },
  { slug: 'disputes', group: 'Money', side: 'both', title: 'Disputes', body: [
    'Disputes follow the contract’s steps and deadlines. Collabov tracks each stage and the evidence; it does not give legal advice.'] },
  { slug: 'renewals', group: 'Lifecycle', side: 'customer', title: 'Renewals and exits', body: [
    'Renewals open before the notice deadline with the supplier’s record attached. Decide to renew, renegotiate or exit; an exit creates an exit plan.'] },
  { slug: 'sourcing', group: 'Lifecycle', side: 'both', title: 'Sourcing and invitations to bid', body: [
    'Customers run requests for proposals with scored criteria. Invited suppliers respond in their workspace and see only their own response.'] },
  { slug: 'reviews', group: 'Lifecycle', side: 'both', title: 'Reviews and grades', body: [
    'Customers can review suppliers they have worked with. Reviews are moderated before publishing, and suppliers can respond or challenge a grade.'] },
  { slug: 'improve', group: 'Lifecycle', side: 'supplier', title: 'The Improve area', body: [
    'See your own delivery measures month by month and how they compare with similar suppliers. Comparisons appear only when enough suppliers and customers take part, and never name anyone.'] },
];

export function HelpPage() {
  const ws = useWorkspace();
  const tenant = ws?.workspace.id;
  const side: Side = ws?.workspace.kind === 'supplier' ? 'supplier' : 'customer';
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return HELP_ARTICLES.filter(a => (a.side === 'both' || a.side === side)
      && (!needle || a.title.toLowerCase().includes(needle) || a.body.some(b => b.toLowerCase().includes(needle))));
  }, [q, side]);
  const groups = useMemo(() => {
    const m = new Map<string, Article[]>();
    for (const a of list) m.set(a.group, [...(m.get(a.group) ?? []), a]);
    return [...m.entries()];
  }, [list]);

  const toggle = (slug: string) => {
    const next = open === slug ? null : slug;
    setOpen(next);
    if (next) track('help_article_opened', tenant, { article: next });
  };

  return (
    <>
      <PageHeader title="Help and support" sub="Short guides to each part of Collabov, and how to reach us." />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex flex-col gap-3">
          <label className="sr-only" htmlFor="help-q">Search help</label>
          <input id="help-q" type="search" className={inputClass} placeholder="Search help" value={q} onChange={e => setQ(e.target.value)} />
          {groups.length === 0 && <Note>No guides match that search. Try fewer words, or contact us.</Note>}
          {groups.map(([group, items]) => (
            <section key={group}>
              <h2 className="mx-1 mb-1.5 text-[13px] font-semibold uppercase tracking-wide text-gv-fg3">{group}</h2>
              <Panel pad={false}>
                {items.map(a => (
                  <div key={a.slug} className="border-b-[0.5px] border-gv-line last:border-b-0">
                    <button type="button" aria-expanded={open === a.slug} aria-controls={`help-${a.slug}`}
                      className="flex w-full items-center gap-2 px-3.5 py-3 text-left text-[15px] font-medium hover:bg-gv-sunk"
                      onClick={() => toggle(a.slug)}>
                      <span className="flex-1">{a.title}</span>
                      <ChevronDown aria-hidden className={cx('h-4 w-4 text-gv-fg3 transition-transform', open === a.slug && 'rotate-180')} />
                    </button>
                    {open === a.slug && (
                      <div id={`help-${a.slug}`} className="flex flex-col gap-2 px-3.5 pb-3 text-[14px] text-gv-fg2">
                        {a.body.map((p, i) => <p key={i}>{p}</p>)}
                      </div>
                    )}
                  </div>
                ))}
              </Panel>
            </section>
          ))}
        </div>
        <aside>
          <Panel>
            <h2 className="text-[16px] font-semibold">Contact support</h2>
            <p className="mt-1 text-[14px] text-gv-fg2">Write any time. We answer 09:00 to 17:30 UK time, Monday to Friday, excluding bank holidays.</p>
            <a href="mailto:support@collabov.com" onClick={() => track('support_contact_opened', tenant)}
              className="mt-3 inline-flex items-center gap-2 rounded-[10px] bg-gv-accent px-3 py-2 text-[14px] font-medium text-white">
              <Mail aria-hidden className="h-4 w-4" /> Email support@collabov.com
            </a>
            <dl className="mt-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[13px]">
              <dt className="font-semibold">Critical</dt><dd className="text-gv-fg2">Service down, data exposed or approvals not working: first reply within 1 business hour.</dd>
              <dt className="font-semibold">High</dt><dd className="text-gv-fg2">A core feature broken with no workaround: within 4 business hours.</dd>
              <dt className="font-semibold">Normal</dt><dd className="text-gv-fg2">A problem with a workaround: within 1 business day.</dd>
              <dt className="font-semibold">Question</dt><dd className="text-gv-fg2">How-to or feedback: within 3 business days.</dd>
            </dl>
            <p className="mt-3 text-[13px] text-gv-fg3">Support staff can see your records only if your org admin grants a support session under Settings, Privacy.</p>
          </Panel>
        </aside>
      </div>
    </>
  );
}

/* -------------------------------- Improve --------------------------------- */

const MEASURES: { key: string; label: string; better: 'higher' | 'lower'; unit?: string }[] = [
  { key: 'evidence_on_time_pct', label: 'Evidence on time', better: 'higher', unit: '%' },
  { key: 'sla_met', label: 'Service levels met', better: 'higher' },
  { key: 'sla_breached', label: 'Service levels breached', better: 'lower' },
  { key: 'acceptances', label: 'Deliverables accepted', better: 'higher' },
  { key: 'first_time_acceptances', label: 'Accepted first time', better: 'higher' },
  { key: 'exceptions_opened', label: 'Exceptions raised', better: 'lower' },
];

const fmtNum = (v: number | null | undefined, unit?: string) => (v === null || v === undefined || Number.isNaN(v) ? '—' : `${Math.round(v * 10) / 10}${unit ?? ''}`);
const monthLabel = (m: string) => new Date(`${m.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

/** Rule-based guidance from the supplier's own figures. It never names a customer or another supplier. */
export function improveTips(own: Record<string, number | null | undefined>, cohort?: Record<string, number>): string[] {
  const tips: string[] = [];
  const n = (k: string) => (typeof own[k] === 'number' ? (own[k] as number) : null);
  const ev = n('evidence_on_time_pct');
  if (ev !== null && ev < 90) tips.push('Evidence arrives late. Set a reminder a few days before each due date and upload a draft early; you can add to it later.');
  if ((n('sla_breached') ?? 0) > 0) tips.push('A service level was breached. Agree a short recovery plan with the customer and record it on the engagement before the next report.');
  const acc = n('acceptances'); const first = n('first_time_acceptances');
  if (acc && first !== null && first / acc < 0.8) tips.push('Several deliverables needed more than one try. Check the acceptance criteria with the customer before you submit.');
  if ((n('exceptions_opened') ?? 0) > 1) tips.push('Several exceptions were raised. Ask for each one in the governance review, and close the cause rather than the symptom.');
  if (cohort) {
    for (const m of MEASURES) {
      const o = n(m.key); const c = cohort[m.key];
      if (o === null || typeof c !== 'number') continue;
      const worse = m.better === 'higher' ? o < c : o > c;
      if (worse && tips.length < 5) tips.push(`${m.label} is behind similar suppliers this month (${fmtNum(o, m.unit)} against ${fmtNum(c, m.unit)}).`);
    }
  }
  if (tips.length === 0) tips.push('Nothing stands out this month. Keep submitting evidence early and reporting against every service level.');
  return tips;
}

export function ImprovePage() {
  const ws = useWorkspace();
  const tenant = ws?.workspace.id ?? '';
  useEffect(() => { if (tenant) track('improve_area_opened', tenant); }, [tenant]);
  const snaps = useLoad(() => (tenant ? mySnapshots(tenant) : Promise.resolve([])), [tenant]);
  const months = useMemo(() => [...new Set((snaps.data ?? []).map(s => s.month))].sort().reverse(), [snaps.data]);
  const [month, setMonth] = useState('');
  const current = month || months[0] || '';
  const bench = useLoad(() => (tenant && current ? cohortBenchmark(tenant, current) : Promise.resolve(null)), [tenant, current]);

  // Totals across customers for each month: own figures only.
  const byMonth = useMemo(() => {
    const out = new Map<string, Record<string, number>>();
    for (const s of snaps.data ?? []) {
      const acc = out.get(s.month) ?? {};
      for (const [k, v] of Object.entries(s.metrics)) {
        if (typeof v !== 'number') continue;
        acc[k] = k.endsWith('_pct') ? (acc[k] === undefined ? v : (acc[k] + v) / 2) : (acc[k] ?? 0) + v;
      }
      out.set(s.month, acc);
    }
    return out;
  }, [snaps.data]);

  return (
    <>
      <PageHeader title="Improve" sub="Your delivery measures month by month, how they compare with similar suppliers, and where to focus. Comparisons never name a customer or another supplier." />
      <Loaded {...snaps} empty={d => d.length === 0 && 'No monthly measures yet. They appear after your first full month of delivery on Collabov.'}>
        {() => (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="improve-month" className="text-[14px] text-gv-fg2">Month</label>
              <select id="improve-month" className={cx(inputClass, 'w-auto')} value={current} onChange={e => setMonth(e.target.value)}>
                {months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
              </select>
            </div>
            <Loaded {...bench}>
              {b => {
                const own = b?.own ?? byMonth.get(current) ?? {};
                const cohort = b?.published ? b.cohort : undefined;
                return (
                  <>
                    {b && !b.published && <Note>{b.message ?? 'Not enough comparable suppliers yet'}. Your own figures are below.</Note>}
                    {b?.published && <p className="mx-1 text-[13px] text-gv-fg3">Compared with {b.suppliers} similar suppliers across {b.customers} customers.</p>}
                    <Panel pad={false}>
                      <table className="w-full text-[14px]">
                        <thead><tr className="text-left text-[13px] text-gv-fg3"><th className="px-3.5 py-2 font-medium">Measure</th><th className="px-3.5 py-2 font-medium">You</th><th className="px-3.5 py-2 font-medium">Similar suppliers</th></tr></thead>
                        <tbody>
                          {MEASURES.map(m => {
                            const o = own[m.key] as number | undefined; const c = cohort?.[m.key];
                            const worse = typeof o === 'number' && typeof c === 'number' && (m.better === 'higher' ? o < c : o > c);
                            return (
                              <tr key={m.key} className="border-t-[0.5px] border-gv-line">
                                <td className="px-3.5 py-2">{m.label}</td>
                                <td className="px-3.5 py-2 font-medium">{fmtNum(o, m.unit)} {worse && <Chip tone="warn">Behind</Chip>}</td>
                                <td className="px-3.5 py-2 text-gv-fg2">{cohort ? fmtNum(c, m.unit) : '—'}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </Panel>
                    <Panel>
                      <h2 className="text-[16px] font-semibold">Where to focus</h2>
                      <ul className="mt-2 list-disc pl-5 text-[14px] text-gv-fg2">
                        {improveTips(own, cohort).map((t, i) => <li key={i} className="mb-1">{t}</li>)}
                      </ul>
                    </Panel>
                  </>
                );
              }}
            </Loaded>
            <Panel pad={false}>
              <h2 className="px-3.5 pt-3 text-[16px] font-semibold">Month by month</h2>
              <div className="overflow-x-auto">
                <table className="mt-2 w-full min-w-[520px] text-[14px]">
                  <thead><tr className="text-left text-[13px] text-gv-fg3"><th className="px-3.5 py-2 font-medium">Month</th>{MEASURES.map(m => <th key={m.key} className="px-3.5 py-2 font-medium">{m.label}</th>)}</tr></thead>
                  <tbody>
                    {months.map(mo => (
                      <tr key={mo} className="border-t-[0.5px] border-gv-line">
                        <td className="px-3.5 py-2">{monthLabel(mo)}</td>
                        {MEASURES.map(m => <td key={m.key} className="px-3.5 py-2">{fmtNum(byMonth.get(mo)?.[m.key], m.unit)}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          </div>
        )}
      </Loaded>
    </>
  );
}

/* ------------------------------ Staff metrics ----------------------------- */

interface Metrics {
  since: string;
  weekly: { week: string; event: string; n: number; tenants: number }[];
  totals: Record<string, number>;
  funnel: { step: string; tenants: number }[];
  active_tenants: number;
  visitors: number;
}

async function productMetrics(weeks: number): Promise<Metrics> {
  const { data, error } = await gov.rpc('product_metrics', { p_weeks: weeks });
  if (error) fail(error);
  return data as Metrics;
}

const KEY_EVENTS = ['tenant_created', 'contract_uploaded', 'obligation_confirmed', 'invitation_sent', 'evidence_accepted', 'invoice_received', 'approval_decided', 'ai_draft_accepted'];

export function PlatformMetricsPage() {
  const [weeks, setWeeks] = useState(12);
  const data = useLoad(() => productMetrics(weeks), [weeks]);
  return (
    <>
      <PageHeader title="Product metrics" sub="Pseudonymous product events for launch metrics. No names, emails or contract content are recorded." />
      <div className="mb-3 flex items-center gap-2">
        <label htmlFor="pm-weeks" className="text-[14px] text-gv-fg2">Period</label>
        <select id="pm-weeks" className={cx(inputClass, 'w-auto')} value={weeks} onChange={e => setWeeks(Number(e.target.value))}>
          {[4, 12, 26, 52].map(w => <option key={w} value={w}>Last {w} weeks</option>)}
        </select>
      </div>
      <Loaded {...data}>
        {m => {
          const top = m.funnel[0]?.tenants || 0;
          const weeksList = [...new Set(m.weekly.map(w => w.week))].sort();
          const cell = (week: string, ev: string) => m.weekly.find(w => w.week === week && w.event === ev)?.n ?? 0;
          return (
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[['Active workspaces (28 days)', m.active_tenants], ['Visitors (consented)', m.visitors],
                  ['Workspaces created', m.totals.tenant_created ?? 0], ['Contracts uploaded', m.totals.contract_uploaded ?? 0]].map(([k, v]) => (
                  <Panel key={k as string}><p className="text-[13px] text-gv-fg3">{k}</p><p className="text-[24px] font-semibold tabular-nums">{v as number}</p></Panel>
                ))}
              </div>
              <Panel>
                <h2 className="text-[16px] font-semibold">Activation funnel</h2>
                <p className="text-[13px] text-gv-fg3">Customer workspaces created since {fmtDate(m.since)}.</p>
                <ol className="mt-3 flex flex-col gap-2">
                  {m.funnel.map(f => {
                    const pct = top ? Math.round((100 * f.tenants) / top) : 0;
                    return (
                      <li key={f.step} className="grid grid-cols-[minmax(0,180px)_minmax(0,1fr)_64px] items-center gap-3 text-[14px]">
                        <span>{f.step}</span>
                        <span className="h-2.5 rounded-full bg-gv-sunk"><span className="block h-2.5 rounded-full bg-gv-accent" style={{ width: `${pct}%` }} /></span>
                        <span className="text-right tabular-nums">{f.tenants} <span className="text-gv-fg3">({pct}%)</span></span>
                      </li>
                    );
                  })}
                </ol>
              </Panel>
              <Panel pad={false}>
                <h2 className="px-3.5 pt-3 text-[16px] font-semibold">Weekly events</h2>
                {weeksList.length === 0 ? <p className="px-3.5 py-3 text-[14px] text-gv-fg3">No events in this period.</p> : (
                  <div className="overflow-x-auto">
                    <table className="mt-2 w-full min-w-[640px] text-[13px]">
                      <thead><tr className="text-left text-gv-fg3"><th className="px-3.5 py-2 font-medium">Week of</th>{KEY_EVENTS.map(e => <th key={e} className="px-2 py-2 font-medium">{e.replace(/_/g, ' ')}</th>)}</tr></thead>
                      <tbody>
                        {weeksList.map(w => (
                          <tr key={w} className="border-t-[0.5px] border-gv-line tabular-nums">
                            <td className="px-3.5 py-1.5">{fmtDate(w)}</td>
                            {KEY_EVENTS.map(e => <td key={e} className="px-2 py-1.5">{cell(w, e)}</td>)}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Panel>
              <Panel>
                <h2 className="text-[16px] font-semibold">All events in the period</h2>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {Object.entries(m.totals).sort((a, b) => b[1] - a[1]).map(([k, v]) => <Chip key={k} dot={false}>{k.replace(/_/g, ' ')} · {v}</Chip>)}
                </div>
              </Panel>
            </div>
          );
        }}
      </Loaded>
    </>
  );
}

/* ------------------------------ Service health ----------------------------- */

interface ServiceHealth {
  since: string;
  health: { status: 'ok' | 'degraded'; email_queue_oldest_minutes: number; extraction_stuck: number };
  timings: { kind: string; samples: number; p50: number; p95: number; within_target_pct: number; error_pct: number }[];
  slowest: { kind: string; name: string; samples: number; p95: number }[];
  errors: { fingerprint: string; message: string; source: string | null; count: number; last_seen: string; screens: number }[];
  notifications: { sent: number; within_2_minutes_pct: number | null; failed: number };
  extraction: { finished: number; failed: number; waiting: number };
}

const TIMING_LABEL: Record<string, { label: string; target: string; limit: number }> = {
  page_load: { label: 'Page loads', target: '95% under 2 s', limit: 2000 },
  route_change: { label: 'Screen changes', target: '95% under 2 s', limit: 2000 },
  api_read: { label: 'API reads', target: '95% under 500 ms', limit: 500 },
  api_write: { label: 'API writes', target: '95% under 500 ms', limit: 500 },
};

async function serviceHealth(hours: number): Promise<ServiceHealth> {
  const { data, error } = await gov.rpc('service_health', { p_hours: hours });
  if (error) fail(error);
  return data as ServiceHealth;
}

export function PlatformHealthPage() {
  const [hours, setHours] = useState(24);
  const data = useLoad(() => serviceHealth(hours), [hours]);
  return (
    <>
      <PageHeader title="Service health" sub="Real-user timings and errors against the service targets, and whether the background queues are flowing. Nothing here identifies a person." />
      <div className="mb-3 flex items-center gap-2">
        <label htmlFor="sh-hours" className="text-[14px] text-gv-fg2">Period</label>
        <select id="sh-hours" className={cx(inputClass, 'w-auto')} value={hours} onChange={e => setHours(Number(e.target.value))}>
          {[[1, 'Last hour'], [24, 'Last 24 hours'], [168, 'Last 7 days'], [720, 'Last 30 days']].map(([h, l]) => <option key={h} value={h}>{l}</option>)}
        </select>
        <button type="button" className="text-[14px] text-gv-accent underline" onClick={() => void data.reload()}>Refresh</button>
      </div>
      <Loaded {...data}>
        {h => (
          <div className="flex flex-col gap-4">
            <Note tone={h.health.status === 'ok' ? 'good' : 'warn'} icon={h.health.status === 'ok' ? 'info' : 'warn'}>
              {h.health.status === 'ok' ? 'All systems normal.' : 'Degraded: a background queue is behind.'}
              {' '}Oldest unsent email {h.health.email_queue_oldest_minutes} min · {h.health.extraction_stuck} extraction{h.health.extraction_stuck === 1 ? '' : 's'} stuck over 30 min.
            </Note>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {h.timings.length === 0 && <Panel><p className="text-[14px] text-gv-fg3">No timings recorded in this period.</p></Panel>}
              {h.timings.map(t => {
                const meta = TIMING_LABEL[t.kind] ?? { label: t.kind, target: '', limit: Infinity };
                const ok = t.within_target_pct >= 95;
                return (
                  <Panel key={t.kind}>
                    <p className="text-[13px] text-gv-fg3">{meta.label} · {t.samples} samples</p>
                    <p className="text-[24px] font-semibold tabular-nums">p95 {t.p95} ms</p>
                    <p className="text-[13px]"><Chip tone={ok ? 'good' : 'bad'}>{t.within_target_pct}% within target</Chip></p>
                    <p className="mt-1 text-[12.5px] text-gv-fg3">Target {meta.target} · p50 {t.p50} ms · errors {t.error_pct}%</p>
                  </Panel>
                );
              })}
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <Panel>
                <h2 className="text-[16px] font-semibold">Notifications</h2>
                <p className="mt-1 text-[14px] text-gv-fg2">{h.notifications.sent} emails sent; {h.notifications.within_2_minutes_pct ?? '—'}% within 2 minutes (target: all). {h.notifications.failed} failed after 5 attempts.</p>
              </Panel>
              <Panel>
                <h2 className="text-[16px] font-semibold">Contract extraction</h2>
                <p className="mt-1 text-[14px] text-gv-fg2">{h.extraction.finished} finished, {h.extraction.failed} failed, {h.extraction.waiting} waiting.</p>
              </Panel>
            </div>
            <Panel pad={false}>
              <h2 className="px-3.5 pt-3 text-[16px] font-semibold">Slowest (p95)</h2>
              {h.slowest.length === 0 ? <p className="px-3.5 py-3 text-[14px] text-gv-fg3">Not enough samples yet.</p> : (
                <table className="mt-2 w-full text-[13.5px]">
                  <tbody>
                    {h.slowest.map(s => (
                      <tr key={s.kind + s.name} className="border-t-[0.5px] border-gv-line">
                        <td className="px-3.5 py-1.5 text-gv-fg3">{TIMING_LABEL[s.kind]?.label ?? s.kind}</td>
                        <td className="px-2 py-1.5 font-mono text-[12.5px]">{s.name}</td>
                        <td className={cx('px-3.5 py-1.5 text-right tabular-nums', s.p95 > (TIMING_LABEL[s.kind]?.limit ?? Infinity) && 'text-gv-bad')}>{s.p95} ms</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Panel>
            <Panel pad={false}>
              <h2 className="px-3.5 pt-3 text-[16px] font-semibold">Errors in the app</h2>
              {h.errors.length === 0 ? <p className="px-3.5 py-3 text-[14px] text-gv-fg3">No errors reported.</p> : h.errors.map(e => (
                <div key={e.fingerprint} className="border-t-[0.5px] border-gv-line px-3.5 py-2 text-[13.5px]">
                  <span className="flex items-center gap-2"><Chip tone="bad" dot={false}>{e.count}×</Chip><span className="min-w-0 flex-1 break-words font-mono text-[12.5px]">{e.message}</span></span>
                  <span className="block text-[12.5px] text-gv-fg3">{e.source ?? 'unknown source'} · {e.screens} screen{e.screens === 1 ? '' : 's'} · last {fmtDate(e.last_seen)}</span>
                </div>
              ))}
            </Panel>
          </div>
        )}
      </Loaded>
    </>
  );
}

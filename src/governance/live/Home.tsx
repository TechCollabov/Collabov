import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Briefcase, Building2, Check, FileText, Sparkles } from 'lucide-react';
import { useWorkspace, type MemberRole } from '../workspace';
import { Chip, Note, PageHeader, Panel, Tabs } from '../ui';
import { cx } from '../lib';
import { fmtDate, money, useLoad } from './api';
import { aiSummary, commandCentre, touchVisit, type CommandCentre } from './intakeApi';
import { moneyAtRisk } from './moneyApi';
import { SetupChecklist } from './Onboarding';
import { Loaded } from './parts';

/* P1.18 command centre: a fixed dashboard per role group, the attention
 * queue sorted by due date then money, exceptions by severity and age, key
 * dates within 90 days, engagement health and the DoA matrix. */

export type Group = 'vmo' | 'finance' | 'engagement' | 'risk' | 'executive';
export const GROUP_LABEL: Record<Group, string> = { vmo: 'Vendor management', finance: 'Finance', engagement: 'Engagement', risk: 'Risk', executive: 'Executive' };
type Widget = 'attention' | 'exceptions' | 'key_dates' | 'health' | 'doa';
const LAYOUT: Record<Group, Widget[]> = {
  vmo: ['attention', 'exceptions', 'key_dates', 'health', 'doa'],
  finance: ['attention', 'doa', 'key_dates', 'exceptions'],
  engagement: ['attention', 'health', 'exceptions', 'key_dates'],
  risk: ['exceptions', 'attention', 'health', 'key_dates'],
  executive: ['health', 'exceptions', 'key_dates', 'attention', 'doa'],
};
export function groupFor(roles: MemberRole[]): Group {
  if (roles.some(r => ['vendor_lead', 'contract_manager', 'procurement', 'legal'].includes(r))) return 'vmo';
  if (roles.includes('finance')) return 'finance';
  if (roles.includes('risk_compliance')) return 'risk';
  if (roles.includes('engagement_owner')) return 'engagement';
  return 'executive';
}
const KIND_LABEL: Record<string, string> = {
  exception: 'Exception', approval: 'Approval', key_date: 'Key date', work_item: 'Work item', evidence_review: 'Evidence to review',
  acceptance: 'Acceptance', timesheet: 'Timesheet', governance_action: 'Action', risk_review: 'Risk review', demand: 'Draft demand', task: 'Task',
};
const SEV: [string, string][] = [['critical', 'Critical'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Low']];
const BANDS = ['0-5', '6-15', '16+'] as const;

function dueTone(due: string | null) {
  if (!due) return 'neutral' as const;
  const d = Math.round((new Date(due).getTime() - Date.now()) / 86400000);
  return d < 0 ? 'bad' as const : d <= 2 ? 'warn' as const : 'neutral' as const;
}

function Attention({ c }: { c: CommandCentre }) {
  return (
    <Panel pad={false}>
      <h2 className="px-3.5 pt-3 text-[15.5px] font-semibold">Needs your attention</h2>
      {c.attention.length === 0 && <p className="px-3.5 pb-3.5 pt-1 text-gv-fg3">Nothing waiting on you in the next 30 days.</p>}
      {c.attention.slice(0, 12).map((a, i) => (
        <Link key={i} to={a.link} className="flex items-center gap-2 border-b-[0.5px] border-gv-line px-3.5 py-2.5 last:border-b-0 hover:bg-gv-sunk">
          <Chip dot={false}>{KIND_LABEL[a.kind] ?? a.kind}</Chip>
          <span className="min-w-0 flex-1 truncate">{a.ref ? `${a.ref} · ` : ''}{a.title}</span>
          {a.amount != null && <span className="text-[13px] tabular-nums text-gv-fg3">{money(a.amount)}</span>}
          <Chip tone={dueTone(a.due)}>{a.due ? fmtDate(a.due) : 'No date'}</Chip>
        </Link>
      ))}
    </Panel>
  );
}

function Exceptions({ c }: { c: CommandCentre }) {
  const n = (s: string, b: string) => c.exceptions.find(x => x.severity === s && x.band === b)?.n ?? 0;
  return (
    <Panel>
      <h2 className="mb-2 flex items-center justify-between text-[15.5px] font-semibold">Open exceptions <Link to="/app/exceptions" className="text-[14px] font-medium text-gv-accent hover:underline">All</Link></h2>
      <table className="w-full text-[14px]">
        <thead><tr><th className="py-1 text-left font-medium text-gv-fg3">Severity</th>{BANDS.map(b => <th key={b} className="py-1 text-right font-medium text-gv-fg3">{b} days</th>)}</tr></thead>
        <tbody>
          {SEV.map(([s, label]) => (
            <tr key={s} className="border-t-[0.5px] border-gv-line">
              <td className="py-1.5">{label}</td>
              {BANDS.map(b => (
                <td key={b} className="py-1.5 text-right tabular-nums">
                  {n(s, b) > 0 ? <Link className={cx('font-semibold hover:underline', s === 'critical' && 'text-gv-bad')} to={`/app/exceptions?severity=${s}&age=${b}`}>{n(s, b)}</Link> : <span className="text-gv-fg3">0</span>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-[12.5px] text-gv-fg3">Age in business days since detected.</p>
    </Panel>
  );
}

function KeyDates({ c }: { c: CommandCentre }) {
  return (
    <Panel>
      <h2 className="mb-2 flex items-center justify-between text-[15.5px] font-semibold">Key dates in the next 90 days <Link to="/app/key-dates" className="text-[14px] font-medium text-gv-accent hover:underline">Renewal pipeline</Link></h2>
      {c.key_dates.length === 0 && <p className="text-gv-fg3">None due to act on in the next 90 days.</p>}
      {c.key_dates.slice(0, 8).map(k => (
        <Link key={k.id} to="/app/key-dates" className="flex items-center gap-2 border-b-[0.5px] border-gv-line py-2 last:border-b-0 hover:text-gv-accent">
          <span className="min-w-0 flex-1 truncate">{k.label}</span>
          <Chip tone={k.red ? 'bad' : 'neutral'}>Act by {fmtDate(k.action_by)}</Chip>
        </Link>
      ))}
    </Panel>
  );
}

function Health({ c }: { c: CommandCentre }) {
  const tiles: [keyof CommandCentre['health'], string, string][] = [['green', 'On track', 'text-gv-good'], ['amber', 'Needs attention', 'text-gv-warn'], ['red', 'At risk', 'text-gv-bad'], ['unknown', 'No recent data', 'text-gv-fg3']];
  return (
    <Panel>
      <h2 className="mb-2 flex items-center justify-between text-[15.5px] font-semibold">Engagement health <Link to="/app/engagements" className="text-[14px] font-medium text-gv-accent hover:underline">Engagements</Link></h2>
      <div className="grid grid-cols-4 gap-2">
        {tiles.map(([k, label, tone]) => (
          <div key={k} className="rounded-xl bg-gv-sunk p-2.5 text-center">
            <div className={cx('gv-display text-[26px] font-[650] tabular-nums', tone)}>{c.health[k]}</div>
            <div className="text-[12.5px] text-gv-fg2">{label}</div>
          </div>
        ))}
      </div>
      <p className="mt-1.5 text-[12.5px] text-gv-fg3">Unknown: no service report, timesheet or evidence for more than 35 days.</p>
    </Panel>
  );
}

function Doa({ c }: { c: CommandCentre }) {
  return (
    <Panel>
      <h2 className="mb-2 text-[15.5px] font-semibold">Delegation of authority</h2>
      <table className="w-full text-[14px]">
        <tbody>
          {c.doa.map(b => (
            <tr key={b.code} className="border-b-[0.5px] border-gv-line last:border-b-0">
              <td className="py-1.5">{money(b.min)}{b.max != null ? ` to ${money(b.max)}` : ' and above'}</td>
              <td className="py-1.5 text-right text-gv-fg2">{(b.levels ?? [b.approver]).map(r => r.replace(/_/g, ' ')).join(' → ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-[12.5px] text-gv-fg3">Read-only. An org admin changes it in Organisation and approvals.</p>
    </Panel>
  );
}

function Summary({ tenant }: { tenant: string }) {
  const [s, setS] = useState<{ text: string; link: string }[] | null>(null);
  useEffect(() => {
    let live = true;
    aiSummary(tenant).then(r => { if (live && r?.enabled) setS(r.sentences); });
    return () => { live = false; };
  }, [tenant]);
  // AI summary unavailable or off → no panel; the rest is unaffected.
  if (!s || s.length === 0) return null;
  return (
    <Panel>
      <h2 className="mb-2 flex items-center gap-2 text-[15.5px] font-semibold"><Sparkles className="h-4 w-4 text-gv-ai" aria-hidden /> Since your last visit</h2>
      <ul className="flex flex-col gap-1 text-[14.5px]">
        {s.map((x, i) => <li key={i}><Link to={x.link} className="hover:text-gv-accent hover:underline">{x.text}</Link></li>)}
      </ul>
    </Panel>
  );
}

/* P2.4/P2.5: money at risk = open exception exposure + unclaimed credits +
 * invoice lines on hold. Only shown to people who can see spend. */
function MoneyAtRisk({ tenant }: { tenant: string }) {
  const [m, setM] = useState<{ exceptions: number; unclaimed_credits: number; held_lines: number; total: number } | null>(null);
  useEffect(() => {
    let live = true;
    moneyAtRisk(tenant).then(r => { if (live) setM(r); }).catch(() => {});
    return () => { live = false; };
  }, [tenant]);
  if (!m || !m.total) return null;
  return (
    <Panel>
      <h2 className="mb-2 text-[15.5px] font-semibold">Money at risk</h2>
      <p className="text-[26px] font-semibold tabular-nums">{money(m.total)}</p>
      <ul className="mt-2 flex flex-col gap-1 text-[14px] text-gv-fg2">
        <li>Open exceptions: <span className="tabular-nums">{money(m.exceptions)}</span></li>
        <li><Link to="/app/credits" className="hover:text-gv-accent hover:underline">Service credits not yet claimed: <span className="tabular-nums">{money(m.unclaimed_credits)}</span></Link></li>
        <li><Link to="/app/invoices" className="hover:text-gv-accent hover:underline">Invoice lines on hold: <span className="tabular-nums">{money(m.held_lines)}</span></Link></li>
      </ul>
      <Link to="/app/spend" className="mt-2 inline-block text-[13.5px] text-gv-accent hover:underline">Spend and value</Link>
    </Panel>
  );
}

function FirstRun() {
  const steps: [string, string, typeof FileText][] = [
    ['/app/contracts/import', 'Import a contract you already signed', FileText],
    ['/app/suppliers/new', 'Add your suppliers (or import a list)', Building2],
    ['/app/engagements/new', 'Set up your first engagement', Briefcase],
  ];
  return (
    <Panel>
      <h2 className="mb-2 text-[15.5px] font-semibold">Get started</h2>
      <ol className="flex flex-col gap-2">
        {steps.map(([to, label, Icon], i) => (
          <li key={to}><Link to={to} className="flex items-center gap-2.5 rounded-xl px-2 py-2 hover:bg-gv-sunk"><span className="grid h-7 w-7 place-items-center rounded-full bg-gv-accent-soft text-[13px] font-semibold text-gv-accent">{i + 1}</span><Icon className="h-4 w-4 text-gv-fg3" aria-hidden />{label}</Link></li>
        ))}
      </ol>
    </Panel>
  );
}

export default function Home() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const own = groupFor(ws.workspace.roles);
  const [group, setGroup] = useState<Group>(own);
  const data = useLoad(() => commandCentre(tenant), [tenant]);
  useEffect(() => { void touchVisit(tenant).catch(() => {}); }, [tenant]);
  const canPreview = ws.hasRole('org_admin');
  const W: Record<Widget, (c: CommandCentre) => ReactNode> = {
    attention: c => <Attention c={c} />, exceptions: c => <Exceptions c={c} />, key_dates: c => <KeyDates c={c} />, health: c => <Health c={c} />, doa: c => <Doa c={c} />,
  };
  return (
    <>
      <PageHeader eyebrow={ws.workspace.name} title={`Hello, ${ws.userName.split(/[\s@]/)[0]}`} sub="What needs your attention today, most urgent first." size="xl" />
      {canPreview && (
        <div className="mb-3 overflow-x-auto">
          <Tabs id="cc-group" value={group} onChange={setGroup} items={(Object.keys(GROUP_LABEL) as Group[]).map(g => [g, g === own ? `${GROUP_LABEL[g]} (yours)` : GROUP_LABEL[g]])} />
        </div>
      )}
      <div className="mb-3.5"><SetupChecklist /></div>
      <Loaded {...data}>
        {c => {
          const fresh = c.counts.engagements === 0 && c.counts.suppliers === 0;
          const widgets = LAYOUT[group];
          return (
            <div className="grid gap-3.5 lg:grid-cols-2">
              {fresh && <div className="lg:col-span-2"><FirstRun /></div>}
              {c.ai_summary_enabled && <div className="lg:col-span-2"><Summary tenant={tenant} /></div>}
              {!fresh && (group === 'finance' || group === 'executive' || group === 'vmo') && <div className="lg:col-span-2"><MoneyAtRisk tenant={tenant} /></div>}
              {!fresh && widgets.map((w, i) => <div key={w} className={i === 0 ? 'lg:col-span-2' : ''}>{W[w](c)}</div>)}
              {fresh && <div className="lg:col-span-2"><Attention c={c} /></div>}
              {!fresh && c.attention.length === 0 && group !== 'executive' && (
                <div className="lg:col-span-2"><Note tone="good"><Check className="mr-1 inline h-4 w-4" aria-hidden />You are up to date.</Note></div>
              )}
            </div>
          );
        }}
      </Loaded>
    </>
  );
}

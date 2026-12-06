import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Briefcase, Copy, Plus, Send, ShieldCheck, Trash2 } from 'lucide-react';
import { useWorkspace } from '../workspace';
import { useShell } from '../context';
import { Btn, Checkbox, Chip, Field, KV, Note, PageHeader, Panel, Tabs } from '../ui';
import { SetupChecklist } from './Onboarding';
import { AcceptanceTab, EvidenceTab, WorkTab, type EngCtx } from './Delivery';
import { IssuesTab, ServiceLevelsTab, SupplierMeetingsTab, TeamTab } from './Service';
import { cx, inputClass, td, th } from '../lib';
import { fmtDate, money, useLoad, useMembers } from './api';
import { ENGAGEMENT_TYPE, LINE_TYPE, STATUS_TONE, cap, lineValue, listMobilisation, listSowLines, listSowVersions, listWorkOrders, type LineType } from './suppliersApi';
import {
  EMPTY_SECTIONS, approveByoc, byocLink, deleteByoc, getByoc, listByoc, reopenByoc, saveByoc, sendBackByoc, submitByoc, supplierAcceptWorkOrder,
  readSupplierCustomer, supplierCompleteAction, supplierEngagements, supplierHome, verificationBadge, withdrawByoc, writeSupplierCustomer, type Byoc, type ByocContact, type ByocInput, type ByocLine,
  type ByocSections, type ByocSla, type ByocStatus, type ByocTeam, type SharedEngagement, type SupplierHomeKind,
} from './supplierSideApi';
import { ErrorLine, Loaded, ReasonForm, useAction } from './parts';
import { ChangesTab, CommitmentsTab, CreditsTab } from './Change';
import { InvoicesTab } from './Finance';

const BYOC_TONE: Record<ByocStatus, 'neutral' | 'accent' | 'good' | 'warn' | 'bad'> = {
  draft: 'neutral', pending_approval: 'warn', sent: 'accent', accepted: 'good', declined: 'bad', withdrawn: 'neutral', expired: 'neutral',
};
const BYOC_LABEL: Record<ByocStatus, string> = {
  draft: 'Draft', pending_approval: 'Waiting for admin approval', sent: 'Sent', accepted: 'Accepted', declined: 'Declined', withdrawn: 'Withdrawn', expired: 'Expired',
};

/** The customers a supplier serves here, and which one is in view. */
function useSupplierCustomer(tenant: string, engagements: SharedEngagement[] | null) {
  const customers = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of engagements ?? []) m.set(e.customer_tenant, e.customer);
    return [...m.entries()].map(([id, name]) => ({ id, name })).sort((x, y) => x.name.localeCompare(y.name));
  }, [engagements]);
  const [picked, setPicked] = useState<string | null>(() => readSupplierCustomer(tenant));
  const current = customers.find(c => c.id === picked)?.id ?? customers[0]?.id ?? null;
  const choose = (id: string) => { setPicked(id); writeSupplierCustomer(tenant, id); };
  return { customers, current, choose };
}

/** Supplier-side test 1: a supplier sees one customer at a time. */
function CustomerSwitcher({ customers, current, onChange }: { customers: { id: string; name: string }[]; current: string | null; onChange: (id: string) => void }) {
  if (customers.length === 0) return null;
  if (customers.length === 1) return <p className="text-[14px] text-gv-fg2">Customer: <b>{customers[0].name}</b></p>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor="supplier-customer" className="text-[14px] text-gv-fg2">Customer</label>
      <select id="supplier-customer" className={cx(inputClass, 'w-auto min-w-[220px]')} value={current ?? ''} onChange={e => onChange(e.target.value)}>
        {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <span className="text-[13px] text-gv-fg3">Each customer's work stays separate.</span>
    </div>
  );
}

/** Supplier home: one customer at a time, with what is waiting for it. */
export function SupplierHome() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const data = useLoad(async () => {
    const [engagements, byoc, badge] = await Promise.all([supplierEngagements(tenant), listByoc(tenant), verificationBadge(tenant)]);
    return { engagements, byoc, badge };
  }, [tenant]);
  const sw = useSupplierCustomer(tenant, data.data?.engagements ?? null);
  return (
    <>
      <PageHeader eyebrow={ws.workspace.name} title={`Hello, ${ws.userName.split(/[\s@]/)[0]}`} sub="Your customers on Collabov and what they have shared with you, one customer at a time." size="xl" />
      <Loaded {...data}>
        {({ engagements, byoc, badge }) => {
          const waiting = byoc.filter(b => b.status === 'pending_approval');
          const open = byoc.filter(b => b.status === 'sent');
          return (
            <div className="flex flex-col gap-3.5">
              <SetupChecklist />
              {!badge && <Note tone="accent" icon="info">Complete your profile and send a verification document so customers can see who you are. <Link className="font-semibold underline" to="/app/profile">Profile and verification</Link></Note>}
              {badge === 'Verification expired' && <Note tone="warn" icon="warn">Your verification has expired. <Link className="font-semibold underline" to="/app/profile">Send a current document</Link></Note>}
              <div className="grid gap-3 sm:grid-cols-3">
                {[
                  { to: '/app/customers', label: 'Customers on Collabov', n: sw.customers.length, icon: Briefcase },
                  { to: '/app/customers', label: 'Invitations waiting for approval', n: waiting.length, icon: ShieldCheck },
                  { to: '/app/customers', label: 'Invitations with customers', n: open.length, icon: Send },
                ].map(t => (
                  <Link key={t.label} to={t.to} className="rounded-2xl border-[0.5px] border-gv-line bg-gv-card p-4 shadow-gv-sm hover:border-gv-accent">
                    <t.icon className="h-5 w-5 text-gv-accent" aria-hidden />
                    <div className="gv-display mt-2 text-[32px] font-[650] tabular-nums">{t.n}</div>
                    <div className="text-[14px] text-gv-fg2">{t.label}</div>
                  </Link>
                ))}
              </div>
              {engagements.length === 0
                ? <SharedList engagements={[]} />
                : (
                  <>
                    <CustomerSwitcher customers={sw.customers} current={sw.current} onChange={sw.choose} />
                    {sw.current && <CustomerHome key={sw.current} tenant={tenant} customer={sw.current} />}
                  </>
                )}
            </div>
          );
        }}
      </Loaded>
    </>
  );
}

const HOME_LABEL: Record<SupplierHomeKind, string> = {
  managed_services: 'Managed services: service levels and reports first',
  project: 'Project delivery: milestones and acceptance first',
  resource: 'Resource provision: people and timesheets first',
  general: 'What is waiting',
};

type Section = 'reports' | 'rejections' | 'milestones' | 'timesheets' | 'queue' | 'requests' | 'engagements';
const ORDER: Record<SupplierHomeKind, Section[]> = {
  managed_services: ['reports', 'queue', 'requests', 'timesheets', 'rejections', 'milestones', 'engagements'],
  project: ['rejections', 'milestones', 'queue', 'requests', 'reports', 'timesheets', 'engagements'],
  resource: ['timesheets', 'queue', 'requests', 'rejections', 'milestones', 'reports', 'engagements'],
  general: ['queue', 'requests', 'reports', 'rejections', 'milestones', 'timesheets', 'engagements'],
};

/** Supplier-side test 7: the home that fits this customer's engagements. */
function CustomerHome({ tenant, customer }: { tenant: string; customer: string }) {
  const data = useLoad(() => supplierHome(tenant, customer), [tenant, customer]);
  return (
    <Loaded {...data}>
      {h => {
        const eng = (id: string) => h.engagements.find(e => e.id === id);
        const engLink = (id: string, tab = '') => `/app/customers/engagements/${id}${tab ? `/${tab}` : ''}`;
        const row = (key: string, to: string, kind: string, title: string, due: string | null | undefined, tone?: 'warn' | 'bad') => (
          <Link key={key} to={to} className="flex items-center gap-2 border-b-[0.5px] border-gv-line px-3.5 py-2.5 last:border-b-0 hover:bg-gv-sunk">
            <Chip dot={false} tone={tone ?? 'neutral'}>{kind}</Chip><span className="min-w-0 flex-1 truncate">{title}</span>{due && <Chip>{fmtDate(due)}</Chip>}
          </Link>
        );
        const panel = (key: string, title: string, items: ReactNode[], empty?: string) => (items.length === 0 && !empty) ? null : (
          <Panel key={key} pad={false}>
            <h2 className="px-3.5 pt-3 text-[15.5px] font-semibold">{title}</h2>
            {items.length === 0 ? <p className="px-3.5 pb-3.5 pt-1 text-gv-fg3">{empty}</p> : items}
          </Panel>
        );
        const queue = [
          ...h.exceptions.map(x => ({ key: `x${x.id}`, kind: 'Respond to exception', title: `${x.ref} · ${x.title}`, due: x.due, to: engLink(x.engagement, 'issues') })),
          ...h.evidence_due.map(x => ({ key: `e${x.id}`, kind: 'Evidence due', title: x.description, due: x.due, to: engLink(x.engagement, 'evidence') })),
          ...h.acceptance_pending.map(x => ({ key: `a${x.id}`, kind: 'Awaiting customer acceptance', title: eng(x.engagement)?.title ?? 'Deliverable', due: x.deemed_on, to: engLink(x.engagement, 'acceptance') })),
        ].sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999'));
        const sections: Record<Section, ReactNode> = {
          reports: panel('reports', 'Service reports due', h.reports_due.map(r => row(`r${r.engagement}`, engLink(r.engagement, 'service-levels'), `${new Date(`${r.period}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })} report`, r.title, r.due, 'warn')),
                         h.home === 'managed_services' ? 'All service reports are in.' : undefined),
          rejections: panel('rejections', 'Returned for rework', h.rejections.map(r => (
            <Link key={r.id} to={engLink(r.engagement, 'acceptance')} className="block border-b-[0.5px] border-gv-line px-3.5 py-2.5 last:border-b-0 hover:bg-gv-sunk">
              <span className="flex items-center gap-2"><Chip tone="bad" dot={false}>Rejected</Chip><b className="min-w-0 flex-1 truncate">{eng(r.engagement)?.title}</b>{r.resubmit_by && <Chip tone="warn">Resubmit by {fmtDate(r.resubmit_by)}</Chip>}</span>
              {r.reason && <span className="mt-1 block text-[14px] text-gv-fg2">{r.reason}</span>}
            </Link>
          ))),
          milestones: panel('milestones', 'Milestones and deliverables', h.milestones.filter(m => !['accepted', 'conditionally_accepted', 'deemed'].includes(m.status))
            .map(m => row(`m${m.engagement}${m.ref}`, engLink(m.engagement, 'acceptance'), m.status === 'not_submitted' ? 'To deliver' : cap(m.status.replace(/_/g, ' ')), `${m.ref} · ${m.title}`, m.due)),
            h.home === 'project' ? 'Nothing outstanding.' : undefined),
          timesheets: panel('timesheets', 'Timesheets', h.timesheets_due.map(t => row(`t${t.id}`, engLink(t.engagement, 'team'), t.status === 'rejected' ? 'Returned' : 'Due', `Week of ${fmtDate(t.period_start)} · ${eng(t.engagement)?.title ?? ''}`, null, t.status === 'rejected' ? 'bad' : undefined)),
            h.home === 'resource' ? 'All timesheets are in.' : undefined),
          queue: panel('queue', 'Waiting on you', queue.map(q => row(q.key, q.to, q.kind, q.title, q.due)), 'Nothing waiting from this customer.'),
          requests: panel('requests', 'Documents this customer needs', h.onboarding_requests.map(r => (
            <div key={r.code} className="flex items-center gap-2 border-b-[0.5px] border-gv-line px-3.5 py-2.5 last:border-b-0">
              <span className="min-w-0 flex-1"><b className="block">{r.title}</b><span className="block text-[13.5px] text-gv-fg3">{r.detail}</span></span>
              {r.due && <Chip tone={r.status === 'expired' ? 'bad' : 'neutral'}>Due {fmtDate(r.due)}</Chip>}
            </div>
          ))),
          engagements: panel('engagements', `Engagements with ${h.customer.name}`, h.engagements.map(e => (
            <Link key={e.id} to={engLink(e.id)} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b-[0.5px] border-gv-line px-3.5 py-3 last:border-b-0 hover:bg-gv-sunk">
              <span className="min-w-0"><b className="block truncate">{e.title}</b><span className="block text-[13.5px] text-gv-fg3">{e.ref} · {ENGAGEMENT_TYPE[e.type] ?? e.type}</span></span>
              <Chip tone={STATUS_TONE[e.status]}>{cap(e.status)}</Chip>
            </Link>
          ))),
        };
        return (
          <div className="flex flex-col gap-3.5" data-home={h.home}>
            <p className="mx-1 text-[13.5px] text-gv-fg3">{HOME_LABEL[h.home]}</p>
            {ORDER[h.home].map(k => sections[k])}
          </div>
        );
      }}
    </Loaded>
  );
}

function SharedList({ engagements }: { engagements: Awaited<ReturnType<typeof supplierEngagements>> }) {
  return (
    <Panel pad={false}>
      <h2 className="px-3.5 pt-3 text-[15.5px] font-semibold">Shared with you</h2>
      {engagements.length === 0 && <p className="px-3.5 pb-3.5 pt-1 text-gv-fg3">Nothing yet. A customer shares engagements when it invites you, or bring a customer yourself.</p>}
      {engagements.map(e => (
        <Link key={e.id} to={`/app/customers/engagements/${e.id}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b-[0.5px] border-gv-line px-3.5 py-3 last:border-b-0 hover:bg-gv-sunk">
          <span className="min-w-0"><b className="block truncate">{e.customer} · {e.title}</b><span className="block text-[13.5px] text-gv-fg3">{e.ref} · {ENGAGEMENT_TYPE[e.engagement_type] ?? e.engagement_type}</span></span>
          <Chip tone={STATUS_TONE[e.status]}>{cap(e.status)}</Chip>
        </Link>
      ))}
    </Panel>
  );
}

/** Customers: shared engagements and BYOC invitations. */
export function Customers() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const navigate = useNavigate();
  const shared = useLoad(() => supplierEngagements(tenant), [tenant]);
  const sw = useSupplierCustomer(tenant, shared.data);
  const byoc = useLoad(() => listByoc(tenant), [tenant]);
  const canEdit = ws.hasRole('org_admin', 'engagement_owner');
  return (
    <>
      <PageHeader title="Customers" sub="Engagements customers share with you, and customers you are bringing to Collabov."
                  aside={canEdit && <Btn variant="primary" icon={<Plus />} onClick={() => navigate('/app/customers/byoc/new')}>Bring a customer</Btn>} />
      <div className="flex flex-col gap-3.5">
        <Loaded {...shared}>{l => (
          <>
            <CustomerSwitcher customers={sw.customers} current={sw.current} onChange={sw.choose} />
            <SharedList engagements={l.filter(e => e.customer_tenant === sw.current)} />
          </>
        )}</Loaded>
        <Panel pad={false}>
          <h2 className="px-3.5 pt-3 text-[15.5px] font-semibold">Customers you are bringing</h2>
          <Loaded {...byoc} empty={l => l.length === 0 && 'Prepare an engagement for an existing customer: scope, service levels, contacts and team. They review it section by section and only keep what they accept.'}>
            {l => <>{l.map(b => (
              <Link key={b.id} to={`/app/customers/byoc/${b.id}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b-[0.5px] border-gv-line px-3.5 py-3 last:border-b-0 hover:bg-gv-sunk">
                <span className="min-w-0"><b className="block truncate">{b.customer_org_name} · {b.title}</b><span className="block text-[13.5px] text-gv-fg3">Contract {b.contract_ref} · {b.contact_email}{b.expires_at && b.status === 'sent' ? ` · open until ${fmtDate(b.expires_at)}` : ''}</span></span>
                <Chip tone={BYOC_TONE[b.status]}>{BYOC_LABEL[b.status]}</Chip>
              </Link>
            ))}</>}
          </Loaded>
        </Panel>
      </div>
    </>
  );
}

/** Create or edit a BYOC draft; submit, approve, send back, withdraw. */
export function ByocEditor() {
  const { id } = useParams();
  const ws = useWorkspace()!;
  const loaded = useLoad(async () => (id ? getByoc(id) : null), [id]);
  return (
    <>
      <Link to="/app/customers" className="mb-2 inline-block text-[14px] text-gv-accent hover:underline">← Customers</Link>
      {id ? <Loaded {...loaded}>{b => b && <ByocForm key={b.id + b.status} tenant={ws.workspace.id} initial={b} reload={loaded.reload} />}</Loaded>
          : <ByocForm tenant={ws.workspace.id} initial={null} reload={() => {}} />}
    </>
  );
}

function ByocForm({ tenant, initial, reload }: { tenant: string; initial: Byoc | null; reload: () => void }) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const navigate = useNavigate();
  const { name } = useMembers(tenant);
  const act = useAction(toast);
  const [f, setF] = useState<ByocInput>(initial ? {
    customer_org_name: initial.customer_org_name, contact_email: initial.contact_email, contract_ref: initial.contract_ref, start_date: initial.start_date,
    engagement_type: initial.engagement_type, title: initial.title, sections: { ...EMPTY_SECTIONS, ...initial.sections },
  } : { customer_org_name: '', contact_email: '', contract_ref: '', start_date: '', engagement_type: 'managed_service', title: '', sections: EMPTY_SECTIONS });
  const [link, setLink] = useState<string | null>(null);
  const [soleConfirm, setSoleConfirm] = useState(false);
  const [sendingBack, setSendingBack] = useState(false);
  const status = initial?.status ?? 'draft';
  const editable = status === 'draft' && ws.hasRole('org_admin', 'engagement_owner');
  const isAdmin = ws.hasRole('org_admin');
  const mine = initial?.submitted_by === ws.userId;
  const setSec = <K extends keyof ByocSections>(k: K, v: ByocSections[K]) => setF(p => ({ ...p, sections: { ...p.sections, [k]: v } }));

  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    for (const [k, label] of [['customer_org_name', 'customer organisation'], ['contact_email', 'contact work email'], ['contract_ref', 'contract reference'], ['start_date', 'start date'], ['title', 'engagement title']] as const) {
      if (!String(f[k]).trim()) { act.setError(`Enter the ${label}.`); return null; }
    }
    let saved: string | null = null;
    await act.run(async () => { saved = await saveByoc(tenant, initial?.id ?? null, { ...f, contact_email: f.contact_email.trim() }); }, 'Draft saved');
    if (saved && !initial) navigate(`/app/customers/byoc/${saved}`, { replace: true });
    else if (saved) reload();
    return saved;
  };

  return (
    <div className="flex flex-col gap-3.5">
      <PageHeader title={initial ? `${initial.customer_org_name} · ${initial.title}` : 'Bring a customer'}
                  sub="Only for a customer you already work with. Everything here is marked supplier-provided until they accept it."
                  aside={initial && <Chip tone={BYOC_TONE[status]}>{BYOC_LABEL[status]}</Chip>} />
      {status === 'accepted' && <Note tone="good" icon="info">Accepted {fmtDate(initial?.accepted_at)}. Sections kept: {Object.entries(initial?.section_decisions ?? {}).filter(([, v]) => v).map(([k]) => k.replace('_', ' ')).join(', ') || 'none'}.</Note>}
      {status === 'declined' && <Note tone="bad" icon="warn">Declined{initial?.decline_reason ? `: ${initial.decline_reason}` : ''}.</Note>}
      {status === 'pending_approval' && <Note tone="warn" icon="info">Submitted by {name(initial?.submitted_by)} {fmtDate(initial?.submitted_at)}. A supplier admin approves it before it is sent.</Note>}
      {status === 'sent' && <Note tone="accent" icon="info">Sent to {initial?.contact_email}. Open until {fmtDate(initial?.expires_at)}; one reminder goes at day 7.</Note>}
      <Panel>
        <form onSubmit={save} className="grid gap-3 md:grid-cols-2">
          <Field label="Customer organisation"><input className={inputClass} disabled={!editable} value={f.customer_org_name} onChange={e => setF({ ...f, customer_org_name: e.target.value })} /></Field>
          <Field label="Contact work email"><input type="email" className={inputClass} disabled={!editable} value={f.contact_email} onChange={e => setF({ ...f, contact_email: e.target.value })} /></Field>
          <Field label="Engagement title"><input className={inputClass} disabled={!editable} value={f.title} onChange={e => setF({ ...f, title: e.target.value })} /></Field>
          <Field label="Contract reference"><input className={inputClass} disabled={!editable} value={f.contract_ref} onChange={e => setF({ ...f, contract_ref: e.target.value })} /></Field>
          <Field label="Working together since"><input type="date" className={inputClass} disabled={!editable} value={f.start_date} onChange={e => setF({ ...f, start_date: e.target.value })} /></Field>
          <Field label="Engagement type">
            <select className={inputClass} disabled={!editable} value={f.engagement_type} onChange={e => setF({ ...f, engagement_type: e.target.value })}>
              {Object.entries(ENGAGEMENT_TYPE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </Field>
        </form>
      </Panel>
      <LinesSection lines={f.sections.sow_lines} editable={editable} onChange={v => setSec('sow_lines', v)} />
      <ListSection<ByocSla> title="Service levels" rows={f.sections.slas} editable={editable} onChange={v => setSec('slas', v)}
        fields={[['name', 'Measure'], ['target', 'Target'], ['measure', 'How it is measured']]} blank={{ name: '', target: '', measure: '' }} />
      <ListSection<ByocContact> title="Customer contacts (business details only)" rows={f.sections.contacts} editable={editable} onChange={v => setSec('contacts', v)}
        fields={[['name', 'Name'], ['email', 'Work email'], ['role', 'Role']]} blank={{ name: '', email: '', role: '' }} />
      <ListSection<ByocTeam> title="Your team" rows={f.sections.team} editable={editable} onChange={v => setSec('team', v)}
        fields={[['name', 'Name'], ['role', 'Role']]} blank={{ name: '', role: '' }} />

      <div className="flex flex-wrap items-center justify-end gap-2">
        {editable && initial && <Btn variant="ghost-danger" icon={<Trash2 />} onClick={() => void act.run(() => deleteByoc(initial.id), 'Draft deleted').then(ok => { if (ok) navigate('/app/customers'); })}>Delete draft</Btn>}
        {editable && <Btn onClick={() => void save()} disabled={act.busy}>Save draft</Btn>}
        {editable && <Btn variant="primary" disabled={act.busy} onClick={async () => { const s = await save(); if (s) await act.run(() => submitByoc(s), 'Sent to your admin for approval').then(ok => { if (ok) void reload(); }); }}>Submit for approval</Btn>}
        {status === 'pending_approval' && isAdmin && (
          <>
            {mine && <Checkbox checked={soleConfirm} onChange={setSoleConfirm} label="I am the only admin and I approve my own invitation" showLabel />}
            <Btn onClick={() => setSendingBack(true)}>Send back</Btn>
            <Btn variant="primary" disabled={act.busy || (mine && !soleConfirm)} onClick={() => void act.run(async () => { setLink(await approveByoc(initial!.id, soleConfirm)); }, 'Approved and sent').then(ok => { if (ok) void reload(); })}>Approve and send</Btn>
          </>
        )}
        {(status === 'pending_approval' || status === 'sent') && ws.hasRole('org_admin', 'engagement_owner') && <Btn variant="ghost-danger" onClick={() => void act.run(() => withdrawByoc(initial!.id), 'Withdrawn').then(ok => { if (ok) void reload(); })}>Withdraw</Btn>}
        {status === 'sent' && <Btn icon={<Copy />} onClick={() => void act.run(async () => { const l = await byocLink(initial!.id); setLink(l); if (l) await navigator.clipboard?.writeText(l).catch(() => {}); }, 'Link copied')}>Copy link</Btn>}
        {(status === 'withdrawn' || status === 'expired') && <Btn onClick={() => void act.run(() => reopenByoc(initial!.id), 'Back to draft').then(ok => { if (ok) void reload(); })}>Reopen as draft</Btn>}
      </div>
      {link && <Field label="Link for your customer"><input readOnly className={inputClass} value={link} onFocus={e => e.target.select()} /></Field>}
      {sendingBack && <ReasonForm label="What needs to change?" cta="Send back" onCancel={() => setSendingBack(false)} onSubmit={async note => { await sendBackByoc(initial!.id, note); setSendingBack(false); toast('Sent back'); reload(); }} />}
      <ErrorLine error={act.error} />
    </div>
  );
}

function LinesSection({ lines, editable, onChange }: { lines: ByocLine[]; editable: boolean; onChange: (v: ByocLine[]) => void }) {
  const blank: ByocLine = { ref: `L${lines.length + 1}`, line_type: 'service', title: '', price_basis: 'fixed', amount: null, acceptance_criteria: '' };
  const [draft, setDraft] = useState<ByocLine>(blank);
  const [err, setErr] = useState('');
  const add = () => {
    if (!draft.title.trim()) { setErr('Give the line a title.'); return; }
    if ((draft.line_type === 'deliverable' || draft.line_type === 'milestone') && !draft.acceptance_criteria?.trim()) { setErr('Deliverables and milestones need acceptance criteria.'); return; }
    if (lines.some(l => l.ref === draft.ref)) { setErr(`There is already a line ${draft.ref}.`); return; }
    onChange([...lines, { ...draft, title: draft.title.trim() }]); setDraft({ ...blank, ref: `L${lines.length + 2}` }); setErr('');
  };
  const total = lines.reduce((n, l) => n + lineValue({ price_basis: l.price_basis === 'unit' ? 'unit' : 'fixed', amount: l.amount ?? null, rate: l.rate ?? null, quantity: l.quantity ?? null }), 0);
  return (
    <Panel pad={false}>
      <div className="flex items-center justify-between px-3.5 py-3"><h2 className="text-[15.5px] font-semibold">Scope lines</h2><span className="text-[14px] text-gv-fg2">Total <b>{money(total)}</b></span></div>
      {lines.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-[14px]">
            <thead><tr><th className={th}>Ref</th><th className={th}>Line</th><th className={th}>Acceptance</th><th className={th}>Value</th>{editable && <th className={th}><span className="sr-only">Remove</span></th>}</tr></thead>
            <tbody>{lines.map((l, i) => (
              <tr key={l.ref}>
                <td className={td}>{l.ref}</td>
                <td className={td}><b>{l.title}</b><span className="block text-[13px] text-gv-fg3">{LINE_TYPE[l.line_type as LineType] ?? l.line_type}{l.price_basis === 'unit' ? ` · ${money(l.rate)} × ${l.quantity} ${l.unit ?? ''}` : ''}</span></td>
                <td className={cx(td, 'text-gv-fg2')}>{l.acceptance_criteria || '—'}</td>
                <td className={td}>{money(l.price_basis === 'unit' ? (l.rate ?? 0) * (l.quantity ?? 0) : l.amount ?? 0)}</td>
                {editable && <td className={td}><button type="button" aria-label={`Remove ${l.ref}`} className="text-gv-fg3 hover:text-gv-bad" onClick={() => onChange(lines.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></button></td>}
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {editable && (
        <div className="grid gap-2.5 border-t-[0.5px] border-gv-line p-3.5 md:grid-cols-4">
          <Field label="Ref"><input className={inputClass} value={draft.ref} onChange={e => setDraft({ ...draft, ref: e.target.value })} /></Field>
          <Field label="Line type">
            <select className={inputClass} value={draft.line_type} onChange={e => setDraft({ ...draft, line_type: e.target.value })}>
              {Object.entries(LINE_TYPE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </Field>
          <div className="md:col-span-2"><Field label="Line title"><input className={inputClass} value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} /></Field></div>
          <Field label="Pricing">
            <select className={inputClass} value={draft.price_basis} onChange={e => setDraft({ ...draft, price_basis: e.target.value as 'fixed' | 'unit' })}>
              <option value="fixed">Fixed price</option><option value="unit">Rate × quantity</option>
            </select>
          </Field>
          {draft.price_basis === 'fixed'
            ? <Field label="Amount (£)"><input type="number" min={0} className={inputClass} value={draft.amount ?? ''} onChange={e => setDraft({ ...draft, amount: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
            : <>
                <Field label="Rate (£)"><input type="number" min={0} className={inputClass} value={draft.rate ?? ''} onChange={e => setDraft({ ...draft, rate: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
                <Field label="Quantity"><input type="number" min={0} className={inputClass} value={draft.quantity ?? ''} onChange={e => setDraft({ ...draft, quantity: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
                <Field label="Unit"><input className={inputClass} value={draft.unit ?? ''} onChange={e => setDraft({ ...draft, unit: e.target.value })} /></Field>
              </>}
          <div className="md:col-span-4"><Field label="Acceptance criteria"><input className={inputClass} value={draft.acceptance_criteria ?? ''} onChange={e => setDraft({ ...draft, acceptance_criteria: e.target.value })} /></Field></div>
          {err && <p role="alert" className="text-[14px] text-gv-bad md:col-span-4">{err}</p>}
          <div className="flex justify-end md:col-span-4"><Btn icon={<Plus />} onClick={add}>Add line</Btn></div>
        </div>
      )}
    </Panel>
  );
}

function ListSection<T extends Record<string, string | undefined>>({ title, rows, editable, onChange, fields, blank }: {
  title: string; rows: T[]; editable: boolean; onChange: (v: T[]) => void; fields: [keyof T & string, string][]; blank: T;
}) {
  const [draft, setDraft] = useState<T>(blank);
  return (
    <Panel>
      <h2 className="mb-2 text-[15.5px] font-semibold">{title}</h2>
      {rows.length === 0 && !editable && <p className="text-gv-fg3">None.</p>}
      {rows.map((r, i) => (
        <div key={i} className="flex items-center gap-2 border-b-[0.5px] border-gv-line py-1.5 text-[14px] last:border-b-0">
          <span className="min-w-0 flex-1">{fields.map(([k]) => r[k]).filter(Boolean).join(' · ')}</span>
          {editable && <button type="button" aria-label={`Remove ${r[fields[0][0]]}`} className="text-gv-fg3 hover:text-gv-bad" onClick={() => onChange(rows.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></button>}
        </div>
      ))}
      {editable && (
        <div className={cx('mt-2 grid gap-2 md:items-end', fields.length === 3 ? 'md:grid-cols-[1fr_1fr_1fr_auto]' : 'md:grid-cols-[1fr_1fr_auto]')}>
          {fields.map(([k, label]) => <Field key={k} label={`${title.split(' (')[0]}: ${label}`}><input className={inputClass} value={draft[k] ?? ''} onChange={e => setDraft({ ...draft, [k]: e.target.value })} /></Field>)}
          <Btn icon={<Plus />} onClick={() => { if (!String(draft[fields[0][0]] ?? '').trim()) return; onChange([...rows, draft]); setDraft(blank); }}>Add</Btn>
        </div>
      )}
    </Panel>
  );
}

/** A customer engagement as the supplier sees it. */
type SupTab = 'overview' | 'work' | 'evidence' | 'acceptance' | 'service-levels' | 'team' | 'issues' | 'meetings' | 'commitments' | 'changes' | 'credits' | 'invoices';

export function SupplierEngagementView() {
  const { id = '', tab = 'overview' } = useParams();
  const navigate = useNavigate();
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const act = useAction(toast);
  const data = useLoad(async () => {
    const list = await supplierEngagements(ws.workspace.id);
    const e = list.find(x => x.id === id);
    if (!e) throw new Error('This engagement is not shared with you.');
    const [versions, orders, actions] = await Promise.all([listSowVersions(id), listWorkOrders(id), listMobilisation(id)]);
    const current = versions.find(v => v.status === 'approved') ?? versions[0] ?? null;
    const lines = current ? await listSowLines(current.id) : [];
    return { e, current, lines, orders, actions };
  }, [id, ws.workspace.id]);
  return (
    <>
      <Link to="/app/customers" className="mb-2 inline-block text-[14px] text-gv-accent hover:underline">← Customers</Link>
      <Loaded {...data}>
        {({ e, current, lines, orders, actions }) => (
          <div className="flex flex-col gap-3.5">
            <PageHeader eyebrow={e.customer} title={`${e.ref} · ${e.title}`}
                        aside={<span className="flex items-center gap-2">
                          <Link to={`/app/messages/new?kind=operational&engagement=${e.id}&tenant=${e.customer_tenant}&title=${encodeURIComponent(`${e.ref} ${e.title}`)}`}><Btn size="sm">Message the customer</Btn></Link>
                          <Chip tone={STATUS_TONE[e.status]}>{cap(e.status)}</Chip>
                        </span>} />
            <div className="overflow-x-auto">
              <Tabs id="sup-eng-tab" value={tab as SupTab} onChange={t => navigate(`/app/customers/engagements/${id}${t === 'overview' ? '' : `/${t}`}`)}
                    items={[['overview', 'Overview'], ['work', 'Work'], ['commitments', 'Commitments'], ['evidence', 'Evidence'], ['acceptance', 'Acceptance'], ['service-levels', 'Service levels'], ['credits', 'Credits'], ['team', 'Team & time'], ['changes', 'Changes'], ['invoices', 'Invoices'], ['issues', 'Issues'], ['meetings', 'Meetings']]} />
            </div>
            {tab === 'overview' && (<>
              <Panel><KV rows={[['Type', ENGAGEMENT_TYPE[e.engagement_type] ?? e.engagement_type], ['Dates', `${fmtDate(e.start_date)} to ${fmtDate(e.end_date)}`], ['Go-live', fmtDate(e.go_live_date)]]} /></Panel>
              <Panel pad={false}>
                <h2 className="px-3.5 pt-3 text-[15.5px] font-semibold">Scope {current ? `(SOW v${current.version}, ${current.status})` : ''}</h2>
                {lines.length === 0 ? <p className="px-3.5 pb-3.5 pt-1 text-gv-fg3">No agreed scope shared yet.</p> : lines.map(l => (
                  <div key={l.id} className="border-b-[0.5px] border-gv-line px-3.5 py-2.5 last:border-b-0">
                    <b>{l.ref} · {l.title}</b> <span className="text-gv-fg3">· {LINE_TYPE[l.line_type]} · {money(lineValue(l))}</span>
                    {l.acceptance_criteria && <span className="block text-[13.5px] text-gv-fg2">Acceptance: {l.acceptance_criteria}</span>}
                  </div>
                ))}
              </Panel>
              <Panel pad={false}>
                <h2 className="px-3.5 pt-3 text-[15.5px] font-semibold">Work orders</h2>
                {orders.length === 0 && <p className="px-3.5 pb-3.5 pt-1 text-gv-fg3">None issued.</p>}
                {orders.map(o => (
                  <div key={o.id} className="flex flex-wrap items-center gap-2 border-b-[0.5px] border-gv-line px-3.5 py-2.5 last:border-b-0">
                    <span className="min-w-0 flex-1"><b>{o.ref} · {o.title}</b><span className="block text-[13.5px] text-gv-fg3">{money(o.value)}{o.start_date ? ` · starts ${fmtDate(o.start_date)}` : ''}</span></span>
                    <Chip tone={o.status === 'issued' ? 'warn' : 'good'}>{cap(o.status)}</Chip>
                    {o.status === 'issued' && <Btn size="sm" variant="primary" onClick={() => void act.run(() => supplierAcceptWorkOrder(o.id), 'Work order accepted').then(ok => { if (ok) void data.reload(); })}>Accept work order</Btn>}
                  </div>
                ))}
              </Panel>
              <Panel pad={false}>
                <h2 className="px-3.5 pt-3 text-[15.5px] font-semibold">Your mobilisation actions</h2>
                {actions.length === 0 && <p className="px-3.5 pb-3.5 pt-1 text-gv-fg3">None assigned to you.</p>}
                {actions.map(a => (
                  <div key={a.id} className="flex items-center gap-2 border-b-[0.5px] border-gv-line px-3.5 py-2.5 last:border-b-0">
                    <span className="min-w-0 flex-1"><b className={cx(a.status === 'done' && 'text-gv-fg3 line-through')}>{a.title}</b><span className="block text-[13.5px] text-gv-fg3">due {fmtDate(a.due_date)}{a.mandatory ? ' · mandatory' : ''}</span></span>
                    <Checkbox checked={a.status === 'done'} label={`Done: ${a.title}`} onChange={v => void act.run(() => supplierCompleteAction(a.id, v)).then(ok => { if (ok) void data.reload(); })} />
                  </div>
                ))}
              </Panel>
            </>)}
            {tab !== 'overview' && (() => {
              const ctx: EngCtx = { id: e.id, tenant: e.customer_tenant, side: 'supplier', participating: true };
              return (<>
                {tab === 'work' && <WorkTab ctx={ctx} />}
                {tab === 'evidence' && <EvidenceTab ctx={ctx} />}
                {tab === 'acceptance' && <AcceptanceTab ctx={ctx} />}
                {tab === 'service-levels' && <ServiceLevelsTab ctx={ctx} />}
                {tab === 'team' && <TeamTab ctx={ctx} />}
                {tab === 'issues' && <IssuesTab ctx={ctx} />}
                {tab === 'meetings' && <SupplierMeetingsTab ctx={ctx} />}
                {tab === 'commitments' && <CommitmentsTab ctx={ctx} />}
                {tab === 'changes' && <ChangesTab ctx={ctx} />}
                {tab === 'credits' && <CreditsTab ctx={ctx} />}
                {tab === 'invoices' && <InvoicesTab ctx={ctx} />}
              </>);
            })()}
            <ErrorLine error={act.error} />
          </div>
        )}
      </Loaded>
    </>
  );
}
